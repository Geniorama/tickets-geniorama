import { NextResponse } from "next/server";
import { inboundUnauthorized, verifyInboundAuth } from "@/lib/inbound/auth";
import { createInboundDraftTicket } from "@/lib/inbound/create-ticket";
import { parseEmailPayload } from "@/lib/inbound/payload";

/**
 * Recibe un correo que n8n reenvió desde la bandeja de soporte y lo convierte
 * en un ticket borrador.
 *
 * Auth: `Authorization: Bearer <INTEGRATION_INBOUND_TOKEN>`.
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

  const parsed = parseEmailPayload(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  const result = await createInboundDraftTicket("EMAIL", parsed.data);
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
