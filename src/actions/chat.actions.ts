"use server";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  canAccessChannel,
  canConfigureChannel,
  currentChatActor,
  eligibleClients,
  visibleSince,
} from "@/lib/chat/access";
import { publishChat } from "@/lib/chat/bus";
import { chatLink, notifyChatMentions } from "@/lib/chat/mentions";
import { channelOf, findThreadRoot, messageSelect, toChatMessage } from "@/lib/chat/queries";
import { EMPTY_MESSAGE, NO_ACCESS, postChatMessage, publishThreadRoot, removeChatFiles, textSchema } from "@/lib/chat/send";
import {
  CLIENT_CHANNEL_PREFIX,
  CUSTOM_CHANNEL_PREFIX,
  directChannelId,
  GENERAL_CHANNEL,
  isClientChannel,
  isCustomChannel,
  MAX_CHANNEL_NAME_LENGTH,
  threadReadKey,
} from "@/lib/chat/types";
import { extractMentionIds } from "@/lib/comments";
import { isStaff } from "@/lib/roles";

export async function sendChatMessage(channel: string, body: string, parentId?: string) {
  return postChatMessage(channel, body, [], parentId);
}

/** El mensaje, si quien pide el cambio es su autor y sigue en el canal. */
async function findOwnMessage(messageId: string) {
  const actor = await currentChatActor();
  if (!actor) return null;
  const row = await prisma.teamMessage.findFirst({
    where: { id: messageId, authorId: actor.id, deletedAt: null, isSystem: false },
    select: messageSelect,
  });
  if (!row || !(await canAccessChannel(actor, channelOf(row)))) return null;
  const since = await visibleSince(actor, channelOf(row));
  // De un hilo, lo que cuenta es desde cuándo se ve el mensaje que lo abre
  if (since && (row.parent?.createdAt ?? row.createdAt) < since) return null;
  return { actor, row };
}

export async function editChatMessage(messageId: string, body: string) {
  const own = await findOwnMessage(messageId);
  if (!own) return { error: "No puedes editar este mensaje." };

  const parsed = textSchema.safeParse(body);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  // Con archivos, el texto se puede quitar del todo
  if (!parsed.data && own.row.attachments.length === 0) return { error: EMPTY_MESSAGE };

  const row = await prisma.teamMessage.update({
    where: { id: messageId },
    data: { body: parsed.data, editedAt: new Date() },
    select: messageSelect,
  });
  const message = toChatMessage(row);
  publishChat({ type: "update", message });

  // Solo se avisa a quien se menciona por primera vez al editar
  const before = new Set(extractMentionIds(own.row.body));
  const added = extractMentionIds(parsed.data).filter((id) => !before.has(id));
  const thread = own.row.parentId
    ? await prisma.teamMessage.findUnique({ where: { id: own.row.parentId }, select: { id: true, authorId: true, createdAt: true } })
    : null;
  await notifyChatMentions(own.actor, message.channel, added, thread ?? undefined)
    .catch((err) => console.error("[chat] no se pudo avisar de una mención", err));

  return { message };
}

export async function deleteChatMessage(messageId: string) {
  const own = await findOwnMessage(messageId);
  if (!own) return { error: "No puedes borrar este mensaje." };

  // Queda el hueco en la conversación, pero el texto y los archivos se borran de verdad
  const files = await prisma.teamMessageAttachment.findMany({ where: { messageId }, select: { storagePath: true } });
  const row = await prisma.teamMessage.update({
    where: { id: messageId },
    data: { body: "", deletedAt: new Date(), attachments: { deleteMany: {} }, reactions: { deleteMany: {} } },
    select: messageSelect,
  });
  await removeChatFiles(files.map((f) => f.storagePath));
  const message = toChatMessage(row);
  publishChat({ type: "update", message });
  if (row.parentId) await publishThreadRoot(row.parentId);
  return { message };
}

const reactionSchema = z.enum(["LIKE", "GENIO", "DISLIKE", "REVISANDO"]);

/**
 * Pone, cambia o quita la reacción de alguien a un mensaje que puede ver: una por
 * persona, y repetir la misma la quita. No avisa a nadie.
 */
export async function toggleChatReaction(messageId: string, type: z.infer<typeof reactionSchema>) {
  const failed = "No puedes reaccionar a este mensaje.";
  const actor = await currentChatActor();
  const parsed = reactionSchema.safeParse(type);
  if (!actor || !parsed.success) return { error: failed };
  const found = await prisma.teamMessage.findFirst({
    where: { id: z.string().parse(messageId), deletedAt: null, isSystem: false },
    select: messageSelect,
  });
  if (!found || !(await canAccessChannel(actor, channelOf(found)))) return { error: failed };
  const since = await visibleSince(actor, channelOf(found));
  if (since && (found.parent?.createdAt ?? found.createdAt) < since) return { error: failed };

  const key = { messageId: found.id, userId: actor.id };
  const removed = await prisma.teamMessageReaction.deleteMany({ where: { ...key, type: parsed.data } });
  if (removed.count === 0) {
    await prisma.teamMessageReaction.upsert({
      where: { messageId_userId: key },
      create: { ...key, type: parsed.data },
      update: { type: parsed.data },
    });
  }

  const row = await prisma.teamMessage.findUniqueOrThrow({ where: { id: found.id }, select: messageSelect });
  const message = toChatMessage(row);
  publishChat({ type: "update", message });
  return { message };
}

const statusFeedSchema = z.object({ taskStatus: z.boolean(), ticketStatus: z.boolean() });

export async function saveChatStatusFeed(channel: string, input: z.infer<typeof statusFeedSchema>) {
  const actor = await currentChatActor();
  if (!actor || !(await canConfigureChannel(actor, channel))) return { error: "No puedes cambiar los avisos de este chat." };

  const parsed = statusFeedSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const data = {
    taskStatus: parsed.data.taskStatus,
    // Los tickets solo se anuncian en el General
    ticketStatus: channel === GENERAL_CHANNEL && parsed.data.ticketStatus,
  };
  await prisma.teamChatSetting.upsert({ where: { channel }, create: { channel, ...data }, update: data });
  return { success: true };
}

/** Leer la conversación también apaga sus avisos de la campana. */
async function readChatNotifications(userId: string, link: string) {
  await prisma.notification.updateMany({
    where: { userId, isRead: false, link },
    data: { isRead: true, readAt: new Date() },
  });
}

export async function markChatRead(channel: string) {
  const actor = await currentChatActor();
  if (!actor || !(await canAccessChannel(actor, channel))) return { error: NO_ACCESS };

  const lastReadAt = new Date();
  await prisma.teamChatRead.upsert({
    where: { userId_channel: { userId: actor.id, channel } },
    create: { userId: actor.id, channel, lastReadAt },
    update: { lastReadAt },
  });
  await readChatNotifications(actor.id, chatLink(channel));
  publishChat({ type: "read", channel, userId: actor.id });
  return { success: true };
}

/** Hasta dónde ha leído alguien un hilo: apaga su marca de respuestas nuevas. */
export async function markThreadRead(channel: string, rootId: string) {
  const actor = await currentChatActor();
  if (!actor || !(await canAccessChannel(actor, channel))) return { error: NO_ACCESS };
  const since = await visibleSince(actor, channel);
  if (!(await findThreadRoot(channel, rootId, since))) return { error: NO_ACCESS };

  const key = threadReadKey(rootId);
  const lastReadAt = new Date();
  await prisma.teamChatRead.upsert({
    where: { userId_channel: { userId: actor.id, channel: key } },
    create: { userId: actor.id, channel: key, lastReadAt },
    update: { lastReadAt },
  });
  await readChatNotifications(actor.id, chatLink(channel, rootId));
  publishChat({ type: "thread-read", userId: actor.id });
  return { success: true };
}

// ── Mensajes directos: los abre cualquiera del equipo ──

/**
 * La conversación con alguien del equipo; la crea la primera vez. No se anuncia:
 * a la otra persona le aparece cuando le llega el primer mensaje.
 */
export async function openDirectChat(userId: string) {
  const actor = await currentChatActor();
  if (!actor || !isStaff(actor.role)) return { error: NO_ACCESS };
  const other = await prisma.user.findFirst({
    where: { id: z.string().parse(userId), isActive: true, role: { in: ["ADMINISTRADOR", "COLABORADOR"] } },
    select: { id: true },
  });
  if (!other || other.id === actor.id) return { error: "No puedes abrir un chat con esa persona." };

  const id = directChannelId(actor.id, other.id);
  // Sin fallar si ya existe, aunque los dos la abran a la vez
  await prisma.$transaction([
    prisma.teamChannel.createMany({ data: [{ id, name: "" }], skipDuplicates: true }),
    prisma.teamChannelMember.createMany({
      data: [actor.id, other.id].map((memberId) => ({ channelId: id, userId: memberId })),
      skipDuplicates: true,
    }),
  ]);
  return { channel: id };
}

// ── Canales propios: solo los administran los administradores ──

const NOT_ADMIN = "Solo un administrador puede gestionar canales.";

const channelSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Ponle un nombre al canal.")
    .max(MAX_CHANNEL_NAME_LENGTH, `El nombre no puede pasar de ${MAX_CHANNEL_NAME_LENGTH} caracteres.`),
  memberIds: z.array(z.string()).max(500),
});

type ChannelInput = z.infer<typeof channelSchema>;

async function currentChatAdmin() {
  const actor = await currentChatActor();
  return actor?.role === "ADMINISTRADOR" ? actor : null;
}

/** Valida el nombre y deja como miembros solo a gente del equipo que exista. */
async function parseChannel(input: ChannelInput, id?: string) {
  const parsed = channelSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { name } = parsed.data;

  const repeated = await prisma.teamChannel.count({
    where: { name: { equals: name, mode: "insensitive" }, ...(id ? { id: { not: id } } : {}) },
  });
  if (repeated || name.toLowerCase() === GENERAL_CHANNEL) return { error: "Ya hay un canal con ese nombre." };

  const members = await prisma.user.findMany({
    where: { id: { in: parsed.data.memberIds }, role: { in: ["ADMINISTRADOR", "COLABORADOR"] } },
    select: { id: true },
  });
  return { name, members: members.map((m) => ({ userId: m.id })) };
}

/** Cambia los miembros sin tocar a quienes siguen: conservan desde cuándo están. */
async function saveMembers(channelId: string, userIds: string[], name?: string) {
  await prisma.$transaction([
    prisma.teamChannelMember.deleteMany({ where: { channelId, userId: { notIn: userIds } } }),
    prisma.teamChannelMember.createMany({ data: userIds.map((userId) => ({ channelId, userId })), skipDuplicates: true }),
    ...(name ? [prisma.teamChannel.update({ where: { id: channelId }, data: { name } })] : []),
  ]);
}

/** Abre el canal con el cliente de un proyecto, o cambia qué clientes están en él. */
export async function saveClientChannel(projectId: string, memberIds: string[]) {
  const actor = await currentChatAdmin();
  if (!actor || !(await canAccessChannel(actor, projectId))) return { error: NOT_ADMIN };
  const project = await prisma.project.findFirst({
    where: { id: projectId, isDraft: false },
    select: { name: true, clientChannel: { select: { id: true } } },
  });
  if (!project) return { error: "Publica el proyecto antes de abrirle un chat al cliente." };

  const wanted = new Set(z.array(z.string()).max(200).parse(memberIds));
  const ids = (await eligibleClients(projectId)).filter((c) => wanted.has(c.id)).map((c) => c.id);

  let id = project.clientChannel?.id;
  if (id) {
    await saveMembers(id, ids);
  } else {
    if (ids.length === 0) return { error: "Elige al menos un cliente." };
    id = `${CLIENT_CHANNEL_PREFIX}${crypto.randomUUID()}`;
    await prisma.teamChannel.create({
      data: { id, projectId, name: project.name, members: { create: ids.map((userId) => ({ userId })) } },
    });
  }
  publishChat({ type: "channels" });
  return { channel: id };
}

export async function createChatChannel(input: ChannelInput) {
  const actor = await currentChatAdmin();
  if (!actor) return { error: NOT_ADMIN };
  const data = await parseChannel(input);
  if ("error" in data) return { error: data.error };

  // Quien lo crea queda como miembro: seguirá dentro aunque deje de ser administrador
  const members = data.members.some((m) => m.userId === actor.id) ? data.members : [...data.members, { userId: actor.id }];
  const id = `${CUSTOM_CHANNEL_PREFIX}${crypto.randomUUID()}`;
  await prisma.teamChannel.create({ data: { id, name: data.name, members: { create: members } } });
  publishChat({ type: "channels" });
  return { channel: id };
}

export async function updateChatChannel(id: string, input: ChannelInput) {
  if (!(await currentChatAdmin())) return { error: NOT_ADMIN };
  if (!isCustomChannel(id) || !(await prisma.teamChannel.count({ where: { id } }))) return { error: "Ese canal ya no existe." };
  const data = await parseChannel(input, id);
  if ("error" in data) return { error: data.error };

  await saveMembers(id, data.members.map((m) => m.userId), data.name);
  publishChat({ type: "channels" });
  return { channel: id };
}

export async function deleteChatChannel(id: string) {
  if (!(await currentChatAdmin())) return { error: NOT_ADMIN };
  // Un directo no es un canal que se administre
  if (!isCustomChannel(id) && !isClientChannel(id)) return { error: "Ese canal no se puede eliminar." };
  const files = await prisma.teamMessageAttachment.findMany({
    where: { message: { channelId: id } },
    select: { storagePath: true },
  });
  // Los mensajes y los miembros se van con el canal
  await prisma.$transaction([
    prisma.teamChatRead.deleteMany({ where: { channel: id } }),
    prisma.teamChannel.deleteMany({ where: { id } }),
  ]);
  await removeChatFiles(files.map((f) => f.storagePath));
  publishChat({ type: "channels" });
  return { success: true };
}
