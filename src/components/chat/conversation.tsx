"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { Activity, Eye, Loader2, Paperclip, Pencil, SendHorizontal, Trash2, Users } from "lucide-react";
import { deleteChatMessage, editChatMessage, markChatRead, sendChatMessage } from "@/actions/chat.actions";
import { CommentAttachmentsDisplay } from "@/components/ui/comment-attachments-input";
import { CommentBody } from "@/components/ui/comment-body";
import { MentionTextarea } from "@/components/ui/mention-textarea";
import { useChat } from "@/providers/chat-provider";
import { EmojiPicker } from "./emoji-picker";
import { PendingFiles, UploadingNotice } from "./pending-files";
import { StatusSettings } from "./status-settings";
import { callAction, fireAction, notifyActionError } from "@/lib/run-action";
import { chatFileRule, pickChatFiles } from "@/lib/chat/files";
import { uploadChatMessage } from "@/lib/chat/upload";
import { MAX_MESSAGE_LENGTH, type ChatMessage, type ChatPerson, type ChatStatusFeed } from "@/lib/chat/types";
import type { RefSuggestion } from "@/lib/refs";

type Page = {
  messages: ChatMessage[];
  hasMore: boolean;
  people?: ChatPerson[];
  /** Solo llega a quien puede cambiarlo. */
  statusFeed?: ChatStatusFeed | null;
};

async function fetchPage(channel: string, before?: string): Promise<Page> {
  const query = new URLSearchParams({ channel, ...(before ? { before } : {}) });
  const res = await fetch(`/api/chat/messages?${query}`);
  if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) throw new Error(String(res.status));
  return res.json();
}

/** Junta dos listas por id (gana la nueva) y las deja en orden. */
function merge(current: ChatMessage[], incoming: ChatMessage[]) {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });

async function fetchRefs(channel: string, q: string): Promise<RefSuggestion[]> {
  const res = await fetch(`/api/chat/refs?${new URLSearchParams({ channel, q })}`);
  if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) return [];
  return (await res.json()).results;
}

export function Conversation({
  channel,
  title,
  projectHref,
  links,
  action,
  isClient,
  sharedWithClient,
}: {
  channel: string;
  title: string;
  projectHref: string | null;
  /** Al otro chat del mismo proyecto. */
  links: { label: string; href: string }[];
  /** Gestionar quién está, para quien puede. */
  action?: { label: string; run: () => void };
  isClient: boolean;
  /** El equipo está escribiendo donde leen clientes: hay que decirlo. */
  sharedWithClient: boolean;
}) {
  const router = useRouter();
  const chat = useChat()!;
  const { userId, connected, syncVersion, subscribe, setActiveChannel, clearUnread } = chat;
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [statusFeed, setStatusFeed] = useState<ChatStatusFeed | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(0);
  const [isDragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  /** Para avisar por otro lado si una subida falla cuando ya se cambió de chat. */
  const openChannel = useRef<string | null>(channel);
  useEffect(() => {
    openChannel.current = channel;
    return () => {
      openChannel.current = null;
    };
  }, [channel]);
  const [isLoadingOlder, startOlder] = useTransition();

  const clientNames = new Intl.ListFormat("es").format(people.filter((p) => p.isClient).map((p) => p.name));
  const scroller = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  /** Si estaba al final, lo nuevo lo sigue; si estaba leyendo arriba, no se mueve. */
  const atBottom = useRef(true);
  /** Altura antes de añadir mensajes antiguos, para conservar el punto de lectura. */
  const heightBeforeOlder = useRef<number | null>(null);

  // La última página: al abrir y en cada reconexión, por lo que se haya perdido
  useEffect(() => {
    let alive = true;
    fetchPage(channel)
      .then((page) => {
        if (!alive) return;
        setLoadError(false);
        if (page.people) setPeople(page.people);
        setStatusFeed(page.statusFeed ?? null);
        setMessages((current) => {
          const known = new Set(current?.map((m) => m.id));
          // Si no enlaza con lo que había, hubo un hueco largo: se empieza de nuevo
          const gap = page.hasMore && current?.length && !page.messages.some((m) => known.has(m.id));
          if (!current || gap) {
            setHasMore(page.hasMore);
            return page.messages;
          }
          return merge(current, page.messages);
        });
      })
      .catch((err: Error) => {
        if (!alive) return;
        // Me sacaron del canal o lo borraron mientras lo tenía abierto
        if (err.message === "403") return router.replace("/chat");
        setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [channel, syncVersion, attempt, router]);

  const readTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const markRead = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    clearUnread(channel);
    clearTimeout(readTimer.current);
    // Varios mensajes seguidos se marcan de una vez
    readTimer.current = setTimeout(() => void fireAction(() => markChatRead(channel)), 800);
  }, [channel, clearUnread]);

  useEffect(() => {
    setActiveChannel(channel);
    markRead();
    document.addEventListener("visibilitychange", markRead);
    return () => {
      setActiveChannel(null);
      document.removeEventListener("visibilitychange", markRead);
    };
  }, [channel, setActiveChannel, markRead]);

  useEffect(
    () =>
      subscribe((event) => {
        // Cambiaron los canales: se vuelve a pedir, por la gente que hay y por si ya no entro
        if (event.type === "channels") return setAttempt((n) => n + 1);
        if (event.type === "read" || event.message.channel !== channel) return;
        if (event.type === "message") {
          setMessages((current) => (current ? merge(current, [event.message]) : current));
          if (event.message.authorId !== userId) markRead();
        } else {
          setMessages((current) => current?.map((m) => (m.id === event.message.id ? event.message : m)) ?? current);
        }
      }),
    [channel, userId, subscribe, markRead],
  );

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (heightBeforeOlder.current !== null) {
      el.scrollTop += el.scrollHeight - heightBeforeOlder.current;
      heightBeforeOlder.current = null;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  function loadOlder() {
    const oldest = messages?.[0];
    if (!oldest) return;
    startOlder(async () => {
      try {
        const page = await fetchPage(channel, oldest.id);
        heightBeforeOlder.current = scroller.current?.scrollHeight ?? null;
        setHasMore(page.hasMore);
        setMessages((current) => merge(current ?? [], page.messages));
      } catch {
        setSendError("No se pudieron cargar los mensajes anteriores.");
      }
    });
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const field = e.currentTarget.elements.namedItem("body") as HTMLTextAreaElement;
    const body = field.value.trim();
    const sending = files;
    if (!body && sending.length === 0) return;
    // Se vacía al momento para seguir escribiendo; si falla, todo vuelve
    field.value = "";
    setFiles([]);
    setSendError(null);
    setUploading((n) => n + sending.length);
    const res = sending.length
      ? await uploadChatMessage(channel, body, sending)
      : await callAction(() => sendChatMessage(channel, body));
    setUploading((n) => n - sending.length);
    const sent = res.message;
    if (sent) {
      if (openChannel.current !== channel) return;
      atBottom.current = true;
      setMessages((current) => merge(current ?? [], [sent]));
    } else {
      const error = res.error ?? "No se pudo enviar el mensaje.";
      if (openChannel.current !== channel) return notifyActionError(error);
      setSendError(error);
      setFiles((current) => [...sending, ...current]);
      if (!field.value) field.value = body;
    }
  }

  function addFiles(picked: File[]) {
    const next = pickChatFiles(files, picked, isClient);
    setFiles(next.files);
    setSendError(next.errors.length ? next.errors.join("\n") : null);
  }

  const composer = () => form.current?.elements.namedItem("body") as HTMLTextAreaElement | undefined;

  /** Donde estaba el cursor, o en lugar de lo seleccionado. */
  function insertEmoji(emoji: string) {
    const field = composer();
    if (!field) return;
    const { selectionStart: start, selectionEnd: end } = field;
    if (field.value.length - (end - start) + emoji.length > MAX_MESSAGE_LENGTH) return;
    field.setRangeText(emoji, start, end, "end");
  }

  const carriesFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");

  return (
    <section
      aria-label={`Chat ${title}`}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDragging(false);
        addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {isDragging && (
        <div
          className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl text-sm font-semibold"
          style={{ border: "2px dashed #fd1384", backgroundColor: "var(--app-card-bg)", color: "var(--app-body-text)", opacity: 0.92 }}
        >
          Suelta los archivos para adjuntarlos
        </div>
      )}
      <header
        className="relative z-10 flex items-center justify-between gap-3 px-4 py-3.5 shadow-sm"
        style={{ borderBottom: "1px solid var(--chat-divider)", backgroundColor: "var(--app-card-bg)" }}
      >
        <h1 className="m-0 min-w-0 truncate text-base font-bold" style={{ color: "var(--app-body-text)" }}>{title}</h1>
        <div className="flex min-h-8 shrink-0 items-center gap-3 text-xs">
          {!connected && (
            <span role="status" style={{ color: "var(--app-text-muted)" }}>Reconectando…</span>
          )}
          {projectHref && <Link href={projectHref} className="font-semibold" style={{ color: "#fd1384" }}>Ver proyecto</Link>}
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="font-semibold" style={{ color: "#fd1384" }}>{l.label}</Link>
          ))}
          {action && (
            <button
              type="button"
              onClick={action.run}
              className="flex h-8 items-center gap-1.5 rounded-lg px-2.5 font-semibold"
              style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
            >
              <Users className="h-4 w-4" /> {action.label}
            </button>
          )}
          {statusFeed && <StatusSettings channel={channel} value={statusFeed} onChange={setStatusFeed} />}
        </div>
      </header>

      {sharedWithClient && (
        <p
          role="note"
          className="flex items-center gap-2 px-4 py-2 text-xs font-semibold"
          style={{ backgroundColor: "rgba(245, 158, 11, 0.16)", borderBottom: "1px solid rgba(245, 158, 11, 0.45)", color: "var(--app-body-text)" }}
        >
          <Eye className="h-4 w-4 shrink-0" style={{ color: "#d97706" }} aria-hidden />
          <span>
            {clientNames
              ? `Canal con el cliente. Aquí leen también: ${clientNames}.`
              : "Canal con el cliente. Ahora mismo no hay ningún cliente en él."}
          </span>
        </p>
      )}

      <div
        ref={scroller}
        role="log"
        aria-live="polite"
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-3"
        style={{ backgroundColor: "var(--chat-canvas)" }}
      >
        {loadError && (
          <p role="alert" className="text-sm" style={{ color: "#dc2626" }}>
            No se pudo cargar el chat.{" "}
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="underline">Reintentar</button>
          </p>
        )}
        {!messages && !loadError && (
          <p className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--app-text-muted)" }} /></p>
        )}
        {messages?.length === 0 && (
          <p className="py-6 text-center text-sm" style={{ color: "var(--app-text-muted)" }}>Todavía no hay mensajes. Escribe el primero.</p>
        )}
        {hasMore && (
          <p className="pb-2 text-center">
            <button type="button" onClick={loadOlder} disabled={isLoadingOlder} className="text-xs font-semibold" style={{ color: "#fd1384" }}>
              {isLoadingOlder ? "Cargando…" : "Ver mensajes anteriores"}
            </button>
          </p>
        )}
        <ol>
          {messages?.map((m, i) => {
            const prev = messages[i - 1];
            const newDay = !prev || dayLabel(prev.createdAt) !== dayLabel(m.createdAt);
            // Los mensajes seguidos de la misma persona van sin repetir el nombre
            const grouped = !newDay && !m.system && !prev.system && prev.authorId === m.authorId && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
            return (
              <li key={m.id}>
                {newDay && (
                  <p className="my-3 text-center text-xs first-letter:uppercase" style={{ color: "var(--app-text-muted)" }}>{dayLabel(m.createdAt)}</p>
                )}
                {m.system ? (
                  <StatusNotice message={m} />
                ) : (
                  <Message message={m} own={m.authorId === userId} grouped={grouped} onChange={(next) => setMessages((c) => merge(c ?? [], [next]))} />
                )}
              </li>
            );
          })}
        </ol>
      </div>

      <div className="px-3 pb-2 pt-3" style={{ borderTop: "1px solid var(--chat-divider)" }}>
        {sendError && <p role="alert" className="mb-1.5 whitespace-pre-line text-xs" style={{ color: "#dc2626" }}>{sendError}</p>}
        <UploadingNotice count={uploading} />
        <PendingFiles files={files} onRemove={(i) => setFiles((current) => current.filter((_, idx) => idx !== i))} />
        <form
          ref={form}
          onSubmit={submit}
          onPaste={(e) => {
            // Pegar una captura la adjunta; si además hay texto, se pega como siempre
            const pasted = Array.from(e.clipboardData.files);
            if (pasted.length === 0 || e.clipboardData.getData("text/plain")) return;
            e.preventDefault();
            addFiles(pasted);
          }}
          className="relative flex items-end gap-2"
        >
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept={chatFileRule(isClient).accept}
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <button
            type="button"
            data-compact
            onClick={() => fileInput.current?.click()}
            aria-label="Adjuntar archivos"
            title={`Adjuntar archivos: ${chatFileRule(isClient).description}`}
            className="mb-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
            style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <EmojiPicker onPick={insertEmoji} onDismiss={() => composer()?.focus()} />
          <div className="min-w-0 flex-1">
            <MentionTextarea
              users={people.filter((p) => p.id !== userId)}
              rows={2}
              maxLength={MAX_MESSAGE_LENGTH}
              searchRefs={(q) => fetchRefs(channel, q)}
              placeholder={
                sharedWithClient
                  ? "Escribe al cliente… (@ personas, # lo de su proyecto)"
                  : isClient
                    ? "Escribe un mensaje… (@ personas, # tareas y tickets)"
                    : "Escribe un mensaje… (@ personas, # tareas, tickets y proyectos)"
              }
              className="w-full resize-none rounded-lg px-3 py-2 text-sm"
              style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--chat-canvas)", color: "var(--app-body-text)" }}
              onKeyDown={(e) => {
                // Enter envía; Mayús+Enter salta de línea
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  form.current?.requestSubmit();
                }
              }}
            />
          </div>
          <button
            type="submit"
            data-compact
            aria-label="Enviar"
            title="Enviar"
            className="mb-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: "#fd1384", color: "#ffffff" }}
          >
            <SendHorizontal className="h-4 w-4" />
          </button>
        </form>
      </div>
    </section>
  );
}

/** Un cambio de estado: una línea discreta, distinta de lo que escribe la gente. */
function StatusNotice({ message }: { message: ChatMessage }) {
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

function Message({
  message,
  own,
  grouped,
  onChange,
}: {
  message: ChatMessage;
  own: boolean;
  grouped: boolean;
  onChange: (m: ChatMessage) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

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

  // Lo propio a la derecha, lo de los demás a la izquierda
  return (
    <article className={`group flex flex-col ${own ? "items-end" : "items-start"} ${grouped ? "mt-0.5" : "mt-3"}`}>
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
      <div className={`flex max-w-[90%] items-start gap-1.5 md:max-w-[75%] ${own ? "flex-row-reverse" : ""} ${editing ? "w-full" : ""}`}>
        <div
          className={`min-w-0 rounded-2xl px-3 py-2 text-sm [&_p:last-child]:mb-0! ${editing ? "flex-1" : ""}`}
          style={{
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
              <CommentAttachmentsDisplay attachments={message.attachments} />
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
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    save();
                  }
                }}
                className="w-full rounded-lg px-3 py-2 text-sm"
                style={{ border: "1px solid var(--app-border)", backgroundColor: "var(--app-content-bg)", color: "var(--app-body-text)" }}
              />
              <div className="flex gap-3 text-xs">
                <button type="button" onClick={save} disabled={isPending} className="font-semibold" style={{ color: "#fd1384" }}>
                  {isPending ? "Guardando…" : "Guardar"}
                </button>
                <button type="button" onClick={() => setDraft(null)} style={{ color: "var(--app-text-muted)" }}>Cancelar</button>
              </div>
            </div>
          )}
          {error && <p role="alert" className="text-xs" style={{ color: "#dc2626" }}>{error}</p>}
        </div>
        {own && !message.deleted && draft === null && (
          // Visibles siempre en táctil, donde no hay «pasar por encima»
          <div className="flex shrink-0 gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
            <button type="button" onClick={() => setDraft(message.body)} aria-label="Editar" title="Editar" className="rounded p-1" style={{ color: "var(--app-text-muted)" }}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={remove} disabled={isPending} aria-label="Borrar" title="Borrar" className="rounded p-1" style={{ color: "var(--app-text-muted)" }}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
