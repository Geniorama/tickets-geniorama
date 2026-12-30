# Hooks y API — integrar Geniorama desde fuera

Los correos y WhatsApp que n8n reenvía para abrir tickets se documentan en
[`docs/n8n/inbound-tickets.md`](./n8n/inbound-tickets.md).

Guía operativa de las dos piezas que sustituyen al agente de WhatsApp
(disponibles desde la v1.66.0).

## Por qué

Hasta la v1.65.0 el bot de WhatsApp vivía dentro de la aplicación: su prompt, su
memoria de conversación, sus permisos y su forma de crear tickets eran código de
este repositorio. Funcionaba, pero cada canal nuevo —Slack, Telegram, un CRM—
significaba construir otro agente aquí dentro, y cambiar cualquier detalle del
bot obligaba a desplegar la plataforma entera.

Ahora la plataforma hace solo dos cosas y las hace bien:

- **Cuenta lo que pasa** por *hooks* salientes (`ticket.created`,
  `task.status_changed`, …).
- **Deja escribir** por una API REST con llaves (`/api/v1`).

Con eso, WhatsApp se rehace fuera —en n8n, en Make, en un servicio propio— y la
plataforma no se entera de que existe.

---

## 1. Hooks (salida)

### Alcances

| Alcance | Dónde se configura | Qué recibe |
|---|---|---|
| **Organización** | Administración → Integraciones del equipo | Todo: tickets, tareas, proyectos y comentarios |
| **Proyecto** | Ficha del proyecto → Hooks | Solo lo de ese proyecto (tareas, comentarios, el proyecto mismo) |

Dos reglas que conviene tener claras:

- **Los tickets no llegan a un hook de proyecto.** Un ticket es soporte: cuelga
  de un plan y de un sitio, no de un proyecto. Por eso su selector de eventos no
  los ofrece.
- **Los proyectos privados no salen al alcance de organización.** Sus eventos
  llegan únicamente a los hooks de ese proyecto. Es el mismo criterio que ya
  aplicaba el canal de equipo en Google Chat.

### Catálogo de eventos

```
ticket.created            ticket.updated         ticket.status_changed
ticket.assigned           ticket.deleted

task.created              task.updated           task.status_changed
task.assigned             task.completed         task.deleted

project.created           project.updated        project.status_changed
project.deleted

comment.created
```

También se puede consultar en vivo: `GET /api/v1/events`.

Notas:

- Los **borradores** no disparan nada. Un ticket o una tarea en borrador es
  privado de su autor; el evento `*.created` sale cuando se publica.
- `task.completed` llega **además** de `task.status_changed`. Está duplicado a
  propósito: es el disparador más pedido y no debería obligar a leer `changes`.
- Las **notas internas** no generan `comment.created`. Si un cliente no las ve
  en el hilo, tampoco deben aparecer en un canal externo.

### El envío

```http
POST <tu-url>
Content-Type: application/json
User-Agent: Geniorama-Hooks/1.0
X-Geniorama-Event: ticket.status_changed
X-Geniorama-Delivery: evt_9f2c…
X-Geniorama-Timestamp: 2026-08-20T15:04:05.000Z
X-Geniorama-Signature: sha256=<hmac-sha256 del cuerpo con el secreto del hook>

{
  "id": "evt_9f2c…",
  "event": "ticket.status_changed",
  "occurredAt": "2026-08-20T15:04:05.000Z",
  "actor": { "id": "ckx…", "name": "Ana Ruiz" },
  "changes": { "status": { "from": "ABIERTO", "to": "CERRADO" } },
  "data": {
    "id": "ckt…",
    "code": "ACM-42",
    "title": "Se cayó el sitio",
    "status": "CERRADO",
    "priority": "ALTA",
    "url": "https://app.geniorama.co/tickets/ckt…",
    "createdBy":  { "id": "…", "name": "…", "email": "…" },
    "assignedTo": { "id": "…", "name": "…", "email": "…" },
    "client":     { "id": "…", "name": "…", "email": "…" }
  }
}
```

- `changes` solo viaja cuando el evento tiene un antes y un después.
- `actor` es quien provocó el cambio; es `null` si lo provocó el propio sistema
  (una tarea recurrente, un vencimiento).
- **Verifica la firma** antes de fiarte del cuerpo. En n8n, un nodo *Crypto* en
  modo HMAC SHA-256 sobre el cuerpo crudo y una comparación contra la cabecera.
- **Usa `X-Geniorama-Delivery`** para descartar duplicados: cada destino recibe
  su propio id, y un reintento repite el mismo.

### Reintentos y diagnóstico

Un `5xx` o un fallo de red se reintenta **una vez**, un segundo después. Un `4xx`
no se reintenta: es una decisión del destino, no un problema pasajero. El tiempo
máximo de espera por intento es de 8 segundos.

Cada intento queda registrado y se puede consultar desde la propia tarjeta del
hook («Últimas entregas»): código, error, duración e intentos. Se conservan
**14 días**.

---

## 2. API (entrada)

Base: `https://<tu-dominio>/api/v1`

### Llaves

Se crean en **Administración → Integraciones del equipo → Llaves de API**. Tres
decisiones al crearlas:

1. **En nombre de quién escribe.** La llave ve y escribe exactamente lo que vería
   esa persona en la plataforma. Para una integración del equipo, una cuenta de
   administrador; para una que solo deba tocar lo de un cliente, la de ese
   cliente. No hay superusuario anónimo.
2. **Permisos** — `read`, `write`, `act_as` y `agent` (este último solo para la
   llave del agente de atención; ver la sección 3).
3. **Vencimiento**, opcional.

El token se muestra **una sola vez**. En la base solo queda su SHA-256; si se
pierde, se revoca y se crea otra.

```http
Authorization: Bearer gnr_a1b2c3d4_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

### `onBehalfOf`

Los `POST` aceptan `onBehalfOf` con el **id o el correo** de un usuario activo:
lo que se cree queda a nombre de esa persona, con su empresa, su plan y su
frontera de datos. Exige el permiso `act_as`.

Es la pieza que hace posible un bot multiusuario: el ticket lo abre el cliente
que escribió, no el robot.

Dos límites, para que suplantar no sirva para ascender: solo pueden hacerlo las
llaves atadas a una cuenta **del equipo** —una llave de cliente con `act_as`
igual recibe un `403`—, y nadie puede escribir en nombre de un administrador.

### Referencia interactiva

El contrato campo por campo está en **Administración → Integraciones del equipo →
Ver la guía → Referencia interactiva**: Swagger UI sobre esta misma instalación,
con *Authorize* para pegar el token y *Try it out* para lanzar llamadas reales
sin salir del panel.

El spec crudo se sirve en `GET /api/v1/openapi.json`, **sin llave** — no contiene
secretos, y pedirlo autenticado obligaría a tener una llave antes de poder leer
cómo se usan las llaves. Es OpenAPI 3.0.3, así que se importa tal cual en Postman
(*Import → Link*), Insomnia o el nodo *HTTP Request* de n8n, y sirve para generar
clientes.

Swagger UI se sirve desde la propia instalación (`public/swagger-ui/`, que se
copia desde `node_modules` en `predev`/`prebuild`), no desde un CDN: la pantalla
funciona en una red cerrada y no le pide nada a terceros.

### Endpoints

| Método | Ruta | Permiso |
|---|---|---|
| `GET` | `/me` | — (solo llave válida) |
| `GET` | `/events` | `read` |
| `GET` | `/projects`, `/projects/:id` | `read` |
| `GET` | `/tickets`, `/tickets/:id` | `read` |
| `POST` | `/tickets` | `write` |
| `PATCH` | `/tickets/:id` | `write` |
| `GET` / `POST` | `/tickets/:id/comments` | `read` / `write` |
| `GET` | `/tasks`, `/tasks/:id` | `read` |
| `POST` | `/tasks` | `write` |
| `PATCH` | `/tasks/:id` | `write` |
| `GET` / `POST` | `/tasks/:id/comments` | `read` / `write` |
| `GET` | `/users?q=` | `read` (solo llaves del equipo) |
| `GET` | `/agent/client?phone=` | `agent` |
| `GET` | `/agent/context?client=` | `agent` |
| `POST` | `/agent/tickets` | `agent` |
| `GET` | `/agent/tickets/:id?client=` | `agent` |
| `POST` | `/agent/tickets/:id/comments` | `agent` |
| `GET` | `/agent/sites/:id/diagnose?client=` | `agent` |

Los listados paginan con `?limit=` (máx. 100) y `?cursor=`, y devuelven
`nextCursor: null` cuando no queda nada más.

Todas las respuestas llevan `ok`:

```json
{ "ok": true,  "ticket": { … } }
{ "ok": false, "error": "La llave no tiene el permiso \"write\"" }
```

### Ejemplos

Comprobar la llave:

```bash
curl https://<tu-dominio>/api/v1/me \
  -H "Authorization: Bearer $GENIORAMA_TOKEN"
```

Abrir un ticket en nombre de un cliente:

```bash
curl -X POST https://<tu-dominio>/api/v1/tickets \
  -H "Authorization: Bearer $GENIORAMA_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "title": "Se cayó la web",
        "description": "El sitio devuelve 502 desde las 9am.",
        "priority": "ALTA",
        "onBehalfOf": "cliente@empresa.com"
      }'
```

Crear una tarea de forma idempotente:

```bash
curl -X POST https://<tu-dominio>/api/v1/tasks \
  -H "Authorization: Bearer $GENIORAMA_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "projectId": "ckp…",
        "title": "Publicar el post de agosto",
        "description": "Sale del calendario de contenidos.",
        "externalRef": "n8n-exec-1234"
      }'
```

`externalRef` es único: si el workflow reintenta, la segunda llamada devuelve la
tarea que ya creó con `duplicate: true` en vez de duplicarla. Mándalo siempre que
tu origen tenga un identificador propio.

### El estado de un ticket nuevo

Sin `status`, un ticket creado por API nace **`POR_ASIGNAR`**, venga de la llave
que venga: lo que entra por una integración todavía no tiene dueño y pasa por la
misma bandeja de triaje que el resto.

Para elegirlo, mándalo en el cuerpo:

```json
{
  "title": "Revisión mensual del hosting",
  "description": "Programada.",
  "status": "EN_PROGRESO"
}
```

Valores: `POR_ASIGNAR`, `ABIERTO`, `EN_PROGRESO`, `EN_REVISION`, `CERRADO`.

Solo las llaves del equipo pueden elegirlo. Si la llave actúa como cliente —por
su propia cuenta o vía `onBehalfOf`— el ticket sale `POR_ASIGNAR` y mandar otro
estado devuelve un `403`, igual que en la interfaz.

Cerrar un ticket:

```bash
curl -X PATCH https://<tu-dominio>/api/v1/tickets/ckt… \
  -H "Authorization: Bearer $GENIORAMA_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{ "status": "CERRADO" }'
```

En `PATCH`, omitir un campo lo deja como estaba; mandarlo en `null` lo borra.

### Lo que la API no hace

- **No crea proyectos ni usuarios.** Son decisiones con empresa, plan y permisos
  detrás; se toman dentro de la plataforma.
- **No escribe notas internas.** La API es un canal externo. La única excepción
  es `POST /agent/tickets/:id/comments` con `internal: true`, que exige el
  permiso `agent` y firma la cuenta del equipo dueña de la llave.
- **Un cliente no puede asignar ni cambiar de estado**, igual que en la interfaz.
  Las llaves atadas a una cuenta de cliente solo abren tickets y comentan.
- **Los clientes necesitan plan activo** para abrir tickets. Sin él, la respuesta
  es un `422` con el motivo.

---

## 3. El agente de atención a clientes (WhatsApp y chat en la plataforma)

El agente que conversa con los clientes vive **fuera**, en n8n, como todo lo
demás desde la v1.66. La plataforma pone los datos y los frenos; n8n pone el
canal, el modelo y el tono. Cambiar cualquiera de los tres no es un despliegue.

Lo que el agente sabe hacer con la API:

- **Informar.** Estado de sus tickets y proyectos, cuándo vence su plan y
  cuántas horas le quedan, sus servicios (dominio, hosting, SSL) y, si tiene
  autorizada *Mi facturación*, sus facturas pendientes con el link de pago.
- **Resolver lo que se puede resolver por chat.** «¿Cuándo vence mi plan?» sale
  de `/agent/context`. «¿Por qué no carga mi sitio?» sale de
  `/agent/sites/:id/diagnose`, que comprueba el sitio en vivo y lo cruza con los
  vencimientos y los tickets abiertos.
- **Escalar.** Si no puede resolverlo, abre un ticket a nombre del cliente
  (`POST /agent/tickets`), con lo que ya se descartó en el chat.
- **Dejar rastro para el equipo.** Comentarios públicos en los tickets del
  cliente y **notas internas** (`internal: true`) que el cliente no ve.

### Quién puede usarlo

Se activa **por plan**: *Administración → Planes → Editar → Agente IA de
atención*. Con un plan vigente que lo incluya, los clientes de esa empresa
pueden usarlo; sin él, `/agent/client` responde `agentEnabled: false` y el resto
de endpoints un `403` con `plan_sin_agente`.

El cliente se reconoce por el número que guardó en **Mis integraciones →
WhatsApp**. Un número sin cuenta da `404`; el bot debe pedirle que lo registre
ahí (o que lo haga el equipo). Si dos cuentas tienen el mismo número se rechaza
con `409` en vez de adivinar, y los administradores reciben un aviso (uno al día
por número) con las dos cuentas para que lo aclaren.

`/agent/client` devuelve un **`clientToken`** y el resto de endpoints solo
acepta eso en `client`: ni id ni correo. Lo firma la plataforma, solo vale con
la llave que lo pidió y vence a las 6 h. Así, aunque el cliente le diga al
modelo «mi correo es otro@…», no hay forma de leer lo de otro. Si vence a mitad
de una conversación la respuesta es `403` con `client_token_invalido`: basta
con volver a llamar a `/agent/client`.

Si falla la base de datos al consultarlo, `/agent/context` responde `503` con
`{ "ok": false, "error": "…" }`. Se puede reintentar; no significa que el cliente
no tenga datos.

### La llave

Una sola llave, atada a una **cuenta del equipo** creada para el agente (p. ej.
«GENIA»: es quien firma sus comentarios), con el permiso `agent`.
No necesita `read`, `write` ni `act_as`: los endpoints `/agent` ya leen y
escriben en nombre del cliente que se atiende, y recortan todo a lo que él vería
en la plataforma. Una llave de cliente no puede tener `agent`.

### El canal

**Zoho CPaaS no sirve para esto**: solo envía plantillas aprobadas y avisa de
entregas, no recibe los mensajes del cliente. El agente necesita la **Meta Cloud
API** (o un proveedor que entregue los mensajes entrantes), con su propio
número o con el mismo número si se migra. Dentro de las 24 h desde el último
mensaje del cliente se le puede responder con texto libre, que es lo que hace
el agente.

### El workflow en n8n

1. **WhatsApp Trigger** (campo `messages`). Descarta los acuses de estado o el
   bot se responderá a sí mismo.
2. **HTTP Request** → `GET /api/v1/agent/client?phone={{from}}`.
   - `404` → «No encuentro tu número en Geniorama. Regístralo en Mis
     integraciones o escríbenos a soporte.»
   - `409` → «Hay un problema con tu número; el equipo ya fue avisado.»
   - `agentEnabled: false` → «El asistente no está incluido en tu plan.»
3. **AI Agent** con memoria por número (Window Buffer Memory, clave = `from`) y
   estas herramientas, todas *HTTP Request Tool* con la credencial de la llave y
   `client` fijado al `clientToken` del paso 2 —nunca lo decide el modelo—:

   | Herramienta | Llamada |
   |---|---|
   | `contexto_cliente` | `GET /agent/context?client=…` |
   | `ver_ticket` | `GET /agent/tickets/{codigo}?client=…` |
   | `diagnosticar_sitio` | `GET /agent/sites/{siteId}/diagnose?client=…` |
   | `abrir_ticket` | `POST /agent/tickets` |
   | `comentar_ticket` | `POST /agent/tickets/{codigo}/comments` |

4. **WhatsApp → Send message** con la respuesta del agente.
5. Opcional: un **hook** de organización suscrito a `ticket.status_changed` y
   `comment.created` que le avise al cliente por WhatsApp cuando el equipo
   mueva su ticket.

### Instrucciones de partida para el agente

```text
Eres GENIA, el asistente de soporte de Geniorama. Preséntate como GENIA. Hablas con {{nombre}}, cliente de
{{empresas}}. Responde en español, breve y claro, como en un chat de WhatsApp.

- Al empezar, llama a contexto_cliente. Responde solo con datos que vengan de tus
  herramientas; si no lo sabes, dilo.
- «¿Cuándo vence mi plan?» → plans[].expiresAt, daysLeft y horas disponibles.
- «Mi sitio no carga» → identifica el sitio en sites[] (pregunta si hay varios),
  llama a diagnosticar_sitio y explica findings en lenguaje sencillo. Si
  looksHealthy es true, sugiere borrar caché, probar otra red o navegador.
- Nunca des accesos, contraseñas o datos técnicos sensibles: si el cliente los
  pide, ofrece abrir un ticket para que el equipo lo atienda.
- Si no puedes resolverlo, ofrece abrir un ticket. Muéstrale el resumen y ábrelo
  solo cuando confirme. Después deja una nota interna (internal: true) con lo
  que se revisó en el chat.
- Si ya hay un ticket abierto sobre lo mismo, no abras otro: comenta en ese.
- No prometas fechas ni cambies estados, prioridades o responsables.
- Facturas: solo si billing.available es true; si es false, di que su usuario no
  tiene autorizado verlas. Si billing.hasHistory es false, responde con
  billing.message: no digas que está al día ni que debe $0. Si hasHistory es true
  y pending está vacío, está al día. Para pagar, comparte payUrl. Nunca inventes
  montos, facturas, fechas ni pagos.
```

### El mismo agente en el chat de la plataforma

Los clientes con el agente en su plan también pueden escribirle desde la
plataforma (menú **GENIA**, `/mi-asistente`), sin WhatsApp. No es
otro agente: la plataforma pone la ventana y guarda la conversación, y cada
mensaje se reenvía a un webhook del **mismo** workflow. Se configura en
*Integraciones del equipo → Agente IA de atención → Chat en la plataforma*:

- **Webhook**: la *Production URL* de un nodo **Webhook** de n8n (`POST`,
  *Respond: Using 'Respond to Webhook' node*).
- **Secreto de firma**: se genera ahí y se muestra una sola vez.
- **Llave del agente**: la misma que usan las herramientas. El token del cliente
  se firma para ella; con otra llave las herramientas dan `client_token_invalido`.

El chat aparece en el menú del cliente solo cuando las tres cosas están puestas
y su plan incluye el agente.

Una pregunta directa de facturación («¿Cuánto debo?», «¿Tengo facturas
pendientes?», «¿Cuál fue mi última factura?», «¿Estoy al día?») de un cliente **sin ninguna factura**, o cuando `billing.available`
es `false`, la contesta la plataforma y no llega al webhook. El resto, incluidas
las de clientes con facturas, sigue yendo al workflow. En WhatsApp responde
siempre el workflow, con `billing.hasHistory` y `billing.message` de
`/agent/context`.

Lo ambiguo («¿Cuál es mi saldo?», que puede ser el de horas) y lo mixto
(«¿Cuánto debo y cómo va mi ticket?») siempre van al workflow. Si este falla, el
cliente ve el error y no «sin historial»: sería contestar otra cosa.

Lo que recibe el webhook:

```json
{
  "channel": "web",
  "conversationId": "5b0c…",
  "message": "¿Cómo van mis tickets?",
  "messageType": "text",
  "history": [{ "role": "user", "content": "…" }, { "role": "assistant", "content": "…" }],
  "client": { "id": "…", "name": "Ana Pérez", "email": "ana@empresa.com", "companies": [{ "id": "…", "name": "ACME" }] },
  "clientToken": "…",
  "clientTokenExpiresAt": "2026-10-16T21:00:00.000Z",
  "sentAt": "2026-10-16T15:00:00.000Z"
}
```

con las cabeceras `X-Geniorama-Timestamp` y `X-Geniorama-Signature:
sha256=<HMAC-SHA256 del cuerpo con el secreto>`, igual que los hooks.

La diferencia con WhatsApp es quién identifica al cliente: aquí ya hay sesión,
así que **no se llama a `/agent/client`**. El `clientToken` llega en el cuerpo
y se usa tal cual en las herramientas. Aunque alguien llamara al webhook por su
cuenta, sin un token firmado por la plataforma no lee los datos de nadie; aun
así, comprueba la firma.

El workflow listo para importar está en `docs/n8n/agente-chat-web.json` (n8n →
*Import from File*). Lo que hace, por si se arma a mano:

1. **Webhook** → **Crypto** (HMAC SHA256 de `{{ JSON.stringify($json.body) }}`
   con el secreto) → **If**: la firma coincide con `x-geniorama-signature` y
   `sentAt` no tiene más de 5 minutos. Si no, responde `401`.
2. El mismo **AI Agent**, con `history` (los últimos 20 mensajes) dentro del
   prompt, sin nodo de memoria (la conversación ya la guarda la plataforma), y
   `client` de las herramientas fijado a `{{ $json.body.clientToken }}`.
3. **Respond to Webhook** con `{ "reply": "<texto>" }`. También se acepta la
   salida directa del AI Agent (`{ "output": … }` o `[{ "output": … }]`) o
   texto plano. Con Claude y herramientas, `output` puede llegar como bloques
   (`[{ "type": "text", "text": "…" }, …]`): la plataforma junta los de texto,
   y el workflow de ejemplo ya los convierte antes de responder.

Las respuestas se muestran con **Markdown** (listas, negritas, enlaces), así que
en esta rama el agente no tiene por qué escribir como en WhatsApp. La plataforma
espera hasta 90 s; si n8n tarda más, falla o responde vacío, el cliente ve un
error y puede reenviar el mensaje, que no queda guardado. Cada cliente puede
mandar hasta 30 mensajes cada 10 minutos. Si el cliente ve «respondió vacío»,
abre la ejecución en n8n y mira la salida del nodo **Responder**: tiene que
traer `reply` con texto.

### GENIA para el equipo: acciones con el servidor MCP

Cuando escribe alguien **del equipo** (Administrador o Colaborador), GENIA no se
limita a consultar: el agente puede *hacer* cosas —crear o actualizar tickets y
tareas, comentar, y con los módulos que la persona tenga, mover oportunidades
del CRM, cobros o servicios— usando el **servidor MCP** de la plataforma
(`/api/mcp`), el mismo que usan Claude o ChatGPT.

Para que lo haga **con los permisos de quien escribe** y no con los de una
cuenta de servicio, el cuerpo que recibe el webhook trae, además de lo anterior:

```json
{
  "audience": "staff",
  "user": { "id": "…", "name": "Luis Gómez", "email": "luis@geniorama.co", "role": "COLABORADOR" },
  "apps": ["TICKETS", "PROYECTOS", "CRM"],
  "mcp": {
    "url": "https://app.geniorama.co/api/mcp",
    "token": "gnra_…",
    "expiresAt": "2026-12-09T16:30:00.000Z",
    "canWrite": true
  }
}
```

- **`mcp.connectUrl`** es `mcp.url` con el pase ya puesto en `?pass=`. Como la URL
  puede quedar en registros, el pase caduca a los 30 minutos y solo vale en
  `/api/mcp`.
- **`mcp.token`** es un pase firmado por la plataforma, ligado a esa persona y a
  la llave del agente. Dura **30 minutos** y llega uno nuevo con cada mensaje.
  Al usarlo se vuelve a comprobar que la llave siga activa y que la persona siga
  activa y sea del equipo: desactivar cualquiera de las dos lo corta al instante.
  Un cliente nunca recibe este pase.
- **`mcp.canWrite`** sale de la llave del agente: solo es `true` si tiene el
  permiso **Escritura**. Es el interruptor para dejar a GENIA en solo consulta
  (quítale «Escritura» a la llave en *Llaves de API*). Aunque el pase diga que
  puede escribir, manda lo que la llave tenga en ese momento.
- **`apps`** son los módulos que la persona tiene. El servidor MCP solo ofrece
  las herramientas de CRM, Facturación, Infraestructura o Administración a quien
  tiene ese módulo; la lista sirve para que el agente no proponga lo que no puede.

**En n8n**, en la rama del equipo (un **If** sobre `{{ $json.body.audience }}`):

1. Añade al **AI Agent** una herramienta **MCP Client Tool** con
   *Endpoint* `{{ $('Webhook').item.json.body.mcp.connectUrl }}`,
   *Server Transport* **HTTP Streamable** y *Authentication* **None**. El pase
   viaja en la propia URL (`/api/mcp?pass=gnra_…`) porque las credenciales de n8n
   no pueden leer datos de otros nodos y el pase cambia con cada mensaje. Si tu
   cliente sí puede cambiar la cabecera por mensaje, `Authorization: Bearer
   {{ mcp.token }}` funciona igual.
2. El agente descubre las herramientas solo (`list_tickets`, `create_task`,
   `add_comment`…). `whoami` le dice quién es la persona.
3. En las instrucciones, pídele que **confirme antes de acciones que no se
   deshacen** (cerrar o anular un ticket, borrar, cambiar importes) y que cuente
   al final qué hizo, con el enlace o el id.

Lo que se hace por esta vía queda a nombre de la persona, con los mismos avisos,
hooks y notas internas de siempre: es el servidor MCP normal, no una puerta
nueva. En el chat de la plataforma, al equipo se le ofrecen sugerencias de
trabajo (pendientes de hoy, tareas vencidas, crear una tarea o un ticket) en
vez de las del cliente.

### Notas de voz

En el chat (página, botón flotante y widget) el micrófono reemplaza al botón de
enviar mientras no hay texto escrito. La nota de voz (hasta 2 minutos) la
**transcribe la plataforma** con OpenAI (`OPENAI_API_KEY`, la misma del
asistente del equipo; modelo `gpt-4o-mini-transcribe`, cambiable con
`OPENAI_TRANSCRIBE_MODEL`) y al workflow le llega como texto, con
`"messageType": "audio"`. El workflow no tiene que hacer nada distinto; el de
ejemplo se lo indica al agente para que confirme lo que no cuadre (un código de
ticket mal entendido, por ejemplo).

El audio no se guarda: se transcribe y se descarta. En la conversación queda la
transcripción, marcada como nota de voz, para que el cliente vea qué se
entendió. Sin `OPENAI_API_KEY` el micrófono no aparece.

En WhatsApp las notas de voz llegan al workflow como un archivo de Meta: se
descargan y se transcriben en n8n (nodo *OpenAI → Transcribe a recording*)
antes del AI Agent.

### El widget: botón flotante en la plataforma y en otros sitios

Dentro de la plataforma, los clientes con el chat disponible tienen un **botón
flotante** abajo a la derecha que abre la misma conversación en un panel.

Para ponerlo en otro sitio (la página web, por ejemplo) basta una línea antes de
`</body>`:

```html
<script src="https://app.geniorama.co/embed/widget.js" defer></script>
```

Opcionales: `data-color="#fd1384"`, `data-position="left"` y
`data-label="¿Necesitas ayuda?"`. El script pone el botón y, al pulsarlo, abre
el chat en un iframe servido por la plataforma (`/embed/asistente`).

- **Siempre con cuenta.** Para conversar hay que entrar con la cuenta de
  Geniorama. El botón «Iniciar sesión» abre una ventana de la plataforma
  (`/embed/conectar`), que pasa por el login normal: la contraseña nunca se
  escribe en el sitio anfitrión. Si ya hay sesión abierta en la plataforma, se
  conecta sin pedirla. Solo pueden usarlo clientes con el agente en su plan;
  al resto se le explica por qué no.
- **El token del widget** (30 días) lo entrega esa ventana al iframe por
  `postMessage`, dirigido solo al dominio de la plataforma. Vive dentro del
  iframe y el sitio anfitrión no puede leerlo. En cada mensaje se vuelve a
  comprobar que la cuenta siga activa y con el asistente en su plan. «Salir»
  lo borra.
- **Solo en sitios autorizados.** Se listan en *Chat en la plataforma → Sitios
  autorizados* (`https://geniorama.co`, `https://www.geniorama.co`…: con y sin
  «www» son dos). En cualquier otro, el iframe muestra «no autorizado».
- La conversación es la misma en los tres sitios: el panel flotante, la página
  *GENIA* y el widget externo.

---

## Seguridad

- El **secreto del hook** se genera solo, es distinto por hook y no se puede
  elegir a mano. Verifica siempre la firma.
- Las **llaves** son credenciales de escritura: guárdalas en el gestor de
  credenciales de tu herramienta, nunca en un nodo con el valor a la vista.
- Revocar una llave surte efecto en la siguiente petición. Revocar deja el
  rastro de uso; eliminar lo borra también.
- Si un hook apunta a una URL que ya no controlas, **desactívalo**: sigue
  mandando datos hasta que alguien lo pare.
