"use client";

import { useState, useTransition } from "react";
import { UserPlus, X } from "lucide-react";
import { addVaultShare, removeVaultShare } from "@/actions/vault.actions";
import { callAction, fireAction } from "@/lib/run-action";
import { MultiSelect } from "@/components/ui/multi-select";

interface SharedUser { id: string; name: string; email: string; }
interface AvailableUser { id: string; name: string; email: string; }

interface VaultShareManagerProps {
  entryId: string;
  sharedWith: SharedUser[];
  availableUsers: AvailableUser[];
  canManage: boolean; // el creador: además de compartir, puede quitar accesos
  hiddenCount: number; // personas con acceso que quien mira no puede ver
}

export function VaultShareManager({ entryId, sharedWith, availableUsers, canManage, hiddenCount }: VaultShareManagerProps) {
  const [isPending, startTransition] = useTransition();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const sharedIds = new Set(sharedWith.map((u) => u.id));
  const addableUsers = availableUsers.filter((u) => !sharedIds.has(u.id));

  function handleAdd() {
    if (selectedIds.length === 0) return;
    setError(null);
    startTransition(async () => {
      for (const id of selectedIds) {
        const result = await callAction(() => addVaultShare(entryId, id));
        if (result?.error) {
          setError(result.error);
          return;
        }
      }
      setSelectedIds([]);
    });
  }

  function handleRemove(userId: string) {
    startTransition(async () => {
      await fireAction(() => removeVaultShare(entryId, userId));
    });
  }

  return (
    <div>
      <h3 style={{ fontSize: "0.9375rem", fontWeight: 600, color: "var(--app-body-text)", marginBottom: "0.75rem" }}>
        Compartido con ({sharedWith.length + hiddenCount})
      </h3>

      {sharedWith.length + hiddenCount === 0 ? (
        <p style={{ fontSize: "0.8125rem", color: "var(--app-text-muted)" }}>
          Solo tú puedes ver esta entrada.
        </p>
      ) : (
        <ul style={{ display: "flex", flexDirection: "column", gap: "0.375rem", marginBottom: "0.75rem" }}>
          {sharedWith.map((u) => (
            <li key={u.id} style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              gap: "0.5rem", fontSize: "0.875rem", color: "var(--app-body-text)",
              backgroundColor: "var(--app-content-bg)", borderRadius: "0.375rem",
              padding: "0.375rem 0.625rem",
            }}>
              <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                <strong>{u.name}</strong>
                <span style={{ color: "var(--app-text-muted)", marginLeft: "0.375rem" }}>{u.email}</span>
              </span>
              {canManage && (
                <button
                  onClick={() => handleRemove(u.id)}
                  disabled={isPending}
                  title="Quitar acceso"
                  aria-label={`Quitar acceso a ${u.name}`}
                  className="vault-icon-btn"
                >
                  <X size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {hiddenCount > 0 && (
        <p style={{ fontSize: "0.8125rem", color: "var(--app-text-muted)", marginBottom: "0.75rem" }}>
          {hiddenCount === 1 ? "1 persona más tiene acceso." : `${hiddenCount} personas más tienen acceso.`}
        </p>
      )}

      {addableUsers.length > 0 && (
        <div className="vault-add-row">
          <div style={{ flex: 1, minWidth: 0 }}>
            <MultiSelect
              options={addableUsers.map((u) => ({ value: u.id, label: `${u.name} — ${u.email}` }))}
              value={selectedIds}
              onChange={setSelectedIds}
              placeholder="Buscar usuario..."
              triggerStyle={{
                border: "1px solid var(--app-border)", borderRadius: "0.375rem",
                padding: "0.375rem 0.625rem", fontSize: "0.8125rem",
                background: "var(--app-input-bg)",
              }}
              searchable
            />
          </div>
          <button
            onClick={handleAdd}
            disabled={selectedIds.length === 0 || isPending}
            className="btn-m"
            style={{
              justifyContent: "center",
              display: "inline-flex", alignItems: "center", gap: "0.25rem",
              backgroundColor: selectedIds.length > 0 ? "#fd1384" : "var(--app-border)",
              color: selectedIds.length > 0 ? "#fff" : "var(--app-text-muted)",
              padding: "0.375rem 0.75rem", borderRadius: "0.375rem",
              fontSize: "0.8125rem", fontWeight: 500, border: "none",
              cursor: selectedIds.length > 0 && !isPending ? "pointer" : "not-allowed",
            }}
          >
            <UserPlus size={14} />
            Compartir{selectedIds.length > 1 ? ` (${selectedIds.length})` : ""}
          </button>
        </div>
      )}

      {error && (
        <p style={{ fontSize: "0.8125rem", color: "var(--tone-red-fg)", marginTop: "0.5rem" }}>{error}</p>
      )}
    </div>
  );
}
