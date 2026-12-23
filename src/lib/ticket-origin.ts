import type { TicketOriginChannel } from "@/generated/prisma";

export const TICKET_ORIGIN_CHANNELS = ["APP", "EMAIL", "WHATSAPP"] as const;

export const TICKET_ORIGIN_LABELS: Record<TicketOriginChannel, string> = {
  APP: "App",
  EMAIL: "Correo",
  WHATSAPP: "WhatsApp",
};

export function isTicketOriginChannel(value: string | null | undefined): value is TicketOriginChannel {
  return value === "APP" || value === "EMAIL" || value === "WHATSAPP";
}

/** Valores válidos de `originChannel` en query string (`EMAIL,WHATSAPP`). Los demás se ignoran. */
export function parseTicketOriginChannels(raw: string | null | undefined): TicketOriginChannel[] {
  if (!raw) return [];
  return [...new Set(raw.split(",").map((part) => part.trim()).filter(isTicketOriginChannel))];
}

export function isInboundOrigin(channel: TicketOriginChannel | string | null | undefined): boolean {
  return channel === "EMAIL" || channel === "WHATSAPP";
}

export function ticketOriginLabel(channel: TicketOriginChannel | string | null | undefined): string {
  if (isTicketOriginChannel(channel)) {
    return TICKET_ORIGIN_LABELS[channel];
  }
  return TICKET_ORIGIN_LABELS.APP;
}
