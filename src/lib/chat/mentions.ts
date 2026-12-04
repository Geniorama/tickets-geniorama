import { prisma } from "@/lib/prisma";
import { notifyMany } from "@/lib/notify";
import { channelPeople, type ChatActor } from "./access";
import { GENERAL_CHANNEL, isClientChannel, isCustomChannel, isDirectChannel } from "./types";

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
export async function notifyChatMentions(actor: ChatActor, channel: string, ids: string[]) {
  // En un directo avisa el propio mensaje (ver notifyDirectMessage)
  if (isDirectChannel(channel)) return;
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

  const read = await prisma.teamChatRead.findUnique({ where: { userId_channel: { userId: recipient.id, channel } } });
  if (read && Date.now() - read.lastReadAt.getTime() < STILL_THERE_MS) return;

  const pending = await prisma.teamMessage.count({
    where: {
      channelId: channel,
      authorId: actor.id,
      deletedAt: null,
      ...(read ? { createdAt: { gt: read.lastReadAt } } : {}),
    },
  });
  if (pending !== 1) return;

  await notifyMany(
    [recipient.id],
    "chat_direct",
    `${actor.name} te escribió`,
    "Tienes un mensaje directo en el chat",
    `/chat?c=${encodeURIComponent(channel)}`,
    true,
  );
}
