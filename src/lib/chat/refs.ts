/**
 * Lo que ofrece el desplegable de `#` en el chat. Solo lo que quien escribe
 * puede abrir (las mismas reglas del buscador global), y sin borradores: los
 * demás no podrían verlos.
 *
 * El título queda escrito en el mensaje, así que lo lee todo el canal aunque
 * no todos puedan abrir el enlace.
 */

import { prisma } from "@/lib/prisma";
import { canOpenModule } from "@/lib/access/can";
import { visibleProjectWhere, visibleTaskWhere, visibleTicketWhere } from "@/lib/search/scopes";
import { ticketCode } from "@/lib/ticket-code";
import { taskCode } from "@/lib/task-code";
import { statusLabel } from "@/lib/status-labels";
import type { Prisma } from "@/generated/prisma";
import type { RefSuggestion } from "@/lib/refs";
import type { ChatActor } from "./access";
import { isClientChannel, isProjectChannel } from "./types";

const PER_KIND = 5;

const like = (q: string) => ({ contains: q, mode: "insensitive" as const });

/** El número, si se busca por él o por el código («12», «SWG-12»). */
function codeNumber(q: string): number | null {
  const match = /^(?:[\p{L}\p{N}]{1,6}-)?(\d{1,9})$/u.exec(q);
  return match ? Number(match[1]) : null;
}

function matching(q: string) {
  if (!q) return {};
  const number = codeNumber(q);
  return { OR: [{ title: like(q) }, ...(number === null ? [] : [{ number }])] };
}

async function searchTickets(actor: ChatActor, q: string, within: Prisma.TicketWhereInput = {}): Promise<RefSuggestion[]> {
  if (!(await canOpenModule(actor, "TICKETS"))) return [];
  const rows = await prisma.ticket.findMany({
    where: { AND: [await visibleTicketWhere(actor), { isDraft: false }, within, matching(q)] },
    select: { id: true, title: true, status: true, prefix: true, number: true },
    orderBy: { updatedAt: "desc" },
    take: PER_KIND,
  });
  return rows.map((t) => ({
    kind: "ticket",
    id: t.id,
    label: `${ticketCode(t.prefix, t.number)} · ${t.title}`,
    detail: statusLabel(t.status),
  }));
}

async function searchTasks(
  actor: ChatActor,
  q: string,
  projectId: string | null,
  within: Prisma.TaskWhereInput = {},
): Promise<RefSuggestion[]> {
  const scope = await visibleTaskWhere(actor);
  const find = (extra: Prisma.TaskWhereInput, take: number) =>
    prisma.task.findMany({
      where: { AND: [scope, { isDraft: false }, within, extra, matching(q)] },
      select: { id: true, title: true, status: true, number: true, project: { select: { name: true } } },
      orderBy: { updatedAt: "desc" },
      take,
    });

  // En el chat de un proyecto, sus tareas van primero
  const own = projectId ? await find({ projectId }, PER_KIND) : [];
  const rest = own.length < PER_KIND ? await find({ id: { notIn: own.map((t) => t.id) } }, PER_KIND - own.length) : [];

  return [...own, ...rest].map((t) => ({
    kind: "task",
    id: t.id,
    label: t.project ? `${taskCode(t.project.name, t.number)} · ${t.title}` : t.title,
    detail: [t.project?.name, statusLabel(t.status)].filter(Boolean).join(" · "),
  }));
}

async function searchProjects(actor: ChatActor, q: string): Promise<RefSuggestion[]> {
  const rows = await prisma.project.findMany({
    where: { AND: [await visibleProjectWhere(actor), { isDraft: false }, q ? { name: like(q) } : { isActive: true }] },
    select: { id: true, name: true, company: { select: { name: true } } },
    orderBy: { updatedAt: "desc" },
    take: PER_KIND,
  });
  return rows.map((p) => ({ kind: "project", id: p.id, label: p.name, detail: p.company?.name ?? "" }));
}

/**
 * En el canal con el cliente solo se ofrece lo de ese cliente: el proyecto, sus
 * tareas y los tickets de su empresa. El título queda a la vista de él, así que
 * citar algo de otro proyecto o de otra empresa sería filtrarlo.
 */
async function searchForClientChannel(actor: ChatActor, q: string, channel: string): Promise<RefSuggestion[]> {
  const found = await prisma.teamChannel.findUnique({
    where: { id: channel },
    select: { project: { select: { id: true, name: true, companyId: true } } },
  });
  const project = found?.project;
  if (!project) return [];
  const [tasks, tickets] = await Promise.all([
    searchTasks(actor, q, null, { projectId: project.id }),
    project.companyId
      ? searchTickets(actor, q, { client: { role: "CLIENTE", companies: { some: { id: project.companyId } } } })
      : [],
  ]);
  const itself = !q || project.name.toLowerCase().includes(q.toLowerCase());
  return [...tasks, ...tickets, ...(itself ? [{ kind: "project" as const, id: project.id, label: project.name, detail: "" }] : [])];
}

export async function searchChatRefs(actor: ChatActor, query: string, channel: string): Promise<RefSuggestion[]> {
  const q = query.trim();
  if (isClientChannel(channel)) return searchForClientChannel(actor, q, channel);
  const hasProjects = await canOpenModule(actor, "PROYECTOS");
  const [tasks, tickets, projects] = await Promise.all([
    hasProjects ? searchTasks(actor, q, isProjectChannel(channel) ? channel : null) : [],
    searchTickets(actor, q),
    hasProjects ? searchProjects(actor, q) : [],
  ]);
  return [...tasks, ...tickets, ...projects];
}
