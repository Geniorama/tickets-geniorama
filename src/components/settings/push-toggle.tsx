"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, Loader2, Send } from "lucide-react";
import { subscribeToPush, unsubscribeFromPush, sendTestPush } from "@/actions/push.actions";
import { callAction, fireAction } from "@/lib/run-action";

/**
 * Interruptor de las notificaciones push.
 *
 * Está en el perfil porque lo tiene **todo el mundo**, sea del equipo o
 * cliente: los avisos que ya recibe cada uno son los que le llegarán al
 * dispositivo, ni más ni menos.
 *
 * Se activa por dispositivo, no por persona: el navegador da una suscripción
 * distinta en el móvil y en el portátil, y el permiso lo concede cada uno. Por
 * eso el texto habla de «este dispositivo» y no de la cuenta.
 */

type Estado =
  | "cargando"
  | "instalar-ios"      // iPhone/iPad: el push solo existe con la app añadida a la pantalla de inicio
  | "no-soportado"      // el navegador no tiene push (Safari viejo, modo privado…)
  | "sin-configurar"    // faltan las claves VAPID en el servidor
  | "bloqueado"         // la persona dijo que no; el navegador no vuelve a preguntar
  | "activo"
  | "inactivo";

/** La clave pública viaja en base64url y el navegador la quiere en bytes. */
function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const normal = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(normal);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

/** iPhone y iPad (los iPad modernos se presentan como Mac con pantalla táctil). */
function esIOS(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Abierta desde el ícono de la pantalla de inicio, no desde el navegador. */
function instalada(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
}

const DESCARTADO = "push-banner-descartado";

export function PushToggle({ publicKey, compact = false }: { publicKey: string; compact?: boolean }) {
  const [estado, setEstado] = useState<Estado>("cargando");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Solo en el modo compacto: quien dice «ahora no» no lo vuelve a ver en este
  // navegador. Empieza en true para que no parpadee antes de leer el almacenamiento.
  const [descartado, setDescartado] = useState(true);
  useEffect(() => {
    try { setDescartado(localStorage.getItem(DESCARTADO) === "1"); } catch { setDescartado(false); }
  }, []);

  const revisar = useCallback(async () => {
    if (!publicKey) return setEstado("sin-configurar");
    if (typeof window === "undefined") return;
    // En iOS el push solo existe con la web instalada; en una pestaña de Safari
    // ni siquiera aparece PushManager. Se distingue de «no soportado» para poder
    // explicar qué hacer en vez de dar el tema por perdido.
    if (esIOS() && !instalada()) return setEstado("instalar-ios");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      return setEstado("no-soportado");
    }
    if (Notification.permission === "denied") return setEstado("bloqueado");

    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setEstado(sub ? "activo" : "inactivo");
    } catch {
      setEstado("inactivo");
    }
  }, [publicKey]);

  useEffect(() => { void revisar(); }, [revisar]);

  async function activar() {
    setError(null);
    setAviso(null);
    setOcupado(true);
    try {
      // El permiso debe pedirse dentro del clic: si se pide al cargar la
      // página, los navegadores lo ignoran y además molesta.
      const permiso = await Notification.requestPermission();
      if (permiso !== "granted") {
        setEstado(permiso === "denied" ? "bloqueado" : "inactivo");
        return;
      }

      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });

      const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      const result = await callAction(() => subscribeToPush({
        endpoint: json.endpoint ?? "",
        p256dh: json.keys?.p256dh ?? "",
        auth: json.keys?.auth ?? "",
        userAgent: navigator.userAgent,
      }));

      if (result?.error) {
        await sub.unsubscribe().catch(() => {});
        setError(result.error);
        return;
      }

      setEstado("activo");
      setAviso("Listo. Los avisos llegarán a este dispositivo aunque cierres la pestaña.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo activar en este dispositivo");
    } finally {
      setOcupado(false);
    }
  }

  async function desactivar() {
    setError(null);
    setAviso(null);
    setOcupado(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        // Primero el servidor: si se cancela en el navegador y falla el
        // servidor, quedaría una fila mandando avisos a la nada.
        await fireAction(() => unsubscribeFromPush(sub.endpoint));
        await sub.unsubscribe().catch(() => {});
      }
      setEstado("inactivo");
      setAviso("Desactivadas en este dispositivo.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo desactivar");
    } finally {
      setOcupado(false);
    }
  }

  /**
   * Dónde mirar cuando el aviso llega pero no se ve.
   *
   * Es el fallo más difícil de diagnosticar de todo esto: el permiso del sitio
   * está concedido, el push llega, el service worker lo muestra… y el sistema
   * operativo lo esconde porque el navegador entero no tiene permiso o hay un
   * modo de concentración activo. Nadie lo adivina solo.
   */
  function dondeMirar(): string {
    const ua = navigator.userAgent;
    if (/Mac OS X/.test(ua)) {
      return "Ajustes del Sistema → Notificaciones → tu navegador, y comprueba que no tengas activado un modo de concentración.";
    }
    if (/Windows/.test(ua)) {
      return "Configuración → Sistema → Notificaciones → tu navegador, y comprueba el Asistente de concentración.";
    }
    if (/Android/.test(ua)) {
      return "Ajustes → Aplicaciones → tu navegador → Notificaciones.";
    }
    return "los ajustes de notificaciones del sistema para tu navegador.";
  }

  async function probar() {
    setError(null);
    setAviso(null);
    setOcupado(true);

    const r = await callAction(() => sendTestPush());
    if (r?.error) {
      setError(r.error);
      setOcupado(false);
      return;
    }

    // Que el servicio de push lo acepte no significa que llegara. Se comprueba
    // en el propio navegador si el service worker lo mostró: es el paso que
    // separa «falla el servidor» de «lo esconde el sistema», y sin él la
    // prueba deja igual de a ciegas que antes.
    let llego = false;
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      for (let i = 0; i < 6 && !llego; i++) {
        await new Promise((res) => setTimeout(res, 500));
        const abiertas = (await reg?.getNotifications({ tag: "prueba" })) ?? [];
        llego = abiertas.length > 0;
      }
    } catch {
      // Si el navegador no deja consultarlas, se queda en el mensaje genérico.
    }

    const n = r?.enviados ?? 0;
    setAviso(
      llego
        ? `Llegó a este dispositivo. Si no lo viste en pantalla, es el sistema quien lo está ocultando: revisa ${dondeMirar()}`
        : `Aceptado por ${n} ${n === 1 ? "dispositivo" : "dispositivos"}, pero no se pudo confirmar que llegara a este navegador.` +
            (r?.fallidos ? ` (${r.fallidos} sin entregar)` : ""),
    );
    setOcupado(false);
  }

  const explicacion: Record<Estado, string> = {
    cargando: "Comprobando…",
    "instalar-ios": "En iPhone y iPad las notificaciones solo funcionan con la app instalada. En Safari pulsa Compartir, elige «Agregar a pantalla de inicio» y abre Geniorama desde su ícono. Después vuelve aquí para activarlas. Requiere iOS 16.4 o superior.",
    "no-soportado": "Este navegador no admite notificaciones push. En iPhone y iPad usa Safari y añade la app a la pantalla de inicio; en Android, Chrome.",
    "sin-configurar": "Falta configurar las notificaciones push en el servidor. Avisa a un administrador.",
    bloqueado: "Las bloqueaste en este navegador. Para activarlas hay que permitirlas en los ajustes del sitio, junto a la barra de direcciones.",
    activo: "Activadas en este dispositivo. Recibirás aquí los mismos avisos que ves en la campana.",
    inactivo: "Recibe los avisos en este dispositivo aunque tengas la pestaña cerrada.",
  };

  const puedeActuar = estado === "activo" || estado === "inactivo";

  // En el chat solo molesta cuando hay algo que hacer: activarlas o, en iPhone,
  // instalar la app. Si ya están activas, bloqueadas o sin soporte, no aparece.
  if (compact && (descartado || (estado !== "inactivo" && estado !== "instalar-ios"))) return null;

  return (
    <div
      style={{
        backgroundColor: "var(--app-card-bg)", border: "1px solid var(--app-border)",
        borderRadius: "0.75rem", padding: "1.25rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "0.55rem", marginBottom: "0.4rem" }}>
        {estado === "activo"
          ? <Bell style={{ width: "1.05rem", height: "1.05rem", color: "#22c55e" }} />
          : <BellOff style={{ width: "1.05rem", height: "1.05rem", color: "var(--app-text-muted)" }} />}
        <h2 style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--app-body-text)" }}>
          Notificaciones en este dispositivo
        </h2>
      </div>

      <p style={{ fontSize: "0.8125rem", color: "var(--app-text-muted)", marginBottom: "1rem", lineHeight: 1.5 }}>
        {explicacion[estado]}
      </p>

      {aviso && <p style={{ fontSize: "0.8125rem", color: "#16a34a", marginBottom: "0.75rem" }}>{aviso}</p>}
      {error && <p style={{ fontSize: "0.8125rem", color: "var(--tone-red-fg)", marginBottom: "0.75rem" }}>{error}</p>}

      {(puedeActuar || compact) && (
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
          {puedeActuar && (
          <button
            type="button"
            onClick={estado === "activo" ? desactivar : activar}
            disabled={ocupado}
            style={{
              display: "inline-flex", alignItems: "center", gap: "0.4rem",
              padding: "0.5rem 1rem", borderRadius: "0.5rem", border: "none",
              fontSize: "0.875rem", fontWeight: 500,
              backgroundColor: estado === "activo" ? "transparent" : "#fd1384",
              boxShadow: estado === "activo" ? "inset 0 0 0 1px var(--app-border)" : "none",
              color: estado === "activo" ? "var(--app-body-text)" : "#fff",
              cursor: ocupado ? "wait" : "pointer", opacity: ocupado ? 0.6 : 1,
            }}
          >
            {ocupado && <Loader2 style={{ width: "0.9rem", height: "0.9rem" }} />}
            {estado === "activo" ? "Desactivar" : "Activar notificaciones"}
          </button>
          )}

          {compact && (
            <button
              type="button"
              onClick={() => {
                try { localStorage.setItem(DESCARTADO, "1"); } catch {}
                setDescartado(true);
              }}
              style={{ padding: "0.5rem 0.9rem", borderRadius: "0.5rem", border: "none", background: "none", fontSize: "0.875rem", color: "var(--app-text-muted)", cursor: "pointer" }}
            >
              Ahora no
            </button>
          )}

          {estado === "activo" && !compact && (
            <button
              type="button"
              onClick={probar}
              disabled={ocupado}
              style={{
                display: "inline-flex", alignItems: "center", gap: "0.4rem",
                padding: "0.5rem 0.9rem", borderRadius: "0.5rem",
                border: "1px solid var(--app-border)", background: "none",
                fontSize: "0.875rem", color: "var(--app-nav-text)",
                cursor: ocupado ? "wait" : "pointer",
              }}
            >
              <Send style={{ width: "0.85rem", height: "0.85rem" }} />
              Enviar una de prueba
            </button>
          )}
        </div>
      )}
    </div>
  );
}
