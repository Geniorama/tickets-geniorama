import { getRequiredSession, isStaff } from "@/lib/auth-helpers";
import { can } from "@/lib/access/can";
import { getClientActivePlan } from "@/lib/plans.server";
import { prisma } from "@/lib/prisma";
import { TicketList } from "@/components/tickets/ticket-list";
import { TicketFilters } from "@/components/tickets/ticket-filters";
import { TicketKanban } from "@/components/tickets/ticket-kanban";
import { ViewToggle } from "@/components/tickets/view-toggle";
import { TicketPlannerLauncher } from "@/components/tickets/ticket-planner";
import Link from "next/link";
import { Plus } from "lucide-react";
import { fromZonedTime } from "date-fns-tz";
import { Pagination } from "@/components/ui/pagination";
import { Suspense } from "react";
import { getPageSize } from "@/lib/pagination";
import { findStaleTickets } from "@/lib/stale-tickets";
import { redirect } from "next/navigation";
import { FilterTags, type FilterTag } from "@/components/ui/filter-tags";
import { ticketDraftVisibilityWhere } from "@/lib/ticket-access";
import { TICKET_ORIGIN_LABELS } from "@/lib/ticket-origin";

const TZ = "America/Bogota";

const TICKET_STATUS_LABELS: Record<string, string> = {
  POR_ASIGNAR: "Por asignar",
  ABIERTO: "Abierto",
  EN_PROGRESO: "En progreso",
  EN_REVISION: "En revisión",
  CERRADO: "Cerrado",
  ESPERA_CLIENTE: "En espera del cliente",
  ANULADO: "Anulado",
};

export const metadata = { title: "Tickets" };

export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const session = await getRequiredSession();
  const { id, role } = session.user;
  const params = await searchParams;
  const staff = isStaff(role);
  // Borrar desde el tablero pide la misma capacidad que borrar desde la ficha,
  // para que el botón salga exactamente a quien el servidor va a dejar borrar.
  const canDelete = await can(session.user, "TICKETS", "gestionar");

  // Los clientes solo pueden crear tickets con un plan activo; aún sin plan
  // conservan acceso de lectura a sus tickets antiguos.
  const canCreateTicket = staff ? true : (await getClientActivePlan(id)) !== null;

  if (Object.keys(params).length === 0 && staff) {
    const sp = new URLSearchParams();
    sp.set("status", "ABIERTO,EN_PROGRESO");
    sp.set("assignedToId", id);
    redirect(`/tickets?${sp.toString()}`);
  }

  const view = staff && params.view === "kanban" ? "kanban" : "list";
  const page = Math.max(1, parseInt(params.page ?? "1", 10));
  const pageSize = getPageSize(params.pageSize);
  const q = params.q?.trim() || undefined;

  // Para clientes: obtener todos los IDs de clientes de la misma empresa
  let companyClientIds: string[] = [id];
  if (!staff) {
    const currentUser = await prisma.user.findUnique({
      where: { id },
      select: {
        companies: {
          select: {
            users: { where: { role: "CLIENTE" }, select: { id: true } },
          },
        },
      },
    });
    if (currentUser) {
      const ids = [
        ...new Set(currentUser.companies.flatMap((c) => c.users.map((u) => u.id))),
      ];
      if (ids.length > 0) companyClientIds = ids;
    }
  }

  // Base where: clientes ven tickets que crearon ellos O donde el cliente asignado es de su misma empresa
  const baseWhere = staff
    ? {}
    : { OR: [{ createdById: id }, { clientId: { in: companyClientIds } }] };

  // Filtros de fecha — interpretados como hora local de Bogota (UTC-5)
  const dateFilters: Record<string, unknown> = {};
  if (params.createdFrom || params.createdTo) {
    dateFilters.createdAt = {
      ...(params.createdFrom ? { gte: fromZonedTime(`${params.createdFrom}T00:00:00`, TZ) } : {}),
      ...(params.createdTo ? { lte: fromZonedTime(`${params.createdTo}T23:59:59.999`, TZ) } : {}),
    };
  }
  if (params.updatedFrom || params.updatedTo) {
    dateFilters.updatedAt = {
      ...(params.updatedFrom ? { gte: fromZonedTime(`${params.updatedFrom}T00:00:00`, TZ) } : {}),
      ...(params.updatedTo ? { lte: fromZonedTime(`${params.updatedTo}T23:59:59.999`, TZ) } : {}),
    };
  }

  const statusValues      = params.status?.split(",").filter(Boolean) ?? [];
  const assignedToValues  = params.assignedToId?.split(",").filter(Boolean) ?? [];
  const createdByValues   = params.createdById?.split(",").filter(Boolean) ?? [];
  const companyValues     = params.companyId?.split(",").filter(Boolean) ?? [];
  const originValues      = params.originChannel?.split(",").filter(Boolean) ?? [];

  // «Sin movimiento»: solo el equipo; lo calcula lib/stale-tickets (comentarios,
  // historial y tiempo cuentan como movimiento, no solo editar el ticket).
  const staleIds = staff && params.stale === "1"
    ? (await findStaleTickets({ limit: 1000 })).map((t) => t.id)
    : null;

  const where = {
    ...baseWhere,
    ...dateFilters,
    ...(staleIds ? { id: { in: staleIds } } : {}),
    ...(assignedToValues.length  ? { assignedToId: { in: assignedToValues } }                                     : {}),
    ...(createdByValues.length   ? { createdById:  { in: createdByValues } }                                      : {}),
    ...(companyValues.length     ? { createdBy: { companies: { some: { id: { in: companyValues } } } } }          : {}),
    ...(statusValues.length      ? { status: { in: statusValues as never[] } }                                    : {}),
    ...(originValues.length      ? { originChannel: { in: originValues as never[] } }                             : {}),
    ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" as const } }, { description: { contains: q, mode: "insensitive" as const } }] } : {}),
    AND: [ticketDraftVisibilityWhere(id, staff)],
  };

  const sortBy = params.sortBy ?? "dueDate";
  const sortDir = params.sortDir === "desc" ? "desc" : "asc";

  type SortDir = "asc" | "desc";
  const orderBy: Record<string, unknown>[] = (() => {
    const d = sortDir as SortDir;
    switch (sortBy) {
      case "title":      return [{ title: d }];
      case "status":     return [{ status: d }];
      case "priority":   return [{ priority: d }];
      case "createdBy":  return [{ createdBy: { name: d } }];
      case "assignedTo": return [{ assignedTo: { name: d } }];
      case "updatedAt":  return [{ updatedAt: d }];
      case "dueDate":    return [{ dueDate: d }, { priority: "desc" }];
      case "createdAt":  return [{ createdAt: d }];
      default:           return [{ dueDate: "asc" }, { priority: "desc" }];
    }
  })();

  const [tickets, totalTickets, collaborators, creators, companies] = await Promise.all([
    prisma.ticket.findMany({
      where,
      include: {
        createdBy: { select: { name: true, companies: { select: { name: true } } } },
        assignedTo: { select: { name: true } },
      },
      orderBy,
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
    prisma.ticket.count({ where }),
    staff
      ? prisma.user.findMany({
          where: { role: { in: ["ADMINISTRADOR", "COLABORADOR"] }, isActive: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    staff
      ? prisma.user.findMany({
          where: { isActive: true },
          orderBy: { name: "asc" },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    staff
      ? prisma.company.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })
      : Promise.resolve([]),
  ]);

  const filterTags: FilterTag[] = [];
  statusValues.forEach((v) =>
    filterTags.push({ key: "status", value: v, label: `Estado: ${TICKET_STATUS_LABELS[v] ?? v}` })
  );
  assignedToValues.forEach((v) => {
    const u = collaborators.find((c) => c.id === v);
    const name = u?.name ?? (v === id ? session.user.name ?? "Yo" : v);
    filterTags.push({ key: "assignedToId", value: v, label: `Asignado a: ${name}` });
  });
  createdByValues.forEach((v) => {
    const u = creators.find((c) => c.id === v);
    filterTags.push({ key: "createdById", value: v, label: `Creado por: ${u?.name ?? v}` });
  });
  companyValues.forEach((v) => {
    const c = companies.find((co) => co.id === v);
    filterTags.push({ key: "companyId", value: v, label: `Empresa: ${c?.name ?? v}` });
  });
  if (params.createdFrom) filterTags.push({ key: "createdFrom", value: params.createdFrom, label: `Creado desde: ${params.createdFrom}` });
  if (params.createdTo) filterTags.push({ key: "createdTo", value: params.createdTo, label: `Creado hasta: ${params.createdTo}` });
  if (params.updatedFrom) filterTags.push({ key: "updatedFrom", value: params.updatedFrom, label: `Actualizado desde: ${params.updatedFrom}` });
  if (params.updatedTo) filterTags.push({ key: "updatedTo", value: params.updatedTo, label: `Actualizado hasta: ${params.updatedTo}` });
  if (staleIds) filterTags.push({ key: "stale", value: "1", label: "Sin movimiento (5+ días)" });
  originValues.forEach((v) =>
    filterTags.push({
      key: "originChannel",
      value: v,
      label: `Origen: ${TICKET_ORIGIN_LABELS[v as keyof typeof TICKET_ORIGIN_LABELS] ?? v}`,
    })
  );
  if (q) filterTags.push({ key: "q", value: q, label: `Búsqueda: ${q}` });

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <h1 data-tour-id="page-title" className="text-2xl font-bold text-gray-900">Tickets</h1>
        <div className="btn-m-row flex items-center gap-2 sm:gap-3" data-tour-id="page-primary-action">
          {staff && <TicketPlannerLauncher />}
          {canCreateTicket ? (
            <Link
              href="/tickets/new"
              className="btn-m inline-flex items-center gap-2 bg-accent text-white px-3 py-2 sm:px-4 rounded-lg text-sm font-medium hover:bg-accent-dark transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Nuevo ticket</span>
              <span className="sm:hidden">Nuevo</span>
            </Link>
          ) : (
            <span className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Sin plan activo: contacta a tu agente para abrir nuevos tickets.
            </span>
          )}
        </div>
      </div>

      <div data-tour-id="page-filters">
        <Suspense fallback={<div style={{ height: "2.25rem", marginBottom: "1rem" }} />}>
          <TicketFilters
            collaborators={collaborators}
            creators={creators}
            companies={companies}
            showFilters={!!staff}
          />
        </Suspense>
      </div>

      {/* Contador, filtros activos y vista, pegados a los resultados: la
          vista es una preferencia de lectura, no una acción de la página */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <p style={{ fontSize: "0.875rem", color: "var(--app-text-muted)", margin: 0 }}>
            {totalTickets} {totalTickets === 1 ? "ticket" : "tickets"}
          </p>
          <FilterTags tags={filterTags} />
        </div>
        {staff && <ViewToggle current={view} />}
      </div>

      {view === "kanban" ? (
        <TicketKanban tickets={tickets} canDelete={canDelete} />
      ) : (
        <TicketList tickets={tickets} role={role} sortBy={sortBy} sortDir={sortDir} />
      )}

      <Pagination
        totalItems={totalTickets}
        currentPage={page}
        pageSize={pageSize}
        params={params}
        basePath="/tickets"
      />
    </div>
  );
}
