/**
 * Qué facturación puede ver un cliente a través de GENIA.
 *
 * La misma puerta que la pantalla «Mi facturación»: `can(…, "ver")`, con el
 * nivel del perfil y las excepciones explícitas. No vale `canOpenModule`, que a
 * un cliente le abre todo módulo de su rol sin mirar el nivel.
 */

import { can, type Actor } from "@/lib/access/can";

export function canSeeBilling(client: Actor): Promise<boolean> {
  return can(client, "PORTAL_FACTURACION", "ver");
}

/**
 * Lo lee el modelo en `billing.reason`, así que le dice qué contestar: el
 * workflow de n8n no tiene que cambiar. No revela si hay facturas o no.
 */
export const NO_BILLING_ACCESS_REASON =
  "Este cliente no tiene acceso a la facturación. Si pregunta por facturas, pagos o saldos, dile que su usuario no tiene " +
  "acceso a «Mi facturación» y que puede pedírselo al equipo de Geniorama. No digas ni supongas si tiene facturas, deudas o pagos.";

/** Ocupa el lugar de una respuesta anterior que hablaba de facturación. */
export const OMITTED_BILLING_REPLY =
  "[Respuesta anterior omitida: este cliente no tiene acceso a la facturación. Para cualquier otro dato, vuelve a consultarlo.]";

/** Sobre el texto en minúsculas y sin tildes. Los importes cuentan aunque no se diga de qué son. */
const BILLING_TEXT =
  /factur|cobr[oa]|deud|saldo|abon[oa]|\bpag(?:o|os|a|ar|as|ue|ues|ad[oa]s?|aste|aron)\b|estado de cuenta|\bal dia\b|\bdeb(?:e|es|en|emos) (?:nada|\d)|\$\s*\d|\bcop\b|\bpesos\b|\b\d{1,3}(?:[.,]\d{3})+\b/;

const mentionsBilling = (text: string) =>
  BILLING_TEXT.test(text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""));

/**
 * El historial que se le puede dar al modelo. Lo que GENIA dijo cuando el
 * cliente sí tenía acceso (o antes de comprobarlo) no debe volver por aquí. Se
 * peca de prudente: omitir de más solo cuesta contexto, que el modelo recupera
 * con sus herramientas. Lo que escribió el propio cliente se deja.
 *
 * `client` es `null` si no se sabe quién es; entonces tampoco hay acceso.
 */
export async function historyWithoutBilling<T extends { role: string; content: string }>(
  client: Actor | null,
  history: T[],
): Promise<T[]> {
  const suspect = (m: T) => m.role !== "user" && mentionsBilling(m.content);
  if (!history.some(suspect)) return history;
  if (client && (await canSeeBilling(client))) return history;
  return history.map((m) => (suspect(m) ? { ...m, content: OMITTED_BILLING_REPLY } : m));
}
