/**
 * Script que el proxy inyecta al principio de cada página revisada.
 *
 * Corre DENTRO del iframe aislado (sin `allow-same-origin`), junto al código
 * del sitio revisado. Hace cuatro cosas:
 *
 *   1. Mantener funcionando el sitio bajo `/rv/{llave}`: parchea fetch, XHR,
 *      atributos src/href y la historia para que las URL armadas por
 *      JavaScript también pasen por el proxy, y suple localStorage/cookies,
 *      que un origen aislado no puede tocar.
 *   2. Bloquear el envío de formularios: revisar un sitio en producción no
 *      debe disparar un formulario de contacto real.
 *   3. En «modo comentar», capturar el clic y calcular el ancla (selector CSS
 *      + posición relativa dentro del elemento) que se guarda con el comentario.
 *   4. Dibujar los pines de los comentarios sobre la página.
 *
 * Habla con la ventana padre solo por `postMessage`. Va como cadena (no como
 * función) para que ningún compilador la reescriba: es ES5 a propósito.
 * `__RV_CONFIG__` lo sustituye `rewrite.ts` por `{prefix, host}`.
 */
export const CLIENT_SCRIPT = String.raw`(function () {
  if (window.__rvLoaded) return;
  window.__rvLoaded = true;
  var cfg = __RV_CONFIG__;
  var PREFIX = cfg.prefix;
  var HOST = String(cfg.host).toLowerCase().replace(/^www\./, "");
  var parentWin = window.parent;
  var ACCENT = "#fd1384";

  function post(msg) {
    msg.rv = 1;
    try { parentWin.postMessage(msg, "*"); } catch (e) {}
  }

  // ── 1. URL del sitio → proxy ────────────────────────────────────────────
  function mapUrl(u) {
    if (typeof u !== "string") return u;
    if (u === PREFIX || u.indexOf(PREFIX + "/") === 0) return u;
    if (u.charAt(0) === "/" && u.charAt(1) !== "/") return PREFIX + u;
    var m = /^(?:https?:)?\/\/([^\/?#:]+)(?::\d+)?(.*)$/i.exec(u);
    if (m && m[1].toLowerCase().replace(/^www\./, "") === HOST) {
      var rest = m[2] || "/";
      if (rest.charAt(0) !== "/") rest = "/" + rest;
      return PREFIX + rest;
    }
    return u;
  }

  function upstreamPath() {
    var p = location.pathname;
    if (p.indexOf(PREFIX) === 0) p = p.slice(PREFIX.length);
    return (p || "/") + location.search;
  }

  try {
    var origFetch = window.fetch;
    if (origFetch) {
      window.fetch = function (input, init) {
        try {
          if (typeof input === "string") input = mapUrl(input);
          else if (typeof URL !== "undefined" && input instanceof URL) input = mapUrl(input.toString());
          else if (typeof Request !== "undefined" && input instanceof Request) {
            var mapped = mapUrl(input.url);
            if (mapped !== input.url) input = new Request(mapped, input);
          }
        } catch (e) {}
        return origFetch.call(this, input, init);
      };
    }
  } catch (e) {}

  try {
    var origOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      var args = Array.prototype.slice.call(arguments);
      if (typeof url === "string") args[1] = mapUrl(url);
      else if (url && typeof url.toString === "function") args[1] = mapUrl(String(url));
      return origOpen.apply(this, args);
    };
  } catch (e) {}

  try {
    var origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name, value) {
      var n = String(name).toLowerCase();
      if ((n === "src" || n === "href" || n === "action" || n === "poster") && typeof value === "string") {
        value = mapUrl(value);
      }
      return origSetAttr.call(this, name, value);
    };
  } catch (e) {}

  function patchProp(ctor, prop) {
    try {
      var proto = window[ctor] && window[ctor].prototype;
      var d = proto && Object.getOwnPropertyDescriptor(proto, prop);
      if (!d || !d.set || !d.configurable) return;
      Object.defineProperty(proto, prop, {
        configurable: true,
        enumerable: d.enumerable,
        get: d.get,
        set: function (v) { d.set.call(this, mapUrl(String(v))); }
      });
    } catch (e) {}
  }
  patchProp("HTMLImageElement", "src");
  patchProp("HTMLScriptElement", "src");
  patchProp("HTMLLinkElement", "href");
  patchProp("HTMLAnchorElement", "href");
  patchProp("HTMLIFrameElement", "src");
  patchProp("HTMLSourceElement", "src");
  patchProp("HTMLMediaElement", "src");
  patchProp("HTMLFormElement", "action");

  // Un origen aislado no puede usar almacenamiento ni cookies: el código del
  // sitio suele asumir que sí y se rompe. Se sustituyen por memoria.
  function memoryStorage() {
    var data = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function (k, v) { data[k] = String(v); },
      removeItem: function (k) { delete data[k]; },
      clear: function () { data = {}; },
      key: function (i) { return Object.keys(data)[i] || null; },
      get length() { return Object.keys(data).length; }
    };
  }
  ["localStorage", "sessionStorage"].forEach(function (name) {
    try { window[name]; } catch (e) {
      try { Object.defineProperty(window, name, { value: memoryStorage(), configurable: true }); } catch (e2) {}
    }
  });
  try { document.cookie; } catch (e) {
    try { Object.defineProperty(document, "cookie", { get: function () { return ""; }, set: function () {}, configurable: true }); } catch (e2) {}
  }

  function notifyNav() {
    post({ type: "rv:ready", path: upstreamPath(), title: document.title || "" });
  }
  ["pushState", "replaceState"].forEach(function (fn) {
    try {
      var orig = history[fn];
      history[fn] = function (state, title, url) {
        if (typeof url === "string") url = mapUrl(url);
        var r = orig.call(this, state, title, url);
        setTimeout(notifyNav, 0);
        return r;
      };
    } catch (e) {}
  });
  window.addEventListener("popstate", function () { setTimeout(notifyNav, 0); });

  // ── 2. Formularios y enlaces externos ───────────────────────────────────
  document.addEventListener("submit", function (e) {
    e.preventDefault();
    e.stopPropagation();
    post({ type: "rv:blocked", what: "form" });
  }, true);

  document.addEventListener("click", function (e) {
    if (mode !== "browse" || e.defaultPrevented) return;
    var a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a) return;
    var href = a.getAttribute("href") || "";
    if (/^(mailto:|tel:|javascript:|#)/i.test(href)) return;
    var abs;
    try { abs = new URL(href, location.href); } catch (err) { return; }
    // Todo lo que quede fuera del proxy abriría un sitio ajeno dentro del
    // iframe (casi siempre bloqueado): mejor en una pestaña aparte.
    if (abs.origin !== location.origin) {
      e.preventDefault();
      try { window.open(abs.href, "_blank", "noopener"); } catch (err) {}
    } else if (a.target === "_top" || a.target === "_parent") {
      e.preventDefault();
      location.href = abs.href;
    }
  }, false);

  // ── 3. Modo comentar ───────────────────────────────────────────────────
  var mode = "browse";
  var root = null;
  var hover = null;
  var pins = [];
  var activeId = null;
  var pinEls = {};

  function ensureRoot() {
    if (root && root.parentNode) return root;
    root = document.createElement("div");
    root.setAttribute("data-rv-root", "1");
    root.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    (document.documentElement || document.body).appendChild(root);
    hover = document.createElement("div");
    hover.style.cssText = "position:fixed;display:none;pointer-events:none;box-sizing:border-box;border:2px solid " + ACCENT + ";background:rgba(253,19,132,.08);border-radius:3px;z-index:2147483646;";
    root.appendChild(hover);
    return root;
  }

  function isOurs(el) { return !!(el && el.closest && el.closest("[data-rv-root]")); }

  function cssPath(el) {
    if (el === document.documentElement) return "html";
    var parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      var id = el.id;
      if (id && /^[A-Za-z][\w-]*$/.test(id) && document.querySelectorAll("#" + id).length === 1) {
        parts.unshift("#" + id);
        break;
      }
      var tag = el.tagName.toLowerCase();
      if (tag === "body") { parts.unshift("body"); break; }
      var idx = 1, sib = el;
      while ((sib = sib.previousElementSibling)) { if (sib.tagName === el.tagName) idx++; }
      parts.unshift(tag + ":nth-of-type(" + idx + ")");
      el = el.parentElement;
    }
    return parts.join(" > ");
  }

  function setMode(next) {
    mode = next === "comment" ? "comment" : "browse";
    ensureRoot();
    if (mode !== "comment") hover.style.display = "none";
    document.documentElement.style.cursor = mode === "comment" ? "crosshair" : "";
  }

  document.addEventListener("mousemove", function (e) {
    if (mode !== "comment" || !hover) return;
    var el = e.target;
    if (!el || el.nodeType !== 1 || isOurs(el)) { hover.style.display = "none"; return; }
    var r = el.getBoundingClientRect();
    hover.style.display = "block";
    hover.style.left = r.left + "px";
    hover.style.top = r.top + "px";
    hover.style.width = r.width + "px";
    hover.style.height = r.height + "px";
  }, true);

  ["mousedown", "mouseup", "pointerdown", "pointerup", "touchstart", "touchend"].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (mode !== "comment" || isOurs(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);
  });

  document.addEventListener("click", function (e) {
    if (mode !== "comment" || isOurs(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    var el = e.target;
    if (!el || el.nodeType !== 1) return;
    var rect = el.getBoundingClientRect();
    var de = document.documentElement;
    post({
      type: "rv:pick",
      selector: cssPath(el).slice(0, 800),
      offsetX: rect.width ? Math.round(((e.clientX - rect.left) / rect.width) * 10000) / 100 : 50,
      offsetY: rect.height ? Math.round(((e.clientY - rect.top) / rect.height) * 10000) / 100 : 50,
      docX: de.scrollWidth ? Math.round((e.pageX / de.scrollWidth) * 10000) / 100 : 0,
      docY: Math.round(e.pageY),
      viewportWidth: window.innerWidth,
      clientX: e.clientX,
      clientY: e.clientY
    });
  }, true);

  // ── 4. Pines ──────────────────────────────────────────────────────────
  function pinPosition(p) {
    var el = null;
    if (p.selector) { try { el = document.querySelector(p.selector); } catch (e) {} }
    if (el) {
      var r = el.getBoundingClientRect();
      if (r.width || r.height) {
        return {
          x: r.left + window.pageXOffset + (p.offsetX == null ? 0.5 : p.offsetX / 100) * r.width,
          y: r.top + window.pageYOffset + (p.offsetY == null ? 0.5 : p.offsetY / 100) * r.height,
          lost: false
        };
      }
    }
    if (p.docX != null && p.docY != null) {
      return { x: (p.docX / 100) * document.documentElement.scrollWidth, y: p.docY, lost: true };
    }
    return null;
  }

  function renderPins() {
    ensureRoot();
    var seen = {};
    pins.forEach(function (p) {
      var pos = pinPosition(p);
      var el = pinEls[p.id];
      if (!pos) { if (el) el.style.display = "none"; return; }
      seen[p.id] = true;
      if (!el) {
        el = document.createElement("button");
        el.type = "button";
        el.setAttribute("data-rv-pin", p.id);
        el.addEventListener("click", function (ev) {
          ev.preventDefault();
          ev.stopPropagation();
          post({ type: "rv:pin-click", id: p.id });
        });
        root.appendChild(el);
        pinEls[p.id] = el;
      }
      var resolved = p.status === "RESOLVED";
      var active = p.id === activeId;
      el.textContent = resolved ? "✓" : String(p.n);
      el.title = pos.lost ? "El elemento ya no está: posición aproximada" : "";
      el.style.cssText =
        "position:absolute;display:flex;align-items:center;justify-content:center;pointer-events:auto;cursor:pointer;" +
        "width:28px;height:28px;margin:-28px 0 0 -14px;padding:0;border:2px solid #fff;border-radius:50% 50% 50% 0;" +
        "transform:rotate(-45deg);font:700 12px/1 system-ui,sans-serif;color:#fff;" +
        "box-shadow:0 2px 6px rgba(0,0,0,.35);" +
        "background:" + (resolved ? "#6b7280" : ACCENT) + ";" +
        "opacity:" + (pos.lost ? ".6" : "1") + ";" +
        "left:" + Math.round(pos.x) + "px;top:" + Math.round(pos.y) + "px;" +
        (active ? "outline:3px solid rgba(253,19,132,.35);z-index:2;" : "");
      el.innerHTML = "";
      var label = document.createElement("span");
      label.textContent = resolved ? "✓" : String(p.n);
      label.style.cssText = "transform:rotate(45deg);display:block;";
      el.appendChild(label);
    });
    Object.keys(pinEls).forEach(function (id) {
      if (!seen[id] && pinEls[id]) {
        if (!pins.some(function (p) { return p.id === id; })) {
          if (pinEls[id].parentNode) pinEls[id].parentNode.removeChild(pinEls[id]);
          delete pinEls[id];
        }
      }
    });
  }

  var raf = 0;
  function scheduleRender() {
    if (raf) return;
    raf = requestAnimationFrame(function () { raf = 0; renderPins(); });
  }
  window.addEventListener("resize", scheduleRender);
  window.addEventListener("load", scheduleRender);
  setInterval(scheduleRender, 1500);

  window.addEventListener("message", function (e) {
    if (e.source !== parentWin) return;
    var d = e.data;
    if (!d || d.rv !== 1) return;
    if (d.type === "rv:mode") setMode(d.mode);
    else if (d.type === "rv:pins") { pins = Array.isArray(d.pins) ? d.pins : []; renderPins(); }
    else if (d.type === "rv:focus") {
      activeId = d.id;
      renderPins();
      var p = pins.filter(function (x) { return x.id === d.id; })[0];
      var pos = p && pinPosition(p);
      if (pos) window.scrollTo({ top: Math.max(0, pos.y - window.innerHeight / 3), behavior: "smooth" });
    }
  });

  function ready() { ensureRoot(); notifyNav(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
  else ready();
})();`;
