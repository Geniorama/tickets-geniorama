"use client";

import { useEffect } from "react";
import { subscribeToPush } from "@/actions/push.actions";

/** La clave pública en el mismo formato en que viaja (base64url sin relleno). */
function toBase64Url(buffer: ArrayBuffer): string {
  return window
    .btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = window.atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/**
 * Vuelve a registrar en el servidor la suscripción push de este navegador.
 *
 * El navegador y el servidor pueden desincronizarse sin que nadie se entere: el
 * servidor borra una suscripción que le rebotó, otra persona inicia sesión en
 * el mismo equipo y se la queda, o cambian las claves del servidor. El
 * interruptor del perfil solo mira el navegador, así que seguiría diciendo
 * «Activadas» sin que llegara nada. Esto lo repara al abrir la app.
 *
 * Solo actúa si el dispositivo ya estaba activado: no pide permisos ni revive
 * uno que se desactivó a mano (eso elimina la suscripción del navegador).
 */
export function PushSync({ publicKey }: { publicKey: string }) {
  useEffect(() => {
    if (!publicKey) return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return;
    if (Notification.permission !== "granted") return;

    async function sync() {
      const reg = await navigator.serviceWorker.getRegistration();
      let sub = await reg?.pushManager.getSubscription();
      if (!reg || !sub) return;

      // Suscrita con otras claves: el servidor ya no puede enviarle nada.
      const key = sub.options.applicationServerKey;
      if (key && toBase64Url(key) !== publicKey.replace(/=+$/, "")) {
        await sub.unsubscribe();
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: fromBase64Url(publicKey) as BufferSource,
        });
      }

      const json = sub.toJSON();
      await subscribeToPush({
        endpoint: json.endpoint ?? "",
        p256dh: json.keys?.p256dh ?? "",
        auth: json.keys?.auth ?? "",
        userAgent: navigator.userAgent,
      });
    }

    // Es una reparación en segundo plano: si falla, se reintenta en la próxima carga.
    sync().catch(() => {});
  }, [publicKey]);

  return null;
}
