/** Lo que comparten la conversación y sus hilos al pintar mensajes. Solo navegador. */

import type { ChatMessage } from "./types";

/** Junta dos listas por id (gana la nueva) y las deja en orden. */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]) {
  const byId = new Map(current.map((m) => [m.id, m]));
  // Lo que llega en vivo no sabe qué ha visto cada quien: eso se conserva
  for (const m of incoming) byId.set(m.id, { ...m, newReplies: m.newReplies ?? byId.get(m.id)?.newReplies });
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" });

/** Los mensajes seguidos de la misma persona van sin repetir el nombre. */
export const isGrouped = (prev: ChatMessage, m: ChatMessage) =>
  !m.system && !prev.system && prev.authorId === m.authorId && Date.parse(m.createdAt) - Date.parse(prev.createdAt) < 5 * 60_000;
