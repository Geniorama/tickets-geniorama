/**
 * Versión corta de tareas y tickets para los listados del MCP.
 *
 * Un listado con las descripciones completas llena el contexto del agente con
 * texto que casi nunca necesita; el detalle se pide con get_task / get_ticket.
 * La API REST y los hooks siguen enviando el formato completo de `payload.ts`.
 */

import type { serializeTask, serializeTicket } from "@/lib/hooks/payload";

type Person = { id: string; name: string } | null;

function shortPerson(p: Person) {
  return p ? { id: p.id, name: p.name } : null;
}

export function summarizeTask(t: ReturnType<typeof serializeTask>) {
  return {
    id: t.id,
    code: t.code,
    title: t.title,
    status: t.status,
    priority: t.priority,
    category: t.category,
    isDraft: t.isDraft,
    startDate: t.startDate,
    dueDate: t.dueDate,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    url: t.url,
    project: t.project,
    assignedTo: shortPerson(t.assignedTo),
  };
}

export function summarizeTicket(t: ReturnType<typeof serializeTicket>) {
  return {
    id: t.id,
    code: t.code,
    title: t.title,
    status: t.status,
    statusReason: t.statusReason,
    priority: t.priority,
    category: t.category,
    isDraft: t.isDraft,
    originChannel: t.originChannel,
    dueDate: t.dueDate,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    url: t.url,
    company: t.company ? { id: t.company.id, name: t.company.name } : null,
    client: shortPerson(t.client),
    assignedTo: shortPerson(t.assignedTo),
  };
}
