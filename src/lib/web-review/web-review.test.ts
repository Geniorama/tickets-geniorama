import assert from "node:assert/strict";
import test from "node:test";

process.env.AUTH_SECRET = "test-secret-for-review-tokens";

import { signProxyToken, verifyProxyToken } from "./token";
import { mapToProxy, rewriteCss, rewriteHtml } from "./rewrite";
import { CLIENT_SCRIPT } from "./client-script";
import { parseReviewUrl, assertPublicUrl, sameSiteHost, UnsafeUrlError } from "./safe-url";

const ctx = { prefix: "/rv/TOK", docUrl: new URL("https://example.com/blog/post?x=1") };

test("llave del proxy: firma, caducidad y manipulación", () => {
  const t = signProxyToken("rev1", 1_000_000);
  assert.deepEqual(verifyProxyToken(t, 1_000_000), { reviewId: "rev1" });
  assert.equal(verifyProxyToken(t, 1_000_000 + 13 * 3600 * 1000), null, "caducada");
  const [id, exp, sig] = t.split(".");
  assert.equal(verifyProxyToken(`other.${exp}.${sig}`, 1_000_000), null, "otro id");
  assert.equal(verifyProxyToken(`${id}.${Number(exp) + 99999}.${sig}`, 1_000_000), null, "exp alterada");
  assert.equal(verifyProxyToken("basura", 1_000_000), null);
});

test("mapToProxy lleva al proxy solo lo del mismo sitio", () => {
  assert.equal(mapToProxy("/css/a.css", ctx), "/rv/TOK/css/a.css");
  assert.equal(mapToProxy("img/b.png", ctx), "/rv/TOK/blog/img/b.png");
  assert.equal(mapToProxy("../c.js?v=2", ctx), "/rv/TOK/c.js?v=2");
  assert.equal(mapToProxy("https://example.com/x#h", ctx), "/rv/TOK/x#h");
  assert.equal(mapToProxy("//www.example.com/y", ctx), "/rv/TOK/y");
  assert.equal(mapToProxy("https://cdn.other.com/lib.js", ctx), "https://cdn.other.com/lib.js");
  assert.equal(mapToProxy("#top", ctx), "#top");
  assert.equal(mapToProxy("mailto:a@b.co", ctx), "mailto:a@b.co");
  assert.equal(mapToProxy("data:image/png;base64,AAAA", ctx), "data:image/png;base64,AAAA");
  assert.equal(mapToProxy("javascript:void(0)", ctx), "javascript:void(0)");
});

test("rewriteHtml reescribe atributos, srcset y estilos; quita CSP, integrity y base", () => {
  const html = `<!doctype html><html><head><base href="/docs/"><meta http-equiv="Content-Security-Policy" content="default-src 'none'">
<link rel="stylesheet" href="/s.css" integrity="sha384-abc"><style>.a{background:url(/bg.png)}</style></head>
<body><a href='page2'>x</a><img src="/i.jpg" srcset="/i1.jpg 1x, https://cdn.o.com/i2.jpg 2x">
<div style="background:url('/z.png')"></div><script src="https://cdn.o.com/a.js"></script></body></html>`;
  const out = rewriteHtml(html, ctx);
  assert.ok(out.includes('href="/rv/TOK/s.css"'));
  assert.ok(!out.includes("integrity"));
  assert.ok(!/content-security-policy/i.test(out));
  assert.ok(!out.includes("<base"));
  assert.ok(out.includes("url(/rv/TOK/bg.png)"));
  assert.ok(out.includes("href='/rv/TOK/docs/page2'"), "relativa resuelta con <base>");
  assert.ok(out.includes('srcset="/rv/TOK/i1.jpg 1x, https://cdn.o.com/i2.jpg 2x"'));
  assert.ok(out.includes("url('/rv/TOK/z.png')"));
  assert.ok(out.includes('src="https://cdn.o.com/a.js"'), "CDN intacto");
  assert.ok(out.indexOf("data-rv") < out.indexOf("<link"), "el script va primero en <head>");
});

test("rewriteHtml inyecta el script incluso sin <head> y su config es JSON válido", () => {
  const out = rewriteHtml("<p>hola</p>", ctx);
  assert.ok(out.startsWith("<script data-rv"));
  const m = /var cfg = (\{.*?\});/.exec(out);
  assert.deepEqual(JSON.parse(m![1]), { prefix: "/rv/TOK", host: "example.com" });
});

test("rewriteCss y @import", () => {
  const css = `@import "/base.css"; .a{background:url("fonts/f.woff2")} .b{background:url(data:image/gif;base64,R0lG)}`;
  const out = rewriteCss(css, { prefix: "/rv/TOK", docUrl: new URL("https://example.com/assets/main.css") });
  assert.ok(out.includes('@import "/rv/TOK/base.css"'));
  assert.ok(out.includes('url("/rv/TOK/assets/fonts/f.woff2")'));
  assert.ok(out.includes("url(data:image/gif;base64,R0lG)"));
});

test("el script del cliente es JavaScript válido y no usa plantillas", () => {
  assert.doesNotThrow(() => new Function(CLIENT_SCRIPT.replace("__RV_CONFIG__", '{"prefix":"/rv/T","host":"a.com"}')));
});

test("safe-url: bloquea destinos internos, admite http y https", async () => {
  assert.equal(parseReviewUrl("http://pruebas.cliente.com/x").protocol, "http:");
  for (const bad of [
    "ftp://a.com", "http://localhost/", "http://127.0.0.1/", "http://10.0.0.5/", "http://169.254.169.254/latest",
    "http://[::1]/", "https://user:pw@a.com/", "https://a.com:22/", "https://app.internal/", "no es url",
  ]) {
    assert.throws(() => parseReviewUrl(bad), UnsafeUrlError, bad);
  }
  await assert.rejects(assertPublicUrl("http://192.168.1.10/"), UnsafeUrlError);
  assert.ok(sameSiteHost("www.a.com", "A.com"));
  assert.ok(!sameSiteHost("evil-a.com", "a.com"));
});

test("groupThreads: raíces y respuestas por antigüedad, sin respuestas huérfanas", async () => {
  const { groupThreads } = await import("./threads");
  const at = (m: number) => new Date(2026, 0, 1, 0, m);
  const threads = groupThreads([
    { id: "r2", parentId: null, createdAt: at(5) },
    { id: "a2", parentId: "r1", createdAt: at(4) },
    { id: "r1", parentId: null, createdAt: at(1) },
    { id: "a1", parentId: "r1", createdAt: at(2) },
    { id: "huerfana", parentId: "borrada", createdAt: at(3) },
  ]);
  assert.deepEqual(threads.map((t) => t.id), ["r1", "r2"]);
  assert.deepEqual(threads[0].replies.map((r) => r.id), ["a1", "a2"]);
  assert.deepEqual(threads[1].replies, []);
});
