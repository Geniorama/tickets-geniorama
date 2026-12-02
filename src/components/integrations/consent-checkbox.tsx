import { GENIA_POLICY } from "@/lib/genia/policy";

/** La autorización para escribirle por WhatsApp, con el enlace a la política. */
export function ConsentCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: "0.5rem",
        marginBottom: "1rem",
        fontSize: "0.8125rem",
        lineHeight: 1.55,
        color: "var(--app-body-text)",
        cursor: "pointer",
      }}
    >
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: "0.2rem", flexShrink: 0 }} />
      <span>
        Autorizo a Geniorama a enviarme mensajes por WhatsApp a este número y acepto la{" "}
        {/* Se abre aparte: no se pierde lo escrito en el formulario */}
        <a href={GENIA_POLICY.path} target="_blank" rel="noopener noreferrer" style={{ color: "#fd1384", fontWeight: 600 }}>
          política de privacidad
        </a>
        .
      </span>
    </label>
  );
}
