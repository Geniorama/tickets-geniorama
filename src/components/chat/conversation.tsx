"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";
import { Eye, Loader2, Users } from "lucide-react";
import { markChatRead } from "@/actions/chat.actions";
import { useChat } from "@/providers/chat-provider";
import { ChatPane } from "./chat-pane";
import { Message, StatusNotice } from "./message";
import { SoundToggle } from "./sound-toggle";
import { StatusSettings } from "./status-settings";
import { ThreadPanel } from "./thread-panel";
import { fireAction } from "@/lib/run-action";
import { dayLabel, isGrouped, mergeMessages as merge } from "@/lib/chat/view";
import { isDirectChannel, type ChatMessage, type ChatPerson, type ChatStatusFeed } from "@/lib/chat/types";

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

export function Conversation({
  channel,
  threadId,
  title,
  projectHref,
  links,
  action,
  isClient,
  sharedWithClient,
}: {
  channel: string;
  threadId: string | null;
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
  const [olderError, setOlderError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [isLoadingOlder, startOlder] = useTransition();
  const base = `/chat?c=${encodeURIComponent(channel)}`;
  const openThread = (rootId: string) => {
    setMessages((c) => c?.map((m) => (m.id === rootId ? { ...m, newReplies: false } : m)) ?? c);
    router.push(`${base}&t=${encodeURIComponent(rootId)}`, { scroll: false });
  };
  const closeThread = useCallback(() => router.replace(base, { scroll: false }), [router, base]);

  const clientNames = new Intl.ListFormat("es").format(people.filter((p) => p.isClient).map((p) => p.name));
  const scroller = useRef<HTMLDivElement>(null);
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
        if (event.type === "read" || event.type === "thread-read" || event.message.channel !== channel) return;
        const { message } = event;
        if (message.parentId) {
          // Una respuesta ajena marca su hilo, si participo y no lo tengo abierto
          if (event.type !== "message" || message.authorId === userId || message.parentId === threadId) return;
          setMessages(
            (current) =>
              current?.map((m) =>
                m.id === message.parentId &&
                (isDirectChannel(channel) || m.authorId === userId || m.repliers.includes(userId) || message.body.includes(`](${userId})`))
                  ? { ...m, newReplies: true }
                  : m,
              ) ?? current,
          );
        } else if (event.type === "message") {
          setMessages((current) => (current ? merge(current, [message]) : current));
          if (message.authorId !== userId) markRead();
        } else {
          setMessages((current) => (current?.some((m) => m.id === message.id) ? merge(current, [message]) : current));
        }
      }),
    [channel, threadId, userId, subscribe, markRead],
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
        setOlderError("No se pudieron cargar los mensajes anteriores.");
      }
    });
  }

  return (
    <>
      <ChatPane
        label={`Chat ${title}`}
        // Con un hilo abierto, en pantallas estrechas solo cabe el hilo
        className={threadId ? "hidden xl:flex" : "flex"}
        channel={channel}
        people={people}
        isClient={isClient}
        notice={olderError}
        placeholder={
          sharedWithClient
            ? "Escribe al cliente… (@ personas, # lo de su proyecto)"
            : isClient
              ? "Escribe un mensaje… (@ personas, # tareas y tickets)"
              : "Escribe un mensaje… (@ personas, # tareas, tickets y proyectos)"
        }
        onSent={(sent) => {
          atBottom.current = true;
          setMessages((current) => merge(current ?? [], [sent]));
        }}
      >
        <header
          className="relative z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2.5 shadow-sm md:px-4 md:py-3.5"
          style={{ borderBottom: "1px solid var(--chat-divider)", backgroundColor: "var(--app-card-bg)" }}
        >
          <h1 className="m-0 min-w-0 truncate text-base font-bold" style={{ color: "var(--app-body-text)" }}>{title}</h1>
          <div className="flex min-h-8 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs max-md:w-full max-md:justify-end max-md:gap-x-2">
            {!connected && (
              <span role="status" style={{ color: "var(--app-text-muted)" }}>Reconectando…</span>
            )}
            {projectHref && <Link href={projectHref} className="inline-flex min-h-10 items-center whitespace-nowrap px-1 text-sm font-semibold md:min-h-0 md:px-0 md:text-xs" style={{ color: "#fd1384" }}>Ver proyecto</Link>}
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="inline-flex min-h-10 items-center whitespace-nowrap px-1 text-sm font-semibold md:min-h-0 md:px-0 md:text-xs" style={{ color: "#fd1384" }}>{l.label}</Link>
            ))}
            {action && (
              <button
                type="button"
                onClick={action.run}
                aria-label={action.label}
                title={action.label}
                className="flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg px-2 font-semibold sm:px-2.5 md:h-8"
                style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
              >
                <Users className="h-4 w-4" /> <span className="hidden sm:inline">{action.label}</span>
              </button>
            )}
            <SoundToggle />
          {statusFeed && <StatusSettings channel={channel} value={statusFeed} onChange={setStatusFeed} />}
          </div>
        </header>

        {sharedWithClient && (
          <p
            role="note"
            className="flex items-center gap-2 px-3 py-2 text-xs font-semibold md:px-4"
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
          className="min-h-0 flex-1 overscroll-contain overflow-y-auto px-3 py-3 md:px-4"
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
              const grouped = !newDay && isGrouped(prev, m);
              return (
                <li key={m.id}>
                  {newDay && (
                    <p className="my-3 text-center text-xs first-letter:uppercase" style={{ color: "var(--app-text-muted)" }}>{dayLabel(m.createdAt)}</p>
                  )}
                  {m.system ? (
                    <StatusNotice message={m} />
                  ) : (
                    <Message
                      message={m}
                      own={m.authorId === userId}
                      grouped={grouped}
                      onChange={(next) => setMessages((c) => merge(c ?? [], [next]))}
                      onThread={() => openThread(m.id)}
                      threadOpen={m.id === threadId}
                    />
                  )}
                </li>
              );
            })}
          </ol>
        </div>

      </ChatPane>
      {threadId && (
        <ThreadPanel key={threadId} channel={channel} rootId={threadId} people={people} isClient={isClient} onClose={closeThread} />
      )}
    </>
  );
}
