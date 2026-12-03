import { prisma } from "@/lib/prisma";
import { notifyMany } from "@/lib/notify";
import { channelPeople, type ChatActor } from "./access";
import { GENERAL_CHANNEL, isClientChannel, isCustomChannel } from "./types";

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
