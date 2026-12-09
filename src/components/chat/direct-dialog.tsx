"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { openDirectChat } from "@/actions/chat.actions";
import { callAction } from "@/lib/run-action";

const field = {
  border: "1px solid var(--chat-divider)",
  backgroundColor: "var(--chat-canvas)",
  color: "var(--app-body-text)",
};

/** Elegir a alguien del equipo para escribirle en privado. */
export function DirectDialog({ people, onClose }: { people: { id: string; name: string }[]; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [onClose]);

  function open(userId: string) {
    setError(null);
    startTransition(async () => {
      const res = await callAction(() => openDirectChat(userId));
      if (!res.channel) return setError(res.error ?? "No se pudo abrir el chat.");
      onClose();
      router.push(`/chat?c=${encodeURIComponent(res.channel)}`);
    });
  }

  const visible = people.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(0,0,0,0.55)" }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nuevo mensaje directo"
        className="flex max-h-full w-full max-w-md flex-col gap-3 rounded-2xl p-5 shadow-xl"
        style={{ backgroundColor: "var(--app-card-bg)", border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
      >
        <h2 className="m-0 text-base font-bold">Nuevo mensaje directo</h2>
        <p className="text-xs" style={{ color: "var(--app-text-muted)" }}>Solo lo ven ustedes dos.</p>
        <input
          autoFocus
          aria-label="Buscar persona"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && visible.length === 1 && !isPending && open(visible[0].id)}
          placeholder="Buscar persona…"
          className="w-full rounded-lg px-3 py-2 text-base md:text-sm"
          style={field}
        />
        <ul className="max-h-72 min-h-24 overflow-y-auto rounded-lg p-1" style={{ border: "1px solid var(--chat-divider)" }}>
          {visible.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => open(p.id)}
                disabled={isPending}
                className="w-full truncate rounded px-2 py-2 text-left text-sm hover:bg-[var(--app-nav-hover-bg)] disabled:opacity-60"
              >
                {p.name}
              </button>
            </li>
          ))}
          {visible.length === 0 && <li className="p-2 text-sm" style={{ color: "var(--app-text-muted)" }}>Sin resultados</li>}
        </ul>
        {error && <p role="alert" className="text-xs" style={{ color: "#dc2626" }}>{error}</p>}
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm" style={{ border: "1px solid var(--chat-divider)", color: "var(--app-text-muted)" }}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
