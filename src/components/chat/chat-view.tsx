"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Hash, Lock, MessagesSquare, Plus, Users } from "lucide-react";
import { useChat } from "@/providers/chat-provider";
import { isClientChannel, isCustomChannel, isProjectChannel, type ChannelKind } from "@/lib/chat/types";
import { ChannelDialog } from "./channel-dialog";
import { Conversation } from "./conversation";
import { UnreadBadge } from "./unread-badge";

const GROUP_LABEL: Record<ChannelKind, string | null> = {
  general: null,
  custom: "Canales",
  client: "Con clientes",
  project: "Proyectos",
};
const KIND_ICON: Partial<Record<ChannelKind, typeof Hash>> = { custom: Users, client: MessagesSquare };

/** La lista de canales y la conversación abierta. */
export function ChatView({
  channel,
  channelName,
  clientProjectId,
  isAdmin,
  isClient,
}: {
  channel: string;
  channelName: string;
  /** El proyecto, si se está en un canal con el cliente. */
  clientProjectId: string | null;
  isAdmin: boolean;
  isClient: boolean;
}) {
  const chat = useChat();
  const router = useRouter();
  const channels = chat?.channels ?? null;
  const href = (c: string) => `/chat?c=${encodeURIComponent(c)}`;
  /** null: cerrado; "new": canal nuevo; si no, el canal que se está gestionando. */
  const [dialog, setDialog] = useState<{ channel: string | null; clientOf?: string } | null>(null);
  // La lista se actualiza en vivo: si renombran el canal, el título la sigue
  const title = channels?.find((c) => c.channel === channel)?.name ?? channelName;
  const hasCustom = channels?.some((c) => c.kind === "custom");
  const withClient = channels?.find((c) => c.kind === "client" && c.projectId === channel)?.channel;

  const newChannelButton = (
    <button
      type="button"
      onClick={() => setDialog({ channel: null })}
      aria-label="Nuevo canal"
      title="Nuevo canal"
      className="flex h-6 w-6 shrink-0 items-center justify-center rounded"
      style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
    >
      <Plus className="h-3.5 w-3.5" />
    </button>
  );
  const groupTitle = (label: string, action?: React.ReactNode) => (
    <div className="flex items-center justify-between gap-2 px-2 pb-1 pt-3">
      <p className="text-[0.6875rem] font-bold uppercase tracking-wider" style={{ color: "var(--app-text-muted)" }}>{label}</p>
      {action}
    </div>
  );

  return (
    <div
      className="flex h-full min-h-[24rem] flex-col overflow-hidden rounded-xl md:flex-row"
      style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--app-card-bg)" }}
    >
      {/* En el móvil los canales van en un selector: la conversación necesita el ancho */}
      <div className="flex items-center gap-2 p-2 md:hidden" style={{ borderBottom: "1px solid var(--chat-divider)" }}>
        <select
          aria-label="Canal"
          value={channel}
          onChange={(e) => router.push(href(e.target.value))}
          className="min-w-0 flex-1 rounded-lg px-3 py-2 text-sm"
          style={{ border: "1px solid var(--app-border)", backgroundColor: "var(--app-content-bg)", color: "var(--app-body-text)" }}
        >
          {(channels ?? [{ channel, name: channelName, unread: 0, kind: undefined }]).map((c) => (
            <option key={c.channel} value={c.channel}>
              {c.name}
              {/* En el selector no hay grupos: el nombre se repite con el chat interno */}
              {c.kind === "client" && !isClient ? " (con el cliente)" : ""}
              {c.unread > 0 ? ` (${c.unread})` : ""}
            </option>
          ))}
        </select>
        {isAdmin && newChannelButton}
      </div>

      <nav
        aria-label="Canales"
        className="hidden w-64 shrink-0 overflow-y-auto p-2 md:block"
        style={{ borderRight: "1px solid var(--chat-divider)" }}
      >
        {!channels && <p className="px-2 py-1.5 text-sm" style={{ color: "var(--app-text-muted)" }}>Cargando…</p>}
        <ul className="space-y-0.5">
          {channels?.map((c, i) => {
            const active = c.channel === channel;
            const Icon = KIND_ICON[c.kind] ?? (c.isPrivate ? Lock : Hash);
            const startsGroup = c.kind !== channels[i - 1]?.kind;
            // Para un cliente son, sencillamente, sus proyectos
            const label = isClient ? "Proyectos" : GROUP_LABEL[c.kind];
            return (
              <li key={c.channel}>
                {/* Sin canales propios, el administrador necesita igualmente dónde crear el primero */}
                {startsGroup && c.kind !== "general" && c.kind !== "custom" && channels[i - 1]?.kind !== "client" && isAdmin && !hasCustom && groupTitle("Canales", newChannelButton)}
                {startsGroup && label && groupTitle(label, c.kind === "custom" && isAdmin ? newChannelButton : undefined)}
                <Link
                  href={href(c.channel)}
                  aria-current={active ? "page" : undefined}
                  className="flex items-center gap-2 rounded-lg px-2 py-2 text-sm"
                  style={{
                    backgroundColor: active ? "var(--app-nav-hover-bg)" : "transparent",
                    color: "var(--app-body-text)",
                    fontWeight: active || c.unread > 0 ? 600 : 400,
                  }}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" style={{ color: active ? "#fd1384" : "var(--app-text-muted)" }} />
                  <span className="min-w-0 flex-1 truncate" title={c.name}>{c.name}</span>
                  <UnreadBadge count={c.unread} />
                </Link>
              </li>
            );
          })}
        </ul>
        {isAdmin && channels && !channels.some((c) => c.kind !== "general") && groupTitle("Canales", newChannelButton)}
      </nav>

      <Conversation
        key={channel}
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
    </div>
  );
}
