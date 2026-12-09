"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EyeOff, Loader2, X } from "lucide-react";
import { markThreadRead } from "@/actions/chat.actions";
import { useChat } from "@/providers/chat-provider";
import { ChatPane } from "./chat-pane";
import { Message } from "./message";
import { fireAction } from "@/lib/run-action";
import { isGrouped, mergeMessages } from "@/lib/chat/view";
import type { ChatMessage, ChatPerson } from "@/lib/chat/types";

type Thread = { root: ChatMessage; replies: ChatMessage[]; hiddenFrom: string[] };

/** Un hilo, junto a su conversación: el mensaje que lo abre y las respuestas. */
export function ThreadPanel({
  channel,
  rootId,
  people,
  isClient,
  onClose,
}: {
  channel: string;
  rootId: string;
  people: ChatPerson[];
  isClient: boolean;
  onClose: () => void;
}) {
  const { userId, syncVersion, subscribe, setActiveThread } = useChat()!;
  useEffect(() => {
    setActiveThread(rootId);
    return () => setActiveThread(null);
  }, [rootId, setActiveThread]);
  const [thread, setThread] = useState<Thread | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  useEffect(() => {
    let alive = true;
    fetch(`/api/chat/messages?${new URLSearchParams({ channel, thread: rootId })}`)
      .then(async (res) => {
        if (!alive) return;
        if (res.status === 404 || res.status === 403) return setLoadError("Ese hilo no está disponible.");
        if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) throw new Error(String(res.status));
        const data = (await res.json()) as Thread;
        if (!alive) return;
        setLoadError(null);
        setThread(data);
      })
      .catch(() => alive && setLoadError("No se pudo cargar el hilo."));
    return () => {
      alive = false;
    };
  }, [channel, rootId, syncVersion, attempt]);

  const readTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const markRead = useCallback(() => {
    if (document.visibilityState !== "visible") return;
    clearTimeout(readTimer.current);
    readTimer.current = setTimeout(() => void fireAction(() => markThreadRead(channel, rootId)), 800);
  }, [channel, rootId]);

  useEffect(() => {
    markRead();
    document.addEventListener("visibilitychange", markRead);
    return () => document.removeEventListener("visibilitychange", markRead);
  }, [markRead]);

  const add = useCallback(
    (message: ChatMessage) =>
      setThread((t) =>
        !t ? t : message.id === rootId ? { ...t, root: message } : { ...t, replies: mergeMessages(t.replies, [message]) },
      ),
    [rootId],
  );

  useEffect(
    () =>
      subscribe((event) => {
        if (event.type === "channels") return setAttempt((n) => n + 1);
        if (event.type === "read" || event.type === "thread-read") return;
        const { message } = event;
        if (message.id !== rootId && message.parentId !== rootId) return;
        add(message);
        if (event.type === "message" && message.authorId !== userId) markRead();
      }),
    [rootId, userId, subscribe, add, markRead],
  );

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [thread]);

  const count = thread?.replies.filter((m) => !m.deleted).length ?? 0;
  const message = (m: ChatMessage, grouped: boolean) => (
    <Message message={m} own={m.authorId === userId} grouped={grouped} onChange={add} />
  );

  return (
    <ChatPane
      label="Hilo"
      className="flex border-[var(--chat-divider)] xl:w-96 xl:flex-none xl:border-l"
      channel={channel}
      parentId={rootId}
      people={people}
      isClient={isClient}
      placeholder="Responde en el hilo…"
      onSent={(sent) => {
        atBottom.current = true;
        add(sent);
      }}
    >
      <header
        className="flex items-center justify-between gap-3 px-3 py-2.5 shadow-sm md:px-4 md:py-3.5"
        style={{ borderBottom: "1px solid var(--chat-divider)", backgroundColor: "var(--app-card-bg)" }}
      >
        <h2 className="m-0 text-base font-bold" style={{ color: "var(--app-body-text)" }}>Hilo</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar el hilo"
          title="Cerrar el hilo"
          className="flex h-10 w-10 items-center justify-center rounded-lg md:h-8 md:w-8"
          style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
        >
          <X className="h-5 w-5 md:h-4 md:w-4" />
        </button>
      </header>

      {thread && thread.hiddenFrom.length > 0 && (
        <p
          role="note"
          className="flex items-center gap-2 px-4 py-2 text-xs"
          style={{ borderBottom: "1px solid var(--chat-divider)", color: "var(--app-text-muted)" }}
        >
          <EyeOff className="h-4 w-4 shrink-0" aria-hidden />
          <span>
            Este hilo no lo ve {new Intl.ListFormat("es").format(thread.hiddenFrom)}: empezó antes de que entrara al canal.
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
        className="min-h-0 flex-1 overscroll-contain overflow-y-auto px-3 py-1"
        style={{ backgroundColor: "var(--chat-canvas)" }}
      >
        {loadError && (
          <p role="alert" className="py-3 text-sm" style={{ color: "#dc2626" }}>
            {loadError}{" "}
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="underline">Reintentar</button>
          </p>
        )}
        {!thread && !loadError && (
          <p className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--app-text-muted)" }} /></p>
        )}
        {thread && (
          <>
            {message(thread.root, false)}
            <p
              className="my-3 pb-1 text-xs"
              style={{ borderBottom: "1px solid var(--chat-divider)", color: "var(--app-text-muted)" }}
            >
              {count === 0 ? "Sin respuestas todavía" : count === 1 ? "1 respuesta" : `${count} respuestas`}
            </p>
            <ol className="pb-2">
              {thread.replies.map((m, i) => (
                <li key={m.id}>{message(m, i > 0 && isGrouped(thread.replies[i - 1], m))}</li>
              ))}
            </ol>
          </>
        )}
      </div>
    </ChatPane>
  );
}
