"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { VaultCopyButton } from "@/components/vault/vault-copy-button";

export function VaultPasswordReveal({ password }: { password: string }) {
  const [visible, setVisible] = useState(false);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
      <span style={{
        fontFamily: "var(--font-mono, monospace)", fontSize: "0.9rem",
        color: "var(--app-body-text)", letterSpacing: visible ? "normal" : "0.15em",
        flex: 1, minWidth: 0, overflowWrap: "anywhere", whiteSpace: "pre-wrap",
      }}>
        {visible ? password : "•".repeat(Math.min(password.length, 16))}
      </span>
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        title={visible ? "Ocultar" : "Mostrar"}
        aria-label={visible ? "Ocultar contraseña" : "Mostrar contraseña"}
        className="vault-icon-btn"
      >
        {visible ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
      <VaultCopyButton value={password} label="Copiar contraseña" />
    </div>
  );
}
