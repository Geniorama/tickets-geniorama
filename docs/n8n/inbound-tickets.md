# Tickets desde correo o WhatsApp (n8n)

Cuando un cliente escribe a soporte por correo o WhatsApp, n8n reenvía el
mensaje a la plataforma y nace un **ticket en borrador**. El equipo lo revisa
(empresa, cliente, plan) y lo publica. El cliente recibe el código y el enlace.

Los dos endpoints usan el mismo token:

```http
Authorization: Bearer <INTEGRATION_INBOUND_TOKEN>
```

Si `INTEGRATION_INBOUND_TOKEN` no está definido, responden `401` a todo.

| Canal | URL |
|---|---|
| Correo | `POST /api/integrations/inbound-email` |
| WhatsApp | `POST /api/integrations/inbound-whatsapp` |

---

## Qué hace la plataforma

1. Normaliza el payload (JSON propio de n8n, nodo de correo, Evolution API o Meta Cloud API).
2. Busca un cliente activo por correo, por teléfono WhatsApp en E.164, o por un contacto del CRM ya vinculado a un usuario.
3. Si hay cliente, asocia su empresa y, si aplica, el primer plan vigente y el sitio cuando la empresa tiene uno solo.
4. Si no hay coincidencia, crea el borrador igual y guarda nombre, correo y teléfono crudos para vincularlos después en **Editar**.
5. Sube adjuntos a Cloudflare R2. Las notas de voz se transcriben con OpenAI (`OPENAI_API_KEY`) y el audio original queda como adjunto.
6. Asigna código de ticket, manda la confirmación por ZeptoMail si hay un correo, y responde el JSON para que n8n conteste por WhatsApp.

`externalRef` (id de ejecución de n8n o id del mensaje) hace el POST idempotente: un reintento devuelve el ticket ya creado. La referencia se guarda por canal, así que el mismo id puede existir en correo y en WhatsApp. Si el primer intento creó el ticket pero falló un adjunto, el correo de confirmación o el aviso al equipo, el reintento hace solo lo que falta: no repite archivos ya guardados ni un correo ya enviado. Un adjunto que no se pudo descargar o cuyo tipo no se admite no cuenta como pendiente; queda anotado en la descripción del ticket.

Un adjunto o un correo fallido no cambia el código de respuesta, que sigue siendo `200`. `confirmationEmailSent: false` con un remitente con correo indica que conviene repetir el POST.

Los adjuntos por `url` solo se descargan por HTTPS y desde hosts públicos.

Los tickets existentes y los creados en la app quedan con origen `APP`.

---

## Correo

Cuerpo recomendado:

```json
{
  "externalRef": "n8n-exec-1234",
  "from": { "name": "Ana Ruiz", "email": "ana@cliente.com" },
  "subject": "El sitio no carga",
  "text": "Desde esta mañana el home da error 500.",
  "attachments": [
    {
      "filename": "captura.png",
      "mimeType": "image/png",
      "base64": "<contenido en base64>"
    }
  ]
}
```

También se acepta `from` como `"Ana Ruiz <ana@cliente.com>"`, el formato del nodo Email de n8n (`from.value[0].address`) y adjuntos con `url` en vez de `base64`.

`html` se usa solo si no viene `text`.

---

## WhatsApp

Cuerpo recomendado (el más estable para n8n):

```json
{
  "externalRef": "wamid.HBgM...",
  "from": { "name": "Ana Ruiz", "phone": "573001234567", "email": "ana@cliente.com" },
  "text": "Hola, el sitio no carga",
  "attachments": [
    {
      "filename": "nota.ogg",
      "mimeType": "audio/ogg",
      "base64": "<audio en base64>"
    }
  ]
}
```

El teléfono puede ir sin `+`; se normaliza a E.164 (Colombia por defecto si llega un número local).

También se reconoce:

- **Evolution API**: `data.key.remoteJid`, `data.pushName`, `data.message.conversation` / `audioMessage` / `imageMessage`, y `base64` si n8n lo adjunta. Los JID `@lid` y `@g.us` no se toman como teléfono; si viene `senderPn` o `remoteJidAlt`, se usa ese número.
- **Meta Cloud API**: `entry[].changes[].value.messages[]` y `contacts[]`. El media de Meta llega como `id`, no como archivo: n8n debe descargarlo y mandarlo en `base64` o `url`.

Las notas de voz (`audio`, `ptt`, `audio/ogg`) se transcriben y el texto entra en la descripción bajo «Transcripción de nota de voz».

---

## Respuesta

```json
{
  "ok": true,
  "duplicate": false,
  "ticketId": "cmt…",
  "code": "ACM-42",
  "url": "https://app.geniorama.co/tickets/cmt…",
  "channel": "WHATSAPP",
  "confirmationMessage": "Hola Ana Ruiz, recibimos tu mensaje por WhatsApp. Tu ticket es ACM-42. Puedes seguirlo aquí: https://app.geniorama.co/tickets/cmt…",
  "confirmationEmailSent": true,
  "matchedClientId": "ckx…",
  "isDraft": true
}
```

En WhatsApp, n8n debe enviar `confirmationMessage` de vuelta al cliente. En correo, la plataforma ya manda el ZeptoMail si hay dirección.

`matchedClientId` es `null` cuando no hubo coincidencia: el borrador igual existe y el admin lo vincula desde la ficha. En ese caso `confirmationMessage` lleva el código y no el enlace al portal, porque quien escribió todavía no tiene un usuario que pueda abrir el borrador. Si hay cliente, el enlace lo pueden abrir esa persona y sus compañeros de empresa.

---

## Variables

| Variable | Uso |
|---|---|
| `INTEGRATION_INBOUND_TOKEN` | Bearer de ambos webhooks |
| `INTEGRATION_INBOUND_USER_ID` | Staff al que se atribuye un ticket sin cliente. Vacío = primer administrador activo |
| `OPENAI_API_KEY` | Transcripción de notas de voz |
| `ZEPTOMAIL_TOKEN` / `ZEPTOMAIL_FROM` | Confirmación por correo |
| Cloudflare R2 (`CLOUDFLARE_*`) | Adjuntos |
