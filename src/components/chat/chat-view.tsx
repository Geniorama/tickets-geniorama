"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Hash, Lock, MessageSquarePlus, MessagesSquare, Plus, User, Users } from "lucide-react";
import { useChat } from "@/providers/chat-provider";
import { isClientChannel, isCustomChannel, isProjectChannel, pendingIn, type ChannelKind, type ChatChannel } from "@/lib/chat/types";
import { ChannelDialog } from "./channel-dialog";
import { Conversation } from "./conversation";
import { DirectDialog } from "./direct-dialog";
import { UnreadBadge } from "./unread-badge";

const GROUP_LABEL: Record<ChannelKind, string | null> = {
  general: null,
  direct: "Mensajes directos",
  custom: "Canales",
  client: "Con clientes",
  project: "Proyectos",
};
const KIND_ICON: Partial<Record<ChannelKind, typeof Hash>> = { direct: User, custom: Users, client: MessagesSquare };
/** En este orden salen los grupos de la lista. */
const KINDS: ChannelKind[] = ["general", "direct", "custom", "client", "project"];

/** La lista de canales y la conversación abierta. */
export function ChatView({
  channel,
  channelName,
  clientProjectId,
  isAdmin,
  isClient,
  teammates,
  threadId,
}: {
  channel: string;
  channelName: string;
  /** El proyecto, si se está en un canal con el cliente. */
  clientProjectId: string | null;
  isAdmin: boolean;
  isClient: boolean;
  /** Con quién se puede abrir un mensaje directo; vacío para un cliente. */
  teammates: { id: string; name: string }[];
  /** El hilo abierto junto a la conversación. */
  threadId: string | null;
}) {
  const chat = useChat();
  const router = useRouter();
  const channels = chat?.channels ?? null;
  const href = (c: string) => `/chat?c=${encodeURIComponent(c)}`;
  /** null: cerrado; "new": canal nuevo; si no, el canal que se está gestionando. */
  const [dialog, setDialog] = useState<{ channel: string | null; clientOf?: string } | null>(null);
  const [pickingPerson, setPickingPerson] = useState(false);
  // La lista se actualiza en vivo: si renombran el canal, el título la sigue
  const title = channels?.find((c) => c.channel === channel)?.name ?? channelName;
  const withClient = channels?.find((c) => c.kind === "client" && c.projectId === channel)?.channel;

  const addButton = (label: string, Icon: typeof Hash, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg md:h-6 md:w-6 md:rounded"
      style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
    >
      <Icon className="h-3.5 w-3.5" />
    </button>
  );
  const newDirectButton = addButton("Nuevo mensaje directo", MessageSquarePlus, () => setPickingPerson(true));
  const newChannelButton = addButton("Nuevo canal", Plus, () => setDialog({ channel: null }));
  /** Los grupos que se pueden ampliar salen aunque estén vacíos: ahí está el botón. */
  const groupAction: Partial<Record<ChannelKind, React.ReactNode>> = {
    direct: isClient ? undefined : newDirectButton,
    custom: isAdmin ? newChannelButton : undefined,
  };

  const channelItem = (c: ChatChannel) => {
    const active = c.channel === channel;
    const Icon = KIND_ICON[c.kind] ?? (c.isPrivate ? Lock : Hash);
    return (
      <li key={c.channel}>
        <Link
          href={href(c.channel)}
          aria-current={active ? "page" : undefined}
          className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm"
          style={{
            backgroundColor: active ? "var(--app-nav-hover-bg)" : "transparent",
            color: "var(--app-body-text)",
            fontWeight: active || pendingIn(c) > 0 ? 600 : 400,
          }}
        >
          <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: active ? "#fd1384" : "var(--app-text-muted)" }} />
          <span className="min-w-0 flex-1 truncate" title={c.name}>{c.name}</span>
          <UnreadBadge count={pendingIn(c)} />
        </Link>
      </li>
    );
  };

  return (
    <div
      className="flex h-full flex-col overflow-hidden border-y border-[var(--chat-divider)] md:min-h-[24rem] md:flex-row md:rounded-xl md:border"
      style={{ backgroundColor: "var(--app-card-bg)" }}
    >
      {/* En el móvil los canales van en un selector: la conversación necesita el ancho */}
      <div className="flex items-center gap-2 p-2 md:hidden" style={{ borderBottom: "1px solid var(--chat-divider)" }}>
        <select
          aria-label="Canal"
          value={channel}
          onChange={(e) => router.push(href(e.target.value))}
          className="min-w-0 flex-1 rounded-lg px-3 py-2.5 text-base"
          style={{ border: "1px solid var(--app-border)", backgroundColor: "var(--app-content-bg)", color: "var(--app-body-text)" }}
        >
          {(channels ?? [{ channel, name: channelName, unread: 0, threadUnread: 0, kind: undefined }]).map((c) => (
            <option key={c.channel} value={c.channel}>
              {c.name}
              {/* En el selector no hay grupos: el nombre se repite con el chat interno */}
              {c.kind === "client" && !isClient ? " (con el cliente)" : ""}
              {c.kind === "direct" ? " (directo)" : ""}
              {c.unread + c.threadUnread > 0 ? ` (${c.unread + c.threadUnread})` : ""}
            </option>
          ))}
        </select>
        {!isClient && newDirectButton}
        {isAdmin && newChannelButton}
      </div>

      <nav
        aria-label="Canales"
        className="hidden w-64 shrink-0 overflow-y-auto p-2 md:block"
        style={{ borderRight: "1px solid var(--chat-divider)" }}
      >
        {!channels && <p className="px-2 py-1.5 text-sm" style={{ color: "var(--app-text-muted)" }}>Cargando…</p>}
        {channels && KINDS.map((kind) => {
          const items = channels.filter((c) => c.kind === kind);
          const add = groupAction[kind];
          if (items.length === 0 && !add) return null;
          // Para un cliente son, sencillamente, sus proyectos
          const label = isClient ? "Proyectos" : GROUP_LABEL[kind];
          return (
            <div key={kind}>
              {label && (
                <div className="flex items-center justify-between gap-2 px-2 pb-1 pt-3">
                  <p className="text-[0.6875rem] font-bold uppercase tracking-wider" style={{ color: "var(--app-text-muted)" }}>{label}</p>
                  {add}
                </div>
              )}
              <ul className="space-y-0.5">{items.map(channelItem)}</ul>
            </div>
          );
        })}
      </nav>

      <Conversation
        key={channel}
        threadId={threadId}
        channel={channel}
        title={title}
        projectHref={clientProjectId ? `/proyectos/${clientProjectId}` : isProjectChannel(channel) ? `/proyectos/${channel}` : null}
        isClient={isClient}
        sharedWithClient={!isClient && isClientChannel(channel)}
        links={
          isClient
            ? []
            : clientProjectId
              ? [{ label: "Chat interno", href: href(clientProjectId) }]
              : withClient
                ? [{ label: "Chat con el cliente", href: href(withClient) }]
                : []
        }
        action={
          !isAdmin
            ? undefined
            : isCustomChannel(channel)
              ? { label: "Miembros", run: () => setDialog({ channel }) }
              : clientProjectId
                ? { label: "Clientes", run: () => setDialog({ channel, clientOf: clientProjectId }) }
                : isProjectChannel(channel) && channels && !withClient
                  ? { label: "Abrir chat con el cliente", run: () => setDialog({ channel: null, clientOf: channel }) }
                  : undefined
        }
      />

      {dialog && <ChannelDialog {...dialog} onClose={() => setDialog(null)} />}
      {pickingPerson && <DirectDialog people={teammates} onClose={() => setPickingPerson(false)} />}
    </div>
  );
}
