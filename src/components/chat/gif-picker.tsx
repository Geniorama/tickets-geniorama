"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";

export type GifResult = { id: string; title: string; preview: string; url: string; width: number; height: number };

type Answer = { configured: boolean; results: GifResult[]; error?: string };

async function fetchGifs(q: string): Promise<Answer> {
  const res = await fetch(`/api/chat/gifs?${new URLSearchParams({ q })}`);
  if (!res.headers.get("content-type")?.includes("application/json")) throw new Error(String(res.status));
  return res.json();
}

/**
 * Botón «GIF» con un panel para buscar y elegir uno. Mientras no se escribe
 * nada se ven los populares. Elegir uno lo envía (lo decide quien lo usa).
 */
export function GifPicker({ onPick, disabled }: { onPick: (gif: GifResult) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Solo vale la última búsqueda: una respuesta lenta no pisa a otra más nueva. */
  const latest = useRef(0);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function search(q: string) {
    const id = ++latest.current;
    setLoading(true);
    setFailed(false);
    fetchGifs(q)
      .then((a) => {
        if (id === latest.current) setAnswer(a);
      })
      .catch(() => {
        if (id === latest.current) setFailed(true);
      })
      .finally(() => {
        if (id === latest.current) setLoading(false);
      });
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !answer) search("");
  }

  return (
    <div
      ref={root}
      className="relative shrink-0"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        data-compact
        onClick={toggle}
        disabled={disabled}
        aria-label="Enviar un GIF"
        aria-expanded={open}
        title="GIF"
        className="flex h-10 w-10 items-center justify-center rounded-lg text-[0.6875rem] font-extrabold tracking-wide disabled:opacity-50"
        style={{ border: `1px solid ${open ? "#fd1384" : "var(--chat-divider)"}`, color: open ? "#fd1384" : "var(--app-body-text)" }}
      >
        GIF
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Elegir un GIF"
          className="absolute bottom-full left-0 z-30 mb-2 flex flex-col rounded-xl p-2 shadow-xl max-md:fixed max-md:inset-x-2 max-md:bottom-24 max-md:mb-0 md:w-[22rem]"
          style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--app-card-bg)", height: "min(22rem, 60dvh)" }}
        >
          <label className="relative mb-2 block">
            <span className="sr-only">Buscar GIFs</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: "var(--app-text-muted)" }} aria-hidden />
            <input
              type="search"
              autoFocus
              placeholder="Buscar GIFs…"
              maxLength={50}
              onChange={(e) => {
                const q = e.target.value;
                clearTimeout(timer.current);
                timer.current = setTimeout(() => search(q.trim()), 350);
              }}
              className="w-full rounded-lg py-2 pl-8 pr-3 text-base md:text-sm"
              style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--chat-canvas)", color: "var(--app-body-text)" }}
            />
          </label>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {loading && !answer && (
              <p className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--app-text-muted)" }} /></p>
            )}
            {failed && <p className="px-1 py-3 text-center text-sm" style={{ color: "#dc2626" }}>No se pudo buscar. Inténtalo de nuevo.</p>}
            {answer && !answer.configured && (
              <p className="px-2 py-4 text-center text-sm" style={{ color: "var(--app-text-muted)" }}>
                Los GIFs todavía no están activados en esta plataforma. Un administrador debe configurar la clave de Giphy.
              </p>
            )}
            {answer?.configured && answer.error && !failed && (
              <p className="px-2 py-4 text-center text-sm" style={{ color: "#dc2626" }}>{answer.error}</p>
            )}
            {answer?.configured && !answer.error && answer.results.length === 0 && !loading && (
              <p className="px-2 py-4 text-center text-sm" style={{ color: "var(--app-text-muted)" }}>No hay GIFs para esa búsqueda.</p>
            )}
            {answer?.configured && answer.results.length > 0 && (
              <ul className="grid grid-cols-2 gap-1.5" style={{ opacity: loading ? 0.5 : 1 }}>
                {answer.results.map((g) => (
                  <li key={g.id}>
                    <button
                      type="button"
                      data-compact
                      onClick={() => {
                        setOpen(false);
                        onPick(g);
                      }}
                      title={g.title}
                      aria-label={`Enviar GIF: ${g.title}`}
                      className="block w-full overflow-hidden rounded-lg"
                      style={{ backgroundColor: "var(--chat-canvas)", aspectRatio: `${g.width} / ${g.height}`, maxHeight: "9rem" }}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- GIF animado de Giphy, fuera de next/image */}
                      <img src={g.preview} alt="" loading="lazy" className="h-full w-full object-cover" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="pt-1.5 text-center text-[0.625rem]" style={{ color: "var(--app-text-muted)" }}>Powered by GIPHY</p>
        </div>
      )}
    </div>
  );
}
