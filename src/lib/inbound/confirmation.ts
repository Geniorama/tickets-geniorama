import type { TicketOriginChannel } from "@/generated/prisma";

export function inboundChannelLabel(channel: TicketOriginChannel): string {
  return channel === "WHATSAPP" ? "WhatsApp" : "correo";
}

/**
 * Texto de confirmación. El enlace al portal solo viaja si hay un cliente
 * asociado: sin cuenta, `/tickets/:id` responde 404 y el mensaje no debe
 * prometer un acceso que no existe.
 */
export function inboundConfirmationMessage(opts: {
  name: string;
  code: string;
  url: string | null;
  channel: TicketOriginChannel;
}): string {
  const canal = inboundChannelLabel(opts.channel);
  const intro = `Hola ${opts.name}, recibimos tu mensaje por ${canal}. Tu ticket es ${opts.code}.`;
  if (opts.url) return `${intro} Puedes seguirlo aquí: ${opts.url}`;
  return `${intro} El equipo lo revisará y te contactará.`;
}

export function inboundPortalUrl(appUrl: string, ticketId: string, matchedClientId: string | null): string | null {
  if (!matchedClientId) return null;
  return `${appUrl.replace(/\/$/, "")}/tickets/${ticketId}`;
}
