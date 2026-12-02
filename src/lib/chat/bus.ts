/**
 * Reparte los eventos del chat a las conexiones abiertas.
 *
 * Vive en memoria, así que solo sirve con **un** proceso de la app (PM2 en modo
 * `fork`). Para correr varios hay que cambiar este archivo por `LISTEN/NOTIFY`
 * de PostgreSQL o por Redis; el resto del chat no se entera.
 *
 * Va colgado de `globalThis` porque Next puede empaquetar por separado las
 * Server Actions (que publican) y la ruta del stream (que escucha).
 */

import type { ChatEvent } from "./types";

type Listener = (event: ChatEvent) => void;

const globalForChat = globalThis as unknown as { chatListeners?: Set<Listener> };
const listeners = (globalForChat.chatListeners ??= new Set<Listener>());

export function subscribeChat(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function publishChat(event: ChatEvent): void {
  for (const listener of listeners) {
    try {
      listener(event);
    } catch (err) {
      console.error("[chat] fallo al repartir un evento", err);
    }
  }
}
