/**
 * La conexión en tiempo real del chat (Server-Sent Events). Una por pestaña:
 * por aquí llegan los mensajes de todos los canales a los que entra quien la
 * abre.
 *
 * No consulta la base en bucle ni retiene conexiones: solo comprueba el acceso
 * cuando llega un evento de un canal, y recuerda la respuesta un rato.
 */

import type { NextRequest } from "next/server";
import { canAccessChannel, currentChatActor, findChatActor, visibleSince } from "@/lib/chat/access";
import { subscribeChat } from "@/lib/chat/bus";
import type { ChatEvent } from "@/lib/chat/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Menos que el corte por silencio de Nginx (60 s) y de Cloudflare (100 s). */
const HEARTBEAT_MS = 25_000;
/** Cada tanto se cierra para que el navegador reconecte y se vuelva a mirar la sesión. */
const MAX_LIFETIME_MS = 30 * 60_000;
/** Cuánto vale una comprobación de acceso: lo que tarda en notarse si se retira. */
const ACCESS_TTL_MS = 60_000;

export async function GET(req: NextRequest) {
  const actor = await currentChatActor();
  if (!actor) return new Response("Sin acceso", { status: 403 });
  const userId = actor.id;

  const encoder = new TextEncoder();
  /** null: no entra; si no, desde cuándo ve (en ISO; vacío es sin límite). */
  type Access = Promise<string | null>;
  const access = new Map<string, { allowed: Access; at: number }>();

  function allowed(channel: string): Access {
    const cached = access.get(channel);
    if (cached && Date.now() - cached.at < ACCESS_TTL_MS) return cached.allowed;
    const result = findChatActor(userId)
      .then(async (a) => (a && (await canAccessChannel(a, channel)) ? ((await visibleSince(a, channel))?.toISOString() ?? "") : null))
      .catch(() => {
        access.delete(channel);
        return null;
      });
    access.set(channel, { allowed: result, at: Date.now() });
    return result;
  }

  let close = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          close();
        }
      };
      const send = (event: ChatEvent) => write(`data: ${JSON.stringify(event)}\n\n`);

      // En cadena, para que comprobar el acceso no desordene los mensajes
      let queue = Promise.resolve();
      const unsubscribe = subscribeChat((event) => {
        queue = queue.then(async () => {
          if (event.type === "channels") {
            // Cambiaron los miembros: lo recordado sobre el acceso deja de valer
            access.clear();
            send(event);
          } else if (event.type === "read" || event.type === "thread-read") {
            if (event.userId === userId) send(event);
          } else {
            const since = await allowed(event.message.channel);
            // La edición de un mensaje anterior a la entrada de un cliente tampoco
            // le llega, ni nada de un hilo abierto antes
            if (since !== null && (event.message.rootCreatedAt ?? event.message.createdAt) >= since) send(event);
          }
        });
      });
      const heartbeat = setInterval(() => write(": ping\n\n"), HEARTBEAT_MS);
      const lifetime = setTimeout(() => close(), MAX_LIFETIME_MS);

      close = () => {
        if (closed) return;
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        clearTimeout(lifetime);
        try {
          controller.close();
        } catch {}
      };

      req.signal.addEventListener("abort", () => close());
      if (req.signal.aborted) return close();

      write("retry: 3000\n\n: conectado\n\n");
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      // Que Nginx entregue cada evento al momento, sin acumularlos
      "X-Accel-Buffering": "no",
    },
  });
}
