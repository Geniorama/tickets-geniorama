import { NextResponse } from "next/server";
import { inboundUnauthorized, verifyInboundAuth } from "@/lib/inbound/auth";
import { createInboundDraftTicket } from "@/lib/inbound/create-ticket";
import { parseWhatsAppPayload } from "@/lib/inbound/payload";

/**
 * Recibe un WhatsApp (Evolution API, Meta Cloud API o JSON de n8n) y lo
 * convierte en un ticket borrador. Las notas de voz se transcriben y el
 * audio original se guarda en R2.
 *
 * Auth: `Authorization: Bearer <INTEGRATION_INBOUND_TOKEN>`.
 *
 * La respuesta incluye `confirmationMessage` para que n8n se lo reenvíe al
 * cliente por WhatsApp.
 */

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!verifyInboundAuth(req)) return inboundUnauthorized();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = parseWhatsAppPayload(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const result = await createInboundDraftTicket("WHATSAPP", parsed.data);
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: result.status });
  }

  return NextResponse.json({
    ok: true,
    duplicate: result.duplicate,
    ticketId: result.ticketId,
    code: result.code,
    url: result.url,
    channel: result.channel,
    confirmationMessage: result.confirmationMessage,
    confirmationEmailSent: result.confirmationEmailSent,
    matchedClientId: result.matchedClientId,
    isDraft: result.isDraft,
  });
}
