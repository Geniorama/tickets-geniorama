/**
 * Descarga de adjuntos inbound: solo HTTPS público.
 *
 * El webhook acepta URLs que n8n reenvía. Sin este filtro el servidor podría
 * pedir metadatos de la nube, loopback o redes privadas (SSRF), también a
 * través de un redirect.
 */

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
]);

export function isBlockedIp(ip: string): boolean {
  const value = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!value) return true;

  if (value.startsWith("::ffff:")) {
    return isBlockedIp(value.slice(7));
  }

  const version = isIP(value);
  if (version === 4) return isBlockedIpv4(value);
  if (version === 6) return isBlockedIpv6(value);
  return true;
}

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 192 && b === 0 && parts[2] === 2) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && parts[2] === 100) return true;
  if (a === 203 && b === 0 && parts[2] === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpv6(ip: string): boolean {
  if (ip === "::" || ip === "::1") return true;
  if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA
  if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) {
    return true; // link-local
  }
  if (ip.startsWith("ff")) return true; // multicast
  if (ip.startsWith("2001:db8:")) return true;
  return false;
}

function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

export async function assertSafeDownloadUrl(raw: string | URL): Promise<URL> {
  let parsed: URL;
  try {
    parsed = typeof raw === "string" ? new URL(raw) : raw;
  } catch {
    throw new Error("URL de adjunto no válida");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Solo se descargan adjuntos https");
  }
  if (parsed.username || parsed.password) {
    throw new Error("La URL del adjunto no puede incluir credenciales");
  }

  const host = hostnameOf(parsed);
  if (!host || BLOCKED_HOSTS.has(host) || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("La URL del adjunto apunta a un destino interno");
  }

  if (isIP(host)) {
    if (isBlockedIp(host)) throw new Error("La URL del adjunto apunta a un destino interno");
    return parsed;
  }

  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error("No se pudo resolver el host del adjunto");
  }
  if (addresses.length === 0) throw new Error("No se pudo resolver el host del adjunto");
  if (addresses.some((row) => isBlockedIp(row.address))) {
    throw new Error("La URL del adjunto apunta a un destino interno");
  }
  return parsed;
}

export async function readResponseBytes(
  res: Response,
  maxBytes: number,
): Promise<{ buffer: Buffer } | { error: string }> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { error: "El adjunto supera el tamaño máximo" };
  }

  if (!res.body) {
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.byteLength > maxBytes) return { error: "El adjunto supera el tamaño máximo" };
    return { buffer };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { error: "El adjunto supera el tamaño máximo" };
      }
      chunks.push(value);
    }
  } catch {
    return { error: "No se pudo descargar el adjunto" };
  }

  return { buffer: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))) };
}

const MAX_REDIRECTS = 3;

export async function fetchSafeHttps(
  rawUrl: string,
  init: { signal: AbortSignal },
): Promise<Response> {
  let current = await assertSafeDownloadUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(current, { signal: init.signal, redirect: "manual" });
    if (res.status < 300 || res.status >= 400) return res;

    const location = res.headers.get("location");
    await res.body?.cancel().catch(() => undefined);
    if (!location) throw new Error("Redirect de adjunto sin destino");
    current = await assertSafeDownloadUrl(new URL(location, current));
  }

  throw new Error("Demasiados redirects al descargar el adjunto");
}
