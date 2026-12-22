"use client";

import { useState, useTransition, useRef } from "react";
import Link from "next/link";
import { Paperclip, Link2, X, Plus, FileText } from "lucide-react";
import { createTask, updateTask } from "@/actions/task.actions";
import { runAction, callAction } from "@/lib/run-action";
import type { TaskConflict } from "@/actions/task.actions";
import type { Task } from "@/generated/prisma";
import { DraftChecklist } from "@/components/ui/draft-checklist";
import type { ChecklistGroup } from "@/lib/checklist";
import { MarkdownEditor } from "@/components/ui/markdown-editor";
import { MultiSelect } from "@/components/ui/multi-select";
import { TASK_CATEGORY_GROUPS, TASK_CATEGORIES } from "@/lib/task-categories";
import { splitEstimatedHours } from "@/lib/estimated-time";
import { FILE_RULES, formatFileSize, splitFiles } from "@/lib/file-rules";

interface StaffUser {
  id: string;
  name: string;
}

interface ExistingAttachment {
  id: string;
  fileName: string;
  fileUrl: string;
  // "file" | "link". Antes el enlace se deducía de storagePath === "link".
  type: string;
  storagePath: string | null;
}

interface Project { id: string; name: string; }

interface TaskPrefill {
  title?: string;
  description?: string;
  priority?: string;
  category?: string | null;
  estimatedHours?: number | null;
  checklist?: ChecklistGroup[];
}

interface TaskFormProps {
  projectId?: string;
  projects?: Project[];   // si se pasa, muestra selector de proyecto
  staffUsers: StaffUser[];
  reviewerCandidates?: { id: string; name: string }[];
  defaultReviewerIds?: string[];
  task?: Task;
  prefill?: TaskPrefill;   // valores iniciales (p. ej. desde una plantilla)
  existingAttachments?: ExistingAttachment[];
}

interface LinkEntry {
  url: string;
  label: string;
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  border: "1px solid var(--app-border)",
  borderRadius: "0.5rem",
  padding: "0.5rem 0.75rem",
  fontSize: "0.875rem",
  color: "var(--app-body-text)",
  backgroundColor: "var(--app-card-bg)",
  outline: "none",
  boxSizing: "border-box",
};

const labelStyle: React.CSSProperties = {
  display: "block",
  fontSize: "0.875rem",
  fontWeight: 500,
  color: "var(--app-body-text)",
  marginBottom: "0.25rem",
};


export function TaskForm({ projectId, projects, staffUsers, reviewerCandidates = [], defaultReviewerIds = [], task, prefill, existingAttachments = [] }: TaskFormProps) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<TaskConflict[] | null>(null);
  // La tarea ya se creó pero algo secundario falló: se avisa y no se deja reenviar
  const [created, setCreated] = useState<{ url: string; warnings: string[] } | null>(null);
  const [reviewerIds, setReviewerIds] = useState<string[]>(defaultReviewerIds);
  const savedFormData = useRef<FormData | null>(null);
  const submitAsDraft = useRef(false);
  const isEdit = !!task;
  const locked = isPending || !!created;

  // Checklist state
  const [checklistItems, setChecklistItems] = useState<ChecklistGroup[]>(prefill?.checklist ?? []);

  // Attachment state
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [links, setLinks] = useState<LinkEntry[]>([]);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [deletedAttachmentIds, setDeletedAttachmentIds] = useState<string[]>([]);

  const toInputDate = (d: Date | null | undefined) => {
    if (!d) return "";
    return new Date(d).toISOString().split("T")[0];
  };

  const estimatedParts = splitEstimatedHours(task?.estimatedHours ?? prefill?.estimatedHours ?? null);

  const [fileErrors, setFileErrors] = useState<string[]>([]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const { valid, errors } = splitFiles(Array.from(e.target.files ?? []), FILE_RULES.attachment);
    setFileErrors(errors);
    if (valid.length > 0) setSelectedFiles((prev) => [...prev, ...valid]);
    e.target.value = "";
  }

  function removeFile(idx: number) {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== idx));
  }

  function addLink() {
    setLinkError(null);
    const url = linkUrl.trim();
    if (!url) return;
    try {
      new URL(url.startsWith("http") ? url : `https://${url}`);
    } catch {
      setLinkError("URL inválida");
      return;
    }
    const normalized = url.startsWith("http") ? url : `https://${url}`;
    setLinks((prev) => [...prev, { url: normalized, label: linkLabel.trim() || normalized }]);
    setLinkUrl("");
    setLinkLabel("");
  }

  function removeLink(idx: number) {
    setLinks((prev) => prev.filter((_, i) => i !== idx));
  }

  function handleLinkKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      addLink();
    }
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (created) return;
    setError(null);
    setConflicts(null);
    const formData = new FormData(e.currentTarget);
    formData.delete("files");
    for (const file of selectedFiles) formData.append("files", file);
    formData.set("links", JSON.stringify(links));
    if (checklistItems.length > 0) {
      formData.set("checklist", JSON.stringify(checklistItems));
    }
    if (isEdit) {
      formData.set("deletedAttachmentIds", JSON.stringify(deletedAttachmentIds));
    }
    formData.set("isDraft", submitAsDraft.current ? "true" : "false");
    submitAsDraft.current = false;
    savedFormData.current = formData;
    submit(formData);
  }

  function submit(formData: FormData) {
    startTransition(async () => {
      // Si todo va bien la acción redirige a la tarea; si vuelve, es con un
      // error, conflictos o una tarea ya creada con avisos.
      const r = await runAction(
        async () =>
          isEdit
            ? await callAction(() => updateTask(task.id, projectId ?? task.projectId ?? null, formData), { timeoutMs: 60000 })
            : await callAction(() => createTask(projectId ?? null, formData), { timeoutMs: 60000 }),
        { timeoutMs: 60_000 },
      );
      if (!r.ok) {
        // Crear: el servidor pudo terminar aunque la respuesta no llegue; avisar para no duplicar.
        setError(
          !isEdit && (r.timedOut || r.error.startsWith("No hay conexión"))
            ? "No hubo respuesta del servidor. Antes de reintentar, revisa en el proyecto si la tarea ya se creó para no duplicarla."
            : r.error
        );
        return;
      }
      const result = r.data;
      if (result && "error" in result && result.error) setError(result.error);
      if (result && "conflicts" in result && result.conflicts) setConflicts(result.conflicts);
      if (result && "taskUrl" in result && result.taskUrl) {
        setCreated({ url: result.taskUrl, warnings: result.warnings });
      }
    });
  }

  function handleForce() {
    if (!savedFormData.current) return;
    setConflicts(null);
    const fd = savedFormData.current;
    fd.set("force", "true");
    submit(fd);
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {projects && !projectId && (
        <div>
          <label style={labelStyle}>Proyecto <span style={{ color: "var(--tone-red-fg)" }}>*</span></label>
          <select name="projectId" required style={inputStyle}>
            <option value="">Seleccionar proyecto...</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
      )}

      <div>
        <label style={labelStyle}>Título</label>
        <input
          name="title"
          required
          defaultValue={task?.title ?? prefill?.title ?? ""}
          placeholder="Título de la tarea"
          style={inputStyle}
        />
      </div>

      <div>
        <label style={labelStyle}>Descripción</label>
        <MarkdownEditor
          name="description"
          defaultValue={task?.description ?? prefill?.description ?? ""}
          placeholder="Describe la tarea en detalle..."
        />
      </div>

      {/* ── Adjuntos ── */}
      <div
        style={{
          border: "1px solid var(--app-border)",
          borderRadius: "0.75rem",
          padding: "1rem",
          display: "flex",
          flexDirection: "column",
          gap: "1rem",
        }}
      >
          <p style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--app-body-text)", margin: 0 }}>
            Adjuntos <span style={{ fontWeight: 400, color: "var(--app-text-muted)" }}>(opcional)</span>
          </p>

          {/* ── Adjuntos existentes (solo edición) ── */}
          {isEdit && existingAttachments.filter((a) => !deletedAttachmentIds.includes(a.id)).length > 0 && (
            <div>
              <p style={{ fontSize: "0.8125rem", fontWeight: 500, color: "var(--app-body-text)", marginBottom: "0.5rem" }}>
                Adjuntos actuales
              </p>
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "0.375rem" }}>
                {existingAttachments
                  .filter((a) => !deletedAttachmentIds.includes(a.id))
                  .map((att) => (
                    <li
                      key={att.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.5rem",
                        fontSize: "0.8125rem",
                        backgroundColor: "var(--app-bg)",
                        border: "1px solid var(--app-border)",
                        borderRadius: "0.375rem",
                        padding: "0.375rem 0.625rem",
                      }}
                    >
                      {att.type === "link" ? (
                        <Link2 style={{ width: "0.875rem", height: "0.875rem", color: "var(--app-text-muted)", flexShrink: 0 }} />
                      ) : (
                        <FileText style={{ width: "0.875rem", height: "0.875rem", color: "var(--app-text-muted)", flexShrink: 0 }} />
                      )}
                      <a
                        href={att.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#fd1384", textDecoration: "none", fontSize: "0.8125rem" }}
                      >
                        {att.fileName}
                      </a>
                      <button
                        type="button"
                        onClick={() => setDeletedAttachmentIds((prev) => [...prev, att.id])}
                        style={{ display: "flex", alignItems: "center", background: "none", border: "none", cursor: "pointer", padding: "0.125rem", color: "var(--app-text-muted)", flexShrink: 0 }}
                        aria-label="Quitar adjunto"
                      >
                        <X style={{ width: "0.875rem", height: "0.875rem" }} />
                      </button>
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {/* ── Archivos ── */}
          <div>
            <p style={{ fontSize: "0.8125rem", fontWeight: 500, color: "var(--app-body-text)", marginBottom: "0.5rem" }}>
              Archivos
            </p>

            {/* Archivo oculto */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={FILE_RULES.attachment.accept}
              style={{ display: "none" }}
              onChange={handleFileChange}
            />

            {/* Botón estilizado */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.375rem",
                fontSize: "0.8125rem",
                fontWeight: 500,
                color: "var(--app-body-text)",
                backgroundColor: "var(--app-bg)",
                border: "1px dashed var(--app-border)",
                borderRadius: "0.5rem",
                padding: "0.5rem 0.875rem",
                cursor: "pointer",
              }}
            >
              <Paperclip style={{ width: "0.875rem", height: "0.875rem" }} />
              Seleccionar archivos
            </button>
            <p style={{ fontSize: "0.75rem", color: "var(--app-text-muted)", marginTop: "0.375rem" }}>
              Imágenes, video, PDF, Word, Excel, PowerPoint o comprimidos · máx. 10 MB (100 MB para video) · puedes seleccionar varios a la vez
            </p>

            {fileErrors.length > 0 && (
              <div style={{ marginTop: "0.375rem", padding: "0.5rem 0.75rem", backgroundColor: "var(--tone-red-bg)", border: "1px solid var(--tone-red-bd)", borderRadius: "0.375rem" }}>
                {fileErrors.map((err, i) => (
                  <p key={i} style={{ fontSize: "0.75rem", color: "var(--tone-red-fg)", margin: 0 }}>{err}</p>
                ))}
              </div>
            )}

            {/* Lista de archivos seleccionados */}
            {selectedFiles.length > 0 && (
              <ul style={{ listStyle: "none", margin: "0.5rem 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "0.375rem" }}>
                {selectedFiles.map((file, idx) => (
                  <li
                    key={idx}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      fontSize: "0.8125rem",
                      backgroundColor: "var(--app-bg)",
                      border: "1px solid var(--app-border)",
                      borderRadius: "0.375rem",
                      padding: "0.375rem 0.625rem",
                    }}
                  >
                    <FileText style={{ width: "0.875rem", height: "0.875rem", color: "var(--app-text-muted)", flexShrink: 0 }} />
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--app-body-text)" }}>
                      {file.name}
                    </span>
                    <span style={{ fontSize: "0.75rem", color: "var(--app-text-muted)", flexShrink: 0 }}>
                      {formatFileSize(file.size)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFile(idx)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                        padding: "0.125rem",
                        color: "var(--app-text-muted)",
                        flexShrink: 0,
                      }}
                      aria-label="Quitar archivo"
                    >
                      <X style={{ width: "0.875rem", height: "0.875rem" }} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* ── Divider ── */}
          <div style={{ borderTop: "1px solid var(--app-border)" }} />

          {/* ── Checklist ── */}
          {!isEdit && (
            <div>
              <p style={{ fontSize: "0.8125rem", fontWeight: 500, color: "var(--app-body-text)", marginBottom: "0.5rem" }}>
                Checklist <span style={{ fontWeight: 400, color: "var(--app-text-muted)" }}>(opcional)</span>
              </p>

              <DraftChecklist groups={checklistItems} onChange={setChecklistItems} />
            </div>
          )}

          {/* ── Divider ── */}
          <div style={{ borderTop: "1px solid var(--app-border)" }} />

          {/* ── Enlaces ── */}
          <div>
            <p style={{ fontSize: "0.8125rem", fontWeight: 500, color: "var(--app-body-text)", marginBottom: "0.5rem" }}>
              Enlaces
            </p>

            <div style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}>
              <div style={{ flex: 1 }}>
                <input
                  type="url"
                  value={linkUrl}
                  onChange={(e) => { setLinkUrl(e.target.value); setLinkError(null); }}
                  onKeyDown={handleLinkKeyDown}
                  placeholder="https://ejemplo.com"
                  style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }}
                />
              </div>
              <div style={{ flex: 1 }}>
                <input
                  type="text"
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  onKeyDown={handleLinkKeyDown}
                  placeholder="Etiqueta (opcional)"
                  style={{ ...inputStyle, width: "100%", boxSizing: "border-box" }}
                />
              </div>
              <button
                type="button"
                onClick={addLink}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.25rem",
                  fontSize: "0.8125rem",
                  fontWeight: 500,
                  color: "#fd1384",
                  backgroundColor: "transparent",
                  border: "1px solid rgba(253,19,132,0.35)",
                  borderRadius: "0.5rem",
                  padding: "0.5rem 0.75rem",
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                <Plus style={{ width: "0.875rem", height: "0.875rem" }} />
                Agregar
              </button>
            </div>

            {linkError && (
              <p style={{ fontSize: "0.75rem", color: "var(--tone-red-fg)", marginTop: "0.25rem" }}>{linkError}</p>
            )}

            {/* Lista de enlaces */}
            {links.length > 0 && (
              <ul style={{ listStyle: "none", margin: "0.5rem 0 0", padding: 0, display: "flex", flexDirection: "column", gap: "0.375rem" }}>
                {links.map((link, idx) => (
                  <li
                    key={idx}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      fontSize: "0.8125rem",
                      backgroundColor: "var(--app-bg)",
                      border: "1px solid var(--app-border)",
                      borderRadius: "0.375rem",
                      padding: "0.375rem 0.625rem",
                    }}
                  >
                    <Link2 style={{ width: "0.875rem", height: "0.875rem", color: "var(--app-text-muted)", flexShrink: 0 }} />
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--app-body-text)" }}>
                      {link.label}
                    </span>
                    <span style={{ fontSize: "0.75rem", color: "var(--app-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "12rem" }}>
                      {link.url}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeLink(idx)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                        padding: "0.125rem",
                        color: "var(--app-text-muted)",
                        flexShrink: 0,
                      }}
                      aria-label="Quitar enlace"
                    >
                      <X style={{ width: "0.875rem", height: "0.875rem" }} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
      </div>

      <div className="rg-4" style={{ display: "grid", gap: "1rem" }}>
        <div>
          <label style={labelStyle}>Estado</label>
          <select name="status" defaultValue={task?.status ?? "PENDIENTE"} style={inputStyle}>
            <option value="PENDIENTE">Pendiente</option>
            <option value="EN_PROGRESO">En progreso</option>
            <option value="EN_REVISION">En revisión</option>
            <option value="COMPLETADO">Completado</option>
          </select>
        </div>
        <div>
          <label style={labelStyle}>Prioridad</label>
          <select name="priority" defaultValue={task?.priority ?? prefill?.priority ?? "MEDIA"} style={inputStyle}>
            <option value="BAJA">Baja</option>
            <option value="MEDIA">Media</option>
            <option value="ALTA">Alta</option>
            <option value="CRITICA">Crítica</option>
          </select>
        </div>
        <div>
          <label style={labelStyle}>Categoría</label>
          <select name="category" defaultValue={task?.category ?? prefill?.category ?? ""} style={inputStyle}>
            <option value="">Sin categoría</option>
            {/* Permite conservar una categoría previa que ya no esté en la lista */}
            {(() => {
              const cat = task?.category ?? prefill?.category ?? null;
              return cat && !TASK_CATEGORIES.includes(cat) ? <option value={cat}>{cat}</option> : null;
            })()}
            {TASK_CATEGORY_GROUPS.map((group) => (
              <optgroup key={group.label} label={group.label}>
                {group.options.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div>
          <label style={labelStyle}>Asignado a</label>
          <select name="assignedToId" defaultValue={task?.assignedToId ?? ""} style={inputStyle}>
            <option value="">Sin asignar</option>
            {staffUsers.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {reviewerCandidates.length > 0 && (
        <div>
          <label style={labelStyle}>
            Revisores <span style={{ fontWeight: 400, color: "var(--app-text-muted)" }}>(opcional)</span>
          </label>
          <MultiSelect
            options={reviewerCandidates.map((u) => ({ value: u.id, label: u.name }))}
            value={reviewerIds}
            onChange={setReviewerIds}
            placeholder="Por defecto: quien crea la tarea"
            triggerStyle={inputStyle}
            searchable
          />
          <input type="hidden" name="reviewerIds" value={reviewerIds.join(",")} />
          <p style={{ fontSize: "0.75rem", color: "var(--app-text-muted)", marginTop: "0.25rem" }}>
            Quienes revisan la tarea cuando pasa a «En revisión». Si lo dejas vacío, será el creador.
          </p>
        </div>
      )}

      <div className="rg-2a" style={{ display: "grid", gap: "1rem", alignItems: "end" }}>
        {/* Inicio */}
        <div
          style={{
            border: "1px solid var(--app-border)",
            borderRadius: "0.5rem",
            padding: "0.75rem",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9rem), 1fr))",
            gap: "0.75rem",
          }}
        >
          <p style={{ gridColumn: "1 / -1", margin: 0, fontSize: "0.75rem", fontWeight: 600, color: "var(--app-text-muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Inicio
          </p>
          <div>
            <label style={labelStyle}>Fecha</label>
            <input
              name="startDate"
              type="date"
              defaultValue={toInputDate(task?.startDate)}
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelStyle}>Hora</label>
            <input
              name="startTime"
              type="time"
              defaultValue={task?.startTime ?? ""}
              style={inputStyle}
            />
          </div>
        </div>

        {/* Fin */}
        <div
          style={{
            border: "1px solid var(--app-border)",
            borderRadius: "0.5rem",
            padding: "0.75rem",
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9rem), 1fr))",
            gap: "0.75rem",
          }}
        >
          <p style={{ gridColumn: "1 / -1", margin: 0, fontSize: "0.75rem", fontWeight: 600, color: "var(--app-text-muted)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Fin
          </p>
          <div>
            <label style={labelStyle}>Fecha límite</label>
            <input
              name="dueDate"
              type="date"
              defaultValue={toInputDate(task?.dueDate)}
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelStyle}>Hora</label>
            <input
              name="endTime"
              type="time"
              defaultValue={task?.endTime ?? ""}
              style={inputStyle}
            />
          </div>
        </div>

        {/* Tiempo estimado */}
        <div style={{ minWidth: "11rem" }}>
          <label style={labelStyle}>Tiempo estimado</label>
          <div style={{ display: "flex", gap: "0.375rem", alignItems: "center" }}>
            <input
              name="estimatedHours"
              type="number"
              min="0"
              step="1"
              defaultValue={estimatedParts.hours ?? ""}
              placeholder="0"
              aria-label="Horas estimadas"
              style={{ ...inputStyle, width: "3.5rem", textAlign: "right" }}
            />
            <span style={{ fontSize: "0.8125rem", color: "var(--app-text-muted)" }}>h</span>
            <input
              name="estimatedMinutes"
              type="number"
              min="0"
              max="59"
              step="1"
              defaultValue={estimatedParts.minutes ?? ""}
              placeholder="0"
              aria-label="Minutos estimados"
              style={{ ...inputStyle, width: "3.5rem", textAlign: "right" }}
            />
            <span style={{ fontSize: "0.8125rem", color: "var(--app-text-muted)" }}>m</span>
          </div>
        </div>
      </div>

      {error && (
        <p
          style={{
            fontSize: "0.875rem",
            color: "var(--tone-red-fg)",
            backgroundColor: "var(--tone-red-bg)",
            border: "1px solid var(--tone-red-bd)",
            borderRadius: "0.5rem",
            padding: "0.625rem 0.75rem",
          }}
        >
          {error}
        </p>
      )}

      {created && (
        <div
          style={{
            backgroundColor: "var(--tone-amber-bg)",
            border: "1px solid var(--tone-amber-bd)",
            borderRadius: "0.5rem",
            padding: "0.875rem 1rem",
          }}
        >
          <p style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--tone-amber-fg)", margin: "0 0 0.5rem" }}>
            La tarea se creó, pero con avisos:
          </p>
          <ul style={{ margin: "0 0 0.75rem 1rem", padding: 0, listStyle: "disc" }}>
            {created.warnings.map((w, i) => (
              <li key={i} style={{ fontSize: "0.8125rem", color: "var(--tone-amber-fg)", marginBottom: "0.25rem" }}>{w}</li>
            ))}
          </ul>
          <p style={{ fontSize: "0.8125rem", color: "var(--tone-amber-fg)", margin: "0 0 0.75rem" }}>
            No la vuelvas a crear: completa lo que falte desde la tarea.
          </p>
          <Link
            href={created.url}
            style={{
              display: "inline-block",
              backgroundColor: "#f59e0b",
              color: "#ffffff",
              padding: "0.375rem 0.875rem",
              borderRadius: "0.5rem",
              fontSize: "0.8125rem",
              fontWeight: 500,
              textDecoration: "none",
            }}
          >
            Ir a la tarea
          </Link>
        </div>
      )}

      {conflicts && conflicts.length > 0 && (
        <div
          style={{
            backgroundColor: "var(--tone-amber-bg)",
            border: "1px solid var(--tone-amber-bd)",
            borderRadius: "0.5rem",
            padding: "0.875rem 1rem",
          }}
        >
          <p
            style={{
              fontSize: "0.875rem",
              fontWeight: 600,
              color: "var(--tone-amber-fg)",
              marginBottom: "0.5rem",
            }}
          >
            ⚠️ El usuario ya tiene tareas asignadas en ese período:
          </p>
          <ul style={{ margin: "0 0 0.75rem 1rem", padding: 0, listStyle: "disc" }}>
            {conflicts.map((c) => (
              <li key={c.taskId} style={{ fontSize: "0.8125rem", color: "var(--tone-amber-fg)", marginBottom: "0.25rem" }}>
                <strong>{c.taskTitle}</strong> — {c.projectName}
                {(c.startDate || c.dueDate) && (
                  <span style={{ color: "var(--tone-amber-fg)" }}>
                    {" "}({c.startDate ?? "?"} → {c.dueDate ?? "?"})
                  </span>
                )}
              </li>
            ))}
          </ul>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              onClick={handleForce}
              disabled={isPending}
              style={{
                backgroundColor: "#f59e0b",
                color: "#ffffff",
                padding: "0.375rem 0.875rem",
                borderRadius: "0.5rem",
                fontSize: "0.8125rem",
                fontWeight: 500,
                border: "none",
                cursor: isPending ? "not-allowed" : "pointer",
                opacity: isPending ? 0.6 : 1,
              }}
            >
              Guardar de todos modos
            </button>
            <button
              type="button"
              onClick={() => setConflicts(null)}
              style={{
                padding: "0.375rem 0.875rem",
                fontSize: "0.8125rem",
                color: "var(--tone-amber-fg)",
                background: "none",
                border: "1px solid var(--tone-amber-bd)",
                borderRadius: "0.5rem",
                cursor: "pointer",
              }}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          gap: "0.75rem",
          paddingTop: "0.5rem",
        }}
      >
        <button
          type="button"
          onClick={() => history.back()}
          style={{
            padding: "0.5rem 1rem",
            fontSize: "0.875rem",
            color: "var(--app-text-muted)",
            background: "none",
            border: "none",
            cursor: "pointer",
          }}
        >
          Cancelar
        </button>
        {!isEdit && (
          <button
            type="submit"
            disabled={locked}
            onClick={() => { submitAsDraft.current = true; }}
            style={{
              backgroundColor: "transparent",
              color: "var(--app-body-text)",
              padding: "0.5rem 1.25rem",
              borderRadius: "0.5rem",
              fontSize: "0.875rem",
              fontWeight: 500,
              border: "1px solid var(--app-border)",
              cursor: locked ? "not-allowed" : "pointer",
              opacity: locked ? 0.6 : 1,
            }}
          >
            {isPending ? "Guardando..." : "Guardar como borrador"}
          </button>
        )}
        <button
          type="submit"
          disabled={locked}
          onClick={() => { submitAsDraft.current = false; }}
          style={{
            backgroundColor: "#fd1384",
            color: "#ffffff",
            padding: "0.5rem 1.25rem",
            borderRadius: "0.5rem",
            fontSize: "0.875rem",
            fontWeight: 500,
            border: "none",
            cursor: locked ? "not-allowed" : "pointer",
            opacity: locked ? 0.6 : 1,
          }}
        >
          {isPending
            ? isEdit
              ? "Guardando..."
              : "Creando..."
            : isEdit
            ? "Guardar cambios"
            : "Crear tarea"}
        </button>
      </div>
    </form>
  );
}
