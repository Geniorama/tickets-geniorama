/**
 * Enviar un mensaje, con o sin archivos. Lo usan el Server Action (solo texto) y
 * la ruta de subida, para que las reglas sean las mismas por los dos lados.
 */

import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { isStaff } from "@/lib/roles";
import { deleteFile, uploadChatFile, validateFile } from "@/lib/s3";
import { canAccessChannel, currentChatActor, visibleSince, type ChatActor } from "./access";
import { publishChat } from "./bus";
import { pickChatFiles } from "./files";
import { notifyChatMentions, notifyDirectMessage, notifyThreadReply } from "./mentions";
import { channelColumns, findThreadRoot, messageSelect, toChatMessage } from "./queries";
import { isDirectChannel, MAX_MESSAGE_LENGTH, type ChatMessage } from "./types";
import { extractMentionIds } from "@/lib/comments";

export const NO_ACCESS = "No tienes acceso a este chat.";

export const textSchema = z
  .string()
  .trim()
  .max(MAX_MESSAGE_LENGTH, `El mensaje no puede pasar de ${MAX_MESSAGE_LENGTH} caracteres.`);

export const EMPTY_MESSAGE = "Escribe un mensaje.";

/** Una respuesta cambia el contador del mensaje que abre su hilo. */
export async function publishThreadRoot(rootId: string) {
  const row = await prisma.teamMessage.findUnique({ where: { id: rootId }, select: messageSelect });
  if (row) publishChat({ type: "update", message: toChatMessage(row) });
}

type Uploaded = { url: string; name: string; storagePath: string; position: number };

/** Borra de R2 sin hacer fallar a quien llama: como mucho queda un archivo huérfano. */
export async function removeChatFiles(storagePaths: string[]) {
  const results = await Promise.allSettled(storagePaths.map((path) => deleteFile(path)));
  for (const r of results) {
    if (r.status === "rejected") console.error("[chat] no se pudo borrar un archivo", r.reason);
  }
}

/** Todos o ninguno: un mensaje no sale con la mitad de sus archivos. */
async function uploadAll(actor: ChatActor, channel: string, files: File[]): Promise<{ uploaded: Uploaded[] } | { error: string }> {
  const picked = pickChatFiles([], files, !isStaff(actor.role));
  if (picked.errors.length) return { error: picked.errors.join("\n") };
  for (const file of files) {
    const invalid = validateFile(file);
    if (invalid) return { error: `«${file.name}»: ${invalid}` };
  }

  const uploaded: Uploaded[] = [];
  for (const [position, file] of files.entries()) {
    try {
      const { storagePath, fileUrl } = await uploadChatFile(file, channel);
      uploaded.push({ url: fileUrl, name: file.name, storagePath, position });
    } catch (err) {
      console.error("[chat] no se pudo subir un archivo", err);
      await removeChatFiles(uploaded.map((u) => u.storagePath));
      return { error: `No se pudo subir «${file.name}». Intenta de nuevo.` };
    }
  }
  return { uploaded };
}

export async function postChatMessage(
  channel: string,
  body: string,
  files: File[] = [],
  parentId?: string,
): Promise<{ message: ChatMessage; error?: undefined } | { error: string; message?: undefined }> {
  const actor = await currentChatActor();
  if (!actor || !(await canAccessChannel(actor, channel))) return { error: NO_ACCESS };

  const parsed = textSchema.safeParse(body);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (!parsed.data && files.length === 0) return { error: EMPTY_MESSAGE };

  // Solo se responde en un hilo de este canal que quien escribe pueda ver
  const root = parentId ? await findThreadRoot(channel, parentId, await visibleSince(actor, channel)) : null;
  if (parentId && (!root || (root.deletedAt && root.replies.length === 0))) {
    return { error: "Ese mensaje ya no admite respuestas." };
  }

  const result = await uploadAll(actor, channel, files);
  if ("error" in result) return result;

  const row = await prisma.teamMessage
    .create({
      data: {
        ...channelColumns(channel),
        authorId: actor.id,
        body: parsed.data,
        ...(root ? { parentId: root.id } : {}),
        ...(result.uploaded.length ? { attachments: { create: result.uploaded } } : {}),
      },
      select: messageSelect,
    })
    .catch(async (err) => {
      await removeChatFiles(result.uploaded.map((u) => u.storagePath));
      throw err;
    });
  const message = toChatMessage(row);
  publishChat({ type: "message", message });
  // El mensaje ya salió: un fallo al avisar no debe hacer que parezca que no
  const mentioned = extractMentionIds(parsed.data);
  const notices = root
    ? [publishThreadRoot(root.id), notifyChatMentions(actor, channel, mentioned, root), notifyThreadReply(actor, channel, root, mentioned)]
    : [isDirectChannel(channel) ? notifyDirectMessage(actor, channel) : notifyChatMentions(actor, channel, mentioned)];
  await Promise.all(notices).catch((err) => console.error("[chat] no se pudo avisar de un mensaje", err));

  return { message };
}
