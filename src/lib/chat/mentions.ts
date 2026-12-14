import { prisma } from "@/lib/prisma";
import { notifyMany } from "@/lib/notify";
import type { Prisma } from "@/generated/prisma";
import { channelPeople, clientsJoinedAfter, type ChatActor } from "./access";
import { GENERAL_CHANNEL, isClientChannel, isCustomChannel, isDirectChannel, threadReadKey } from "./types";

/** El mensaje que abre el hilo en el que se escribe. */
export type ThreadRef = { id: string; authorId: string; createdAt: Date };

export const chatLink = (channel: string, rootId?: string) =>
  `/chat?c=${encodeURIComponent(channel)}${rootId ? `&t=${encodeURIComponent(rootId)}` : ""}`;

/** A quiénes de un canal se les puede avisar; en un hilo, solo a quienes lo ven. */
async function reachable(channel: string, thread?: ThreadRef) {
  const [people, outside] = await Promise.all([
    channelPeople(channel),
    thread ? clientsJoinedAfter(channel, thread.createdAt) : [],
  ]);
  const hidden = new Set(outside);
  return people.filter((p) => !hidden.has(p.id));
}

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
export async function notifyChatMentions(actor: ChatActor, channel: string, ids: string[], thread?: ThreadRef) {
  // En un directo avisa el propio mensaje (ver notifyDirectMessage y notifyThreadReply)
  if (isDirectChannel(channel)) return;
  const mentioned = ids.filter((id) => id !== actor.id);
  if (mentioned.length === 0) return;

  const inChannel = new Set((await reachable(channel, thread)).map((p) => p.id));
  const recipients = mentioned.filter((id) => inChannel.has(id));
  if (recipients.length === 0) return;

  await notifyMany(
    recipients,
    "chat_mention",
    `${actor.name} te mencionó en el chat`,
    await channelDescription(channel),
    chatLink(channel, thread?.id),
    true,
  );
}

/** Tras leer, cuánto se da por hecho que la persona sigue en la conversación. */
const STILL_THERE_MS = 2 * 60_000;

/**
 * Campana y push al otro de un directo, una vez por tanda: solo con el primer
 * mensaje que se le queda sin leer, y no si la estaba leyendo hace un momento.
 * Como las menciones, sin el texto y sin correo, WhatsApp ni Google Chat.
 */
export async function notifyDirectMessage(actor: ChatActor, channel: string) {
  const recipient = (await channelPeople(channel)).find((p) => p.id !== actor.id);
  if (!recipient) return;

  if (!(await startsBatch(recipient.id, channel, { channelId: channel, parentId: null, authorId: actor.id }))) return;

  await notifyMany(
    [recipient.id],
    "chat_direct",
    `${actor.name} te escribió`,
    "Tienes un mensaje directo en el chat",
    chatLink(channel),
    true,
  );
}

/**
 * Si el mensaje recién escrito es el primero que `userId` se queda sin leer de
 * lo que describe `where`, y no lo estaba leyendo hace un momento.
 */
async function startsBatch(userId: string, readKey: string, where: Prisma.TeamMessageWhereInput) {
  const read = await prisma.teamChatRead.findUnique({ where: { userId_channel: { userId, channel: readKey } } });
  if (read && Date.now() - read.lastReadAt.getTime() < STILL_THERE_MS) return false;
  const pending = await prisma.teamMessage.count({
    where: { ...where, deletedAt: null, ...(read ? { createdAt: { gt: read.lastReadAt } } : {}) },
  });
  return pending === 1;
}

/**
 * Campana y push a quienes participan en un hilo (quien lo abrió y quienes han
 * respondido; en un directo, la otra persona), con la misma regla de una vez por
 * tanda. A quien se menciona ya le llega la mención.
 */
export async function notifyThreadReply(actor: ChatActor, channel: string, thread: ThreadRef, mentioned: string[]) {
  const [people, replies] = await Promise.all([
    reachable(channel, thread),
    prisma.teamMessage.findMany({ where: { parentId: thread.id, deletedAt: null }, select: { authorId: true }, distinct: ["authorId"] }),
  ]);
  const involved = new Set([thread.authorId, ...replies.map((r) => r.authorId)]);
  const direct = isDirectChannel(channel);
  // En un directo las menciones no avisan aparte
  const skip = new Set([actor.id, ...(direct ? [] : mentioned)]);

  const candidates = people.filter((p) => !skip.has(p.id) && (direct || involved.has(p.id))).map((p) => p.id);
  const batch = await Promise.all(
    candidates.map((id) => startsBatch(id, threadReadKey(thread.id), { parentId: thread.id, authorId: { not: id } })),
  );
  const recipients = candidates.filter((_, i) => batch[i]);
  if (recipients.length === 0) return;

  await notifyMany(
    recipients,
    "chat_reply",
    `${actor.name} respondió en un hilo`,
    direct ? "En un mensaje directo" : await channelDescription(channel),
    chatLink(channel, thread.id),
    true,
  );
}
