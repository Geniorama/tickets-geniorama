/**
 * Llave corta del proxy de revisión (`/rv/{llave}/...`).
 *
 * El proxy no tiene sesión —el iframe va aislado y no envía cookies—, así que
 * lo que autoriza una petición es esta llave: la firma el servidor después de
 * comprobar que quien abre la revisión puede verla (o que el enlace público
 * sigue activo). Caduca para que una llave filtrada no sirva para siempre.
 *
 * Formato: `{reviewId}.{expiraEnSegundos}.{firma}`.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

const TTL_SECONDS = 12 * 60 * 60;

function secret(): string {
  const value = process.env.AUTH_SECRET?.trim();
  if (!value) throw new Error("AUTH_SECRET no está definida: no se pueden firmar llaves de revisión");
  return value;
}

function sign(reviewId: string, exp: number): string {
  return createHmac("sha256", secret()).update(`rv:${reviewId}.${exp}`).digest("base64url");
}

export function signProxyToken(reviewId: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + TTL_SECONDS;
  return `${reviewId}.${exp}.${sign(reviewId, exp)}`;
}

export function verifyProxyToken(token: string, now = Date.now()): { reviewId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [reviewId, expRaw, signature] = parts;
  const exp = Number(expRaw);
  if (!reviewId || !Number.isInteger(exp) || exp < Math.floor(now / 1000)) return null;

  let expected: string;
  try {
    expected = sign(reviewId, exp);
  } catch {
    return null;
  }
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { reviewId };
}
