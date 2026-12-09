"use client";

/**
 * Estado de la instalación de la app (PWA) en este dispositivo.
 *
 * Chrome y Android avisan con `beforeinstallprompt` UNA vez y, si nadie lo
 * guarda, se pierde: por eso el oyente se pone al cargar este módulo y no
 * cuando se monta un botón. iPhone y iPad no tienen ese evento: ahí solo se
 * puede explicar cómo hacerlo desde Compartir.
 */

import { useSyncExternalStore } from "react";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * - `installed`: ya se abre como app; no hay nada que ofrecer.
 * - `prompt`: el navegador deja instalar con un toque.
 * - `ios`: hay que usar Compartir → «Agregar a pantalla de inicio».
 * - `manual`: móvil sin diálogo propio; se explica el menú del navegador.
 * - `none`: ordenador, o todavía no se sabe (servidor).
 */
export type InstallStatus = "installed" | "prompt" | "ios" | "manual" | "none";

const BANNER_KEY = "install-banner-hasta";
/** Quien dice «ahora no» no vuelve a ver el aviso durante dos semanas. */
const BANNER_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;

let deferred: InstallPromptEvent | null = null;
let installedNow = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Sin esto Chrome enseña su propia barra mínima y se pierde el control
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    installedNow = true;
    emit();
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

function isIOS() {
  const ua = navigator.userAgent;
  // Los iPad modernos se presentan como un Mac con pantalla táctil
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function snapshot(): InstallStatus {
  if (installedNow || isStandalone()) return "installed";
  if (deferred) return "prompt";
  if (isIOS()) return "ios";
  if (/Android|Mobile/i.test(navigator.userAgent)) return "manual";
  return "none";
}

export function useInstallStatus(): InstallStatus {
  return useSyncExternalStore(subscribe, snapshot, () => "none");
}

/** Lanza el diálogo del navegador. Devuelve false si no hay diálogo que lanzar. */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const event = deferred;
  // Solo se puede usar una vez por evento
  deferred = null;
  emit();
  await event.prompt();
  await event.userChoice.catch(() => undefined);
  return true;
}

function bannerSnoozed() {
  try {
    return Number(localStorage.getItem(BANNER_KEY) ?? 0) > Date.now();
  } catch {
    return false;
  }
}

/** ¿Ha descartado la persona el aviso grande? El servidor dice «sí» para no pintarlo antes de saberlo. */
export function useInstallBannerSnoozed(): boolean {
  return useSyncExternalStore(subscribe, bannerSnoozed, () => true);
}

export function snoozeInstallBanner() {
  try {
    localStorage.setItem(BANNER_KEY, String(Date.now() + BANNER_SNOOZE_MS));
  } catch {
    // Sin almacenamiento, el aviso vuelve en la próxima visita
  }
  emit();
}
