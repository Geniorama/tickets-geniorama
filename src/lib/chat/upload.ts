import { CHAT_UPLOAD_HEADER, type ChatMessage } from "./types";

const FAILED = "No se pudieron enviar los archivos. Revisa tu conexión e intenta de nuevo.";

/** Envía desde el navegador un mensaje con archivos. Nunca lanza. */
export async function uploadChatMessage(
  channel: string,
  body: string,
  files: File[],
  parentId?: string,
): Promise<{ message?: ChatMessage; error?: string }> {
  const form = new FormData();
  if (parentId) form.set("parent", parentId);
  form.set("channel", channel);
  form.set("body", body);
  for (const file of files) form.append("files", file);
  try {
    const res = await fetch("/api/chat/messages", { method: "POST", headers: { [CHAT_UPLOAD_HEADER]: "1" }, body: form });
    // Una sesión caducada o un proxy responden con HTML
    if (!res.headers.get("content-type")?.includes("application/json")) return { error: FAILED };
    return await res.json();
  } catch {
    return { error: FAILED };
  }
}
