/**
 * Destinos que el proxy de revisión puede pedir.
 *
 * Es el equivalente de `lib/inbound/safe-url` para páginas web: allí solo
 * HTTPS (adjuntos), aquí también HTTP porque los entornos de pruebas suelen
 * no tener certificado. El resto de la defensa es la misma: nada de loopback,
 * redes privadas ni metadatos de la nube, tampoco a través de un redirect.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedIp } from "@/lib/inbound/safe-url";

const BLOCKED_HOSTS = new Set(["localhost", "metadata.google.internal", "metadata.goog", "metadata"]);
const ALLOWED_PORTS = new Set(["", "80", "443", "8080", "8443"]);

export class UnsafeUrlError extends Error {}

/** Valida la forma de la URL sin resolver DNS (para formularios). */
export function parseReviewUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new UnsafeUrlError("La URL no es válida");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UnsafeUrlError("Solo se admiten URL http o https");
  }
  if (url.username || url.password) throw new UnsafeUrlError("La URL no puede incluir credenciales");
  if (!ALLOWED_PORTS.has(url.port)) throw new UnsafeUrlError("Puerto no permitido");

  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !host ||
    BLOCKED_HOSTS.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    (isIP(host) && isBlockedIp(host))
  ) {
    throw new UnsafeUrlError("La URL apunta a un destino interno");
  }
  return url;
}

/** Igual que `parseReviewUrl`, pero además comprueba a dónde resuelve el host. */
export async function assertPublicUrl(raw: string | URL): Promise<URL> {
  const url = parseReviewUrl(typeof raw === "string" ? raw : raw.toString());
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) return url;

  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new UnsafeUrlError("No se pudo resolver el sitio");
  }
  if (addresses.length === 0 || addresses.some((row) => isBlockedIp(row.address))) {
    throw new UnsafeUrlError("La URL apunta a un destino interno");
  }
  return url;
}

/** `www.` y el dominio pelado se tratan como el mismo sitio. */
export function sameSiteHost(a: string, b: string): boolean {
  const strip = (h: string) => h.toLowerCase().replace(/^www\./, "");
  return strip(a) === strip(b);
}
