import { getRequiredSession, isStaff } from "@/lib/auth-helpers";
import { isAdmin } from "@/lib/roles";
import { visibleTaskWhere, projectNotOthersDraft, staffProjectInvolvement } from "@/lib/search/scopes";
import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { TaskList } from "@/components/projects/task-list";
import { TaskFilters } from "@/components/projects/task-filters";
import type { TaskStatus, Priority } from "@/generated/prisma";
import { Pagination } from "@/components/ui/pagination";
import { Suspense } from "react";
import { FilterTags, type FilterTag } from "@/components/ui/filter-tags";
import Link from "next/link";
import { Plus, Repeat } from "lucide-react";
import { getPageSize } from "@/lib/pagination";
import { withCommentCounts } from "@/lib/comments";
import { PlannerLauncher } from "@/components/assistant/planner-tool";

const TASK_STATUS_LABELS: Record<string, string> = {
  PENDIENTE: "Pendiente",
  EN_PROGRESO: "En progreso",
  EN_REVISION: "En revisión",
  COMPLETADO: "Completado",
};

const PRIORITY_LABELS: Record<string, string> = {
  CRITICA: "Crítica",
  ALTA: "Alta",
  MEDIA: "Media",
  BAJA: "Baja",
};

export const metadata = { title: "Tareas" };

export default async function TareasPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const session = await getRequiredSession();
  const { id: userId, role } = session.user;
  const staff = isStaff(role);
  const admin = isAdmin(role);

  if (!staff && !admin) redirect("/dashboard");

  const params = await searchParams;

  if (Object.keys(params).length === 0) {
    const sp = new URLSearchParams();
    sp.set("status", "PENDIENTE,EN_PROGRESO");
    sp.set("assignedToId", userId);
    sp.set("revisor", "1");
    redirect(`/tareas?${sp.toString()}`);
  }

  const statusValues   = params.status?.split(",").filter(Boolean)       as TaskStatus[] | undefined;
  const priorityValues = params.priority?.split(",").filter(Boolean)     as Priority[]   | undefined;
  const projectValues  = params.projectId?.split(",").filter(Boolean)    as string[]     | undefined;
  const assigneeValues = params.assignedToId?.split(",").filter(Boolean) as string[]     | undefined;
  const q              = params.q?.trim()   || undefined;
  // «Incluye las que reviso» solo tiene sentido mientras se filtra por uno mismo
  const includeReviews = params.revisor === "1" && !!assigneeValues?.includes(userId);

  const page = Math.max(1, parseInt(params.page ?? "1", 10));
  const pageSize = getPageSize(params.pageSize);
  const sortBy  = params.sortBy  ?? "dueDate";
  const sortDir = (params.sortDir === "desc" ? "desc" : "asc") as "asc" | "desc";

  // Filtro base por rol, incluida la regla de que los borradores son privados
  // de quien los escribe. Vive en `search/scopes.ts` porque el buscador global
  // lee de aquí también, y las dos vistas tienen que coincidir siempre.
  const roleWhere = await visibleTaskWhere(session.user);

  const ownWhere = {
    ...(statusValues?.length   ? { status:      { in: statusValues } }   : {}),
    ...(assigneeValues?.length ? { assignedToId:{ in: assigneeValues } } : {}),
  };
  // Una tarea que espera revisión está «En revisión», estado que la vista por
  // defecto oculta: para las que reviso se suma, salvo que solo se pidan las
  // completadas.
  const reviewStatuses: TaskStatus[] | undefined =
    statusValues?.some((s) => s !== "COMPLETADO") ? [...statusValues, "EN_REVISION"] : statusValues;
  const reviewWhere = {
    reviewers: { some: { id: userId } },
    ...(reviewStatuses?.length ? { status: { in: reviewStatuses } } : {}),
  };

  const where = {
    AND: [roleWhere, includeReviews ? { OR: [ownWhere, reviewWhere] } : ownWhere],
    ...(priorityValues?.length ? { priority:    { in: priorityValues } } : {}),
    ...(projectValues?.length  ? { projectId:   { in: projectValues } }  : {}),
    ...(q ? { OR: [{ title: { contains: q, mode: "insensitive" as const } }, { description: { contains: q, mode: "insensitive" as const } }] } : {}),
  };

  // Proyectos disponibles para el filtro (misma lógica de rol)
  let projectsWhere: Record<string, unknown> = {};
  if (!admin && staff) {
    projectsWhere = { OR: staffProjectInvolvement(userId) };
  } else if (!staff) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { companies: { select: { id: true } } },
    });
    const companyIds = (user?.companies ?? []).map((c) => c.id);
    projectsWhere = { companyId: { in: companyIds } };
  }
  // Ni proyectos en borrador de otra persona en el filtro
  projectsWhere = { AND: [projectsWhere, projectNotOthersDraft(userId)] };

  const orderBy: Record<string, unknown>[] = (() => {
    const d = sortDir;
    switch (sortBy) {
      case "title":      return [{ title: d }];
      case "project":    return [{ project: { name: d } }];
      case "status":     return [{ status: d }];
      case "priority":   return [{ priority: d }];
      case "assignedTo": return [{ assignedTo: { name: d } }];
      case "createdBy":  return [{ createdBy: { name: d } }];
      case "startDate":  return [{ startDate: d }];
      case "dueDate":    return [{ dueDate: d }, { priority: "desc" }];
      case "estimatedHours": return [{ estimatedHours: { sort: d, nulls: "last" } }];
      case "createdAt":  return [{ createdAt: d }];
      default:           return [{ dueDate: "asc" }, { priority: "desc" }];
    }
  })();

  const baseParams = new URLSearchParams(params as Record<string, string>);
  baseParams.delete("sortBy");
  baseParams.delete("sortDir");
  baseParams.delete("page");
  const paramsStr = baseParams.toString();

  const [tasks, totalTasks, projects, staffUsers] = await Promise.all([
    prisma.task.findMany({
      where,
      include: {
        assignedTo: { select: { name: true } },
        createdBy:  { select: { name: true } },
        project:    { select: { id: true, name: true } },
      },
      orderBy,
      take: pageSize,
      skip: (page - 1) * pageSize,
    }),
    prisma.task.count({ where }),
    prisma.project.findMany({
      where: projectsWhere,
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    admin || staff
      ? prisma.user.findMany({
          where: { role: { in: ["ADMINISTRADOR", "COLABORADOR"] }, isActive: true },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
  ]);

  // El conteo de comentarios ya no viene por relación: la tabla es compartida.
  const tasksWithCounts = await withCommentCounts("TASK", tasks);

  const filterTags: FilterTag[] = [];
  statusValues?.forEach((v) =>
    filterTags.push({ key: "status", value: v, label: `Estado: ${TASK_STATUS_LABELS[v] ?? v}` })
  );
  priorityValues?.forEach((v) =>
    filterTags.push({ key: "priority", value: v, label: `Prioridad: ${PRIORITY_LABELS[v] ?? v}` })
  );
  projectValues?.forEach((v) => {
    const project = projects.find((p) => p.id === v);
    filterTags.push({ key: "projectId", value: v, label: `Proyecto: ${project?.name ?? v}` });
  });
  assigneeValues?.forEach((v) => {
    const u = staffUsers.find((s) => s.id === v);
    const name = u?.name ?? (v === userId ? session.user.name ?? "Yo" : v);
    filterTags.push({ key: "assignedToId", value: v, label: `Responsable: ${name}` });
  });
  if (includeReviews) filterTags.push({ key: "revisor", value: "1", label: "Incluye las que reviso" });
  if (q) filterTags.push({ key: "q", value: q, label: `Búsqueda: ${q}` });

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h1 data-tour-id="page-title" style={{ fontSize: "1.5rem", fontWeight: 700, color: "var(--app-body-text)" }}>
          Tareas
        </h1>
        <div className="btn-m-row" style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }} data-tour-id="page-primary-action">
          {admin && (
            <Link
              href="/admin/tareas-recurrentes"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.375rem",
                backgroundColor: "transparent",
                color: "var(--app-body-text)",
                padding: "0.5rem 1rem",
                borderRadius: "0.5rem",
                fontSize: "0.875rem",
                fontWeight: 500,
                textDecoration: "none",
                border: "1px solid var(--app-border)",
              }}
            >
              <Repeat style={{ width: "1rem", height: "1rem" }} />
              Recurrentes
            </Link>
          )}
          {(admin || staff) && <PlannerLauncher isAdmin={admin} />}
          {(admin || staff) && (
            <Link className="btn-m"
              href="/tareas/new"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.375rem",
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
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3 mb-5" data-tour-id="page-filters">
        <Suspense fallback={<div style={{ height: "2.25rem" }} />}>
          <TaskFilters
            projects={projects}
            staff={staffUsers}
            showAssignee={admin || staff}
          />
        </Suspense>
        <FilterTags tags={filterTags} />
      </div>

      <p style={{ fontSize: "0.875rem", color: "var(--app-text-muted)", marginBottom: "1rem" }}>
        {totalTasks} {totalTasks === 1 ? "tarea" : "tareas"}
      </p>

      <TaskList
        tasks={tasksWithCounts}
        sortBy={sortBy}
        sortDir={sortDir}
        basePath="/tareas"
        paramsStr={paramsStr}
      />

      <Pagination
        totalItems={totalTasks}
        currentPage={page}
        pageSize={pageSize}
        params={params}
        basePath="/tareas"
      />
    </div>
  );
}
