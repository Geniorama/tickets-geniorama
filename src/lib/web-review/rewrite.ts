/**
 * Reescritura de lo que el proxy de revisión devuelve.
 *
 * El sitio se sirve bajo `/rv/{llave}/...`, así que cualquier URL del mismo
 * sitio —`/css/a.css`, `https://sitio.com/x`, `img/b.png`— tiene que apuntar
 * de vuelta al proxy o el navegador la pediría a nuestro dominio. Se hace con
 * expresiones regulares y no con un parser a propósito: el HTML real viene
 * roto a menudo y un parser estricto lo «arreglaría» alterando la página.
 *
 * Lo que no se reescribe aquí (URL armadas por JavaScript) lo cubre el script
 * del cliente (`client-script.ts`) en tiempo de ejecución.
 */

import { sameSiteHost } from "@/lib/web-review/safe-url";
import { CLIENT_SCRIPT } from "@/lib/web-review/client-script";

export type RewriteContext = {
  /** `/rv/{llave}` — sin barra final. */
  prefix: string;
  /** La URL del documento que se está reescribiendo (para resolver relativas). */
  docUrl: URL;
};

const SKIP = /^(?:#|data:|javascript:|mailto:|tel:|blob:|about:|sms:)/i;

/** Lleva una URL del mismo sitio al proxy; deja intacta cualquier otra. */
export function mapToProxy(value: string, ctx: RewriteContext): string {
  const raw = value.trim();
  if (!raw || SKIP.test(raw)) return value;
  let resolved: URL;
  try {
    resolved = new URL(raw, ctx.docUrl);
  } catch {
    return value;
  }
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return value;
  if (!sameSiteHost(resolved.hostname, ctx.docUrl.hostname)) return value;
  return `${ctx.prefix}${resolved.pathname}${resolved.search}${resolved.hash}`;
}

export function rewriteCss(css: string, ctx: RewriteContext): string {
  return css
    .replace(/url\(\s*(["']?)([^"')]+?)\1\s*\)/gi, (_m, q: string, u: string) => `url(${q}${mapToProxy(u, ctx)}${q})`)
    .replace(/@import\s+(["'])([^"']+)\1/gi, (_m, q: string, u: string) => `@import ${q}${mapToProxy(u, ctx)}${q}`);
}

function rewriteSrcset(value: string, ctx: RewriteContext): string {
  return value
    .split(",")
    .map((part) => {
      const trimmed = part.trim();
      if (!trimmed) return part;
      const [url, ...descriptor] = trimmed.split(/\s+/);
      return [mapToProxy(url, ctx), ...descriptor].join(" ");
    })
    .join(", ");
}

function configScript(ctx: RewriteContext): string {
  const config = JSON.stringify({ prefix: ctx.prefix, host: ctx.docUrl.hostname }).replace(/</g, "\\u003c");
  return `<script data-rv="1">${CLIENT_SCRIPT.replace("__RV_CONFIG__", () => config)}</script>`;
}

export function rewriteHtml(html: string, ctxIn: RewriteContext): string {
  let ctx = ctxIn;

  // `<base href>` cambia cómo se resuelven las relativas: se respeta al
  // reescribir y se quita, porque tras reescribir todo ya es absoluto.
  const base = /<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>/i.exec(html);
  if (base) {
    try {
      ctx = { ...ctx, docUrl: new URL(base[1] ?? base[2] ?? "", ctx.docUrl) };
    } catch {
      /* base inválida: se ignora */
    }
  }

  let out = html
    .replace(/<base\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, "")
    .replace(/\sintegrity\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")
    .replace(
      /(\s(?:src|href|action|poster|formaction|data-src|data-href|data-lazy-src|data-bg|data-background)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
      (_m, head: string, dq: string | undefined, sq: string | undefined) => {
        const quote = dq !== undefined ? '"' : "'";
        return `${head}${quote}${mapToProxy(dq ?? sq ?? "", ctx)}${quote}`;
      },
    )
    .replace(
      /(\s(?:srcset|data-srcset|imagesrcset)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
      (_m, head: string, dq: string | undefined, sq: string | undefined) => {
        const quote = dq !== undefined ? '"' : "'";
        return `${head}${quote}${rewriteSrcset(dq ?? sq ?? "", ctx)}${quote}`;
      },
    );

  // url(...) en <style> y en atributos style. Se hace sobre todo el documento:
  // en un <script> solo cambia lo que ya era una URL del propio sitio.
  out = rewriteCss(out, ctx);

  const tag = configScript(ctx);
  if (/<head\b[^>]*>/i.test(out)) return out.replace(/<head\b[^>]*>/i, (m) => `${m}${tag}`);
  if (/<html\b[^>]*>/i.test(out)) return out.replace(/<html\b[^>]*>/i, (m) => `${m}${tag}`);
  return tag + out;
}
