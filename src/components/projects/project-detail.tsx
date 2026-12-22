"use client";

import Link from "next/link";
import { useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Project, Task, TaskStatus, Priority, Attachment } from "@/generated/prisma";
import { ProjectStatusBadge } from "./project-status-badge";
import { ProjectActiveSwitch } from "./project-active-switch";
import { TaskList } from "./task-list";
import { TaskKanban } from "./task-kanban";
import { TaskCalendar } from "./task-calendar";
import { formatDate } from "@/lib/format-date";
import { Plus, Pencil, List, LayoutGrid, CalendarDays, User2, Building2, Calendar, Lock, Webhook, MessageCircle } from "lucide-react";
import { deleteProject, publishProject } from "@/actions/project.actions";
import { fireAction } from "@/lib/run-action";
import { ProjectVaultPanel } from "@/components/vault/project-vault-panel";
import { ProjectAttachmentsPanel } from "@/components/projects/project-attachments-panel";
import { MarkdownRenderer } from "@/components/ui/markdown-renderer";
import { ProjectReportGenerator } from "@/components/projects/project-report-generator";
import { InfoTabs, type InfoTab } from "@/components/ui/info-tabs";
import { AiToolsLocked } from "@/components/ui/ai-tools-panel";
import { PlannerLauncher } from "@/components/assistant/planner-tool";

type TaskWithRelations = Task & {
  assignedTo: { name: string } | null;
  createdBy: { name: string };
  project: { id: string; name: string } | null;
  _count: { comments: number };
};

type AttachmentWithUser = Attachment & {
  uploadedBy: { name: string };
};

type ProjectWithDetails = Project & {
  company: { name: string } | null;
  manager: { name: string } | null;
  createdBy: { name: string };
  tasks: TaskWithRelations[];
  attachments: AttachmentWithUser[];
};

interface VaultEntry {
  id: string;
  title: string;
  username: string | null;
  url: string | null;
}

type ViewType = "lista" | "kanban" | "calendario";

export function ProjectDetail({
  project,
  view,
  isAdmin,
  isStaff,
  isClient,
  accessibleTaskIds = [],
  linkedVaultEntries = [],
  availableVaultEntries = [],
  activitySlot,
  schedulingSlot,
  clientAiTools = false,
}: {
  project: ProjectWithDetails;
  view: ViewType;
  isAdmin: boolean;
  isStaff: boolean;
  isClient: boolean;
  /** Tareas del proyecto cuyo detalle puede abrir el cliente (mención/revisor). */
  accessibleTaskIds?: string[];
  linkedVaultEntries?: VaultEntry[];
  availableVaultEntries?: VaultEntry[];
  /** Historial del proyecto. Llega resuelto desde el servidor. */
  activitySlot?: React.ReactNode;
  /** Agendar con el responsable. Llega del servidor; puede no renderizar nada. */
  schedulingSlot?: React.ReactNode;
  /** Cliente cuyo plan incluye las herramientas de IA. Al equipo no le aplica. */
  clientAiTools?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  function handleDeleteProject() {
    if (!confirm(`¿Eliminar el proyecto "${project.name}"? Se eliminarán también todas sus tareas. Esta acción no se puede deshacer.`)) return;
    startTransition(async () => { await fireAction(() => deleteProject(project.id)); });
  }

  function handlePublish() {
    if (!confirm("¿Publicar este proyecto? Sus tareas pasarán a verse para su equipo y su cliente.")) return;
    startTransition(async () => {
      await fireAction(() => publishProject(project.id));
    });
  }

  function setView(v: ViewType) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", v);
    router.push(`?${params.toString()}`);
  }

  // Información del proyecto, en pestañas que dicen qué está diligenciado.
  // Un cliente ve la Bóveda solo si hay accesos compartidos con él.
  const canManage = isStaff || isAdmin;
  const infoTabs: InfoTab[] = [
    ...(linkedVaultEntries.length > 0 || canManage
      ? [{
          id: "boveda",
          label: "Accesos Bóveda",
          summary: linkedVaultEntries.length > 0 ? String(linkedVaultEntries.length) : null,
          content: (
            <ProjectVaultPanel
              projectId={project.id}
              linkedEntries={linkedVaultEntries}
              availableEntries={availableVaultEntries}
              canManage={canManage}
            />
          ),
        }]
      : []),
    {
      id: "archivos",
      label: "Archivos y enlaces",
      summary: project.attachments.length > 0 ? String(project.attachments.length) : null,
      content: (
        <ProjectAttachmentsPanel
          projectId={project.id}
          attachments={project.attachments}
          canManage={canManage}
        />
      ),
    },
  ];

  const viewButtons: { id: ViewType; label: string; icon: React.ElementType }[] = [
    { id: "lista", label: "Lista", icon: List },
    { id: "kanban", label: "Kanban", icon: LayoutGrid },
    { id: "calendario", label: "Calendario", icon: CalendarDays },
  ];

  return (
    <div>
      {/* Borrador: solo lo ve su creador, así que quien lo mira puede publicarlo */}
      {project.isDraft && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "0.75rem",
            border: "1px solid var(--tone-amber-bd)",
            backgroundColor: "var(--tone-amber-bg)",
            borderRadius: "0.75rem",
            padding: "0.75rem 1rem",
            marginBottom: "1rem",
          }}
        >
          <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--tone-amber-fg)" }}>
            <strong>Borrador.</strong> Solo tú ves este proyecto y sus tareas, y nadie recibe avisos hasta que lo publiques.
          </p>
          <button
            type="button"
            onClick={handlePublish}
            disabled={isPending}
            style={{
              backgroundColor: "#f59e0b",
              color: "#fff",
              border: "none",
              borderRadius: "0.5rem",
              padding: "0.5rem 1rem",
              fontSize: "0.875rem",
              fontWeight: 500,
              opacity: isPending ? 0.6 : 1,
            }}
          >
            {isPending ? "Publicando..." : "Publicar proyecto"}
          </button>
        </div>
      )}

      {/* Header */}
      <div
        style={{
          backgroundColor: "var(--app-card-bg)",
          border: "1px solid var(--app-border)",
          borderRadius: "0.75rem",
          padding: "1.25rem 1.5rem",
          marginBottom: "1.5rem",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "0.75rem 1rem",
            flexWrap: "wrap",
            marginBottom: "0.75rem",
          }}
        >
          <div style={{ minWidth: 0, flex: "1 1 14rem" }}>
            <h1
              style={{
                fontSize: "1.375rem",
                fontWeight: 700,
                color: "var(--app-body-text)",
                marginBottom: "0.25rem",
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
                {project.name}
                {project.isPrivate && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem", fontSize: "0.75rem", fontWeight: 600, color: "var(--tone-purple-fg)", backgroundColor: "var(--tone-purple-bg)", borderRadius: "0.375rem", padding: "0.2rem 0.5rem", verticalAlign: "middle" }}>
                    <Lock style={{ width: "0.75rem", height: "0.75rem" }} />
                    Privado
                  </span>
                )}
              </span>
            </h1>
            <div
              style={{
                fontSize: "0.875rem",
                color: "var(--app-body-text)",
                maxWidth: "42rem",
                marginTop: "0.25rem",
              }}
            >
              <MarkdownRenderer content={project.description} />
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
            {/* Quien edita el proyecto lo activa o desactiva aquí; un borrador
                se publica primero */}
            {isAdmin && !project.isDraft
              ? <ProjectActiveSwitch projectId={project.id} projectName={project.name} isActive={project.isActive} />
              : <ProjectStatusBadge project={project} />}
            {isStaff && (
              <Link
                className="btn-m"
                href={`/chat?c=${project.id}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.25rem",
                  fontSize: "0.8125rem",
                  color: "#fd1384",
                  border: "1px solid rgba(253,19,132,0.3)",
                  borderRadius: "0.375rem",
                  padding: "0.25rem 0.625rem",
                  textDecoration: "none",
                  fontWeight: 500,
                }}
              >
                <MessageCircle style={{ width: "0.875rem", height: "0.875rem" }} />
                Chat
              </Link>
            )}
            {isAdmin && (
              <>
                <Link
                  className="btn-m"
                  href={`/proyectos/${project.id}/edit`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.25rem",
                    fontSize: "0.8125rem",
                    color: "#fd1384",
                    border: "1px solid rgba(253,19,132,0.3)",
                    borderRadius: "0.375rem",
                    padding: "0.25rem 0.625rem",
                    textDecoration: "none",
                    fontWeight: 500,
                  }}
                >
                  <Pencil style={{ width: "0.875rem", height: "0.875rem" }} />
                  Editar
                </Link>
                <Link
                  className="btn-m"
                  href={`/proyectos/${project.id}/integraciones`}
                  title="Enviar los eventos de este proyecto a un servicio externo"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.25rem",
                    fontSize: "0.8125rem",
                    color: "#6366f1",
                    border: "1px solid rgba(99,102,241,0.3)",
                    borderRadius: "0.375rem",
                    padding: "0.25rem 0.625rem",
                    textDecoration: "none",
                    fontWeight: 500,
                  }}
                >
                  <Webhook style={{ width: "0.875rem", height: "0.875rem" }} />
                  Hooks
                </Link>
                <button
                  className="btn-m"
                  onClick={handleDeleteProject}
                  disabled={isPending}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    fontSize: "0.8125rem",
                    color: "#dc2626",
                    background: "none",
                    border: "1px solid rgba(239,68,68,0.3)",
                    borderRadius: "0.375rem",
                    padding: "0.25rem 0.625rem",
                    cursor: isPending ? "not-allowed" : "pointer",
                    opacity: isPending ? 0.6 : 1,
                    fontWeight: 500,
                  }}
                >
                  {isPending ? "Eliminando…" : "Eliminar"}
                </button>
              </>
            )}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.5rem 1.5rem",
            fontSize: "0.75rem",
            color: "var(--app-text-muted)",
          }}
        >
          {project.company && (
            <span style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
              <Building2 style={{ width: "0.75rem", height: "0.75rem" }} />
              {project.company.name}
            </span>
          )}
          {project.manager && (
            <span style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
              <User2 style={{ width: "0.75rem", height: "0.75rem" }} />
              Responsable: {project.manager.name}
            </span>
          )}
          {project.startDate && (
            <span style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
              <Calendar style={{ width: "0.75rem", height: "0.75rem" }} />
              Inicio: {formatDate(project.startDate)}
            </span>
          )}
          {project.dueDate && (
            <span style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
              <Calendar style={{ width: "0.75rem", height: "0.75rem" }} />
              Vence: {formatDate(project.dueDate)}
            </span>
          )}
          <span>
            {project.tasks.length} tarea{project.tasks.length !== 1 ? "s" : ""}
          </span>
        </div>
      </div>

      {/* Tareas: lista de solo lectura para clientes; vistas completas para staff/admin */}
      {isClient ? (
        <TaskList
          tasks={project.tasks}
          projectId={project.id}
          readOnly
          accessibleTaskIds={accessibleTaskIds}
        />
      ) : (
        <>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "0.75rem",
              flexWrap: "wrap",
              marginBottom: "1rem",
            }}
          >
            <div
              style={{
                display: "flex",
                gap: "0.25rem",
                backgroundColor: "var(--app-card-bg)",
                maxWidth: "100%",
                overflowX: "auto",
                border: "1px solid var(--app-border)",
                borderRadius: "0.5rem",
                padding: "0.25rem",
              }}
            >
              {viewButtons.map((btn) => {
                const Icon = btn.icon;
                const active = view === btn.id;
                return (
                  <button
                    key={btn.id}
                    onClick={() => setView(btn.id)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.375rem",
                      padding: "0.375rem 0.75rem",
                      borderRadius: "0.375rem",
                      fontSize: "0.8125rem",
                      fontWeight: active ? 600 : 400,
                      border: "none",
                      cursor: "pointer",
                      backgroundColor: active ? "#fd1384" : "transparent",
                      color: active ? "#ffffff" : "var(--app-text-muted)",
                      transition: "all 0.15s",
                    }}
                  >
                    <Icon style={{ width: "0.875rem", height: "0.875rem" }} />
                    {btn.label}
                  </button>
                );
              })}
            </div>

            {isStaff && (
              <div className="btn-m-row" style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              {/* Un inactivo no recibe trabajo nuevo; un borrador sí (solo lo ve su creador) */}
              {(project.isActive || project.isDraft) && (
                <PlannerLauncher isAdmin={isAdmin} presetProject={{ id: project.id, name: project.name }} />
              )}
              <Link
                href={`/proyectos/${project.id}/tareas/new`}
                className="btn-m"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.5rem",
                  backgroundColor: "#fd1384",
                  color: "#ffffff",
                  padding: "0.5rem 1rem",
                  borderRadius: "0.5rem",
                  fontSize: "0.875rem",
                  fontWeight: 500,
                  textDecoration: "none",
                }}
              >
                <Plus style={{ width: "1rem", height: "1rem" }} />
                Nueva tarea
              </Link>
              </div>
            )}
          </div>

          {view === "lista" && (
            <TaskList tasks={project.tasks} projectId={project.id} />
          )}
          {view === "kanban" && (
            <TaskKanban tasks={project.tasks} projectId={project.id} />
          )}
          {view === "calendario" && (
            <TaskCalendar tasks={project.tasks} projectId={project.id} />
          )}
        </>
      )}

      {/* Debajo de las tareas, el mismo esquema que el ticket y la tarea:
          información a la izquierda; IA, agendamiento e historial a la derecha */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6" style={{ marginTop: "1.5rem", alignItems: "start" }}>
        <InfoTabs tabs={infoTabs} />

        <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
          {/* Herramientas IA — el equipo siempre; el cliente, si su plan las incluye */}
          {isStaff || isAdmin ? (
            <ProjectReportGenerator projectId={project.id} />
          ) : clientAiTools ? (
            <ProjectReportGenerator projectId={project.id} showProviderToggle={false} />
          ) : (
            <AiToolsLocked tools={["Informe del proyecto"]} />
          )}
          {schedulingSlot}
          {activitySlot}
        </div>
      </div>
    </div>
  );
}
