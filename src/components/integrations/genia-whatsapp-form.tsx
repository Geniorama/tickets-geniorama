"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";
import { registerGeniaWhatsApp } from "@/actions/whatsapp.actions";
import { ConsentCheckbox } from "@/components/integrations/consent-checkbox";
import { WhatsAppIcon, WHATSAPP_GREEN } from "@/components/ui/whatsapp-icon";
import { GENIA_WHATSAPP_NUMBER, GENIA_WHATSAPP_URL } from "@/lib/genia/policy";
import { callAction } from "@/lib/run-action";
import { COUNTRIES, formatPhone, splitPhone } from "@/lib/crm/phone";

const input: React.CSSProperties = {
  fontSize: "0.875rem",
  padding: "0.5rem 0.75rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--app-border)",
  backgroundColor: "var(--app-content-bg)",
  color: "var(--app-body-text)",
  outline: "none",
  minWidth: 0,
};

/** Número y aceptación de la política: lo único que hace falta para hablar con GENIA. */
export function GeniaWhatsAppForm({
  initialPhone, accepted, agentChat,
}: {
  initialPhone: string | null;
  /** Ya aceptó la versión vigente. */
  accepted: boolean;
  /** El asistente también está en el chat de la plataforma. */
  agentChat: boolean;
}) {
  const start = splitPhone(initialPhone);
  const [dial, setDial] = useState(start.dial);
  const [number, setNumber] = useState(start.national);
  const [acceptPolicy, setAcceptPolicy] = useState(accepted);
  const [done, setDone] = useState(accepted ? initialPhone : null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await callAction(() => registerGeniaWhatsApp({ dial, number, acceptPolicy }));
      if ("error" in res && res.error) {
        setError(res.error);
        return;
      }
      setDone(res.phone ?? null);
    });
  }

  if (done) {
    return (
      <div role="status">
        <p style={{ display: "flex", alignItems: "center", gap: "0.5rem", margin: "0 0 0.5rem", fontSize: "0.9375rem", fontWeight: 600, color: "var(--tone-green-fg)" }}>
          <CheckCircle2 style={{ width: "1.125rem", height: "1.125rem", flexShrink: 0 }} />
          Tu número quedó registrado
        </p>
        <p style={{ margin: "0 0 1rem", fontSize: "0.875rem", color: "var(--app-body-text)", lineHeight: 1.6 }}>
          Escríbele a GENIA al <strong>{formatPhone(GENIA_WHATSAPP_NUMBER)}</strong>. Te reconocerá cuando le
          escribas desde <strong>{formatPhone(done)}</strong>.
        </p>
        <a
          href={GENIA_WHATSAPP_URL}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.5rem",
            marginBottom: "1.25rem",
            fontSize: "0.875rem",
            fontWeight: 600,
            padding: "0.5rem 1.25rem",
            borderRadius: "0.5rem",
            border: `1px solid ${WHATSAPP_GREEN}`,
            color: "var(--app-body-text)",
            textDecoration: "none",
          }}
        >
          <WhatsAppIcon style={{ width: "1rem", height: "1rem", color: WHATSAPP_GREEN }} />
          Abrir chat en WhatsApp
        </a>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", fontSize: "0.8125rem" }}>
          <button
            type="button"
            onClick={() => setDone(null)}
            style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: "inherit", color: "var(--app-text-muted)", textDecoration: "underline" }}
          >
            Cambiar el número
          </button>
          <Link href="/integraciones#whatsapp" style={{ color: "#fd1384", fontWeight: 600 }}>Elegir avisos por WhatsApp</Link>
          {agentChat && <Link href="/mi-asistente" style={{ color: "#fd1384", fontWeight: 600 }}>Abrir el chat de GENIA</Link>}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit}>
      <label htmlFor="genia-phone" style={{ display: "block", fontSize: "0.75rem", fontWeight: 500, color: "var(--app-text-muted)", marginBottom: "0.25rem" }}>
        Tu número de WhatsApp
      </label>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "1rem" }}>
        <select value={dial} onChange={(e) => setDial(e.target.value)} style={{ ...input, flexShrink: 0, maxWidth: "100%" }} aria-label="Indicativo">
          {COUNTRIES.map((c) => (
            <option key={c.iso} value={c.dial}>{c.name} ({c.dial})</option>
          ))}
        </select>
        <input
          id="genia-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          placeholder="300 123 4567"
          style={{ ...input, flex: "1 1 10rem" }}
        />
      </div>

      <ConsentCheckbox checked={acceptPolicy} onChange={setAcceptPolicy} />

      {error && (
        <p role="alert" style={{ margin: "0 0 0.75rem", fontSize: "0.8125rem", color: "#dc2626" }}>{error}</p>
      )}

      <button
        className="btn-m"
        type="submit"
        disabled={isPending || !acceptPolicy || !number.trim()}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.375rem",
          fontSize: "0.875rem",
          fontWeight: 600,
          padding: "0.5rem 1.25rem",
          borderRadius: "0.5rem",
          border: "none",
          backgroundColor: "#fd1384",
          color: "#ffffff",
          cursor: isPending ? "wait" : "pointer",
          opacity: isPending || !acceptPolicy || !number.trim() ? 0.6 : 1,
        }}
      >
        {isPending && <Loader2 style={{ width: "0.875rem", height: "0.875rem", animation: "spin 1s linear infinite" }} />}
        Registrar mi número
      </button>
    </form>
  );
}
