/**
 * Normalización de remitentes inbound, sin Prisma: los parsers y los tests
 * pueden importarlo sin abrir la base.
 */

import { normalizePhone } from "@/lib/crm/phone";

export function normalizeEmail(raw: string | null | undefined): string | null {
  const email = raw?.trim().toLowerCase() ?? "";
  if (!email || !email.includes("@")) return null;
  return email;
}

export function normalizeInboundPhone(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const digits = raw.replace(/[^\d+]/g, "");
  if (!digits) return null;
  // WhatsApp manda el indicativo sin «+» (`57300…`). Un número local de 10
  // dígitos se interpreta con el indicativo por defecto de `normalizePhone`.
  const candidate =
    digits.startsWith("+") || digits.startsWith("00") || digits.replace(/^\+/, "").length >= 11
      ? (digits.startsWith("+") ? digits : `+${digits.replace(/^00/, "")}`)
      : digits;
  const r = normalizePhone(candidate);
  return r.ok ? r.e164 : null;
}

const PHONE_JID_DOMAINS = new Set(["s.whatsapp.net", "c.us"]);
const NON_PHONE_JID_DOMAINS = new Set(["lid", "g.us", "broadcast", "newsletter"]);

/**
 * Extrae un teléfono E.164 de un JID de WhatsApp.
 *
 * Evolution API y Baileys usan `@s.whatsapp.net` / `@c.us` para personas.
 * `@lid` es un identificador interno y `@g.us` es un grupo: ninguno es un
 * número marcable, aunque la parte local sea solo dígitos.
 */
export function phoneFromWhatsAppJid(jid: string | null | undefined): string | null {
  const raw = jid?.trim() ?? "";
  if (!raw) return null;

  const at = raw.lastIndexOf("@");
  if (at === -1) return normalizeInboundPhone(raw);

  const user = raw.slice(0, at);
  const domain = raw.slice(at + 1).toLowerCase();
  if (!user || NON_PHONE_JID_DOMAINS.has(domain) || domain.endsWith(".lid")) return null;
  if (domain && !PHONE_JID_DOMAINS.has(domain)) return null;

  // `57300…:12@s.whatsapp.net` incluye el dispositivo detrás de `:`.
  return normalizeInboundPhone(user.split(":")[0] ?? "");
}

/** Primer JID de la lista que sí es un teléfono de persona. */
export function phoneFromWhatsAppJids(candidates: Array<string | null | undefined>): string | null {
  for (const candidate of candidates) {
    const phone = phoneFromWhatsAppJid(candidate);
    if (phone) return phone;
  }
  return null;
}

/**
 * Teléfono de un campo que puede ser E.164 o un JID.
 * Si trae `@`, solo se acepta cuando el dominio es de persona: un `@lid`
 * no debe colarse porque `normalizeInboundPhone` borra el sufijo y deja dígitos.
 */
export function phoneFromWhatsAppField(raw: string | null | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (!value) return null;
  if (value.includes("@")) return phoneFromWhatsAppJid(value);
  return normalizeInboundPhone(value);
}
