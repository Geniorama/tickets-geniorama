import { notFound } from "next/navigation";
import { getRequiredSession } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/vault-crypto";
import { vaultVisibleUsersWhere } from "@/lib/vault-share-users";
import { recordActivity } from "@/lib/activity/record";
import { BackButton } from "@/components/ui/back-button";
import { VaultPasswordReveal } from "@/components/vault/vault-password-reveal";
import { VaultCopyButton } from "@/components/vault/vault-copy-button";
import { VaultShareManager } from "@/components/vault/vault-share-manager";
import { DeleteVaultButton } from "@/components/vault/delete-vault-button";
import { IconActionLink } from "@/components/ui/icon-action";
import { Building2, Globe, Server, ExternalLink } from "lucide-react";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const entry = await prisma.vaultEntry.findUnique({ where: { id }, select: { title: true } });
  return { title: entry ? `${entry.title} — Bóveda` : "Entrada — Bóveda" };
}

export default async function VaultEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getRequiredSession();

  // Solo el creador y los usuarios con los que se comparte pueden ver la entrada
  const entry = await prisma.vaultEntry.findFirst({
    where: {
      id,
      OR: [
        { createdById: session.user.id },
        { sharedWith: { some: { userId: session.user.id } } },
      ],
    },
    include: {
      company:    { select: { id: true, name: true } },
      site:       { select: { id: true, name: true, domain: true } },
      service:    { select: { id: true, name: true, type: true } },
      createdBy:  { select: { id: true, name: true } },
      sharedWith: { select: { userId: true } },
    },
  });

  if (!entry) notFound();

  // Quién miró una credencial es lo que de verdad se le pregunta al historial
  // de la bóveda —más que quién la editó—, y se registra aquí porque aquí es
  // donde el secreto sale descifrado hacia el navegador. Que abrir la ficha
  // dos veces deje dos entradas no es un defecto: son dos consultas.
  recordActivity({
    entityType: "VAULT_ENTRY",
    entityId: entry.id,
    action: "vault.revealed",
    label: entry.title,
    actor: session.user,
  });

  const decryptedPassword = decrypt(entry.password);
  const isOwner = entry.createdById === session.user.id;
  const canManage = isOwner;

  // Un cliente no ve a los clientes de otras empresas, ni para elegirlos ni en
  // la lista de con quién está compartida la entrada.
  const visibleWhere = vaultVisibleUsersWhere(session.user);
  const [availableUsers, sharedUsers] = await Promise.all([
    prisma.user.findMany({
      where: { AND: [{ isActive: true, id: { not: entry.createdById } }, visibleWhere] },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true },
    }),
    prisma.user.findMany({
      where: { AND: [{ id: { in: entry.sharedWith.map((s) => s.userId) } }, visibleWhere] },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true },
    }),
  ]);

  // La disposición de cada fila vive en `.vault-row` (globals.css) porque en
  // móvil la etiqueta pasa encima del valor.
  const rowStyle: React.CSSProperties = {
    padding: "0.75rem 0", borderBottom: "1px solid var(--app-border)",
  };
  const labelStyle: React.CSSProperties = {
    fontSize: "0.75rem", fontWeight: 500, color: "var(--app-text-muted)",
    width: "7rem", flexShrink: 0, paddingTop: "0.1rem",
  };
  const valueStyle: React.CSSProperties = {
    fontSize: "0.875rem", color: "var(--app-body-text)", flex: 1,
    // Sin `minWidth: 0` una URL o clave sin espacios estira la fila.
    minWidth: 0, overflowWrap: "anywhere",
  };

  return (
    <div style={{ maxWidth: "42rem", display: "flex", flexDirection: "column", gap: "1.5rem" }}>
      <div><BackButton /></div>

      {/* Main card */}
      <div style={{ backgroundColor: "var(--app-card-bg)", border: "1px solid var(--app-border)", borderRadius: "0.75rem", padding: "1.5rem" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: "1rem", marginBottom: "1rem" }}>
          <h1 style={{ fontSize: "1.25rem", fontWeight: 700, color: "var(--app-body-text)", lineHeight: 1.3, minWidth: 0, overflowWrap: "anywhere" }}>
            {entry.title}
          </h1>
          {canManage && (
            <div className="vault-touch" style={{ display: "flex", gap: "0.5rem", flexShrink: 0 }}>
              <IconActionLink icon="pencil" label="Editar entrada" href={`/boveda/${entry.id}/edit`} />
              <DeleteVaultButton entryId={entry.id} entryTitle={entry.title} />
            </div>
          )}
        </div>

        {/* Fields */}
        <div>
          {entry.username && (
            <div className="vault-row" style={rowStyle}>
              <span style={labelStyle}>Usuario</span>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", alignSelf: "stretch", flex: 1, minWidth: 0 }}>
                <span style={{ ...valueStyle, fontFamily: "var(--font-mono, monospace)" }}>{entry.username}</span>
                <VaultCopyButton value={entry.username} label="Copiar usuario" />
              </div>
            </div>
          )}
          <div className="vault-row" style={rowStyle}>
            <span style={labelStyle}>Contraseña</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <VaultPasswordReveal password={decryptedPassword} />
            </div>
          </div>
          {entry.url && (
            <div className="vault-row" style={rowStyle}>
              <span style={labelStyle}>URL</span>
              <a
                href={entry.url} target="_blank" rel="noopener noreferrer"
                style={{ ...valueStyle, color: "#fd1384", display: "flex", alignItems: "center", gap: "0.25rem" }}
              >
                <span style={{ minWidth: 0 }}>{entry.url}</span>
                <ExternalLink style={{ width: "0.75rem", height: "0.75rem", flexShrink: 0 }} />
              </a>
            </div>
          )}
          {entry.company && (
            <div className="vault-row" style={rowStyle}>
              <span style={labelStyle}>Empresa</span>
              <span style={{ ...valueStyle, display: "flex", alignItems: "center", gap: "0.375rem" }}>
                <Building2 style={{ width: "0.875rem", height: "0.875rem", color: "var(--app-text-muted)" }} />
                {entry.company.name}
              </span>
            </div>
          )}
          {entry.site && (
            <div className="vault-row" style={rowStyle}>
              <span style={labelStyle}>Sitio / App</span>
              <span style={{ ...valueStyle, display: "flex", alignItems: "center", gap: "0.375rem" }}>
                <Globe style={{ width: "0.875rem", height: "0.875rem", color: "var(--app-text-muted)" }} />
                {entry.site.name} — {entry.site.domain}
              </span>
            </div>
          )}
          {entry.service && (
            <div className="vault-row" style={rowStyle}>
              <span style={labelStyle}>Servicio</span>
              <span style={{ ...valueStyle, display: "flex", alignItems: "center", gap: "0.375rem" }}>
                <Server style={{ width: "0.875rem", height: "0.875rem", color: "var(--app-text-muted)" }} />
                {entry.service.name}
              </span>
            </div>
          )}
          {entry.notes && (
            <div className="vault-row" style={{ ...rowStyle, borderBottom: "none" }}>
              <span style={labelStyle}>Notas</span>
              <span style={{ ...valueStyle, whiteSpace: "pre-wrap" }}>{entry.notes}</span>
            </div>
          )}
        </div>

        <p style={{ marginTop: "1rem", fontSize: "0.75rem", color: "var(--app-text-muted)" }}>
          Creado por <strong style={{ color: "var(--app-body-text)" }}>{entry.createdBy.name}</strong>
        </p>
      </div>

      {/* Share manager */}
      <div style={{ backgroundColor: "var(--app-card-bg)", border: "1px solid var(--app-border)", borderRadius: "0.75rem", padding: "1.5rem" }}>
        <VaultShareManager
          entryId={entry.id}
          sharedWith={sharedUsers}
          availableUsers={availableUsers}
          hiddenCount={entry.sharedWith.length - sharedUsers.length}
          canManage={canManage}
        />
      </div>
    </div>
  );
}
