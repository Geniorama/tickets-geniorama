/**
 * La política de privacidad que el cliente acepta para que se le escriba por
 * WhatsApp (GENIA y avisos). El texto está en `src/app/privacidad/page.tsx`.
 *
 * Mientras `published` sea `false` el texto es un borrador: la página solo la
 * ve un administrador, no sale el banner y no se le pide aceptar a nadie.
 * Publicarla es completar los datos pendientes del texto y ponerlo en `true`.
 *
 * `version` queda guardada con cada aceptación. Si el texto cambia de fondo se
 * sube, y a quien aceptó la anterior se le vuelve a pedir.
 */
export const GENIA_POLICY = {
  path: "/privacidad",
  version: "2026-12-01",
  published: false as boolean,
};

/** El registro de WhatsApp para GENIA, adonde lleva el banner. */
export const GENIA_WHATSAPP_PATH = "/mi-asistente/whatsapp";

/** El número de WhatsApp de GENIA, al que escribe el cliente. En E.164. */
export const GENIA_WHATSAPP_NUMBER = "+573118364663";

/** Abre la conversación con GENIA en WhatsApp (`wa.me` quiere el número sin «+»). */
export const GENIA_WHATSAPP_URL = `https://wa.me/${GENIA_WHATSAPP_NUMBER.slice(1)}`;

/** Solo se les pide a los clientes, y solo con la política ya publicada. */
export function consentRequired(role: string): boolean {
  return GENIA_POLICY.published && role === "CLIENTE";
}

/** ¿Aceptó la versión vigente? */
export function consentAccepted(version: string | null | undefined): boolean {
  return version === GENIA_POLICY.version;
}
