import { prisma } from "@/lib/prisma";
import { canOpenModule } from "@/lib/access/can";
import { isStaff } from "@/lib/roles";
import { chatProjectWhere, clientMemberships, type ChatActor } from "./access";
import {
  CUSTOM_CHANNEL_PREFIX,
  defaultStatusFeed,
  DIRECT_CHANNEL_PREFIX,
  GENERAL_CHANNEL,
  isStoredChannel,
  MESSAGE_PAGE_SIZE,
  threadReadKey,
  type ChannelKind,
  type ChatChannel,
  type ChatMessage,
  type ChatReaction,
} from "./types";
import { sortChannels } from "./sort";

/** Cómo se guarda un canal en un mensaje: sirve para filtrar y para crear. */
export const channelColumns = (channel: string) =>
  isStoredChannel(channel)
    ? { projectId: null, channelId: channel }
    : { projectId: channel === GENERAL_CHANNEL ? null : channel, channelId: null };

export const channelOf = (row: { projectId: string | null; channelId: string | null }) =>
  row.channelId ?? row.projectId ?? GENERAL_CHANNEL;

export const messageSelect = {
  id: true,
  projectId: true,
  channelId: true,
  authorId: true,
  body: true,
  createdAt: true,
  editedAt: true,
  deletedAt: true,
  isSystem: true,
  author: { select: { name: true, role: true } },
  attachments: { select: { url: true, name: true }, orderBy: { position: "asc" } },
  reactions: { select: { type: true, userId: true, user: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
  parentId: true,
  parent: { select: { createdAt: true } },
  replies: { where: { deletedAt: null }, select: { authorId: true, createdAt: true }, orderBy: { createdAt: "asc" } },
} as const;

type Row = {
  id: string;
  projectId: string | null;
  channelId: string | null;
  authorId: string;
  body: string;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  isSystem: boolean;
  author: { name: string; role: string };
  attachments: { url: string; name: string }[];
  reactions: { type: ChatReaction["type"]; userId: string; user: { name: string } }[];
  parentId: string | null;
  parent: { createdAt: Date } | null;
  replies: { authorId: string; createdAt: Date }[];
};

export function toChatMessage(row: Row): ChatMessage {
  return {
    id: row.id,
    channel: channelOf(row),
    authorId: row.authorId,
    authorName: row.author.name,
    fromClient: row.author.role === "CLIENTE",
    body: row.deletedAt ? "" : row.body,
    attachments: row.deletedAt ? [] : row.attachments.map((a) => ({ type: "file" as const, url: a.url, name: a.name })),
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    deleted: Boolean(row.deletedAt),
    system: row.isSystem,
    parentId: row.parentId,
    rootCreatedAt: row.parent?.createdAt.toISOString() ?? null,
    replyCount: row.replies.length,
    repliers: [...new Set(row.replies.map((r) => r.authorId))],
    reactions: row.deletedAt ? [] : row.reactions.map((r) => ({ type: r.type, userId: r.userId, name: r.user.name })),
  };
}

/**
 * Las respuestas sin leer de los hilos en los que alguien participa: los que
 * abrió, aquellos donde ha respondido o le han mencionado, y todos los de sus
 * directos.
 */
function pendingThreads(userId: string, isClient: boolean) {
  const mention = `](${userId})`;
  return prisma.$queryRaw<{ channel: string; root: string; unread: number }[]>`
    SELECT COALESCE(m.channel_id, m.project_id, ${GENERAL_CHANNEL}) AS channel, m.parent_id AS root, COUNT(*)::int AS unread
    FROM team_messages m
    JOIN team_messages p ON p.id = m.parent_id
    LEFT JOIN team_chat_reads r ON r.user_id = ${userId} AND r.channel = ${threadReadKey("")} || m.parent_id
    LEFT JOIN team_channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ${userId}
    WHERE m.author_id <> ${userId}
      AND (NOT ${isClient} OR p.created_at >= cm.joined_at)
      AND m.deleted_at IS NULL
      AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
      AND (
        (starts_with(m.channel_id, ${DIRECT_CHANNEL_PREFIX}) AND cm.user_id IS NOT NULL)
        OR p.author_id = ${userId}
        OR strpos(p.body, ${mention}) > 0
        OR EXISTS (
          SELECT 1 FROM team_messages x
          WHERE x.parent_id = m.parent_id AND x.deleted_at IS NULL
            AND (x.author_id = ${userId} OR strpos(x.body, ${mention}) > 0)
        )
      )
    GROUP BY 1, 2
  `;
}

function sumByChannel(threads: { channel: string; unread: number }[]) {
  const total = new Map<string, number>();
  for (const t of threads) total.set(t.channel, (total.get(t.channel) ?? 0) + t.unread);
  return total;
}

/**
 * Una página del canal, en orden cronológico y sin las respuestas de los hilos.
 * `before` es el id del más antiguo que ya se tiene; `since`, desde cuándo puede
 * ver quien pregunta.
 */
export async function listMessages(channel: string, actor: ChatActor, before?: string, since?: Date) {
  const rows = await prisma.teamMessage.findMany({
    where: { ...channelColumns(channel), parentId: null, ...(since ? { createdAt: { gte: since } } : {}) },
    select: messageSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: MESSAGE_PAGE_SIZE + 1,
    ...(before ? { cursor: { id: before }, skip: 1 } : {}),
  });
  const hasMore = rows.length > MESSAGE_PAGE_SIZE;
  const fresh = new Set((await pendingThreads(actor.id, !isStaff(actor.role))).map((t) => t.root));
  const messages = rows.slice(0, MESSAGE_PAGE_SIZE).reverse().map((row) => ({ ...toChatMessage(row), newReplies: fresh.has(row.id) }));
  return { messages, hasMore };
}

/** El mensaje que abre un hilo, si quien pregunta puede verlo. */
export function findThreadRoot(channel: string, rootId: string, since?: Date) {
  return prisma.teamMessage.findFirst({
    where: { id: rootId, ...channelColumns(channel), parentId: null, isSystem: false, ...(since ? { createdAt: { gte: since } } : {}) },
    select: messageSelect,
  });
}

/** Un hilo entero: el mensaje que lo abre y sus respuestas en orden. */
export async function getThread(channel: string, rootId: string, since?: Date) {
  const root = await findThreadRoot(channel, rootId, since);
  if (!root) return null;
  const replies = await prisma.teamMessage.findMany({
    where: { parentId: rootId },
    select: messageSelect,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return { root: toChatMessage(root), replies: replies.map(toChatMessage) };
}

export async function getStatusFeed(channel: string) {
  const row = await prisma.teamChatSetting.findUnique({ where: { channel } });
  return row ? { taskStatus: row.taskStatus, ticketStatus: row.ticketStatus } : defaultStatusFeed(channel);
}

async function unreadByChannel(userId: string, isClient: boolean): Promise<Map<string, number>> {
  const rows = await prisma.$queryRaw<{ channel: string; unread: number }[]>`
    SELECT COALESCE(m.channel_id, m.project_id, ${GENERAL_CHANNEL}) AS channel, COUNT(*)::int AS unread
    FROM team_messages m
    LEFT JOIN team_chat_reads r
      ON r.user_id = ${userId} AND r.channel = COALESCE(m.channel_id, m.project_id, ${GENERAL_CHANNEL})
    LEFT JOIN team_channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = ${userId}
    WHERE m.author_id <> ${userId}
      AND (NOT ${isClient} OR m.created_at >= cm.joined_at)
      AND m.deleted_at IS NULL
      -- Las respuestas de un hilo avisan a quienes participan, no a todo el canal
      AND m.parent_id IS NULL
      AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
    GROUP BY 1
  `;
  return new Map(rows.map((r) => [r.channel, r.unread]));
}

/**
 * Los canales de alguien: el general, sus mensajes directos, los propios en que
 * está y sus proyectos, cada grupo con los de actividad más reciente primero. Un
 * proyecto inactivo solo aparece si tiene algo sin leer, y un directo, si tiene
 * algún mensaje; en ambos casos, también si es el que se está abriendo (`include`).
 */
export async function listChannels(actor: ChatActor, include?: string): Promise<ChatChannel[]> {
  if (!isStaff(actor.role)) return listClientChannels(actor.id);
  const hasProjects = await canOpenModule(actor, "PROYECTOS");
  const [unread, threads, last, direct, custom, withClient, projects] = await Promise.all([
    unreadByChannel(actor.id, false),
    pendingThreads(actor.id, false).then(sumByChannel),
    prisma.teamMessage.groupBy({ by: ["projectId", "channelId"], _max: { createdAt: true } }),
    prisma.teamChannel.findMany({
      where: { id: { startsWith: DIRECT_CHANNEL_PREFIX }, members: { some: { userId: actor.id } } },
      select: { id: true, members: { where: { userId: { not: actor.id } }, select: { user: { select: { name: true } } } } },
    }),
    prisma.teamChannel.findMany({
      where: {
        id: { startsWith: CUSTOM_CHANNEL_PREFIX },
        ...(actor.role === "ADMINISTRADOR" ? {} : { members: { some: { userId: actor.id } } }),
      },
      select: { id: true, name: true },
    }),
    hasProjects
      ? prisma.teamChannel.findMany({
          where: { project: chatProjectWhere(actor) },
          select: { id: true, projectId: true, project: { select: { name: true } } },
        })
      : [],
    hasProjects
      ? prisma.project.findMany({
          where: chatProjectWhere(actor),
          select: { id: true, name: true, isPrivate: true, isActive: true, isDraft: true },
        })
      : [],
  ]);
  const lastAt = new Map(last.map((l) => [channelOf(l), l._max.createdAt?.toISOString() ?? null]));
  const toChannel = (kind: ChannelKind, channel: string, name: string, isPrivate: boolean): ChatChannel => ({
    kind,
    channel,
    name,
    isPrivate,
    lastMessageAt: lastAt.get(channel) ?? null,
    unread: unread.get(channel) ?? 0,
    threadUnread: threads.get(channel) ?? 0,
  });

  const projectChannels = projects
    .filter((p) => p.isActive || p.isDraft || unread.has(p.id) || threads.has(p.id) || p.id === include)
    .map((p) => toChannel("project", p.id, p.name, p.isPrivate));

  return sortChannels([
    toChannel("general", GENERAL_CHANNEL, "General", false),
    ...direct
      .filter((c) => c.members.length > 0 && (lastAt.get(c.id) || c.id === include))
      .map((c) => toChannel("direct", c.id, c.members[0].user.name, false)),
    ...custom.map((c) => toChannel("custom", c.id, c.name, false)),
    ...withClient.map((c) => ({ ...toChannel("client", c.id, c.project!.name, false), projectId: c.projectId! })),
    ...projectChannels,
  ]);
}

/** Un cliente solo tiene los canales de sus proyectos, y nada anterior a su entrada. */
async function listClientChannels(userId: string): Promise<ChatChannel[]> {
  const mine = await clientMemberships(userId);
  if (mine.length === 0) return [];
  const [unread, threads, last] = await Promise.all([
    unreadByChannel(userId, true),
    pendingThreads(userId, true).then(sumByChannel),
    prisma.teamMessage.groupBy({
      by: ["channelId"],
      where: { channelId: { in: mine.map((m) => m.channelId) } },
      _max: { createdAt: true },
    }),
  ]);
  const lastAt = new Map(last.map((l) => [l.channelId, l._max.createdAt]));

  return sortChannels(
    mine.map((m) => {
      const at = lastAt.get(m.channelId);
      return {
        kind: "client" as const,
        channel: m.channelId,
        projectId: m.channel.projectId!,
        name: m.channel.project!.name,
        isPrivate: false,
        lastMessageAt: at && at >= m.joinedAt ? at.toISOString() : null,
        unread: unread.get(m.channelId) ?? 0,
        threadUnread: threads.get(m.channelId) ?? 0,
      };
    }),
  );
}
