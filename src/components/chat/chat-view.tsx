"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ChevronDown, Folder, Hash, Lock, MessageSquarePlus, MessagesSquare, Plus, User, Users, X } from "lucide-react";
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
// Cada tipo, su icono: General y los proyectos no se confundían con los canales
const KIND_ICON: Partial<Record<ChannelKind, typeof Hash>> = { direct: User, custom: Users, client: MessagesSquare, project: Folder };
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
  const channels = chat?.channels ?? null;
  const href = (c: string) => `/chat?c=${encodeURIComponent(c)}`;
  /** null: cerrado; "new": canal nuevo; si no, el canal que se está gestionando. */
  const [dialog, setDialog] = useState<{ channel: string | null; clientOf?: string } | null>(null);
  const [pickingPerson, setPickingPerson] = useState(false);
  /** Solo en el móvil: la lista de chats, que ahí se abre desde un botón. */
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => {
    if (!sheetOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSheetOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [sheetOpen]);
  // La lista se actualiza en vivo: si renombran el canal, el título la sigue
  const title = channels?.find((c) => c.channel === channel)?.name ?? channelName;
  const withClient = channels?.find((c) => c.kind === "client" && c.projectId === channel)?.channel;

  const current = channels?.find((c) => c.channel === channel);
  const CurrentIcon = current ? (KIND_ICON[current.kind] ?? (current.isPrivate ? Lock : Hash)) : Hash;
  // Lo pendiente en los demás chats: lo que el botón del móvil tiene que avisar
  const otherUnread = channels?.reduce((sum, c) => (c.channel === channel ? sum : sum + pendingIn(c)), 0) ?? 0;

  /** `onPick` cierra la hoja del móvil al elegir algo; en el escritorio no hay nada que cerrar. */
  const addButton = (label: string, Icon: typeof Hash, onClick: () => void, onPick?: () => void) => (
    <button
      type="button"
      onClick={() => {
        onPick?.();
        onClick();
      }}
      aria-label={label}
      title={label}
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg md:h-6 md:w-6 md:rounded"
      style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
    >
      <Icon className="h-5 w-5 md:h-3.5 md:w-3.5" />
    </button>
  );

  const channelItem = (c: ChatChannel, onPick?: () => void) => {
    const active = c.channel === channel;
    const pending = pendingIn(c);
    const Icon = KIND_ICON[c.kind] ?? (c.isPrivate ? Lock : Hash);
    return (
      <li key={c.channel}>
        <Link
          href={href(c.channel)}
          onClick={onPick}
          aria-current={active ? "page" : undefined}
          className="flex items-center gap-3 rounded-lg px-3 py-3 text-base md:gap-2 md:px-2 md:py-2 md:text-sm"
          style={{
            // Lo pendiente se tiñe: en una lista larga se ve sin leer los números
            backgroundColor: active ? "var(--app-nav-hover-bg)" : pending > 0 ? "rgba(253,19,132,0.10)" : "transparent",
            color: "var(--app-body-text)",
            fontWeight: active || pending > 0 ? 600 : 400,
          }}
        >
          <Icon className="h-5 w-5 shrink-0 md:h-3.5 md:w-3.5" style={{ color: active || pending > 0 ? "#fd1384" : "var(--app-text-muted)" }} />
          <span className="min-w-0 flex-1 truncate" title={c.name}>{c.name}</span>
          <UnreadBadge count={pending} />
        </Link>
      </li>
    );
  };

  /** Los grupos de chats con su título y su «+»: el mismo listado en el escritorio y en el móvil. */
  const channelGroups = (onPick?: () => void) =>
    KINDS.map((kind) => {
      const items = channels?.filter((c) => c.kind === kind) ?? [];
      // Los grupos que se pueden ampliar salen aunque estén vacíos: ahí está el botón
      const add =
        kind === "direct" && !isClient
          ? addButton("Nuevo mensaje directo", MessageSquarePlus, () => setPickingPerson(true), onPick)
          : kind === "custom" && isAdmin
            ? addButton("Nuevo canal", Plus, () => setDialog({ channel: null }), onPick)
            : undefined;
      if (items.length === 0 && !add) return null;
      // Para un cliente son, sencillamente, sus proyectos
      const label = isClient ? "Proyectos" : GROUP_LABEL[kind];
      const groupUnread = items.reduce((sum, c) => sum + pendingIn(c), 0);
      return (
        <div key={kind}>
          {label && (
            <div className="flex items-center justify-between gap-2 px-2 pb-1 pt-4 md:pt-3">
              <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider md:text-[0.6875rem]" style={{ color: "var(--app-text-muted)" }}>
                {label}
                {/* Si el grupo está plegado en la cabeza, en el móvil se sabe dónde mirar */}
                {groupUnread > 0 && <span className="md:hidden"><UnreadBadge count={groupUnread} /></span>}
              </p>
              {add}
            </div>
          )}
          <ul className="space-y-0.5">{items.map((c) => channelItem(c, onPick))}</ul>
        </div>
      );
    });

  return (
    <div
      className="flex h-full flex-col overflow-hidden border-y border-[var(--chat-divider)] md:min-h-[24rem] md:flex-row md:rounded-xl md:border"
      style={{ backgroundColor: "var(--app-card-bg)" }}
    >
      {/* En el móvil la conversación necesita el ancho: los chats se eligen en una hoja inferior */}
      <div className="p-2 md:hidden" style={{ borderBottom: "1px solid var(--chat-divider)" }}>
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          aria-haspopup="dialog"
          aria-label={`Chat actual: ${title}. Cambiar de chat${otherUnread > 0 ? `, ${otherUnread} mensajes sin leer en otros chats` : ""}`}
          className="flex h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-base font-semibold"
          style={{ border: "1px solid var(--app-border)", backgroundColor: "var(--app-content-bg)", color: "var(--app-body-text)" }}
        >
          <CurrentIcon className="h-5 w-5 shrink-0" style={{ color: "#fd1384" }} aria-hidden />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <UnreadBadge count={otherUnread} />
          <ChevronDown className="h-5 w-5 shrink-0" style={{ color: "var(--app-text-muted)" }} aria-hidden />
        </button>
      </div>

      <nav
        aria-label="Canales"
        className="hidden w-64 shrink-0 overflow-y-auto p-2 md:block"
        style={{ borderRight: "1px solid var(--chat-divider)" }}
      >
        {!channels && <p className="px-2 py-1.5 text-sm" style={{ color: "var(--app-text-muted)" }}>Cargando…</p>}
        {channels && channelGroups()}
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

      {sheetOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Elegir chat">
          <div className="absolute inset-0 bg-black/50" onClick={() => setSheetOpen(false)} />
          <div
            className="absolute inset-x-0 bottom-0 flex max-h-[85dvh] flex-col rounded-t-2xl shadow-xl"
            style={{ backgroundColor: "var(--app-card-bg)", borderTop: "1px solid var(--chat-divider)" }}
          >
            <div className="flex items-center justify-between gap-3 px-4 py-3" style={{ borderBottom: "1px solid var(--chat-divider)" }}>
              <h2 className="m-0 text-base font-bold" style={{ color: "var(--app-body-text)" }}>Tus chats</h2>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label="Cerrar"
                className="flex h-10 w-10 items-center justify-center rounded-lg"
                style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav aria-label="Chats" className="overflow-y-auto overscroll-contain p-2 pb-6">
              {!channels && <p className="px-2 py-2 text-base" style={{ color: "var(--app-text-muted)" }}>Cargando…</p>}
              {channels && channelGroups(() => setSheetOpen(false))}
            </nav>
          </div>
        </div>
      )}

      {dialog && <ChannelDialog {...dialog} onClose={() => setDialog(null)} />}
      {pickingPerson && <DirectDialog people={teammates} onClose={() => setPickingPerson(false)} />}
    </div>
  );
}
