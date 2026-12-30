/**
 * Abrir el ticket que toca de una recurrencia.
 *
 * Vive fuera de la Server Action para poder llamarlo desde los dos sitios que
 * lo necesitan —el barrido diario y el botón «Generar ahora»— sin que uno tenga
 * que pedir sesión por el otro. Es la misma separación que hizo `billing/move`.
 *
 * El ticket que sale de aquí es **un ticket normal**: mismo prefijo, mismo
 * consecutivo, mismos avisos y mismo evento hacia los hooks. Si se apartara en
 * algo, la recurrencia dejaría de ser «lo mismo pero solo», que es justo lo que
 * se le pide.
 */

import { prisma } from "@/lib/prisma";
import type { Prisma, RecurringTicketTemplate } from "@/generated/prisma";
import { ticketPrefix } from "@/lib/ticket-code";
import { isUniqueViolation, ticketUniqueClash } from "@/lib/prisma-errors";
import { periodoDe, resolverProgramacion, type Periodo } from "@/lib/recurrence-period";
import { normalizeChecklistGroups } from "@/lib/checklist";
import { createChecklistGroups } from "@/lib/checklists";
import { notify } from "@/lib/notify";
import { sendGChatNotification } from "@/lib/gchat";
import { sendTicketAssignedEmail } from "@/lib/email";
import { emitHook } from "@/lib/hooks/dispatch";
import { ticketPayload } from "@/lib/hooks/payload";
import { format } from "date-fns";
import { es } from "date-fns/locale";

const APP_URL = process.env.AUTH_URL ?? "http://localhost:3000";

/**
 * El prefijo de un ticket sale de la empresa dueña, y esa se busca igual que en
 * la creación manual: primero por el plan, y si no hay, por la empresa del
 * cliente. Duplicar el criterio haría que un mismo cliente acabara con dos
 * series de códigos según por dónde entró el ticket.
 */
async function resolverPrefijo(
  tpl: Pick<RecurringTicketTemplate, "planId" | "clientId">,
): Promise<string> {
  let companyName: string | null = null;

  if (tpl.planId) {
    const plan = await prisma.plan.findUnique({
      where: { id: tpl.planId },
      select: { company: { select: { name: true } } },
    });
    companyName = plan?.company?.name ?? null;
  }

  if (!companyName && tpl.clientId) {
    const client = await prisma.user.findUnique({
      where: { id: tpl.clientId },
      select: { companies: { select: { name: true }, take: 1 } },
    });
    companyName = client?.companies[0]?.name ?? null;
  }

  return ticketPrefix(companyName);
}

/** El siguiente número de la serie de ese prefijo. */
async function siguienteNumero(tx: Prisma.TransactionClient, prefix: string): Promise<number> {
  const last = await tx.ticket.findFirst({
    where: { prefix },
    orderBy: { number: "desc" },
    select: { number: true },
  });
  return (last?.number ?? 0) + 1;
}

/**
 * Quién dispara la generación.
 *
 * `AUTOMATICA` es el barrido: una instancia por periodo como mucho. `MANUAL` es
 * una persona con «Generar ahora», que puede abrir extras a propósito.
 */
export type OrigenGeneracion =
  | { tipo: "AUTOMATICA" }
  | { tipo: "MANUAL"; actor: { id: string; name?: string | null } };

export type TicketGenerado = { id: string; title: string; url: string };

/** Cuántas veces se rehace la transacción si choca con otra alta simultánea. */
const MAX_INTENTOS = 5;

/**
 * La instancia que ya ocupa este periodo, si la hay.
 *
 *   · La que tiene su clave, en cualquier estado: cerrarla o anularla no
 *     libera el periodo.
 *   · Cualquiera sin origen creada en esas fechas: es anterior a la clave (o la
 *     abrió la versión vieja durante un despliegue) y no se sabe más de ella.
 *   · Un extra de «Generar ahora», o una instancia de cuando la recurrencia
 *     tenía otra frecuencia, creados en esas fechas y todavía abiertos.
 *
 * La de un periodo anterior no cuenta aunque siga abierta o se creara con
 * retraso dentro de este: tiene su propia clave.
 */
function instanciaDelPeriodo(
  tx: Prisma.TransactionClient,
  tpl: Pick<RecurringTicketTemplate, "id" | "frequency">,
  periodo: Periodo,
): Promise<{ id: string } | null> {
  const enFechas = { createdAt: { gte: periodo.inicio, lt: periodo.fin } };
  const abierta = { status: { notIn: ["CERRADO" as const, "ANULADO" as const] } };

  return tx.ticket.findFirst({
    where: {
      recurringTemplateId: tpl.id,
      OR: [
        { recurrencePeriod: periodo.clave },
        { recurrencePeriod: null, recurrenceOrigin: null, ...enFechas },
        { recurrencePeriod: null, ...enFechas, ...abierta },
        { NOT: { recurrencePeriod: { startsWith: `${tpl.frequency}:` } }, ...enFechas, ...abierta },
      ],
    },
    select: { id: true },
  });
}

/**
 * Crea el ticket, adelanta la programación y deja el origen en el historial,
 * todo en una transacción. Devuelve null si no había nada que crear.
 *
 * Los avisos van fuera y después: anunciar en Google Chat un ticket que luego
 * revierte es peor que no anunciarlo.
 *
 * Contra las ejecuciones simultáneas hay dos barreras. La primera es reclamar
 * `nextRunAt`, que además bloquea la plantilla hasta confirmar. La segunda es
 * el índice único `(recurring_template_id, recurrence_period)`, que vale
 * también para quien no pase por aquí.
 */
export async function generarTicketRecurrente(
  tpl: RecurringTicketTemplate,
  origen: OrigenGeneracion,
  opciones: { ahora?: Date } = {},
): Promise<TicketGenerado | null> {
  const ahora = opciones.ahora ?? new Date();
  const automatica = origen.tipo === "AUTOMATICA";
  const autorId = automatica ? tpl.createdById : origen.actor.id;

  const { vencida, siguiente } = resolverProgramacion(tpl.nextRunAt, tpl, ahora);
  if (automatica && !vencida) return null;
  const periodo = vencida ? periodoDe(tpl.frequency, vencida) : null;

  const prefix = await resolverPrefijo(tpl);

  const dueDate =
    tpl.dueDateOffsetDays > 0
      ? new Date(ahora.getTime() + tpl.dueDateOffsetDays * 86400000)
      : null;

  // Un revisor que ya no está activo no puede recibir el ticket; se filtra en
  // vez de fallar, porque la baja de una persona no debe romper una
  // programación mensual que por lo demás sigue siendo válida.
  const revisores =
    tpl.reviewerIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: tpl.reviewerIds }, isActive: true },
          select: { id: true },
        })
      : [];

  const intentar = () =>
    prisma.$transaction(async (tx) => {
      // Reclamar antes de mirar: dos barridos simultáneos leen la misma
      // plantilla, pero solo uno mueve `nextRunAt` desde el valor que leyó. El
      // otro espera aquí a que el primero confirme y se va sin crear nada.
      const reclamada = await tx.recurringTicketTemplate.updateMany({
        where: { id: tpl.id, isActive: true, nextRunAt: tpl.nextRunAt },
        data: { nextRunAt: siguiente },
      });
      if (reclamada.count === 0) return null;

      const ocupado = periodo ? (await instanciaDelPeriodo(tx, tpl, periodo)) !== null : false;

      // La programación avanza igual: si no, el barrido lo reintentaría a diario.
      if (automatica && ocupado) return null;

      const created = await tx.ticket.create({
        data: {
          title: tpl.title,
          description: tpl.description,
          priority: tpl.priority,
          category: tpl.category,
          assignedToId: tpl.assignedToId,
          clientId: tpl.clientId,
          planId: tpl.planId,
          siteId: tpl.siteId,
          createdById: autorId,
          recurringTemplateId: tpl.id,
          // «Generar ahora» sobre una fecha ya vencida atiende esa fecha, y por
          // eso ocupa su periodo. Si no vencía nada, o ya estaba ocupado, es un
          // extra y va sin clave.
          recurrencePeriod: periodo && !ocupado ? periodo.clave : null,
          recurrenceOrigin: origen.tipo,
          dueDate,
          prefix,
          number: await siguienteNumero(tx, prefix),
          ...(revisores.length > 0
            ? { reviewers: { connect: revisores.map((r) => ({ id: r.id })) } }
            : {}),
        },
        select: { id: true, title: true },
      });

      await createChecklistGroups(
        { entityType: "TICKET", entityId: created.id },
        normalizeChecklistGroups(tpl.checklist),
        autorId,
        tx,
      );

      await tx.recurringTicketTemplate.update({
        where: { id: tpl.id },
        data: { lastRunAt: ahora },
      });

      // Dentro de la transacción y no con `recordActivity`: el origen no puede
      // perderse por un fallo suelto. Sin autor en la automática, para que se
      // lea «La plataforma» y no el nombre de quien programó la recurrencia.
      await tx.activityLog.create({
        data: {
          entityType: "TICKET",
          entityId: created.id,
          entityLabel: created.title.slice(0, 300),
          action: automatica
            ? "ticket.recurrence_auto_generated"
            : "ticket.recurrence_manual_generated",
          meta: { templateId: tpl.id, ...(periodo ? { period: periodo.clave } : {}) },
          actorId: automatica ? null : origen.actor.id,
          actorName: automatica ? null : (origen.actor.name ?? null),
        },
      });

      return created;
    });

  for (let intento = 1; ; intento++) {
    try {
      const ticket = await intentar();
      if (!ticket) return null;
      return { id: ticket.id, title: ticket.title, url: `/tickets/${ticket.id}` };
    } catch (err) {
      // Otra alta se llevó el consecutivo o el periodo. La transacción revirtió
      // entera, así que se rehace: pedirá el número siguiente, o verá ocupado
      // el periodo y solo avanzará la programación.
      const choque = isUniqueViolation(err) ? ticketUniqueClash(err) : null;
      const reintentable = choque === "number" || choque === "recurrence_period";
      if (!reintentable || intento >= MAX_INTENTOS) throw err;
    }
  }
}

/**
 * Los avisos de un ticket recién nacido de una recurrencia.
 *
 * Se separan de la creación para que un fallo de correo no revierta el ticket,
 * y para que quien llame decida cuándo son seguros de mandar.
 */
export async function avisarTicketRecurrente(
  tpl: RecurringTicketTemplate & { assignedTo?: { name: string } | null },
  ticket: TicketGenerado,
  autor: { id: string; name: string },
): Promise<void> {
  const partes: string[] = [`"${ticket.title}"`];
  if (tpl.assignedTo?.name) partes.push(`Asignado a: ${tpl.assignedTo.name}`);
  if (tpl.dueDateOffsetDays > 0) {
    const vence = new Date(Date.now() + tpl.dueDateOffsetDays * 86400000);
    partes.push(`Vence: ${format(vence, "d MMM yyyy", { locale: es })}`);
  }

  await sendGChatNotification(
    "ticket_new",
    "Nuevo ticket recurrente",
    `${autor.name} programó: ${partes.join(" · ")}`,
    ticket.url,
  ).catch(() => {});

  // A quien lo recibe: campana, su webhook personal y push. `skipGChat` porque
  // el canal del equipo ya se enteró arriba.
  if (tpl.assignedToId) {
    await notify(
      tpl.assignedToId,
      "ticket_assigned",
      "Ticket recurrente asignado",
      `Se te asignó: "${ticket.title}"`,
      ticket.url,
      true,
    ).catch(() => {});
  }

  // Y al cliente, que es lo que se decidió: un ticket recurrente le llega igual
  // que uno que abriera una persona. Solo cuando ya nace con responsable —un
  // ticket sin asignar no tiene nada que contarle todavía—.
  if (tpl.clientId && tpl.assignedToId) {
    const cliente = await prisma.user
      .findUnique({ where: { id: tpl.clientId }, select: { name: true, email: true } })
      .catch(() => null);
    if (cliente) {
      await sendTicketAssignedEmail(
        cliente,
        ticket.title,
        `${APP_URL}${ticket.url}`,
      ).catch(() => {});
    }
  }

  // El canal externo. `emitHook` y no `emitTicketHook`, que además anotaría
  // «creó el ticket» en el historial: el origen ya quedó escrito al crearlo.
  void emitHook({ event: "ticket.created", actor: autor, load: () => ticketPayload(ticket.id) });
}
