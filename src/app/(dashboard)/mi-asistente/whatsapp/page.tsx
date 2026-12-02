import { redirect } from "next/navigation";
import { getRequiredSession } from "@/lib/auth-helpers";
import { getMyWhatsApp } from "@/actions/whatsapp.actions";
import { clientHasPlanFeature } from "@/lib/plans.server";
import { agentChatAvailableFor } from "@/lib/agent-chat";
import { GeniaWhatsAppForm } from "@/components/integrations/genia-whatsapp-form";
import { GenieIcon } from "@/components/ui/genie-icon";

export const metadata = { title: "GENIA por WhatsApp" };

export default async function GeniaWhatsAppPage() {
  const session = await getRequiredSession();
  const [whatsapp, agentEnabled, agentChat] = await Promise.all([
    getMyWhatsApp(),
    clientHasPlanFeature(session.user.id, "aiAgent"),
    agentChatAvailableFor(session.user.id).catch(() => false),
  ]);

  // Sin política publicada, sin ser cliente o sin GENIA en el plan, aquí no hay nada que registrar
  if (!whatsapp.consentRequired || !agentEnabled) redirect("/integraciones");

  return (
    <div style={{ maxWidth: "32rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.625rem", marginBottom: "0.375rem" }}>
        <GenieIcon style={{ width: "1.25rem", height: "1.25rem", color: "#fd1384" }} />
        <h1 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 700, color: "var(--app-body-text)" }}>
          GENIA por WhatsApp
        </h1>
      </div>
      <p style={{ margin: "0 0 1.25rem", fontSize: "0.875rem", color: "var(--app-text-muted)", lineHeight: 1.6 }}>
        Registra tu número para consultar por WhatsApp tus tickets, proyectos, plan y demás información de tu
        cuenta con GENIA, el asistente de Geniorama.
      </p>
      <div
        style={{
          backgroundColor: "var(--app-card-bg)",
          border: "1px solid var(--app-border)",
          borderRadius: "0.75rem",
          padding: "1.25rem",
        }}
      >
        <GeniaWhatsAppForm initialPhone={whatsapp.phone} accepted={whatsapp.consentAccepted} agentChat={agentChat} />
      </div>
    </div>
  );
}
