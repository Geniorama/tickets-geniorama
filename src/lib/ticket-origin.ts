import type { TicketOriginChannel } from "@/generated/prisma";

export const TICKET_ORIGIN_CHANNELS = ["APP", "EMAIL", "WHATSAPP"] as const;

export const TICKET_ORIGIN_LABELS: Record<TicketOriginChannel, string> = {
  APP: "App",
  EMAIL: "Correo",
  WHATSAPP: "WhatsApp",
};

export function isInboundOrigin(channel: TicketOriginChannel | string | null | undefined): boolean {
  return channel === "EMAIL" || channel === "WHATSAPP";
}

export function ticketOriginLabel(channel: TicketOriginChannel | string | null | undefined): string {
  if (channel === "EMAIL" || channel === "WHATSAPP" || channel === "APP") {
    return TICKET_ORIGIN_LABELS[channel];
  }
  return TICKET_ORIGIN_LABELS.APP;
}
