"use server";

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  canAccessChannel,
  canConfigureChannel,
  channelPeople,
  currentChatActor,
  eligibleClients,
  visibleSince,
  type ChatActor,
} from "@/lib/chat/access";
import { publishChat } from "@/lib/chat/bus";
import { channelColumns, channelOf, messageSelect, toChatMessage } from "@/lib/chat/queries";
import {
  CLIENT_CHANNEL_PREFIX,
  CUSTOM_CHANNEL_PREFIX,
  GENERAL_CHANNEL,
  isClientChannel,
  isCustomChannel,
  MAX_CHANNEL_NAME_LENGTH,
  MAX_MESSAGE_LENGTH,
} from "@/lib/chat/types";
import { extractMentionIds } from "@/lib/comments";
import { notifyMany } from "@/lib/notify";

const NO_ACCESS = "No tienes acceso a este chat.";

const bodySchema = z
  .string()
  .trim()
  .min(1, "Escribe un mensaje.")
  .max(MAX_MESSAGE_LENGTH, `El mensaje no puede pasar de ${MAX_MESSAGE_LENGTH} caracteres.`);

async function channelDescription(channel: string) {
  if (channel === GENERAL_CHANNEL) return "En el chat general";
  const query = { where: { id: channel }, select: { name: true } };
  if (isCustomChannel(channel)) return `En el canal "${(await prisma.teamChannel.findUnique(query))?.name}"`;
  if (isClientChannel(channel)) return `En el chat con el cliente de "${(await prisma.teamChannel.findUnique(query))?.name}"`;
  return `En el chat del proyecto "${(await prisma.project.findUnique(query))?.name}"`;
}

/**
 * Campana y push para los mencionados que están en el canal. Sin correo ni
 * Google Chat: el tipo `chat_mention` tampoco dispara WhatsApp, y lo que se
 * habla en un proyecto privado no debe salir de él.
 */
async function notifyChatMentions(actor: ChatActor, channel: string, ids: string[]) {
  const mentioned = ids.filter((id) => id !== actor.id);
  if (mentioned.length === 0) return;

  const inChannel = new Set((await channelPeople(channel)).map((p) => p.id));
  const recipients = mentioned.filter((id) => inChannel.has(id));
  if (recipients.length === 0) return;

  await notifyMany(
    recipients,
    "chat_mention",
    `${actor.name} te mencionó en el chat`,
    await channelDescription(channel),
    `/chat?c=${encodeURIComponent(channel)}`,
    true,
  );
}

export async function sendChatMessage(channel: string, body: string) {
  const actor = await currentChatActor();
  if (!actor || !(await canAccessChannel(actor, channel))) return { error: NO_ACCESS };

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const row = await prisma.teamMessage.create({
    data: { ...channelColumns(channel), authorId: actor.id, body: parsed.data },
    select: messageSelect,
  });
  const message = toChatMessage(row);
  publishChat({ type: "message", message });
  // El mensaje ya salió: un fallo al avisar no debe hacer que parezca que no
  await notifyChatMentions(actor, channel, extractMentionIds(parsed.data)).catch((err) =>
    console.error("[chat] no se pudo avisar de una mención", err),
  );

  return { message };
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
  if (since && row.createdAt < since) return null;
  return { actor, row };
}

export async function editChatMessage(messageId: string, body: string) {
  const own = await findOwnMessage(messageId);
  if (!own) return { error: "No puedes editar este mensaje." };

  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const row = await prisma.teamMessage.update({
    where: { id: messageId },
    data: { body: parsed.data, editedAt: new Date() },
    select: messageSelect,
  });
  const message = toChatMessage(row);
  publishChat({ type: "update", message });

  // Solo se avisa a quien se menciona por primera vez al editar
  const before = new Set(extractMentionIds(own.row.body));
  await notifyChatMentions(own.actor, message.channel, extractMentionIds(parsed.data).filter((id) => !before.has(id)))
    .catch((err) => console.error("[chat] no se pudo avisar de una mención", err));

  return { message };
}

export async function deleteChatMessage(messageId: string) {
  const own = await findOwnMessage(messageId);
  if (!own) return { error: "No puedes borrar este mensaje." };

  // Queda el hueco en la conversación, pero el texto se borra de verdad
  const row = await prisma.teamMessage.update({
    where: { id: messageId },
    data: { body: "", deletedAt: new Date() },
    select: messageSelect,
  });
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

export async function markChatRead(channel: string) {
  const actor = await currentChatActor();
  if (!actor || !(await canAccessChannel(actor, channel))) return { error: NO_ACCESS };

  const lastReadAt = new Date();
  await prisma.teamChatRead.upsert({
    where: { userId_channel: { userId: actor.id, channel } },
    create: { userId: actor.id, channel, lastReadAt },
    update: { lastReadAt },
  });
  publishChat({ type: "read", channel, userId: actor.id });
  return { success: true };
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
  // Los mensajes y los miembros se van con el canal
  await prisma.$transaction([
    prisma.teamChatRead.deleteMany({ where: { channel: id } }),
    prisma.teamChannel.deleteMany({ where: { id } }),
  ]);
  publishChat({ type: "channels" });
  return { success: true };
}
