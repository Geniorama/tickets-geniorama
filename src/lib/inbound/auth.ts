import crypto from "node:crypto";
import { NextResponse } from "next/server";

export function inboundUnauthorized() {
  return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
}

/** Bearer `INTEGRATION_INBOUND_TOKEN`, igual que briefs y hosting. */
export function verifyInboundAuth(req: Request): boolean {
  const expected = process.env.INTEGRATION_INBOUND_TOKEN?.trim();
  if (!expected) return false;

  const provided = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!provided) return false;

  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
