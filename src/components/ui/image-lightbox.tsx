"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, Download, X } from "lucide-react";

export type LightboxImage = { src: string; name: string | null };

const control: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "2.75rem",
  height: "2.75rem",
  borderRadius: "9999px",
  border: "none",
  backgroundColor: "rgba(255,255,255,0.16)",
  color: "#ffffff",
  cursor: "pointer",
  textDecoration: "none",
};

/**
 * Una imagen a pantalla casi completa sobre la app, con el fondo oscurecido.
 * Se cierra con la X, con Escape o pulsando fuera; con varias, las flechas
 * (o ← →) pasan de una a otra. Va en un portal para no depender de dónde se use.
 */
export function ImageLightbox({
  images,
  index,
  onIndex,
  onClose,
}: {
  images: LightboxImage[];
  index: number;
  onIndex: (index: number) => void;
  onClose: () => void;
}) {
  const count = images.length;
  const current = images[index];

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      else if (e.key === "ArrowRight" && index < count - 1) onIndex(index + 1);
    }
    window.addEventListener("keydown", onKey);
    // El fondo no se mueve mientras se mira la imagen
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [index, count, onIndex, onClose]);

  if (!current) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={current.name ?? "Imagen"}
      onClick={onClose}
      className="no-print"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9800,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "rgba(8,8,16,0.88)",
        backdropFilter: "blur(4px)",
        WebkitBackdropFilter: "blur(4px)",
        padding: "3.5rem 0.75rem 1rem",
      }}
    >
      <div style={{ position: "absolute", top: "0.625rem", right: "0.625rem", display: "flex", gap: "0.5rem" }} onClick={(e) => e.stopPropagation()}>
        <a href={current.src} download={current.name ?? "imagen"} target="_blank" rel="noopener noreferrer" aria-label="Descargar" title="Descargar" style={control}>
          <Download style={{ width: "1.125rem", height: "1.125rem" }} />
        </a>
        <button type="button" onClick={onClose} aria-label="Cerrar" title="Cerrar (Esc)" style={control}>
          <X style={{ width: "1.25rem", height: "1.25rem" }} />
        </button>
      </div>

      {count > 1 && index > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onIndex(index - 1);
          }}
          aria-label="Anterior"
          style={{ ...control, position: "absolute", left: "0.625rem", top: "50%", transform: "translateY(-50%)" }}
        >
          <ChevronLeft style={{ width: "1.5rem", height: "1.5rem" }} />
        </button>
      )}
      {count > 1 && index < count - 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onIndex(index + 1);
          }}
          aria-label="Siguiente"
          style={{ ...control, position: "absolute", right: "0.625rem", top: "50%", transform: "translateY(-50%)" }}
        >
          <ChevronRight style={{ width: "1.5rem", height: "1.5rem" }} />
        </button>
      )}

      {/* eslint-disable-next-line @next/next/no-img-element -- URLs de R2 o blob: locales, fuera de next/image */}
      <img
        src={current.src}
        alt={current.name ?? "Imagen"}
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain", borderRadius: "0.5rem", boxShadow: "0 24px 64px rgba(0,0,0,0.5)" }}
      />
      {count > 1 && (
        <p style={{ position: "absolute", bottom: "0.75rem", left: 0, right: 0, margin: 0, textAlign: "center", fontSize: "0.8125rem", color: "rgba(255,255,255,0.8)" }}>
          {index + 1} / {count}
        </p>
      )}
    </div>,
    document.body,
  );
}
