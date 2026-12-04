/**
 * Lo que comparten el servidor y el navegador sobre el chat del equipo.
 * Sin Prisma ni módulos de Node: lo importan componentes cliente.
 */

import type { ReactionType } from "@/generated/prisma";

/** El canal de todo el equipo. Los demás son ids de proyecto o de un canal guardado. */
export const GENERAL_CHANNEL = "general";

/** Los canales que crean los administradores se reconocen por este prefijo. */
export const CUSTOM_CHANNEL_PREFIX = "ch_";
export const isCustomChannel = (channel: string) => channel.startsWith(CUSTOM_CHANNEL_PREFIX);
/** El canal de un proyecto en el que se habla con su cliente, aparte del interno. */
export const CLIENT_CHANNEL_PREFIX = "cl_";
export const isClientChannel = (channel: string) => channel.startsWith(CLIENT_CHANNEL_PREFIX);
/** La conversación privada entre dos personas del equipo. */
export const DIRECT_CHANNEL_PREFIX = "dm_";
export const isDirectChannel = (channel: string) => channel.startsWith(DIRECT_CHANNEL_PREFIX);
/** El id sale de la pareja: da igual quién la abra, siempre es la misma. */
export const directChannelId = (a: string, b: string) => `${DIRECT_CHANNEL_PREFIX}${[a, b].sort().join("_")}`;
/** Los que tienen fila propia en la base (equipo, cliente o directo). */
export const isStoredChannel = (channel: string) =>
  isCustomChannel(channel) || isClientChannel(channel) || isDirectChannel(channel);
export const isProjectChannel = (channel: string) => channel !== GENERAL_CHANNEL && !isStoredChannel(channel);
export const MAX_CHANNEL_NAME_LENGTH = 60;

export type ChannelKind = "general" | "direct" | "custom" | "client" | "project";

export const MAX_MESSAGE_LENGTH = 4000;
export const MESSAGE_PAGE_SIZE = 50;
export const MAX_MESSAGE_FILES = 10;
/** Lo que suman los archivos de un mensaje: es lo que admite una sola petición. */
export const MAX_MESSAGE_FILES_BYTES = 100 * 1024 * 1024;
/** Cabecera que exige la subida: otra web no puede ponerla sin permiso CORS. */
export const CHAT_UPLOAD_HEADER = "x-chat-upload";

export type ChatMessage = {
  id: string;
  channel: string;
  authorId: string;
  authorName: string;
  fromClient: boolean;
  body: string;
  attachments: ChatAttachment[];
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  /** Anuncio automático: no se edita ni se borra. */
  system: boolean;
  /** Si es una respuesta: el mensaje que abre el hilo y cuándo se escribió. */
  parentId: string | null;
  rootCreatedAt: string | null;
  /** Respuestas sin borrar y quiénes las escribieron. */
  replyCount: number;
  repliers: string[];
  /** Hay respuestas sin ver en un hilo en el que participa quien mira. */
  newReplies?: boolean;
  reactions: ChatReaction[];
};

export type ChatReaction = { type: ReactionType; userId: string; name: string };

/** Cómo se guarda hasta dónde se ha leído un hilo, junto a lo leído por canal. */
export const threadReadKey = (rootId: string) => `t:${rootId}`;

export type ChatAttachment = { type: "file"; url: string; name: string };

export type ChatStatusFeed = { taskStatus: boolean; ticketStatus: boolean };

export type ChatChannel = {
  channel: string;
  kind: ChannelKind;
  /** El proyecto de un canal con el cliente. */
  projectId?: string;
  name: string;
  isPrivate: boolean;
  lastMessageAt: string | null;
  unread: number;
  /** Respuestas sin leer en hilos en los que participa. */
  threadUnread: number;
};

/** Todo lo que tiene pendiente en un canal. */
export const pendingIn = (c: ChatChannel) => c.unread + c.threadUnread;

export type ChatPerson = { id: string; name: string; isClient?: boolean };

export type ChatEvent =
  | { type: "message"; message: ChatMessage }
  | { type: "update"; message: ChatMessage }
  /** Se creó, cambió o borró un canal: hay que volver a pedir la lista y el acceso. */
  | { type: "channels" }
  /** Alguien leyó un canal; solo le llega a sus propias pestañas. */
  | { type: "read"; channel: string; userId: string }
  /** Alguien leyó un hilo; igual, solo para sus pestañas. */
  | { type: "thread-read"; userId: string };

/**
 * Lo que anuncia un canal mientras nadie lo cambie: el de un proyecto, sus
 * tareas; el General nada, para que no se llene con lo de todos.
 */
export const defaultStatusFeed = (channel: string): ChatStatusFeed => ({
  taskStatus: isProjectChannel(channel),
  ticketStatus: false,
});
