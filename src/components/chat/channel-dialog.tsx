"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useTransition } from "react";
import { createChatChannel, deleteChatChannel, saveClientChannel, updateChatChannel } from "@/actions/chat.actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { callAction } from "@/lib/run-action";
import { MAX_CHANNEL_NAME_LENGTH } from "@/lib/chat/types";

type Person = { id: string; name: string; role: string };

const field = {
  border: "1px solid var(--chat-divider)",
  backgroundColor: "var(--chat-canvas)",
  color: "var(--app-body-text)",
};

/**
 * Crear un canal, o cambiar el nombre y los miembros de uno. Con `clientOf` es
 * el canal con el cliente de ese proyecto: solo se eligen clientes y el nombre
 * es el del proyecto. Solo administradores.
 */
export function ChannelDialog({
  channel,
  clientOf,
  onClose,
}: {
  channel: string | null;
  clientOf?: string;
  onClose: () => void;
}) {
  const forClient = Boolean(clientOf);
  const router = useRouter();
  const [staff, setStaff] = useState<Person[] | null>(null);
  const [name, setName] = useState("");
  const [members, setMembers] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [isPending, startTransition] = useTransition();
  const cancelDelete = useCallback(() => setConfirming(false), []);

  useEffect(() => {
    let alive = true;
    const query = clientOf ? `?project=${encodeURIComponent(clientOf)}` : channel ? `?channel=${encodeURIComponent(channel)}` : "";
    fetch(`/api/chat/members${query}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as { staff: Person[]; name: string; memberIds: string[] };
        if (!alive) return;
        setStaff(data.staff);
        setName(data.name);
        setMembers(new Set(data.memberIds));
      })
      .catch(() => alive && setError("No se pudo cargar el equipo."));
    return () => {
      alive = false;
    };
  }, [channel, clientOf]);

  useEffect(() => {
    if (confirming) return;
    const escape = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [confirming, onClose]);

  function toggle(id: string) {
    setMembers((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function save() {
    if (!staff || isPending) return;
    setError(null);
    startTransition(async () => {
      const input = { name, memberIds: [...members] };
      const res = await callAction(() =>
        clientOf
          ? saveClientChannel(clientOf, input.memberIds)
          : channel
            ? updateChatChannel(channel, input)
            : createChatChannel(input),
      );
      if (!res.channel) return setError(res.error ?? "No se pudo guardar el canal.");
      onClose();
      if (!channel) router.push(`/chat?c=${res.channel}`);
    });
  }

  function remove() {
    if (!channel) return;
    startTransition(async () => {
      const res = await callAction(() => deleteChatChannel(channel));
      setConfirming(false);
      if (!res.success) return setError(res.error ?? "No se pudo eliminar el canal.");
      onClose();
      router.replace("/chat");
    });
  }

  const visible = staff?.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));
  const heading = forClient ? (channel ? "Clientes del canal" : "Chat con el cliente") : channel ? "Gestionar canal" : "Nuevo canal";

  return (
    <div
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(0,0,0,0.55)" }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        className="flex max-h-full w-full max-w-md flex-col gap-3 rounded-2xl p-5 shadow-xl"
        style={{ backgroundColor: "var(--app-card-bg)", border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
      >
        <h2 className="m-0 text-base font-bold">{heading}</h2>

        {forClient && (
          <p className="text-xs" style={{ color: "var(--app-text-muted)" }}>
            Es un canal aparte del chat interno del proyecto. Cada cliente ve solo lo que se escriba desde que lo añades.
          </p>
        )}

        {!forClient && <label className="text-xs font-semibold">
          Nombre
          <input
            autoFocus
            value={name}
            maxLength={MAX_CHANNEL_NAME_LENGTH}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
            placeholder="Por ejemplo: Diseño"
            className="mt-1 w-full rounded-lg px-3 py-2 text-base font-normal md:text-sm"
            style={field}
          />
        </label>}

        <fieldset className="flex min-h-0 flex-col gap-2">
          <legend className="mb-1 text-xs font-semibold">{forClient ? "Clientes" : "Miembros"}</legend>
          <input
            aria-label="Buscar persona"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar persona…"
            className="w-full rounded-lg px-3 py-2 text-base md:text-sm"
            style={field}
          />
          <div className="max-h-60 min-h-24 overflow-y-auto rounded-lg p-1" style={{ border: "1px solid var(--chat-divider)" }}>
            {!staff && !error && <p className="p-2 text-sm" style={{ color: "var(--app-text-muted)" }}>Cargando…</p>}
            {visible?.map((p) => {
              const admin = p.role === "ADMINISTRADOR";
              return (
                <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm">
                  <input type="checkbox" checked={admin || members.has(p.id)} disabled={admin} onChange={() => toggle(p.id)} />
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  {admin && <span className="text-xs" style={{ color: "var(--app-text-muted)" }}>Administrador</span>}
                </label>
              );
            })}
            {visible?.length === 0 && (
              <p className="p-2 text-sm" style={{ color: "var(--app-text-muted)" }}>
                {forClient && staff?.length === 0
                  ? "Ningún cliente puede ver este proyecto. Asócialo a su empresa (o, si es privado, añádelo como miembro)."
                  : "Sin resultados"}
              </p>
            )}
          </div>
          <p className="text-xs" style={{ color: "var(--app-text-muted)" }}>
            {forClient ? "Del equipo entran quienes ya entran al chat del proyecto." : "Los administradores entran a todos los canales."}
          </p>
        </fieldset>

        {error && <p role="alert" className="text-xs" style={{ color: "#dc2626" }}>{error}</p>}

        <div className="flex items-center justify-between gap-3">
          {channel ? (
            <button type="button" onClick={() => setConfirming(true)} disabled={isPending} className="text-sm font-semibold" style={{ color: "#dc2626" }}>
              Eliminar canal
            </button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm" style={{ border: "1px solid var(--chat-divider)", color: "var(--app-text-muted)" }}>
              Cancelar
            </button>
            <button
              type="button"
              onClick={save}
              disabled={!staff || (forClient ? !channel && members.size === 0 : !name.trim()) || isPending}
              className="rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
              style={{ backgroundColor: "#fd1384", color: "#ffffff" }}
            >
              {isPending ? "Guardando…" : channel ? "Guardar" : "Crear canal"}
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title="¿Eliminar el canal?"
        message="Se borran el canal y todos sus mensajes, para todo el mundo. No se puede deshacer."
        confirmLabel="Eliminar"
        variant="danger"
        isPending={isPending}
        onConfirm={remove}
        onCancel={cancelDelete}
      />
    </div>
  );
}
