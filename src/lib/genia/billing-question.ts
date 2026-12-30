/**
 * Lo que GENIA contesta de facturación sin pasar por el modelo.
 *
 * Un cliente sin facturas preguntaba «¿Cuánto debo?» y la respuesta dependía de
 * que el modelo, fuera de aquí, interpretara una lista vacía; en la demo acabó
 * en un error técnico. Que no haya historial es un hecho que la plataforma ya
 * conoce, así que en ese caso lo dice ella (ver `askAgent`).
 */

/** Lo que oye el cliente cuando no tiene ninguna factura, ni pendiente ni pagada. */
export const NO_BILLING_HISTORY_MESSAGE =
  "No hay historial de facturación registrado en tu cuenta, así que no tengo facturas ni saldos que mostrarte. " +
  "Si esperabas ver alguna, escríbele al equipo de Geniorama.";

/** No dice si hay facturas o no: eso también es información que no puede ver. */
export const BILLING_NOT_AUTHORIZED_MESSAGE =
  "Tu usuario no tiene autorizado ver la facturación. " +
  "Si la necesitas, pídele al equipo de Geniorama que te habilite «Mi facturación».";

/** Cortesías y muletillas que no cambian lo que se pregunta. */
const FILLER = new RegExp(
  "\\b(?:" +
    [
      "hola", "genia", "buenos dias", "buenas tardes", "buenas noches", "buenas", "por favor", "porfa", "gracias",
      "(?:me )?(?:puedes|podrias|puede|podria) (?:decirme|decir|mostrarme|mostrar|indicarme|confirmarme)",
      "(?:quiero|quisiera|necesito|me gustaria) (?:saber|ver|consultar|conocer)",
      "dime", "muestrame", "actualmente", "ahora mismo", "ahora", "en este momento", "al dia de hoy", "a la fecha", "hoy",
    ].join("|") +
    ")\\b",
  "g",
);

const DOCS = "(?:facturas?|cobros?|pagos?|deudas?|saldos?)";
const OPEN = "(?:pendientes?(?: (?:de|por) (?:pago|pagar))?|vencid[oa]s?|por pagar|sin pagar)";

const QUESTIONS = [
  /^(?:cuanto|cuanto dinero|cuanta plata) (?:(?:les?|te) )?(?:debo|debemos|adeudo|adeudamos)(?: pagar)?(?: a (?:geniorama|ustedes))?(?: en total)?$/,
  /^(?:cuanto|cuanto dinero|cuanta plata) (?:tengo|tenemos) (?:pendiente )?(?:por|que|de|para) pagar$/,
  /^cuanto es (?:mi|la|nuestra) deuda(?: total| pendiente)?$/,
  /^(?:les? )?(?:debo|debemos) (?:algo|dinero|plata|alguna factura)(?: a (?:geniorama|ustedes))?$/,
  new RegExp(`^(?:si )?(?:tengo|tenemos|hay) (?:algun[oa]?s? )?${DOCS} ${OPEN}$`),
  /^(?:si )?(?:tengo|tenemos|hay) (?:algun[oa]?s? )?(?:facturas?|deudas?)$/,
  /^(?:si )?(?:tengo|tenemos|hay) algo (?:pendiente )?(?:por|que|de|para) pagar$/,
  new RegExp(`^(?:que|cuales) facturas (?:tengo|tenemos)(?: ${OPEN})?$`),
  /^(?:cual (?:es|fue) )?(?:mi|nuestra) ultima factura$/,
  // «Al día» con otra cosa («con mis tickets») no es de facturación.
  /^(?:si )?(?:estoy|estamos) al dia(?: (?:con|en) (?:(?:mis|los|las|nuestros|nuestras) )?(?:pagos|facturas))?$/,
  // «Mi saldo» a secas no: también puede ser el de la bolsa de horas.
  /^(?:cual es |cuales son )?(?:el |la |las |los )?(?:mi |mis )?(?:deuda|saldo pendiente|saldo por pagar|estado de cuenta|facturacion|facturas|historial de (?:facturacion|facturas|pagos))$/,
  new RegExp(`^(?:cual es |cuales son )?(?:mi|mis|las|los) (?:facturas?|cobros?|pagos?) ${OPEN}$`),
];

/**
 * ¿El mensaje pregunta por lo que debe o por sus facturas, y nada más?
 *
 * Se compara el mensaje entero y no palabras sueltas: «¿cuánto debo esperar?» o
 * «¿cuánto debo y cómo va mi ticket?» son del modelo. Ante la duda, `false`: el
 * modelo recibe el mismo dato en `billing` de `/agent/context`.
 */
export function isBillingQuestion(message: string): boolean {
  const plain = message
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(FILLER, " ")
    .replace(/\s+/g, " ")
    .trim();
  return QUESTIONS.some((q) => q.test(plain));
}
