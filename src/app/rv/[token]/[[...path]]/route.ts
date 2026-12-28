/**
 * Proxy de revisión: sirve un sitio ajeno bajo `/rv/{llave}/...`.
 *
 * Por qué existe: para comentar sobre una página hay que poder dibujar encima
 * de ella y leer qué elemento se tocó, y eso un iframe a otro dominio no lo
 * permite (además muchos sitios prohíben ser enmarcados). El proxy descarga la
 * página, quita lo que lo impide, reescribe sus URL para que vuelvan aquí e
 * inyecta el script de la revisión.
 *
 * Seguridad — lo que importa de verdad:
 *   · Es código ajeno corriendo en NUESTRO dominio. Por eso toda respuesta
 *     lleva `Content-Security-Policy: sandbox`, que le da un origen opaco
 *     aunque alguien abra la URL directamente en una pestaña: no puede leer
 *     cookies de sesión ni llamar a nuestras acciones. El iframe de la
 *     revisión añade el mismo `sandbox` por su lado.
 *   · Solo habla con el host de la revisión (y su gemelo con/sin `www`): no es
 *     un proxy abierto. Los CDN de terceros los carga el navegador directo.
 *   · SSRF: destinos privados/loopback/metadatos bloqueados, también en cada
 *     redirect.
 *   · Solo GET/HEAD, sin cookies ni credenciales hacia el sitio: no se puede
 *     enviar nada «de verdad» a producción desde aquí.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyProxyToken } from "@/lib/web-review/token";
import { assertPublicUrl, sameSiteHost, UnsafeUrlError } from "@/lib/web-review/safe-url";
import { rewriteCss, rewriteHtml } from "@/lib/web-review/rewrite";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_HTML_BYTES = 10 * 1024 * 1024;
const MAX_ASSET_BYTES = 100 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 20_000;

const BASE_HEADERS: Record<string, string> = {
  // Origen opaco pase lo que pase: ver el comentario de cabecera.
  "Content-Security-Policy": "sandbox allow-scripts allow-popups allow-modals",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // El iframe aislado tiene origen `null`: sin esto no podría pedir módulos,
  // fuentes ni hacer fetch al propio proxy.
  "Access-Control-Allow-Origin": "*",
  "Cross-Origin-Resource-Policy": "cross-origin",
};

const targetCache = new Map<string, { url: string; exp: number }>();

async function reviewUrl(reviewId: string): Promise<string | null> {
  const hit = targetCache.get(reviewId);
  if (hit && hit.exp > Date.now()) return hit.url;
  const review = await prisma.webReview.findUnique({ where: { id: reviewId }, select: { url: true } });
  if (!review) return null;
  targetCache.set(reviewId, { url: review.url, exp: Date.now() + 60_000 });
  return review.url;
}

function page(status: number, title: string, detail: string): NextResponse {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f9fafb;color:#374151"><div style="max-width:30rem;padding:2rem;text-align:center"><h1 style="font-size:1.1rem;margin:0 0 .5rem">${esc(title)}</h1><p style="margin:0;color:#6b7280">${esc(detail)}</p></div>`;
  return new NextResponse(html, {
    status,
    headers: { ...BASE_HEADERS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function charsetOf(contentType: string, head: string): string {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1];
  if (fromHeader) return fromHeader;
  return /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
}

function decode(buffer: Buffer, contentType: string): string {
  const head = buffer.subarray(0, 2048).toString("latin1");
  try {
    return new TextDecoder(charsetOf(contentType, head)).decode(buffer);
  } catch {
    return buffer.toString("utf-8");
  }
}

async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function capStream(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let total = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > max) controller.error(new Error("Archivo demasiado grande"));
        else controller.enqueue(chunk);
      },
    }),
  );
}

async function handle(req: NextRequest, ctx: { params: Promise<{ token: string }> }): Promise<NextResponse> {
  const { token } = await ctx.params;

  if (req.method === "OPTIONS") {
    return new NextResponse(null, {
      status: 204,
      headers: { ...BASE_HEADERS, "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS", "Access-Control-Allow-Headers": "*" },
    });
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    return page(405, "Acción desactivada", "Durante la revisión solo se puede mirar el sitio: no se envían formularios ni peticiones que modifiquen datos.");
  }

  const verified = verifyProxyToken(token);
  if (!verified) return page(403, "Enlace caducado", "Vuelve a abrir la revisión para continuar.");

  const reviewTarget = await reviewUrl(verified.reviewId);
  if (!reviewTarget) return page(404, "Revisión no encontrada", "Es posible que se haya eliminado.");
  const entry = new URL(reviewTarget);

  const prefix = `/rv/${token}`;
  const pathname = req.nextUrl.pathname;
  // Sin ruta (`/rv/{llave}` a secas) se abre la URL con la que se creó la revisión.
  const bare = pathname === prefix;
  let path = bare ? entry.pathname : pathname.startsWith(prefix) ? pathname.slice(prefix.length) : "/";
  if (!path.startsWith("/")) path = `/${path}`;
  const search = bare && !req.nextUrl.search ? entry.search : req.nextUrl.search;

  // `//otro.com/x` se interpretaría como otro host: nunca sale del sitio.
  let target: URL;
  try {
    target = new URL(path + search, entry.origin);
  } catch {
    return page(400, "Dirección no válida", "No se pudo interpretar la ruta solicitada.");
  }
  if (!sameSiteHost(target.hostname, entry.hostname)) {
    return page(400, "Dirección no permitida", "Solo se puede navegar dentro del sitio en revisión.");
  }

  const headers: Record<string, string> = {
    "user-agent": req.headers.get("user-agent") ?? "Mozilla/5.0",
    accept: req.headers.get("accept") ?? "*/*",
    "accept-language": req.headers.get("accept-language") ?? "es,en;q=0.8",
  };
  const range = req.headers.get("range");
  if (range) headers.range = range;

  let upstream: Response;
  try {
    await assertPublicUrl(target);
    upstream = await fetch(target, {
      method: req.method,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof UnsafeUrlError) return page(400, "Dirección no permitida", err.message);
    const timeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return page(
      504,
      timeout ? "El sitio tardó demasiado" : "No se pudo cargar el sitio",
      timeout ? "El servidor del sitio no respondió a tiempo." : "No hay conexión con el sitio en revisión. Comprueba que la URL sea correcta y esté en línea.",
    );
  }

  // Un redirect nunca se sigue aquí: se devuelve al navegador, que lo pide de
  // nuevo al proxy. Así cada salto pasa por la validación de host y de IP, y
  // la barra de la revisión refleja la página real.
  if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) {
    const location = upstream.headers.get("location");
    await upstream.body?.cancel().catch(() => undefined);
    if (location) {
      let next: URL;
      try {
        next = new URL(location, target);
      } catch {
        return page(502, "Redirección no válida", "El sitio devolvió una redirección que no se puede interpretar.");
      }
      if (!sameSiteHost(next.hostname, entry.hostname)) {
        return page(
          502,
          "El sitio redirige a otro dominio",
          `La página lleva a ${next.hostname}, que queda fuera de esta revisión. Abre esa dirección directamente si necesitas revisarla.`,
        );
      }
      return new NextResponse(null, {
        status: 302,
        headers: { ...BASE_HEADERS, Location: `${prefix}${next.pathname}${next.search}`, "Cache-Control": "no-store" },
      });
    }
  }

  const contentType = upstream.headers.get("content-type") ?? "application/octet-stream";
  const mime = contentType.split(";")[0].trim().toLowerCase();

  if (req.method === "HEAD") {
    return new NextResponse(null, { status: upstream.status, headers: { ...BASE_HEADERS, "Content-Type": contentType } });
  }

  if (mime === "text/html" || mime === "application/xhtml+xml") {
    const buffer = await readCapped(upstream, MAX_HTML_BYTES);
    if (!buffer) return page(413, "Página demasiado grande", "La página supera el tamaño que la revisión puede cargar.");
    const html = rewriteHtml(decode(buffer, contentType), { prefix, docUrl: target });
    return new NextResponse(html, {
      status: upstream.status,
      headers: { ...BASE_HEADERS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  if (mime === "text/css") {
    const buffer = await readCapped(upstream, MAX_HTML_BYTES);
    if (!buffer) return page(413, "Archivo demasiado grande", "La hoja de estilos supera el tamaño permitido.");
    return new NextResponse(rewriteCss(decode(buffer, contentType), { prefix, docUrl: target }), {
      status: upstream.status,
      headers: { ...BASE_HEADERS, "Content-Type": "text/css; charset=utf-8", "Cache-Control": "private, max-age=300" },
    });
  }

  const out: Record<string, string> = { ...BASE_HEADERS, "Content-Type": contentType, "Cache-Control": "private, max-age=300" };
  for (const name of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
    const value = upstream.headers.get(name);
    if (value) out[name] = value;
  }
  return new NextResponse(upstream.body ? capStream(upstream.body, MAX_ASSET_BYTES) : null, {
    status: upstream.status,
    headers: out,
  });
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
