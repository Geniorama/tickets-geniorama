"use client";

import { useState, useTransition } from "react";
import { UserPlus, X } from "lucide-react";
import { addVaultShare, removeVaultShare } from "@/actions/vault.actions";
import { callAction, fireAction } from "@/lib/run-action";

interface SharedUser { id: string; name: string; email: string; }
interface AvailableUser { id: string; name: string; email: string; }

interface VaultShareManagerProps {
  entryId: string;
  sharedWith: SharedUser[];
  availableUsers: AvailableUser[];
  canManage: boolean; // el creador: además de compartir, puede quitar accesos
}

export function VaultShareManager({ entryId, sharedWith, availableUsers, canManage }: VaultShareManagerProps) {
  const [isPending, startTransition] = useTransition();
  const [selectedUserId, setSelectedUserId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const sharedIds = new Set(sharedWith.map((u) => u.id));
  const addableUsers = availableUsers.filter((u) => !sharedIds.has(u.id));

  function handleAdd() {
    if (!selectedUserId) return;
    setError(null);
    startTransition(async () => {
      const result = await callAction(() => addVaultShare(entryId, selectedUserId));
      if (result?.error) setError(result.error);
      else setSelectedUserId("");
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
        Compartido con ({sharedWith.length})
      </h3>

      {sharedWith.length === 0 ? (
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

      {addableUsers.length > 0 && (
        <div className="vault-add-row">
          <select
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            style={{
              flex: 1, minWidth: 0, border: "1px solid var(--app-border)", borderRadius: "0.375rem",
              padding: "0.375rem 0.625rem", fontSize: "0.8125rem",
              color: "var(--app-body-text)", backgroundColor: "var(--app-input-bg)", outline: "none",
            }}
          >
            <option value="">Seleccionar usuario...</option>
            {addableUsers.map((u) => (
              <option key={u.id} value={u.id}>{u.name} — {u.email}</option>
            ))}
          </select>
          <button
            onClick={handleAdd}
            disabled={!selectedUserId || isPending}
            className="btn-m"
            style={{
              justifyContent: "center",
              display: "inline-flex", alignItems: "center", gap: "0.25rem",
              backgroundColor: selectedUserId ? "#fd1384" : "var(--app-border)",
              color: selectedUserId ? "#fff" : "var(--app-text-muted)",
              padding: "0.375rem 0.75rem", borderRadius: "0.375rem",
              fontSize: "0.8125rem", fontWeight: 500, border: "none",
              cursor: selectedUserId && !isPending ? "pointer" : "not-allowed",
            }}
          >
            <UserPlus size={14} />
            Compartir
          </button>
        </div>
      )}

      {error && (
        <p style={{ fontSize: "0.8125rem", color: "var(--tone-red-fg)", marginTop: "0.5rem" }}>{error}</p>
      )}
    </div>
  );
}
