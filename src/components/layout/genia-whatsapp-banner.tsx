"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { GenieIcon } from "@/components/ui/genie-icon";
import { GENIA_WHATSAPP_PATH } from "@/lib/genia/policy";

const noSubscribe = () => () => {};

/**
 * Invita al cliente a registrar su WhatsApp para hablar con GENIA. Cerrarlo
 * solo lo oculta hasta que vuelva a entrar: sigue saliendo mientras falte el
 * número o la aceptación de la política.
 */
export function GeniaWhatsAppBanner({ userId, hasPhone }: { userId: string; hasPhone: boolean }) {
  const pathname = usePathname();
  const storageKey = `genia-whatsapp-banner-${userId}`;
  const [closed, setClosed] = useState(false);
  // En el servidor cuenta como cerrado: así no aparece y desaparece al cargar
  const dismissed = useSyncExternalStore(
    noSubscribe,
    () => {
      try { return window.sessionStorage.getItem(storageKey) === "1"; } catch { return false; }
    },
    () => true,
  );

  if (closed || dismissed || pathname === GENIA_WHATSAPP_PATH) return null;

  function dismiss() {
    try { window.sessionStorage.setItem(storageKey, "1"); } catch {}
    setClosed(true);
  }

  return (
    <aside
      aria-label="GENIA por WhatsApp"
      style={{
        position: "relative",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "0.875rem",
        padding: "0.875rem 3rem 0.875rem 1rem",
        marginBottom: "1.25rem",
        borderRadius: "0.75rem",
        backgroundColor: "var(--app-card-bg)",
        border: "1px solid #fd1384",
      }}
    >
      <GenieIcon style={{ width: "1.75rem", height: "1.75rem", color: "#fd1384", flexShrink: 0 }} />
      <div style={{ flex: "1 1 16rem", minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 700, color: "var(--app-body-text)" }}>
          {hasPhone ? "Confirma tu WhatsApp para GENIA" : "Habla con GENIA por WhatsApp"}
        </p>
        <p style={{ margin: "0.125rem 0 0", fontSize: "0.8125rem", color: "var(--app-text-muted)", lineHeight: 1.5 }}>
          {hasPhone
            ? "Ya tenemos tu número. Falta que aceptes la política de privacidad para que podamos escribirte."
            : "Registra tu número y consulta tus tickets, proyectos y plan desde el chat."}
        </p>
      </div>
      <Link
        href={GENIA_WHATSAPP_PATH}
        style={{
          fontSize: "0.8125rem",
          fontWeight: 600,
          padding: "0.5rem 1rem",
          borderRadius: "0.5rem",
          backgroundColor: "#fd1384",
          color: "#ffffff",
          textDecoration: "none",
          whiteSpace: "nowrap",
        }}
      >
        {hasPhone ? "Revisar y aceptar" : "Registrar mi número"}
      </Link>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Cerrar"
        style={{
          position: "absolute",
          top: "0.5rem",
          right: "0.5rem",
          display: "flex",
          padding: "0.375rem",
          background: "none",
          border: "none",
          borderRadius: "0.375rem",
          cursor: "pointer",
          color: "var(--app-text-muted)",
        }}
      >
        <X style={{ width: "1rem", height: "1rem" }} />
      </button>
    </aside>
  );
}
