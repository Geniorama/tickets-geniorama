/** Qué se puede adjuntar en el chat. Lo comprueban el navegador y el servidor. */

import { FILE_RULES, formatFileSize, splitFiles } from "@/lib/file-rules";
import { MAX_MESSAGE_FILES, MAX_MESSAGE_FILES_BYTES } from "./types";

/** Lo mismo que en la ficha de un ticket (un cliente, solo lo suyo), más audio. */
export const chatFileRule = (isClient: boolean) => (isClient ? FILE_RULES.chatClient : FILE_RULES.chat);

/**
 * Añade los archivos elegidos a los que ya estaban. Los que no entran se
 * explican, uno por línea, sin descartar a los demás.
 */
export function pickChatFiles(current: File[], picked: File[], isClient: boolean): { files: File[]; errors: string[] } {
  const { valid, errors } = splitFiles(picked, chatFileRule(isClient));
  const files = [...current];
  let total = files.reduce((sum, f) => sum + f.size, 0);
  for (const file of valid) {
    if (files.length >= MAX_MESSAGE_FILES) {
      errors.push(`«${file.name}» no entra: máximo ${MAX_MESSAGE_FILES} archivos por mensaje.`);
    } else if (total + file.size > MAX_MESSAGE_FILES_BYTES) {
      errors.push(`«${file.name}» no entra: un mensaje no puede pasar de ${formatFileSize(MAX_MESSAGE_FILES_BYTES)} en total.`);
    } else {
      files.push(file);
      total += file.size;
    }
  }
  return { files, errors };
}
