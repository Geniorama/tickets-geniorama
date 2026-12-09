"use client";

/**
 * La única conexión en tiempo real de la pestaña. Mantiene la lista de canales
 * con sus no leídos (para el menú y la página del chat) y reparte los eventos a
 * la conversación abierta.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { sortChannels } from "@/lib/chat/sort";
import { hushChat, prepareChatSound, ringChat } from "@/lib/chat/sound";
import { pendingIn, type ChatChannel, type ChatEvent, type ChatMessage } from "@/lib/chat/types";

type ChatContextValue = {
  userId: string;
  channels: ChatChannel[] | null;
  totalUnread: number;
  connected: boolean;
  /** Sube con cada (re)conexión: quien muestra mensajes debe volver a pedirlos. */
  syncVersion: number;
  subscribe: (listener: (event: ChatEvent) => void) => () => void;
  /** El canal que se está mirando: lo que llega ahí no cuenta como no leído. */
  setActiveChannel: (channel: string | null) => void;
  /** El hilo abierto, por lo mismo. */
  setActiveThread: (rootId: string | null) => void;
  clearUnread: (channel: string) => void;
};

const ChatContext = createContext<ChatContextValue | null>(null);

export function useChat() {
  return useContext(ChatContext);
}

export function ChatProvider({
  userId,
  enabled,
  children,
}: {
  userId: string;
  /** Solo el equipo tiene chat. */
  enabled: boolean;
  children: React.ReactNode;
}) {
  const [channels, setChannels] = useState<ChatChannel[] | null>(null);
  const [connected, setConnected] = useState(false);
  const [syncVersion, setSyncVersion] = useState(0);
  const listeners = useRef(new Set<(event: ChatEvent) => void>());
  const activeChannel = useRef<string | null>(null);
  const activeThread = useRef<string | null>(null);
  const channelsRef = useRef<ChatChannel[] | null>(null);
  useEffect(() => {
    channelsRef.current = channels;
  }, [channels]);

  const loadChannels = useCallback(async () => {
    try {
      const include = activeChannel.current;
      const res = await fetch(`/api/chat/channels${include ? `?include=${encodeURIComponent(include)}` : ""}`);
      if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) return;
      const data = (await res.json()) as { channels: ChatChannel[] };
      const next = data.channels.map((c) => (isWatching(c.channel, activeChannel.current) ? { ...c, unread: 0 } : c));
      channelsRef.current = next;
      setChannels(next);
      return next;
    } catch {
      // Sin red: se reintenta con la próxima reconexión
    }
  }, []);

  useEffect(() => (enabled ? prepareChatSound() : undefined), [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 2000;
    let stopped = false;

    /**
     * Una respuesta suena si deja algo pendiente: quién participa en el hilo lo
     * sabe el servidor, así que se compara antes y después de volver a pedirlo.
     */
    async function handleReply(message: ChatMessage) {
      const waiting = () => channelsRef.current?.find((c) => c.channel === message.channel)?.threadUnread ?? 0;
      const before = waiting();
      const watching = isWatching(message.parentId!, activeThread.current);
      if (watching) hushChat();
      await loadChannels();
      if (!watching && waiting() > before) ringChat();
    }

    function handle(event: ChatEvent) {
      if (event.type === "channels" || event.type === "thread-read") {
        void loadChannels();
      } else if (event.type === "read") {
        setChannels((list) => list?.map((c) => (c.channel === event.channel ? { ...c, unread: 0 } : c)) ?? list);
      } else if (event.type === "message") {
        const { message } = event;
        const others = message.authorId !== userId;
        const watching = isWatching(message.channel, activeChannel.current);
        if (message.parentId) {
          if (others) void handleReply(message);
        } else if (others && !message.system) {
          if (watching) hushChat();
          else ringChat();
        }
        if (!channelsRef.current?.some((c) => c.channel === message.channel)) {
          void loadChannels();
        } else {
          // Las respuestas de un hilo se cuentan aparte (threadUnread)
          const counts = !message.parentId && others && !watching;
          setChannels((list) =>
            list
              ? sortChannels(
                  list.map((c) =>
                    c.channel === message.channel
                      ? { ...c, lastMessageAt: message.createdAt, unread: c.unread + (counts ? 1 : 0) }
                      : c,
                  ),
                )
              : list,
          );
        }
      } else if (event.message.deleted) {
        // Lo borrado deja de contar como pendiente
        void loadChannels();
      }
      for (const listener of listeners.current) listener(event);
    }

    function connect() {
      source = new EventSource("/api/chat/stream");
      source.onopen = () => {
        delay = 2000;
        setConnected(true);
        setSyncVersion((v) => v + 1);
        void loadChannels();
      };
      source.onmessage = (e) => handle(JSON.parse(e.data) as ChatEvent);
      source.onerror = () => {
        setConnected(false);
        // Tras un corte el navegador reconecta solo, pero si el servidor
        // responde con un error (un despliegue a medias) se rinde: se insiste
        if (stopped || source?.readyState !== EventSource.CLOSED) return;
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30_000);
      };
    }

    void loadChannels();
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      source?.close();
    };
  }, [enabled, userId, loadChannels]);

  const subscribe = useCallback((listener: (event: ChatEvent) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const setActiveChannel = useCallback(
    (channel: string | null) => {
      activeChannel.current = channel;
      // Un proyecto inactivo no está en la lista hasta que se abre
      if (channel && channelsRef.current && !channelsRef.current.some((c) => c.channel === channel)) void loadChannels();
    },
    [loadChannels],
  );

  const setActiveThread = useCallback((rootId: string | null) => {
    activeThread.current = rootId;
  }, []);

  const clearUnread = useCallback((channel: string) => {
    setChannels((list) => list?.map((c) => (c.channel === channel ? { ...c, unread: 0 } : c)) ?? list);
  }, []);

  // El número también va en el ícono de la app instalada. Mientras la lista no
  // ha cargado no se toca: pondría a cero un badge que el service worker acaba
  // de encender con un aviso.
  const badge = enabled && channels ? channels.reduce((sum, c) => sum + pendingIn(c), 0) : null;
  useEffect(() => {
    if (badge === null || !("setAppBadge" in navigator)) return;
    if (badge > 0) void navigator.setAppBadge(badge).catch(() => {});
    else void navigator.clearAppBadge().catch(() => {});
  }, [badge]);

  const value = useMemo<ChatContextValue>(
    () => ({
      userId,
      channels,
      totalUnread: channels?.reduce((sum, c) => sum + pendingIn(c), 0) ?? 0,
      connected,
      syncVersion,
      subscribe,
      setActiveChannel,
      setActiveThread,
      clearUnread,
    }),
    [userId, channels, connected, syncVersion, subscribe, setActiveChannel, setActiveThread, clearUnread],
  );

  return <ChatContext.Provider value={enabled ? value : null}>{children}</ChatContext.Provider>;
}

function isWatching(channel: string, active: string | null) {
  return channel === active && document.visibilityState === "visible";
}
