"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Activity, Check, Copy, MessageSquareReply, MessagesSquare, MoreHorizontal, Pencil, SmilePlus, Trash2 } from "lucide-react";
import { deleteChatMessage, editChatMessage, toggleChatReaction } from "@/actions/chat.actions";
import { REACTIONS } from "@/components/ui/comment-reactions";
import { CommentAttachmentsDisplay } from "@/components/ui/comment-attachments-input";
import { CommentBody } from "@/components/ui/comment-body";
import { callAction } from "@/lib/run-action";
import { enterSends } from "@/lib/chat/keyboard";
import { timeLabel } from "@/lib/chat/view";
import { MAX_MESSAGE_LENGTH, type ChatMessage, type ChatReaction } from "@/lib/chat/types";
import { useChat } from "@/providers/chat-provider";

/** Un cambio de estado: una línea discreta, distinta de lo que escribe la gente. */
export function StatusNotice({ message }: { message: ChatMessage }) {
  return (
    <article
      className="mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-xs"
      style={{ border: "1px dashed var(--chat-divider)", color: "var(--app-text-muted)" }}
    >
      <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: "#fd1384" }} aria-hidden />
      <div className="min-w-0 flex-1">
        <CommentBody body={`**${message.authorName}** ${message.body}`} />
      </div>
      <time dateTime={message.createdAt} className="shrink-0">{timeLabel(message.createdAt)}</time>
    </article>
  );
}

/** Las reacciones puestas; mientras se elige, todas las que hay. */
function Reactions({
  reactions,
  userId,
  picking,
  disabled,
  onToggle,
}: {
  reactions: ChatReaction[];
  userId: string;
  picking: boolean;
  disabled: boolean;
  onToggle: (type: ChatReaction["type"]) => void;
}) {
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {REACTIONS.map(({ type, emoji, label }) => {
        const list = reactions.filter((r) => r.type === type);
        if (list.length === 0 && !picking) return null;
        const mine = list.some((r) => r.userId === userId);
        const who = list.map((r) => r.name).join(", ");
        return (
          <button
            key={type}
            type="button"
            data-compact
            disabled={disabled}
            onClick={() => onToggle(type)}
            aria-pressed={mine}
            aria-label={who ? `${label}: ${who}` : label}
            title={who ? `${label}: ${who}` : label}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs disabled:opacity-60 max-md:px-2.5 max-md:py-1.5"
            style={{
              border: `1px solid ${mine ? "#fd1384" : "var(--chat-divider)"}`,
              backgroundColor: mine ? "rgba(253,19,132,0.16)" : "var(--app-card-bg)",
              color: "var(--app-body-text)",
              fontWeight: mine ? 600 : 400,
            }}
          >
            <span className="text-sm" aria-hidden>{emoji}</span>
            {list.length > 0 && <span>{list.length}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Message({
  message,
  own,
  grouped,
  onChange,
  onThread,
  threadOpen,
}: {
  message: ChatMessage;
  own: boolean;
  grouped: boolean;
  onChange: (m: ChatMessage) => void;
  /** Abrir su hilo; dentro de un hilo no se pasa: solo tienen un nivel. */
  onThread?: () => void;
  threadOpen?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [picking, setPicking] = useState(false);
  // Solo en el móvil: las acciones van tras un botón «⋯» para no robarle ancho al mensaje
  const [actionsOpen, setActionsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { userId } = useChat()!;
  const article = useRef<HTMLElement>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pressFrom = useRef<{ x: number; y: number } | null>(null);

  // Con las reacciones abiertas, tocar fuera las cierra
  useEffect(() => {
    if (!picking) return;
    function onPointerDown(e: PointerEvent) {
      if (!article.current?.contains(e.target as Node)) setPicking(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [picking]);
  useEffect(() => () => clearTimeout(pressTimer.current), []);

  /** Mantener pulsado el mensaje (móvil) abre las reacciones, como en WhatsApp o Slack. */
  const longPress = {
    onTouchStart: (e: React.TouchEvent) => {
      const t = e.touches[0];
      pressFrom.current = { x: t.clientX, y: t.clientY };
      clearTimeout(pressTimer.current);
      pressTimer.current = setTimeout(() => {
        navigator.vibrate?.(12);
        setPicking(true);
      }, 450);
    },
    // Si el dedo se mueve es un desplazamiento, no una pulsación larga
    onTouchMove: (e: React.TouchEvent) => {
      const from = pressFrom.current;
      const t = e.touches[0];
      if (from && Math.hypot(t.clientX - from.x, t.clientY - from.y) > 10) clearTimeout(pressTimer.current);
    },
    onTouchEnd: () => clearTimeout(pressTimer.current),
    onTouchCancel: () => clearTimeout(pressTimer.current),
    // El menú del navegador (copiar, compartir…) taparía las reacciones
    onContextMenu: (e: React.MouseEvent) => {
      if (window.matchMedia("(pointer: coarse)").matches) e.preventDefault();
    },
  };

  async function copyText() {
    try {
      await navigator.clipboard.writeText(message.body);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError("No se pudo copiar el texto.");
    }
  }

  function react(type: ChatReaction["type"]) {
    setPicking(false);
    startTransition(async () => {
      const res = await callAction(() => toggleChatReaction(message.id, type));
      if (!res.message) return setError(res.error ?? "No se pudo reaccionar.");
      setError(null);
      onChange(res.message);
    });
  }

  function save() {
    if (draft === null) return;
    startTransition(async () => {
      const res = await callAction(() => editChatMessage(message.id, draft));
      if (!res.message) return setError(res.error ?? "No se pudo guardar.");
      setError(null);
      setDraft(null);
      onChange(res.message);
    });
  }

  function remove() {
    if (!confirm("¿Borrar este mensaje?")) return;
    startTransition(async () => {
      const res = await callAction(() => deleteChatMessage(message.id));
      if (!res.message) return setError(res.error ?? "No se pudo borrar.");
      onChange(res.message);
    });
  }

  const editing = draft !== null;
  const canReply = Boolean(onThread) && !message.deleted;
  const canChange = own && !message.deleted;

  // Lo propio a la derecha, lo de los demás a la izquierda
  return (
    <article ref={article} className={`group flex flex-col ${own ? "items-end" : "items-start"} ${grouped ? "mt-0.5" : "mt-3"}`}>
      {!grouped && (
        <p className="mb-0.5 px-1 text-xs" style={{ color: "var(--app-text-muted)" }}>
          {/* El nombre propio sobra a la vista, pero un lector de pantalla sí lo necesita */}
          <strong className={own ? "sr-only" : "text-sm"} style={{ color: "var(--app-body-text)" }}>{message.authorName}</strong>{" "}
          {!own && message.fromClient && (
            <span className="mr-1 rounded px-1 font-semibold" style={{ backgroundColor: "rgba(245, 158, 11, 0.2)", color: "var(--app-body-text)" }}>Cliente</span>
          )}
          <time dateTime={message.createdAt}>{timeLabel(message.createdAt)}</time>
        </p>
      )}
      <div className={`flex max-w-[92%] items-start gap-1 max-md:flex-wrap md:max-w-[75%] md:gap-1.5 ${own ? "flex-row-reverse" : ""} ${editing ? "w-full" : ""}`}>
        <div
          {...(editing || message.deleted ? {} : longPress)}
          className={`min-w-0 rounded-2xl px-3 py-2 text-sm [&_p:last-child]:mb-0! ${editing ? "flex-1" : "max-md:select-none"}`}
          style={{
            WebkitTouchCallout: "none",
            color: "var(--app-body-text)",
            backgroundColor: own ? "var(--chat-own-bg)" : "var(--app-card-bg)",
            border: `1px solid ${own ? "var(--chat-own-bd)" : "var(--chat-divider)"}`,
          }}
        >
          {message.deleted ? (
            <p className="italic" style={{ color: "var(--app-text-muted)" }}>Mensaje borrado</p>
          ) : draft === null ? (
            <>
              {message.body && <CommentBody body={message.body} />}
              <CommentAttachmentsDisplay attachments={message.attachments} zoom />
              {message.editedAt && <span className="text-[0.6875rem]" style={{ color: "var(--app-text-muted)" }}>(editado)</span>}
            </>
          ) : (
            <div>
              <textarea
                autoFocus
                aria-label="Editar mensaje"
                value={draft}
                maxLength={MAX_MESSAGE_LENGTH}
                rows={3}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setDraft(null);
                  if (enterSends(e)) {
                    e.preventDefault();
                    save();
                  }
                }}
                className="w-full rounded-lg px-3 py-2 text-base md:text-sm"
                style={{ border: "1px solid var(--app-border)", backgroundColor: "var(--app-content-bg)", color: "var(--app-body-text)" }}
              />
              <div className="flex gap-4 text-sm md:gap-3 md:text-xs">
                <button type="button" onClick={save} disabled={isPending} className="font-semibold" style={{ color: "#fd1384" }}>
                  {isPending ? "Guardando…" : "Guardar"}
                </button>
                <button type="button" onClick={() => setDraft(null)} style={{ color: "var(--app-text-muted)" }}>Cancelar</button>
              </div>
            </div>
          )}
          {error && <p role="alert" className="text-xs" style={{ color: "#dc2626" }}>{error}</p>}
        </div>
        {!message.deleted && draft === null && (
          <>
            {/* En el móvil las acciones se despliegan con este botón */}
            <button
              type="button"
              onClick={() => setActionsOpen((v) => !v)}
              aria-label="Acciones del mensaje"
              aria-expanded={actionsOpen}
              title="Acciones"
              className="rounded-full p-2 md:hidden"
              style={{ color: actionsOpen ? "#fd1384" : "var(--app-text-muted)" }}
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
            {/* En el ordenador, al pasar por encima; en el móvil, una fila bajo el mensaje */}
            <div
              className={`shrink-0 gap-1 md:flex md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100 max-md:w-full max-md:gap-2 ${own ? "max-md:justify-end" : "max-md:justify-start"} ${actionsOpen ? "flex" : "hidden"}`}
            >
              <button type="button" onClick={() => setPicking((v) => !v)} aria-label="Reaccionar" aria-expanded={picking} title="Reaccionar" className="rounded p-1 max-md:p-2.5" style={{ color: picking ? "#fd1384" : "var(--app-text-muted)" }}>
                <SmilePlus className="h-3.5 w-3.5 max-md:h-5 max-md:w-5" />
              </button>
              {message.body && (
                <button type="button" onClick={() => void copyText()} aria-label="Copiar texto" title="Copiar texto" className="rounded p-1 max-md:p-2.5" style={{ color: copied ? "#16a34a" : "var(--app-text-muted)" }}>
                  {copied ? <Check className="h-3.5 w-3.5 max-md:h-5 max-md:w-5" /> : <Copy className="h-3.5 w-3.5 max-md:h-5 max-md:w-5" />}
                </button>
              )}
              {canReply && (
                <button type="button" onClick={onThread} aria-label="Responder en un hilo" title="Responder en un hilo" className="rounded p-1 max-md:p-2.5" style={{ color: "var(--app-text-muted)" }}>
                  <MessageSquareReply className="h-3.5 w-3.5 max-md:h-5 max-md:w-5" />
                </button>
              )}
              {canChange && (
                <>
                  <button type="button" onClick={() => { setDraft(message.body); setActionsOpen(false); }} aria-label="Editar" title="Editar" className="rounded p-1 max-md:p-2.5" style={{ color: "var(--app-text-muted)" }}>
                    <Pencil className="h-3.5 w-3.5 max-md:h-5 max-md:w-5" />
                  </button>
                  <button type="button" onClick={remove} disabled={isPending} aria-label="Borrar" title="Borrar" className="rounded p-1 max-md:p-2.5" style={{ color: "var(--app-text-muted)" }}>
                    <Trash2 className="h-3.5 w-3.5 max-md:h-5 max-md:w-5" />
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
      {!message.deleted && (picking || message.reactions.length > 0) && (
        <Reactions reactions={message.reactions} userId={userId} picking={picking} disabled={isPending} onToggle={react} />
      )}
      {onThread && message.replyCount > 0 && (
        <button
          type="button"
          onClick={onThread}
          aria-expanded={threadOpen}
          className="mt-1 flex items-center gap-1.5 rounded px-1 text-xs font-semibold"
          style={{ color: "#fd1384" }}
        >
          <MessagesSquare className="h-3.5 w-3.5" aria-hidden />
          {message.replyCount === 1 ? "1 respuesta" : `${message.replyCount} respuestas`}
          {message.newReplies && !threadOpen && (
            <span className="rounded-full px-1.5 text-[0.6875rem]" style={{ backgroundColor: "#fd1384", color: "#ffffff" }}>
              Nuevas
            </span>
          )}
        </button>
      )}
    </article>
  );
}
