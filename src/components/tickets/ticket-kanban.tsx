"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  useDraggable,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { Circle, Clock, Eye, CheckCircle2, GripVertical, Inbox, Hourglass, Ban } from "lucide-react";
import { requiereMotivo } from "@/lib/ticket-status";
import type { Ticket, TicketStatus, Priority } from "@/generated/prisma";
import { PriorityBadge } from "./ticket-status-badge";
import { formatDateTime } from "@/lib/format-date";
import { updateTicketStatus, deleteTicket } from "@/actions/ticket.actions";
import { runAction, callAction } from "@/lib/run-action";
import { CardDeleteButton } from "@/components/ui/card-delete-button";
import { ticketCode } from "@/lib/ticket-code";
import { ticketOriginLabel } from "@/lib/ticket-origin";

type TicketWithRelations = Ticket & {
  createdBy: { name: string; companies: { name: string }[] };
  assignedTo: { name: string } | null;
};

const columns: {
  status: TicketStatus;
  label: string;
  icon: React.ElementType;
  topBorder: string;
  countClass: string;
  dropClass: string;
  dropActiveClass: string;
}[] = [
  {
    status: "POR_ASIGNAR",
    label: "Por asignar",
    icon: Inbox,
    topBorder: "border-t-gray-400",
    countClass: "bg-gray-100 text-gray-600",
    dropClass: "bg-white",
    dropActiveClass: "bg-gray-50 ring-2 ring-gray-300",
  },
  {
    status: "ABIERTO",
    label: "Abierto",
    icon: Circle,
    topBorder: "border-t-amber-400",
    countClass: "bg-amber-100 text-amber-700",
    dropClass: "bg-white",
    dropActiveClass: "bg-amber-50 ring-2 ring-amber-200",
  },
  {
    status: "EN_PROGRESO",
    label: "En progreso",
    icon: Clock,
    topBorder: "border-t-blue-400",
    countClass: "bg-blue-100 text-blue-700",
    dropClass: "bg-white",
    dropActiveClass: "bg-blue-50 ring-2 ring-blue-300",
  },
  {
    status: "EN_REVISION",
    label: "En revisión",
    icon: Eye,
    topBorder: "border-t-purple-400",
    countClass: "bg-purple-100 text-purple-700",
    dropClass: "bg-white",
    dropActiveClass: "bg-purple-50 ring-2 ring-purple-300",
  },
  {
    status: "CERRADO",
    label: "Cerrado",
    icon: CheckCircle2,
    topBorder: "border-t-green-400",
    countClass: "bg-green-100 text-green-700",
    dropClass: "bg-white",
    dropActiveClass: "bg-green-50 ring-2 ring-green-300",
  },
  {
    status: "ESPERA_CLIENTE",
    label: "En espera del cliente",
    icon: Hourglass,
    topBorder: "border-t-orange-400",
    countClass: "bg-orange-100 text-orange-700",
    dropClass: "bg-white",
    dropActiveClass: "bg-orange-50 ring-2 ring-orange-300",
  },
  {
    status: "ANULADO",
    label: "Anulado",
    icon: Ban,
    topBorder: "border-t-slate-400",
    countClass: "bg-slate-100 text-slate-700",
    dropClass: "bg-white",
    dropActiveClass: "bg-slate-50 ring-2 ring-slate-300",
  },
];

// ─── Card ────────────────────────────────────────────────────────────────────

function TicketCard({
  ticket,
  isDragging = false,
}: {
  ticket: TicketWithRelations;
  isDragging?: boolean;
}) {
  return (
    <div
      className={`bg-gray-50 border border-gray-200 rounded-lg p-3 transition-shadow ${
        isDragging ? "opacity-40" : ""
      }`}
    >
      {ticket.number > 0 && (
        <span className="inline-block mb-1 px-1.5 py-0.5 rounded text-[0.625rem] font-semibold text-gray-500 bg-gray-50 border border-gray-200 tracking-wide">
          {ticketCode(ticket.prefix, ticket.number)}
        </span>
      )}
      <p className="text-sm font-medium text-gray-800 leading-snug mb-2">
        {ticket.title}
      </p>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PriorityBadge priority={ticket.priority as Priority} />
        {ticket.originChannel !== "APP" && (
          <span className="text-xs text-sky-700">{ticketOriginLabel(ticket.originChannel)}</span>
        )}
        {ticket.category && (
          <span className="text-xs text-gray-400">{ticket.category}</span>
        )}
      </div>
      <div className="mt-2 text-xs text-gray-400 space-y-0.5">
        {ticket.assignedTo && (
          <p>
            Asignado:{" "}
            <span className="text-gray-500">{ticket.assignedTo.name}</span>
          </p>
        )}
        <p>{formatDateTime(ticket.createdAt)}</p>
      </div>
    </div>
  );
}

// ─── Draggable card ──────────────────────────────────────────────────────────

function DraggableCard({
  ticket,
  canDelete,
  onDeleted,
}: {
  ticket: TicketWithRelations;
  canDelete: boolean;
  onDeleted: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({ id: ticket.id });

  const style = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  return (
    <div ref={setNodeRef} style={style} className="relative group">
      {/* Grip handle — click goes to detail, drag reorders */}
      <Link
        href={`/tickets/${ticket.id}`}
        className="absolute inset-0 rounded-lg z-10"
        tabIndex={-1}
        aria-label={ticket.title}
      />
      {/* El asa y la papelera comparten esquina, las dos por encima del enlace
          que cubre la tarjeta entera. */}
      <div className="absolute top-2 right-2 z-20 flex items-center gap-0.5 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
        {canDelete && (
          <CardDeleteButton
            title={`el ticket «${ticket.title}»`}
            message="Se eliminará con sus comentarios, adjuntos, checklists y tiempo registrado. No se puede deshacer."
            onDelete={async () => {
              const r = await callAction(() => deleteTicket(ticket.id, false));
              if (r && "error" in r && typeof r.error === "string") return { error: r.error };
              onDeleted(ticket.id);
            }}
          />
        )}
        <div
          {...listeners}
          {...attributes}
          className="touch-none cursor-grab active:cursor-grabbing p-1 md:p-0.5 rounded text-gray-400 hover:text-gray-600"
        >
          <GripVertical className="w-4 h-4" />
        </div>
      </div>
      <Link
        href={`/tickets/${ticket.id}`}
        className="block hover:border-indigo-200 hover:bg-indigo-50 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-400"
        tabIndex={0}
      >
        <TicketCard ticket={ticket} isDragging={isDragging} />
      </Link>
    </div>
  );
}

// ─── Droppable column ────────────────────────────────────────────────────────

function KanbanColumn({
  col,
  tickets,
  isOver,
  canDelete,
  onDeleted,
}: {
  col: (typeof columns)[number];
  tickets: TicketWithRelations[];
  isOver: boolean;
  canDelete: boolean;
  onDeleted: (id: string) => void;
}) {
  const { setNodeRef } = useDroppable({ id: col.status });
  const Icon = col.icon;

  return (
    <div
      className={`rounded-xl border border-gray-200 border-t-4 ${col.topBorder} flex flex-col transition-shadow`}
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100">
        <div className="flex items-center gap-2 text-sm font-semibold text-gray-700">
          <Icon className="w-4 h-4" />
          {col.label}
        </div>
        <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${col.countClass}`}>
          {tickets.length}
        </span>
      </div>

      <div
        ref={setNodeRef}
        className={`flex flex-col gap-2 p-3 min-h-[120px] rounded-b-xl transition-colors ${
          isOver ? col.dropActiveClass : col.dropClass
        }`}
      >
        {tickets.length === 0 ? (
          <p className="text-xs text-gray-300 text-center py-6">Sin tickets</p>
        ) : (
          tickets.map((ticket) => (
            <DraggableCard
              key={ticket.id}
              ticket={ticket}
              canDelete={canDelete}
              onDeleted={onDeleted}
            />
          ))
        )}
      </div>
    </div>
  );
}

// ─── Board ───────────────────────────────────────────────────────────────────

export function TicketKanban({
  tickets: initialTickets,
  canDelete = false,
}: {
  tickets: TicketWithRelations[];
  /** Borrar un ticket se lleva su historial y sus horas: pide GESTOR. */
  canDelete?: boolean;
}) {
  const [tickets, setTickets] = useState(initialTickets);

  /*
   * `useState` solo usa su valor inicial la primera vez. Al navegar dentro de
   * la misma pantalla —cambiar un filtro, mostrar lo cerrado— React reutiliza
   * este componente, así que los tickets que llegan por props se ignoraban y se
   * seguía pintando la lista vieja: columnas nuevas con tarjetas de antes.
   *
   * Este es el patrón que documenta React para sincronizar estado con props:
   * ajustar durante el render, no en un efecto, que provocaría un parpadeo.
   */
  const [vistos, setVistos] = useState(initialTickets);
  if (vistos !== initialTickets) {
    setVistos(initialTickets);
    setTickets(initialTickets);
  }
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overColumn, setOverColumn] = useState<TicketStatus | null>(null);
  const [, startTransition] = useTransition();
  const router = useRouter();

  /** Saca del tablero lo que el servidor ya borró. */
  function quitar(id: string) {
    setTickets((prev) => prev.filter((t) => t.id !== id));
    // Los contadores de cada columna vienen del servidor: sin esto seguirían
    // contando un ticket que ya no está.
    router.refresh();
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const grouped = Object.fromEntries(
    columns.map((col) => [
      col.status,
      tickets.filter((t) => t.status === col.status),
    ])
  ) as Record<TicketStatus, TicketWithRelations[]>;

  const activeTicket = activeId ? tickets.find((t) => t.id === activeId) ?? null : null;

  function handleDragStart({ active }: DragStartEvent) {
    setActiveId(active.id as string);
  }

  function handleDragOver({ over }: { over: DragEndEvent["over"] }) {
    setOverColumn(over ? (over.id as TicketStatus) : null);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null);
    setOverColumn(null);

    if (!over) return;

    const newStatus = over.id as TicketStatus;
    const ticket = tickets.find((t) => t.id === active.id);
    if (!ticket || ticket.status === newStatus) return;

    // En espera del cliente y Anulado piden motivo: sin él la tarjeta no se mueve
    let reason: string | undefined;
    if (requiereMotivo(newStatus)) {
      const texto = window
        .prompt(
          newStatus === "ESPERA_CLIENTE"
            ? "¿Qué se espera del cliente? (se le avisará)"
            : "¿Por qué se anula este ticket?",
        )
        ?.trim();
      if (!texto) return;
      reason = texto;
    }

    // Optimistic update
    setTickets((prev) =>
      prev.map((t) => (t.id === ticket.id ? { ...t, status: newStatus } : t))
    );

    startTransition(async () => {
      const r = await runAction(() => updateTicketStatus(ticket.id, newStatus, reason));
      // Si no respondió o devolvió error, la tarjeta vuelve a su columna.
      if (!r.ok || r.data?.error) {
        // Revert on error
        setTickets((prev) =>
          prev.map((t) => (t.id === ticket.id ? { ...t, status: ticket.status } : t))
        );
      }
    });
  }

  return (
    <DndContext
      id="kanban-board"
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-7 gap-4 items-start">
        {columns.map((col) => (
          <KanbanColumn
            key={col.status}
            col={col}
            tickets={grouped[col.status]}
            isOver={overColumn === col.status}
            canDelete={canDelete}
            onDeleted={quitar}
          />
        ))}
      </div>

      <DragOverlay dropAnimation={{ duration: 150, easing: "ease" }}>
        {activeTicket && (
          <div className="rotate-1 shadow-xl opacity-95 rounded-lg">
            <TicketCard ticket={activeTicket} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
