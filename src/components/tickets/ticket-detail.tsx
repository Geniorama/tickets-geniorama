"use client";

import { useTransition, useState, useRef, useEffect } from "react";
import Link from "next/link";
import { formatDateTimeLong, formatDateTime, formatDate } from "@/lib/format-date";
import { Pencil, Trash2, User as UserIcon, Building2, UserCheck, Calendar, Check, BookOpen, Globe, MoreVertical, Eye, Repeat } from "lucide-react";
import type { Session } from "next-auth";
// `CommentRecord` es el comentario compartido del núcleo (tabla `comments`),
// con alias para no chocar con el tipo global `Comment` del DOM.
import type { Ticket, Comment as CommentRecord, Attachment, TimeEntry, User, TicketStatus, Priority } from "@/generated/prisma";
import { TicketTimer } from "./ticket-timer";
import { TicketAiAssistant } from "./ticket-ai-assistant";
import { StatusBadge, PriorityBadge } from "./ticket-status-badge";
import { ReviewDecision } from "./review-decision";
import { updateTicketStatus, deleteTicket, publishTicket } from "@/actions/ticket.actions";
import { requiereMotivo, esFinal } from "@/lib/ticket-status";
import { DuplicateTicketButton } from "./duplicate-ticket-button";
import { addComment, deleteComment, editComment, getTicketComments } from "@/actions/comment.actions";
import { runAction, fireAction, MSG_NETWORK } from "@/lib/run-action";
import { currentMonthKey } from "@/lib/monthly-reports";
import { isStaff, isAdmin } from "@/lib/roles";
import { AttachmentList } from "./attachment-list";
import { AttachmentUploader } from "./attachment-uploader";
import { ticketCode } from "@/lib/ticket-code";
import { isInboundOrigin, ticketOriginLabel } from "@/lib/ticket-origin";
import { TicketVaultPanel } from "@/components/vault/ticket-vault-panel";
import { MarkdownRenderer } from "@/components/ui/markdown-renderer";
import { MentionTextarea } from "@/components/ui/mention-textarea";
import { CommentBody } from "@/components/ui/comment-body";
import { TicketAssignPanel } from "./ticket-assign-panel";
import { CommentReactions, type ReactionEntry } from "@/components/ui/comment-reactions";
import {
  CommentAttachmentsInput, CommentAttachmentsDisplay, appendCommentAttachments, mergeAttachments,
  type PendingLink, type CommentAttachment,
} from "@/components/ui/comment-attachments-input";
import { FILE_RULES } from "@/lib/file-rules";
import { InfoTabs, InfoTabEmpty, type InfoTab } from "@/components/ui/info-tabs";
import { summarizeTime } from "@/lib/time-summary";
import { toggleTicketCommentReaction } from "@/actions/reaction.actions";
import type { ReactionType } from "@/generated/prisma";
import { ReportGenerator } from "@/components/ui/report-generator";
import { AiToolsPanel, AiToolsLocked } from "@/components/ui/ai-tools-panel";
import { generateTicketReport } from "@/actions/report.actions";

type TicketWithDetails = Ticket & {
  createdBy: Pick<User, "id" | "name" | "email">;
  assignedTo: Pick<User, "id" | "name"> | null;
  reviewers: Pick<User, "id" | "name">[];
  client: (Pick<User, "id" | "name"> & { companies: { name: string }[] }) | null;
  plan: { id: string; name: string; type: string } | null;
  site: { id: string; name: string; domain: string; documentation: string | null; architecture: string | null } | null;
  attachments: Attachment[];
  timeEntries: (TimeEntry & { user: Pick<User, "name"> })[];
  comments: (CommentRecord & {
    author: Pick<User, "name" | "role">;
    reactions: ReactionEntry[];
    attachments: CommentAttachment[];
  })[];
};

const statusOptions: { value: TicketStatus; label: string }[] = [
  { value: "POR_ASIGNAR", label: "Por asignar" },
  { value: "ABIERTO", label: "Abierto" },
  { value: "EN_PROGRESO", label: "En progreso" },
  { value: "EN_REVISION", label: "En revisión" },
  { value: "CERRADO", label: "Cerrado" },
  { value: "ESPERA_CLIENTE", label: "En espera del cliente" },
  { value: "ANULADO", label: "Anulado" },
];

interface VaultEntry {
  id: string;
  title: string;
  username: string | null;
  url: string | null;
}

export function TicketDetail({
  ticket,
  session,
  totalComments = ticket.comments.length,
  linkedVaultEntries = [],
  availableVaultEntries = [],
  collaborators = [],
  checklistSlot,
  activitySlot,
  checklistItemCount = 0,
  checklistCheckedCount = 0,
  schedulingSlot,
  clientAiTools = false,
  canManage = false,
}: {
  ticket: TicketWithDetails;
  session: Session;
  totalComments?: number;
  linkedVaultEntries?: VaultEntry[];
  availableVaultEntries?: VaultEntry[];
  collaborators?: { id: string; name: string }[];
  checklistSlot?: React.ReactNode;
  /** El historial de la ficha. Llega resuelto desde el servidor y solo para staff. */
  activitySlot?: React.ReactNode;
  /** Puede gestionar tickets: habilita programar este como recurrente. */
  canManage?: boolean;
  /** Ítems de checklist del ticket; habilita la opción de copiarlos al duplicar. */
  checklistItemCount?: number;
  /** Ítems marcados, para el resumen de la pestaña Checklist. */
  checklistCheckedCount?: number;
  /** Agendar una llamada con el agente. Llega del servidor; puede no renderizar nada. */
  schedulingSlot?: React.ReactNode;
  /** Cliente cuyo plan incluye las herramientas de IA. Al equipo no le aplica. */
  clientAiTools?: boolean;
}) {
  const [isPending, startTransition] = useTransition();
  const [saved, setSaved] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [olderComments, setOlderComments] = useState<typeof ticket.comments>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(totalComments > ticket.comments.length);
  const menuRef = useRef<HTMLDivElement>(null);
  const role = session.user.role;
  const staff = isStaff(role);

  const allComments = [...olderComments, ...ticket.comments];

  useEffect(() => {
    if (!showMenu) return;
    function handler(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showMenu]);

  function handleStatusChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const status = e.target.value;

    // En espera del cliente y Anulado piden motivo: sin él no se cambia
    let reason: string | undefined;
    if (requiereMotivo(status)) {
      const pregunta =
        status === "ESPERA_CLIENTE"
          ? "¿Qué se espera del cliente? (se le avisará)"
          : "¿Por qué se anula este ticket?";
      const texto = window.prompt(pregunta)?.trim();
      if (!texto) {
        e.target.value = ticket.status;
        return;
      }
      reason = texto;
    }

    startTransition(async () => {
      const r = await runAction(() => updateTicketStatus(ticket.id, status, reason));
      const error = !r.ok ? r.error : (r.data as { error?: string } | undefined)?.error;
      if (error) {
        window.alert(error);
        return;
      }
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    });
  }

  function handleDeleteTicket() {
    if (!confirm(`¿Eliminar el ticket "${ticket.title}"? Esta acción no se puede deshacer.`)) return;
    startTransition(async () => {
      await fireAction(() => deleteTicket(ticket.id));
    });
  }

  function handlePublish() {
    if (!confirm("¿Publicar este ticket? Se notificará a los implicados.")) return;
    startTransition(() => { void publishTicket(ticket.id); });
  }

  const inboundDraft = ticket.isDraft && isInboundOrigin(ticket.originChannel);
  const canPublish = ticket.isDraft && (session.user.id === ticket.createdBy.id || (staff && inboundDraft));

  // Información adjunta del ticket, en pestañas que dicen qué está diligenciado
  const siteHasDocs = !!(ticket.site?.documentation || ticket.site?.architecture);
  const infoTabs: InfoTab[] = [
    {
      id: "checklist",
      label: "Checklist",
      summary: checklistItemCount > 0 ? `${checklistCheckedCount}/${checklistItemCount}` : null,
      content: checklistSlot,
    },
    {
      id: "adjuntos",
      label: "Adjuntos",
      summary: ticket.attachments.length > 0 ? String(ticket.attachments.length) : null,
      content: (
        <div style={{ padding: "1.25rem 1.5rem" }}>
          <AttachmentList
            attachments={ticket.attachments}
            ticketId={ticket.id}
            isAdmin={isAdmin(role)}
          />
          {staff ? (
            <div className="mt-4 pt-4 border-t border-gray-100">
              <AttachmentUploader ticketId={ticket.id} />
            </div>
          ) : (
            <p className="mt-4 pt-4 border-t border-gray-100 text-xs text-gray-400">
              Para enviar archivos adicionales, adjúntalos en un comentario.
            </p>
          )}
        </div>
      ),
    },
    ...((linkedVaultEntries.length > 0 || staff)
      ? [{
          id: "boveda",
          label: "Accesos Bóveda",
          summary: linkedVaultEntries.length > 0 ? String(linkedVaultEntries.length) : null,
          content: (
            <TicketVaultPanel
              ticketId={ticket.id}
              linkedEntries={linkedVaultEntries}
              availableEntries={availableVaultEntries}
              canManage={staff}
            />
          ),
        }]
      : []),
    ...((staff || (ticket.status === "CERRADO" && ticket.timeEntries.length > 0))
      ? [{
          id: "tiempo",
          label: "Tiempo",
          summary: summarizeTime(ticket.timeEntries),
          content: (
            <TicketTimer
              ticketId={ticket.id}
              title={ticket.title}
              entries={ticket.timeEntries}
              canControl={staff}
              isAdmin={isAdmin(role)}
              currentUserId={session.user.id}
            />
          ),
        }]
      : []),
    ...(staff && ticket.site
      ? [{
          id: "sitio",
          label: "Contexto del sitio",
          summary: siteHasDocs ? ticket.site.name : null,
          content: siteHasDocs ? (
            <SiteContext site={ticket.site} />
          ) : (
            <InfoTabEmpty>
              El sitio <strong>{ticket.site.name}</strong> ({ticket.site.domain}) no tiene documentación
              ni arquitectura registradas.
            </InfoTabEmpty>
          ),
        }]
      : []),
  ];

  return (
    <div>
      {ticket.isDraft && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
          <p className="text-sm text-amber-800">
            <strong>Borrador.</strong>{" "}
            {inboundDraft
              ? `Llegó por ${ticketOriginLabel(ticket.originChannel)}. Revísalo y publícalo para que el equipo lo atienda.`
              : "Este ticket es privado y no notifica a nadie hasta que lo publiques."}
          </p>
          {canPublish && (
            <button
              onClick={handlePublish}
              disabled={isPending}
              className="bg-amber-500 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-amber-600 disabled:opacity-60 transition-colors"
            >
              {isPending ? "Publicando..." : "Publicar ticket"}
            </button>
          )}
        </div>
      )}

      {/* Un ticket abierto sin empresa, plan o sitio daña el consumo de horas y los
          reportes por sitio (AG·P-4): se avisa al equipo mientras siga abierto. */}
      {/* El motivo de un ticket en espera del cliente o anulado: lo ve también el cliente */}
      {!ticket.isDraft && requiereMotivo(ticket.status) && ticket.statusReason && (
        <div
          className={`mb-6 rounded-xl border px-4 py-3 ${
            ticket.status === "ESPERA_CLIENTE"
              ? "border-orange-200 bg-orange-50 text-orange-800"
              : "border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          <p className="text-sm">
            <strong>{ticket.status === "ESPERA_CLIENTE" ? "En espera del cliente:" : "Anulado:"}</strong>{" "}
            {ticket.statusReason}
          </p>
        </div>
      )}

      {staff && !ticket.isDraft && !esFinal(ticket.status) && (() => {
        const missing: string[] = [];
        if (!ticket.plan && !ticket.client?.companies.length) missing.push("empresa");
        if (!ticket.plan) missing.push("plan");
        if (!ticket.site) missing.push("sitio");
        if (missing.length === 0) return null;
        return (
          <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
            <p className="text-sm text-amber-800">
              <strong>Falta {missing.join(", ")}.</strong>{" "}
              {!ticket.plan
                ? "Sin plan, las horas de este ticket no se descuentan de ningún paquete. "
                : ""}
              {!ticket.site ? "Sin sitio, no entra en los reportes por sitio. " : ""}
              Complétalo desde «Editar».
            </p>
          </div>
        );
      })()}

      {/* Full-width top panel */}
      {isAdmin(role) && ticket.status === "POR_ASIGNAR" && (
        <div className="mb-6">
          <TicketAssignPanel
            ticketId={ticket.id}
            collaborators={collaborators}
            currentPriority={ticket.priority}
            currentDueDate={ticket.dueDate ?? null}
            currentAssignedToId={ticket.assignedToId ?? null}
          />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ── Left column ── */}
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
              <div className="min-w-0 flex-1 basis-48">
                {ticket.number > 0 && (
                  <span className="inline-block mb-2 px-2 py-0.5 rounded text-xs font-semibold text-gray-500 bg-gray-50 border border-gray-200 tracking-wide">
                    {ticketCode(ticket.prefix, ticket.number)}
                  </span>
                )}
                <span className="inline-block mb-2 ml-1.5 px-2 py-0.5 rounded text-xs font-semibold text-sky-700 bg-sky-50 border border-sky-200">
                  {ticketOriginLabel(ticket.originChannel)}
                </span>
                <h1 className="text-xl font-bold text-gray-900">{ticket.title}</h1>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                {isAdmin(role) && (
                  <div ref={menuRef} className="relative">
                    <button
                      onClick={() => setShowMenu((v) => !v)}
                      className="p-1.5 rounded hover:bg-gray-100 text-gray-500 hover:text-gray-700 transition-colors"
                      title="Más opciones"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                    {showMenu && (
                      <div
                        className="absolute right-0 top-full mt-1 z-20 rounded-lg shadow-xl py-1 min-w-[140px]"
                        style={{
                          backgroundColor: "var(--dropdown-bg)",
                          border: "1px solid var(--dropdown-border)",
                        }}
                      >
                        <Link
                          href={`/tickets/${ticket.id}/edit`}
                          onClick={() => setShowMenu(false)}
                          className="flex items-center gap-2 px-3 py-2 text-sm"
                          style={{ color: "var(--dropdown-text)" }}
                          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "var(--dropdown-hover-bg)"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Editar
                        </Link>
                        <DuplicateTicketButton
                          ticketId={ticket.id}
                          checklistItemCount={checklistItemCount}
                          className="flex w-full items-center gap-2 px-3 py-2 text-sm disabled:opacity-50"
                        />
                        {/* Convertir en recurrente lleva al alta con los datos
                            de este ticket ya puestos. No crea nada por sí solo:
                            de un clic no debe salir una programación que abra
                            tickets cada mes sin que nadie revise el patrón. */}
                        {canManage && (
                          <Link
                            href={`/admin/tickets-recurrentes/new?desde=${ticket.id}`}
                            onClick={() => setShowMenu(false)}
                            className="flex items-center gap-2 px-3 py-2 text-sm"
                            style={{ color: "var(--dropdown-text)" }}
                            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "var(--dropdown-hover-bg)"; }}
                            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                          >
                            <Repeat className="w-3.5 h-3.5" />
                            Hacer recurrente
                          </Link>
                        )}
                        <button
                          onClick={() => { setShowMenu(false); handleDeleteTicket(); }}
                          disabled={isPending}
                          className="flex w-full items-center gap-2 px-3 py-2 text-sm disabled:opacity-50"
                          style={{ color: "var(--dropdown-danger-text)", background: "none", border: "none", cursor: "pointer" }}
                          onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = "var(--dropdown-danger-hover-bg)"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = "transparent"; }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Eliminar
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <PriorityBadge priority={ticket.priority as Priority} />
                {staff ? (
                  <div className="relative flex items-center gap-1.5">
                    <select
                      defaultValue={ticket.status}
                      onChange={handleStatusChange}
                      disabled={isPending}
                      className="text-xs text-gray-900 bg-white border border-gray-300 rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {statusOptions.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                    {saved && (
                      <span className="flex items-center gap-1 text-xs text-green-600 font-medium animate-fade-in">
                        <Check className="w-3.5 h-3.5" />
                        Guardado
                      </span>
                    )}
                  </div>
                ) : (
                  <StatusBadge status={ticket.status as TicketStatus} />
                )}
              </div>
            </div>

            <div className="mt-4 text-sm">
              <MarkdownRenderer content={ticket.description} />
            </div>

            <div className="mt-4 pt-4 border-t border-gray-100 text-xs text-gray-400 flex flex-wrap gap-4">
              <span className="flex items-center gap-1">
                <UserIcon className="w-3.5 h-3.5" />
                Creado por: <strong className="text-gray-600">{ticket.createdBy.name}</strong>
              </span>
              {(ticket.inboundName || ticket.inboundEmail || ticket.inboundPhone) && (
                <span className="flex items-center gap-1">
                  Remitente:{" "}
                  <strong className="text-gray-600">
                    {[ticket.inboundName, ticket.inboundEmail, ticket.inboundPhone].filter(Boolean).join(" · ")}
                  </strong>
                </span>
              )}
              <span className="flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" />
                Cliente:{" "}
                <strong className="text-gray-600">
                  {ticket.client
                    ? `${ticket.client.name}${ticket.client.companies.length > 0 ? ` (${ticket.client.companies.map((c) => c.name).join(", ")})` : ""}`
                    : "Sin asignar"}
                </strong>
              </span>
              <span className="flex items-center gap-1">
                <UserCheck className="w-3.5 h-3.5" />
                Asignado a: <strong className="text-gray-600">{ticket.assignedTo?.name ?? "Sin asignar"}</strong>
              </span>
              {ticket.reviewers.length > 0 && (
                <span className="flex items-center gap-1">
                  <Eye className="w-3.5 h-3.5" />
                  Revisión:{" "}
                  <strong className="text-gray-600">{ticket.reviewers.map((r) => r.name).join(", ")}</strong>
                </span>
              )}
              {ticket.plan && (
                <span className="flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5" />
                  Plan:{" "}
                  <strong className="text-gray-600">{ticket.plan.name}</strong>
                  <span className="ml-1 px-1.5 py-0.5 rounded text-xs font-medium bg-purple-50 text-purple-700">
                    {ticket.plan.type === "BOLSA_HORAS" ? "Bolsa de horas" : "Soporte mensual"}
                  </span>
                  <span className="ml-1 font-mono text-xs text-gray-400">({ticket.plan.id})</span>
                </span>
              )}
              {ticket.site && (
                <span className="flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5" />
                  Sitio:{" "}
                  <strong className="text-gray-600">{ticket.site.name}</strong>
                  <span className="ml-1 text-gray-400">({ticket.site.domain})</span>
                </span>
              )}
              <span className="flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                {formatDateTimeLong(ticket.createdAt)}
              </span>
              {ticket.dueDate && (() => {
                const days = Math.ceil((new Date(ticket.dueDate!).getTime() - Date.now()) / 86400000);
                const dueDateColor = days < 0 ? "text-red-600" : days <= 3 ? "text-amber-600" : "text-gray-600";
                return (
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    Fecha límite: <strong className={dueDateColor}>{formatDate(ticket.dueDate)}</strong>
                  </span>
                );
              })()}
            </div>
          </div>

          <InfoTabs tabs={infoTabs} />
        </div>

        {/* ── Right column ── */}
        <div className="space-y-6">
          {/* El equipo lo dejó En revisión: el cliente aprueba o pide cambios aquí */}
          {!staff && ticket.status === "EN_REVISION" && <ReviewDecision ticketId={ticket.id} />}

          {/* Herramientas IA: el equipo siempre; el cliente, si su plan las incluye */}
          {staff || clientAiTools ? (
            <AiToolsPanel showProviderToggle={staff}>
              {(provider, busy) => (
                <>
                  <TicketAiAssistant ticketId={ticket.id} provider={provider} onBusy={busy} />
                  <ReportGenerator
                    label="Informe"
                    description="Resumen formal del ticket, exportable a PDF o DOCX."
                    provider={provider}
                    onBusy={busy}
                    generateFn={(p) => generateTicketReport(ticket.id, p)}
                  />
                </>
              )}
            </AiToolsPanel>
          ) : (
            <AiToolsLocked tools={["Diagnóstico", "informe"]} />
          )}

          {/* Junto a la conversación: es la otra forma de hablar con el agente */}
          {schedulingSlot}

          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h2 className="text-base font-semibold text-gray-800 mb-4">
              Comentarios ({totalComments})
            </h2>

            {hasMore && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={async () => {
                  setLoadingMore(true);
                  try {
                    const oldest = allComments[0];
                    if (!oldest) return;
                    const r = await runAction(() => getTicketComments(ticket.id, oldest.createdAt.toISOString()));
                    if (!r.ok) return;
                    const more = r.data;
                    if (more.length < 50) setHasMore(false);
                    setOlderComments((prev) => [...more.map((c) => ({ ...c, createdAt: new Date(c.createdAt) })), ...prev]);
                  } finally {
                    setLoadingMore(false);
                  }
                }}
                className="w-full mb-4 py-2 text-sm font-medium rounded-lg border"
                style={{ borderColor: "var(--app-border)", color: "var(--app-text-muted)" }}
              >
                {loadingMore ? "Cargando..." : "Cargar comentarios anteriores"}
              </button>
            )}

            {allComments.length > 0 ? (
              <div className="space-y-4 mb-6">
                {allComments.map((comment) => (
                  <TicketCommentItem
                    key={comment.id}
                    comment={comment}
                    ticketId={ticket.id}
                    currentUserId={session.user.id}
                    isAdmin={isAdmin(role)}
                  />
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-400 mb-6">No hay comentarios aún.</p>
            )}

            <CommentForm ticketId={ticket.id} isStaff={staff} />
          </div>

          {activitySlot}
        </div>
      </div>
    </div>
  );
}

function TicketCommentItem({
  comment,
  ticketId,
  currentUserId,
  isAdmin,
}: {
  comment: CommentRecord & { author: Pick<User, "name" | "role">; reactions: ReactionEntry[]; attachments: CommentAttachment[] };
  ticketId: string;
  currentUserId: string;
  isAdmin: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [editBody, setEditBody] = useState(comment.body);
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const canModify = comment.authorId === currentUserId;

  function handleDelete() {
    if (!confirm("¿Eliminar este comentario?")) return;
    startTransition(async () => {
      const r = await runAction(() => deleteComment(comment.id, ticketId));
      if (!r.ok) window.alert(r.error);
      else if (r.data?.error) window.alert(r.data.error);
    });
  }

  function handleSaveEdit() {
    setError(null);
    startTransition(async () => {
      const r = await runAction(() => editComment(comment.id, ticketId, editBody));
      if (!r.ok) return setError(r.error);
      if (r.data?.error) return setError(r.data.error);
      setEditing(false);
    });
  }

  return (
    <div
      className={`p-3 rounded-lg text-sm ${
        comment.isInternal
          ? "bg-amber-50 border border-amber-200"
          : "bg-gray-50 border border-gray-200"
      }`}
    >
      <div className="flex items-center gap-2 mb-1">
        <span className="font-medium text-gray-800">{comment.author.name}</span>
        {comment.isInternal && (
          <span className="text-xs bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded">
            Interno
          </span>
        )}
        <span className="text-gray-400 text-xs ml-auto">{formatDateTime(comment.createdAt)}</span>
        {canModify && !editing && (
          <div className="flex items-center gap-1">
            <button
              onClick={() => { setEditBody(comment.body); setEditing(true); }}
              className="p-1 text-gray-400 hover:text-indigo-600 rounded transition-colors"
              title="Editar"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={handleDelete}
              disabled={isPending}
              className="p-1 text-gray-400 hover:text-red-500 rounded transition-colors disabled:opacity-50"
              title="Eliminar"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {editing ? (
        <div className="space-y-2 mt-1">
          <textarea
            value={editBody}
            onChange={(e) => setEditBody(e.target.value)}
            rows={3}
            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
          />
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button
              onClick={handleSaveEdit}
              disabled={isPending}
              className="px-3 py-1.5 bg-accent text-white text-xs font-medium rounded-lg hover:bg-accent-dark disabled:opacity-60 transition-colors"
            >
              {isPending ? "Guardando..." : "Guardar"}
            </button>
            <button
              onClick={() => { setEditing(false); setError(null); }}
              className="px-3 py-1.5 text-gray-600 text-xs font-medium rounded-lg border border-gray-300 hover:bg-gray-100 transition-colors"
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : (
        <CommentBody body={comment.body} className="text-gray-700" />
      )}

      {!editing && (
        <CommentAttachmentsDisplay attachments={mergeAttachments(comment, comment.attachments)} />
      )}

      {!editing && (
        <CommentReactions
          reactions={comment.reactions}
          currentUserId={currentUserId}
          onToggle={(type: ReactionType) =>
            toggleTicketCommentReaction(comment.id, ticketId, type)
          }
        />
      )}
    </div>
  );
}

/** Documentación y arquitectura del sitio. Vive en su pestaña: ya no se pliega. */
function SiteContext({
  site,
}: {
  site: { name: string; domain: string; documentation: string | null; architecture: string | null };
}) {
  return (
    <div>
      <p className="flex items-center gap-2 px-6 pt-5 text-sm font-semibold text-gray-800">
        <Globe className="w-4 h-4 text-indigo-500 shrink-0" />
        {site.name}
        <span className="font-normal text-gray-400">({site.domain})</span>
      </p>

      <div className="px-6 pb-6 space-y-4">
        {site.documentation && (
          <div className="pt-4">
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Documentación</p>
            <pre className="text-sm text-gray-700 whitespace-pre-wrap font-sans leading-relaxed">
              {site.documentation}
            </pre>
          </div>
        )}
        {site.architecture && (
          <div>
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-2">Arquitectura</p>
            <pre className="text-sm text-gray-700 whitespace-pre-wrap font-sans leading-relaxed">
              {site.architecture}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

function CommentForm({ ticketId, isStaff }: { ticketId: string; isStaff: boolean }) {
  const [isPending, startTransition] = useTransition();
  const [internal, setInternal] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [links, setLinks] = useState<PendingLink[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isReport, setIsReport] = useState(false);
  const [reportMonth, setReportMonth] = useState(() => currentMonthKey());

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    const formData = new FormData(form);
    formData.set("isInternal", String(internal));
    if (isStaff && isReport && !internal && files.length > 0) formData.set("reportMonth", reportMonth);
    appendCommentAttachments(formData, files, links);
    const hasFile = files.length > 0;

    startTransition(async () => {
      // Con adjuntos la subida puede tardar de verdad: más margen antes de rendirse.
      const r = await runAction(() => addComment(ticketId, formData), {
        timeoutMs: hasFile ? 180_000 : 45_000,
      });

      if (!r.ok) {
        if (hasFile && !r.timedOut && r.error === MSG_NETWORK) {
          setError(
            "No se pudo enviar el comentario: los archivos adjuntos fueron rechazados por el servidor (pueden ser demasiado pesados). Intenta con archivos más pequeños o compártelos como enlace."
          );
        } else {
          setError(r.error);
        }
        return;
      }
      if (r.data?.error) return setError(r.data.error);

      form.reset();
      setInternal(false);
      setIsReport(false);
      setFiles([]);
      setLinks([]);
    });
  }

  const inputCls =
    "w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 bg-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-500";

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <MentionTextarea
        required
        rows={3}
        className={inputCls}
        placeholder="Escribe un comentario… usa @ para mencionar. Admite Markdown y enlaces"
      />

      {/* Adjuntos múltiples — el cliente, solo imágenes y comprimidos */}
      <CommentAttachmentsInput
        files={files}
        setFiles={setFiles}
        links={links}
        setLinks={setLinks}
        rule={isStaff ? FILE_RULES.comment : FILE_RULES.clientComment}
        allowLinks={isStaff}
        onFileError={setError}
      />

      {/* Informe mensual: liga el archivo a un mes y avisa al cliente por correo */}
      {isStaff && files.length > 0 && !internal && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={isReport}
              onChange={(e) => setIsReport(e.target.checked)}
              className="rounded"
            />
            Es el informe mensual del cliente
          </label>
          {isReport && (
            <>
              <input
                type="month"
                value={reportMonth}
                onChange={(e) => setReportMonth(e.target.value)}
                aria-label="Mes del informe"
                className="border border-gray-300 rounded-md px-2 py-1 text-sm bg-white text-gray-900"
              />
              <span className="text-xs text-gray-400">
                Al enviarlo, el cliente recibe un correo con el enlace.
              </span>
            </>
          )}
        </div>
      )}

      {error && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 whitespace-pre-line">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        {isStaff && (
          <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={internal}
              onChange={(e) => setInternal(e.target.checked)}
              className="rounded"
            />
            Nota interna (solo staff)
          </label>
        )}
        <button
          type="submit"
          disabled={isPending}
          className="ml-auto bg-accent text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-accent-dark disabled:opacity-60 transition-colors"
        >
          {isPending ? "Enviando..." : "Comentar"}
        </button>
      </div>
    </form>
  );
}
