"use client";

import { useState, useTransition } from "react";
import { KeyRound, ExternalLink, X, Plus } from "lucide-react";
import { linkVaultToTicket, unlinkVaultFromTicket } from "@/actions/vault.actions";
import { callAction } from "@/lib/run-action";
import { MultiSelect } from "@/components/ui/multi-select";
import { vaultOptionLabel } from "@/lib/vault-options";
import Link from "next/link";
import { VaultCopyButton } from "@/components/vault/vault-copy-button";

interface VaultEntry {
  id: string;
  title: string;
  username: string | null;
  url: string | null;
}

export function TicketVaultPanel({
  ticketId,
  linkedEntries,
  availableEntries,
  canManage,
}: {
  ticketId: string;
  linkedEntries: VaultEntry[];
  availableEntries: VaultEntry[];
  canManage: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  function handleLink() {
    if (selectedIds.length === 0) return;
    setError(null);
    startTransition(async () => {
      const result = await callAction(() => linkVaultToTicket(ticketId, selectedIds));
      if (result?.error) setError(result.error);
      else setSelectedIds([]);
    });
  }

  function handleUnlink(vaultEntryId: string) {
    startTransition(async () => {
      const result = await callAction(() => unlinkVaultFromTicket(ticketId, vaultEntryId));
      if (result?.error) setError(result.error);
    });
  }

  if (linkedEntries.length === 0 && !canManage) return null;

  return (
    <div style={{
      backgroundColor: "var(--app-card-bg)",
      border: "1px solid var(--app-border)",
      borderRadius: "0.75rem",
      padding: "1.25rem 1.5rem",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.875rem" }}>
        <KeyRound style={{ width: "1rem", height: "1rem", color: "#fd1384" }} />
        <h2 style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--app-body-text)" }}>
          Accesos de Bóveda
        </h2>
        {linkedEntries.length > 0 && (
          <span style={{
            fontSize: "0.75rem", fontWeight: 500,
            backgroundColor: "rgba(253,19,132,0.12)", color: "#fd1384",
            padding: "0.1rem 0.5rem", borderRadius: "9999px",
          }}>
            {linkedEntries.length}
          </span>
        )}
      </div>

      {linkedEntries.length === 0 ? (
        <p style={{ fontSize: "0.8125rem", color: "var(--app-text-muted)", marginBottom: canManage ? "0.875rem" : 0 }}>
          No hay accesos vinculados a este ticket.
        </p>
      ) : (
        <ul style={{ display: "flex", flexDirection: "column", gap: "0.375rem", marginBottom: canManage ? "0.875rem" : 0 }}>
          {linkedEntries.map((entry) => (
            <li
              key={entry.id}
              style={{
                display: "flex", alignItems: "center", justifyContent: "space-between",
                gap: "0.75rem", padding: "0.5rem 0.75rem",
                backgroundColor: "var(--app-content-bg)",
                borderRadius: "0.5rem", border: "1px solid var(--app-border)",
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
                  <Link
                    href={`/boveda/${entry.id}`}
                    style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--app-body-text)", textDecoration: "none", minWidth: 0, overflowWrap: "anywhere" }}
                  >
                    {entry.title}
                  </Link>
                  {entry.url && (
                    <a
                      href={entry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={entry.url}
                      aria-label="Abrir URL"
                      className="vault-icon-btn"
                    >
                      <ExternalLink style={{ width: "0.875rem", height: "0.875rem" }} />
                    </a>
                  )}
                </div>
                {entry.username && (
                  <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginTop: "0.25rem" }}>
                    <span style={{ fontSize: "0.75rem", color: "var(--app-text-muted)", minWidth: 0, overflowWrap: "anywhere" }}>
                      {entry.username}
                    </span>
                    <VaultCopyButton value={entry.username} label="Copiar usuario" />
                  </div>
                )}
              </div>
              {canManage && (
                <button
                  onClick={() => handleUnlink(entry.id)}
                  disabled={isPending}
                  title="Desvincular"
                  aria-label={`Desvincular ${entry.title}`}
                  className="vault-icon-btn"
                >
                  <X style={{ width: "1rem", height: "1rem" }} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canManage && availableEntries.length > 0 && (
        // El desbordamiento venía del `<select>` nativo: su ancho lo fijaba la
        // opción más larga, así que un acceso de título largo estiraba la
        // tarjeta entera. El selector nuevo recorta con puntos suspensivos, y
        // el `minWidth: 0` evita que el contenedor flexible vuelva a crecer.
        <div className="vault-add-row">
          <div style={{ flex: 1, minWidth: 0 }}>
            <MultiSelect
              options={availableEntries.map((e) => ({ value: e.id, label: vaultOptionLabel(e) }))}
              value={selectedIds}
              onChange={setSelectedIds}
              placeholder="Vincular acceso de Bóveda..."
              triggerStyle={{
                border: "1px solid var(--app-border)", borderRadius: "0.375rem",
                padding: "0.375rem 0.625rem", fontSize: "0.8125rem",
                // `background` y no `backgroundColor`: el estilo por defecto
                // del selector trae un `background: none` que, por orden de
                // aplicación, dejaría el campo transparente.
                background: "var(--app-input-bg)",
              }}
              searchable
            />
          </div>
          <button
            onClick={handleLink}
            disabled={selectedIds.length === 0 || isPending}
            className="btn-m"
            style={{
              justifyContent: "center",
              display: "inline-flex", alignItems: "center", gap: "0.25rem", flexShrink: 0,
              backgroundColor: selectedIds.length > 0 ? "#fd1384" : "var(--app-border)",
              color: selectedIds.length > 0 ? "#fff" : "var(--app-text-muted)",
              padding: "0.375rem 0.75rem", borderRadius: "0.375rem",
              fontSize: "0.8125rem", fontWeight: 500, border: "none",
              cursor: selectedIds.length > 0 && !isPending ? "pointer" : "not-allowed",
            }}
          >
            <Plus style={{ width: "0.875rem", height: "0.875rem" }} />
            Vincular{selectedIds.length > 1 ? ` (${selectedIds.length})` : ""}
          </button>
        </div>
      )}

      {error && (
        <p style={{ fontSize: "0.8125rem", color: "var(--tone-red-fg)", marginTop: "0.5rem" }}>{error}</p>
      )}
    </div>
  );
}
