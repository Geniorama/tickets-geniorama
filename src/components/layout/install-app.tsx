"use client";

import { useState } from "react";
import Image from "next/image";
import { Download, MoreVertical, Share, SquarePlus, X } from "lucide-react";
import {
  promptInstall,
  snoozeInstallBanner,
  useInstallBannerSnoozed,
  useInstallStatus,
  type InstallStatus,
} from "@/lib/pwa/install";

/**
 * Instalar la app en el móvil: un aviso arriba y una entrada fija en el menú.
 *
 * Ambos solo salen en pantallas sin barra lateral (`lg:hidden`) y mientras la
 * app no esté instalada. Donde el navegador deja instalar con un toque, se
 * hace; en iPhone y en navegadores sin ese diálogo se abre una guía con los
 * pasos, porque ahí no hay forma de hacerlo desde la página.
 */

/** Qué hace pulsar «Instalar»: el diálogo del navegador o, si no lo hay, la guía. */
function useInstall() {
  const status = useInstallStatus();
  const [guide, setGuide] = useState(false);
  async function install() {
    if (status === "prompt" && (await promptInstall())) return;
    setGuide(true);
  }
  return { status, install, guide, closeGuide: () => setGuide(false) };
}

function InstallGuide({ status, onClose }: { status: InstallStatus; onClose: () => void }) {
  const ios = status === "ios";
  const steps = ios
    ? [
        { icon: Share, text: <>Toca el botón <strong>Compartir</strong> de Safari (el cuadrado con la flecha hacia arriba).</> },
        { icon: SquarePlus, text: <>Elige <strong>Agregar a pantalla de inicio</strong> y confirma con <strong>Agregar</strong>.</> },
        { icon: Download, text: <>Abre <strong>Geniorama</strong> desde su ícono. Desde ahí podrás activar las notificaciones.</> },
      ]
    : [
        { icon: MoreVertical, text: <>Abre el <strong>menú del navegador</strong> (los tres puntos).</> },
        { icon: Download, text: <>Elige <strong>Instalar app</strong> o <strong>Agregar a la pantalla de inicio</strong>.</> },
        { icon: SquarePlus, text: <>Abre <strong>Geniorama</strong> desde su ícono en el teléfono.</> },
      ];

  return (
    <div className="fixed inset-0 z-[9300]" role="dialog" aria-modal="true" aria-label="Instalar la app">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-2xl p-5 pb-8 shadow-xl"
        style={{ backgroundColor: "var(--app-card-bg)", borderTop: "1px solid var(--app-border)", color: "var(--app-body-text)" }}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="m-0 text-base font-bold">Instalar Geniorama en tu teléfono</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
            style={{ border: "1px solid var(--app-border)" }}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <ol className="m-0 list-none space-y-4 p-0">
          {steps.map(({ icon: Icon, text }, i) => (
            <li key={i} className="flex items-start gap-3 text-sm leading-relaxed">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                style={{ backgroundColor: "rgba(253,19,132,0.12)", color: "#fd1384" }}
              >
                <Icon className="h-4 w-4" aria-hidden />
              </span>
              <span className="pt-1.5">{text}</span>
            </li>
          ))}
        </ol>
        {ios && (
          <p className="mt-5 text-xs" style={{ color: "var(--app-text-muted)" }}>
            Requiere iOS 16.4 o superior. Si no ves la opción, abre esta página en Safari.
          </p>
        )}
      </div>
    </div>
  );
}

/** El aviso grande, arriba de la pantalla; se puede descartar durante dos semanas. */
export function InstallAppBanner() {
  const { status, install, guide, closeGuide } = useInstall();
  const snoozed = useInstallBannerSnoozed();
  if (status === "installed" || status === "none") return null;

  return (
    <>
      {!snoozed && (
        <div
          className="no-print flex items-center gap-3 px-3 py-2 lg:hidden"
          style={{ backgroundColor: "rgba(253,19,132,0.10)", borderBottom: "1px solid var(--app-border)" }}
        >
          <Image src="/icon-192.png" alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1">
            <p className="m-0 truncate text-sm font-semibold" style={{ color: "var(--app-body-text)" }}>Instala la app de Geniorama</p>
            <p className="m-0 truncate text-xs" style={{ color: "var(--app-text-muted)" }}>Acceso directo y notificaciones</p>
          </div>
          <button
            type="button"
            onClick={install}
            className="h-10 shrink-0 rounded-lg px-4 text-sm font-semibold"
            style={{ backgroundColor: "#fd1384", color: "#ffffff", border: "none" }}
          >
            Instalar
          </button>
          <button
            type="button"
            onClick={snoozeInstallBanner}
            aria-label="Ahora no"
            title="Ahora no"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
            style={{ color: "var(--app-text-muted)", background: "none", border: "none" }}
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}
      {guide && <InstallGuide status={status} onClose={closeGuide} />}
    </>
  );
}

/** La entrada del menú lateral: siempre ahí, aunque se haya descartado el aviso. */
export function InstallAppMenuItem() {
  const { status, install, guide, closeGuide } = useInstall();
  if (status === "installed" || status === "none") return null;

  return (
    <div className="px-3 pb-3 lg:hidden">
      <button
        type="button"
        onClick={install}
        className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-semibold"
        style={{ backgroundColor: "rgba(253,19,132,0.10)", color: "#fd1384", border: "none", cursor: "pointer" }}
      >
        <Download className="h-5 w-5 shrink-0" aria-hidden />
        Instalar la app
      </button>
      {guide && <InstallGuide status={status} onClose={closeGuide} />}
    </div>
  );
}
