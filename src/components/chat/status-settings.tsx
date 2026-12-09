"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Bell, BellOff } from "lucide-react";
import { saveChatStatusFeed } from "@/actions/chat.actions";
import { callAction } from "@/lib/run-action";
import { GENERAL_CHANNEL, type ChatStatusFeed } from "@/lib/chat/types";

/** El botón de la campana en la cabecera: qué cambios de estado anuncia este chat. */
export function StatusSettings({
  channel,
  value,
  onChange,
}: {
  channel: string;
  value: ChatStatusFeed;
  onChange: (next: ChatStatusFeed) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const ref = useRef<HTMLDivElement>(null);
  const general = channel === GENERAL_CHANNEL;
  const active = value.taskStatus || value.ticketStatus;

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  function toggle(key: keyof ChatStatusFeed, checked: boolean) {
    const next = { ...value, [key]: checked };
    setError(null);
    startTransition(async () => {
      const res = await callAction(() => saveChatStatusFeed(channel, next));
      if (res.error) return setError(res.error);
      onChange(next);
    });
  }

  const options: { key: keyof ChatStatusFeed; label: string; hint: string }[] = [
    {
      key: "taskStatus",
      label: "Tareas",
      hint: general ? "De todos los proyectos, menos los privados." : "Las de este proyecto.",
    },
    ...(general ? [{ key: "ticketStatus" as const, label: "Tickets", hint: "Todos los tickets." }] : []),
  ];

  const Icon = active ? Bell : BellOff;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Avisos de cambios de estado"
        title="Avisos de cambios de estado"
        className="flex h-10 w-10 items-center justify-center rounded-lg md:h-8 md:w-8"
        style={{ border: "1px solid var(--chat-divider)", color: active ? "#fd1384" : "var(--app-text-muted)" }}
      >
        <Icon className="h-5 w-5 md:h-4 md:w-4" />
      </button>
      {open && (
        <div
          role="group"
          aria-label="Anunciar cambios de estado"
          className="absolute right-0 top-full z-20 mt-2 w-64 rounded-xl p-3 shadow-lg"
          style={{ backgroundColor: "var(--app-card-bg)", border: "1px solid var(--chat-divider)" }}
        >
          <p className="mb-2 text-xs font-bold" style={{ color: "var(--app-body-text)" }}>
            Anunciar en este chat los cambios de estado de:
          </p>
          {options.map((o) => (
            <label key={o.key} className="flex cursor-pointer items-start gap-2 py-1.5 text-sm" style={{ color: "var(--app-body-text)" }}>
              <input
                type="checkbox"
                checked={value[o.key]}
                disabled={isPending}
                onChange={(e) => toggle(o.key, e.target.checked)}
                className="mt-1"
              />
              <span>
                {o.label}
                <span className="block text-xs" style={{ color: "var(--app-text-muted)" }}>{o.hint}</span>
              </span>
            </label>
          ))}
          <p className="mt-1 text-xs" style={{ color: "var(--app-text-muted)" }}>Lo ven todos los que están en el chat.</p>
          {error && <p role="alert" className="mt-1 text-xs" style={{ color: "#dc2626" }}>{error}</p>}
        </div>
      )}
    </div>
  );
}
