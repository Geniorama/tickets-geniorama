"use server";

import { revalidatePath } from "next/cache";
import { requireCan } from "@/lib/access/can";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getRequiredSession, isStaff } from "@/lib/auth-helpers";
import { isAdmin } from "@/lib/roles";
import { getClientActivePlans } from "@/lib/plans.server";
import { notify, notifyMany } from "@/lib/notify";
import { sendGChatNotification } from "@/lib/gchat";
import { afterTicketStatusChange } from "@/lib/status-change";
import type { TicketStatus } from "@/generated/prisma";
import { resolverMotivo } from "@/lib/ticket-status";
import { sendTicketAssignedEmail, sendTicketClosedEmail, sendTicketStatusChangedEmail } from "@/lib/email";
import { ticketPrefix } from "@/lib/ticket-code";
import { parseChecklistGroups } from "@/lib/checklist";
import { parseReviewerIds, resolveReviewerIds, notifyReviewers } from "@/lib/reviewers";
import { deleteCommentsFor } from "@/lib/comments";
import { addFileAttachments, deleteAttachmentsFor } from "@/lib/attachments";
import { copyChecklists, createChecklistGroups, deleteChecklistsFor } from "@/lib/checklists";
import { deleteTimeEntriesFor } from "@/lib/time-entries";
import { deleteVaultLinksFor, linkVaultEntries } from "@/lib/vault-links";
import { emitDeletedHook, emitTicketHook } from "@/lib/hooks/dispatch";
import { diffFields } from "@/lib/activity/record";
import { ticketPayload } from "@/lib/hooks/payload";

const APP_URL = process.env.AUTH_URL ?? "http://localhost:3000";

const createTicketSchema = z.object({
  title: z.string().min(1, "El título es requerido").max(200),
  description: z.string().min(1, "La descripción es requerida"),
  priority: z.enum(["BAJA", "MEDIA", "ALTA", "CRITICA"]),
  category: z.string().optional(),
  assignedToId: z.string().optional(),
  clientId: z.string().optional(),
  planId: z.string().optional(),
  siteId: z.string().optional(),
  companyId: z.string().optional(),
  dueDate: z.string().optional(),
  /** Ids de empresa separados por coma: la misma incidencia en otras empresas (AG·P-8). */
  alsoCompanyIds: z.string().optional(),
});

/** Una empresa a la que se replica un ticket, con lo que se le cargó. */
interface SiblingTarget {
  companyName: string;
  clientId: string | null;
  planId: string | null;
  siteId: string | null;
}

/**
 * Resuelve a qué cliente, plan y sitio de cada empresa va la copia de un ticket
 * transversal. Solo se decide por ellos cuando no hay duda —el único cliente,
 * plan o sitio—: con varios no se adivina, se pide abrir ese ticket aparte.
 * Devuelve el error en lugar de crear nada a medias.
 */
async function resolveSiblingTargets(
  companyIds: string[],
): Promise<{ targets: SiblingTarget[] } | { error: string }> {
  const targets: SiblingTarget[] = [];
  for (const id of companyIds) {
    const company = await prisma.company.findUnique({
      where: { id },
      select: { name: true, isActive: true },
    });
    if (!company || !company.isActive) return { error: "Una de las empresas elegidas no existe o está inactiva" };

    const [clients, plans, sites] = await Promise.all([
      prisma.user.findMany({
        where: { role: "CLIENTE", isActive: true, companies: { some: { id } } },
        select: { id: true },
        take: 2,
      }),
      prisma.plan.findMany({ where: { companyId: id, isActive: true }, select: { id: true }, take: 2 }),
      prisma.site.findMany({ where: { companyId: id, isActive: true }, select: { id: true }, take: 2 }),
    ]);

    const clientId = clients.length === 1 ? clients[0].id : null;
    const planId = plans.length === 1 ? plans[0].id : null;
    // Un ticket queda atado a su empresa por el plan o el cliente: sin ninguno de
    // los dos no se sabría de quién es.
    if (!clientId && !planId && clients.length + plans.length > 0) {
      return {
        error: `«${company.name}» tiene varios clientes o planes y no se puede elegir uno solo: ábrele su ticket aparte`,
      };
    }
    targets.push({
      companyName: company.name,
      clientId,
      planId,
      siteId: sites.length === 1 ? sites[0].id : null,
    });
  }
  return { targets };
}

export async function createTicket(formData: FormData) {
  const session = await getRequiredSession();

  const parsed = createTicketSchema.safeParse({
    title: formData.get("title"),
    description: formData.get("description"),
    priority: formData.get("priority"),
    category: formData.get("category") || undefined,
    assignedToId: formData.get("assignedToId") || undefined,
    clientId: formData.get("clientId") || undefined,
    planId: formData.get("planId") || undefined,
    siteId: formData.get("siteId") || undefined,
    companyId: formData.get("companyId") || undefined,
    dueDate: formData.get("dueDate") || undefined,
    alsoCompanyIds: formData.get("alsoCompanyIds") || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0].message };
  }

  // Modo borrador: solo el staff puede guardar borradores; el ticket queda
  // privado para su creador y no dispara notificaciones hasta publicarse.
  const isDraft = isStaff(session.user.role) && formData.get("isDraft") === "true";

  // Empresa (AG·P-4): el equipo no abre un ticket sin decir de quién es. Un
  // ticket no guarda la empresa aparte —sale de su plan o, sin plan, de su
  // cliente—, así que además de pedirla se comprueba que lo elegido
  // pertenezca a ella y que el ticket quede atado por alguno de los dos.
  let companyName: string | null = null;
  if (isStaff(session.user.role)) {
    if (!parsed.data.companyId) {
      if (!isDraft) return { error: "Elige la empresa del ticket" };
    } else {
      const company = await prisma.company.findUnique({
        where: { id: parsed.data.companyId },
        select: { id: true, name: true, isActive: true },
      });
      if (!company || !company.isActive) return { error: "La empresa elegida no existe o está inactiva" };
      companyName = company.name;

      const { clientId: pickedClient, planId: pickedPlan, siteId: pickedSite } = parsed.data;
      if (pickedClient) {
        const ok = await prisma.user.findFirst({
          where: { id: pickedClient, companies: { some: { id: company.id } } },
          select: { id: true },
        });
        if (!ok) return { error: "El cliente elegido no pertenece a esa empresa" };
      }
      if (pickedPlan) {
        const ok = await prisma.plan.findFirst({
          where: { id: pickedPlan, companyId: company.id },
          select: { id: true },
        });
        if (!ok) return { error: "El plan elegido no pertenece a esa empresa" };
      }
      if (pickedSite) {
        const ok = await prisma.site.findFirst({
          where: { id: pickedSite, companyId: company.id },
          select: { id: true },
        });
        if (!ok) return { error: "El sitio elegido no pertenece a esa empresa" };
      }
      if (!pickedClient && !pickedPlan && !isDraft) {
        const [clients, plans] = await Promise.all([
          prisma.user.count({ where: { role: "CLIENTE", isActive: true, companies: { some: { id: company.id } } } }),
          prisma.plan.count({ where: { companyId: company.id, isActive: true } }),
        ]);
        if (clients + plans > 0) {
          return { error: "Elige un cliente o un plan de la empresa, para que el ticket quede asociado a ella" };
        }
      }
    }
  }

  // Incidencia transversal (AG·P-8): el mismo ticket en otras empresas. Solo el
  // equipo, y no en borradores —un borrador es privado y aún no existe para nadie—.
  let siblingTargets: SiblingTarget[] = [];
  if (isStaff(session.user.role) && !isDraft && parsed.data.alsoCompanyIds) {
    const ids = [...new Set(parsed.data.alsoCompanyIds.split(",").map((s) => s.trim()).filter(Boolean))]
      .filter((id) => id !== parsed.data.companyId);
    if (ids.length > 0) {
      const resolved = await resolveSiblingTargets(ids);
      if ("error" in resolved) return { error: resolved.error };
      siblingTargets = resolved.targets;
    }
  }

  // Los clientes no pueden asignar tickets a ningún usuario
  if (session.user.role === "CLIENTE") {
    parsed.data.assignedToId = undefined;
  } else if (parsed.data.assignedToId) {
    const assignee = await prisma.user.findUnique({
      where: { id: parsed.data.assignedToId, isActive: true },
      select: { id: true },
    });
    if (!assignee) return { error: "El usuario asignado no existe o está inactivo" };
  }

  // Si el creador es CLIENTE, el clientId es él mismo
  const clientId =
    session.user.role === "CLIENTE"
      ? session.user.id
      : (parsed.data.clientId ?? null);

  // Determinar planId
  let planId: string | null = null;
  if (session.user.role === "CLIENTE") {
    const activePlans = await getClientActivePlans(session.user.id);
    if (activePlans.length === 0) {
      return { error: "No tienes un plan activo. Contacta a tu agente para activar un plan." };
    }
    // Con varios planes vigentes elige el cliente; sin elección, el primero.
    if (parsed.data.planId) {
      const chosen = activePlans.find((p) => p.id === parsed.data.planId);
      if (!chosen) return { error: "El plan elegido no está disponible. Elige otro." };
      planId = chosen.id;
    } else {
      planId = activePlans[0].id;
    }
  } else {
    planId = parsed.data.planId ?? null;
  }

  // Solo staff puede definir fecha límite al crear; los clientes no
  const dueDate =
    session.user.role !== "CLIENTE" && parsed.data.dueDate
      ? new Date(parsed.data.dueDate)
      : null;

  // Resolver empresa para el prefijo: la elegida → plan.company → client.companies[0] → null
  if (!companyName && planId) {
    const plan = await prisma.plan.findUnique({
      where: { id: planId },
      select: { company: { select: { name: true } } },
    });
    companyName = plan?.company?.name ?? null;
  }
  if (!companyName && clientId) {
    const client = await prisma.user.findUnique({
      where: { id: clientId },
      select: { companies: { select: { name: true }, take: 1 } },
    });
    companyName = client?.companies[0]?.name ?? null;
  }
  const prefix = ticketPrefix(companyName);

  // Revisores: si no se asignan, por defecto el creador
  const reviewerIds = await resolveReviewerIds(parseReviewerIds(formData), session.user.id);

  const ticket = await prisma.$transaction(async (tx) => {
    const last = await tx.ticket.findFirst({
      where: { prefix },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    return tx.ticket.create({
      data: {
        title: parsed.data.title,
        description: parsed.data.description,
        priority: parsed.data.priority,
        category: parsed.data.category ?? null,
        assignedToId: parsed.data.assignedToId ?? null,
        clientId,
        createdById: session.user.id,
        planId,
        siteId: parsed.data.siteId ?? null,
        dueDate,
        prefix,
        // El número (y por tanto el código) se asigna solo al publicar
        number: isDraft ? 0 : (last?.number ?? 0) + 1,
        isDraft,
        reviewers: { connect: reviewerIds.map((id) => ({ id })) },
        ...(session.user.role === "CLIENTE" ? { status: "POR_ASIGNAR" as never } : {}),
      },
    });
  });

  // Subir archivos adjuntos si los hay. Los errores por archivo se ignoran a
  // propósito: un adjunto inválido no debe impedir crear el ticket.
  await addFileAttachments({
    entityType: "TICKET",
    entityId: ticket.id,
    storageKey: ticket.id,
    files: formData.getAll("files") as File[],
    uploadedById: session.user.id,
  });

  // Crear los checklists si se enviaron
  await createChecklistGroups(
    { entityType: "TICKET", entityId: ticket.id },
    parseChecklistGroups(formData.get("checklist")),
    session.user.id,
  );

  // Accesos de Bóveda. Solo staff, como en la ficha, y `linkVaultEntries`
  // descarta lo que quien crea no puede ver: los ids vienen del navegador.
  if (isStaff(session.user.role)) {
    await linkVaultEntries(
      { entityType: "TICKET", entityId: ticket.id },
      String(formData.get("vaultEntryIds") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
      session.user.id,
    );
  }

  // Las copias para las demás empresas: mismo contenido, cada una con su
  // código, cliente, plan y sitio. Sin adjuntos ni accesos de Bóveda: son del
  // ticket original y no se duplican sin que nadie lo pida.
  const checklistGroups = parseChecklistGroups(formData.get("checklist"));
  const siblings: { id: string; companyName: string }[] = [];
  for (const target of siblingTargets) {
    const siblingPrefix = ticketPrefix(target.companyName);
    const sibling = await prisma.$transaction(async (tx) => {
      const last = await tx.ticket.findFirst({
        where: { prefix: siblingPrefix },
        orderBy: { number: "desc" },
        select: { number: true },
      });
      return tx.ticket.create({
        data: {
          title: parsed.data.title,
          description: parsed.data.description,
          priority: parsed.data.priority,
          category: parsed.data.category ?? null,
          assignedToId: parsed.data.assignedToId ?? null,
          clientId: target.clientId,
          createdById: session.user.id,
          planId: target.planId,
          siteId: target.siteId,
          dueDate,
          prefix: siblingPrefix,
          number: (last?.number ?? 0) + 1,
          reviewers: { connect: reviewerIds.map((id) => ({ id })) },
        },
      });
    });
    await createChecklistGroups(
      { entityType: "TICKET", entityId: sibling.id },
      checklistGroups,
      session.user.id,
    );
    siblings.push({ id: sibling.id, companyName: target.companyName });
  }

  // Resolver nombre del asignado para enriquecer notificaciones
  const assignee = ticket.assignedToId
    ? await prisma.user.findUnique({ where: { id: ticket.assignedToId }, select: { name: true } })
    : null;

  const gchatParts: string[] = [`"${ticket.title}"`];
  if (siblings.length > 0) {
    gchatParts.push(`También en: ${siblings.map((x) => x.companyName).join(", ")}`);
  }
  if (assignee?.name) gchatParts.push(`Asignado a: ${assignee.name}`);
  if (ticket.dueDate) {
    const fmt = ticket.dueDate.toLocaleDateString("es-CO", { day: "2-digit", month: "long", year: "numeric" });
    gchatParts.push(`Límite: ${fmt}`);
  }

  // Los borradores no notifican a nadie hasta que se publican
  if (!isDraft) {
    // Notificar al asignado si no es el creador
    if (ticket.assignedToId && ticket.assignedToId !== session.user.id) {
      await notify(
        ticket.assignedToId,
        "ticket_assigned",
        "Ticket asignado",
        `Se te asignó: "${ticket.title}"`,
        `/tickets/${ticket.id}`,
        true // asignación individual: no va al webhook de equipo (GChat)
      );
    }

    if (session.user.role === "CLIENTE") {
      // Cliente crea ticket → notificar a admins en-app + GChat
      const admins = await prisma.user.findMany({
        where: { role: "ADMINISTRADOR", isActive: true },
        select: { id: true },
      });
      await notifyMany(
        admins.map((a) => a.id),
        "ticket_new",
        "Nuevo ticket",
        `${session.user.name} abrió: ${gchatParts.join(" · ")}`,
        `/tickets/${ticket.id}`
      );
    } else {
      // Staff crea ticket → solo GChat (no in-app)
      await sendGChatNotification(
        "ticket_new",
        "Nuevo ticket",
        `${session.user.name} creó: ${gchatParts.join(" · ")}`,
        `/tickets/${ticket.id}`
      );
    }
  }

  // Los hooks son el canal externo: se avisa de lo que existe de verdad, así
  // que un borrador no sale de aquí hasta que alguien lo publica.
  if (!isDraft) {
    emitTicketHook("ticket.created", ticket.id, { actor: session.user });
    for (const x of siblings) emitTicketHook("ticket.created", x.id, { actor: session.user });
  }

  revalidatePath("/tickets");
  redirect(`/tickets/${ticket.id}`);
}

/**
 * Publica un ticket que estaba en modo borrador: lo vuelve visible para todos
 * y dispara las notificaciones de "nuevo ticket" (igual que al crearlo).
 */
export async function publishTicket(ticketId: string) {
  const session = await getRequiredSession();
  if (!isStaff(session.user.role)) return { error: "Sin permisos" };

  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      title: true,
      isDraft: true,
      createdById: true,
      assignedToId: true,
      dueDate: true,
      prefix: true,
      number: true,
      originChannel: true,
      assignedTo: { select: { name: true } },
    },
  });
  if (!ticket) return { error: "Ticket no encontrado" };
  // Borrador de la app: solo su creador. Los de correo/WhatsApp los publica
  // cualquier miembro del equipo, porque nacen en la bandeja de entrada.
  const inbound = ticket.originChannel === "EMAIL" || ticket.originChannel === "WHATSAPP";
  if (!inbound && ticket.createdById !== session.user.id) return { error: "Sin permisos" };
  if (!ticket.isDraft) return { error: "El ticket ya está publicado" };

  // Asignar el número/código consecutivo recién al publicar. Los de correo y
  // WhatsApp ya lo tienen: viajó en la confirmación al cliente.
  await prisma.$transaction(async (tx) => {
    if (ticket.number > 0) {
      await tx.ticket.update({
        where: { id: ticketId },
        data: { isDraft: false },
      });
      return;
    }
    const last = await tx.ticket.findFirst({
      where: { prefix: ticket.prefix },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    await tx.ticket.update({
      where: { id: ticketId },
      data: { isDraft: false, number: (last?.number ?? 0) + 1 },
    });
  });

  const gchatParts: string[] = [`"${ticket.title}"`];
  if (ticket.assignedTo?.name) gchatParts.push(`Asignado a: ${ticket.assignedTo.name}`);
  if (ticket.dueDate) {
    const fmt = ticket.dueDate.toLocaleDateString("es-CO", { day: "2-digit", month: "long", year: "numeric" });
    gchatParts.push(`Límite: ${fmt}`);
  }

  if (ticket.assignedToId && ticket.assignedToId !== session.user.id) {
    await notify(
      ticket.assignedToId,
      "ticket_assigned",
      "Ticket asignado",
      `Se te asignó: "${ticket.title}"`,
      `/tickets/${ticketId}`,
      true // asignación individual: no va al webhook de equipo (GChat)
    );
  }

  await sendGChatNotification(
    "ticket_new",
    "Nuevo ticket",
    `${session.user.name} creó: ${gchatParts.join(" · ")}`,
    `/tickets/${ticketId}`
  );

  emitTicketHook("ticket.created", ticketId, { actor: session.user });

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/tickets");
  return { success: true };
}

const ticketStatusLabels: Record<string, string> = {
  POR_ASIGNAR: "Por asignar",
  ABIERTO: "Abierto",
  EN_PROGRESO: "En progreso",
  EN_REVISION: "En revisión",
  CERRADO: "Cerrado",
  ESPERA_CLIENTE: "En espera del cliente",
  ANULADO: "Anulado",
};

const TICKET_STATUS_VALUES = ["POR_ASIGNAR", "ABIERTO", "EN_PROGRESO", "EN_REVISION", "CERRADO", "ESPERA_CLIENTE", "ANULADO"];

export async function updateTicketStatus(ticketId: string, status: string, reason?: string) {
  const session = await getRequiredSession();
  if (!isStaff(session.user.role)) {
    return { error: "Sin permisos" };
  }
  if (!TICKET_STATUS_VALUES.includes(status)) return { error: "Estado inválido" };

  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      title: true,
      status: true,
      clientId: true,
      createdById: true,
      assignedToId: true,
      client: { select: { name: true, email: true } },
    },
  });

  // En espera del cliente y Anulado piden motivo; los demás estados lo vacían
  const motivo = resolverMotivo(status, ticket?.status, reason);
  if ("error" in motivo) return { error: motivo.error };

  await prisma.ticket.update({
    where: { id: ticketId },
    data: {
      status: status as never,
      ...(motivo.value !== undefined ? { statusReason: motivo.value } : {}),
    },
  });

  // Cronómetros y avisos (campana, Google Chat, revisores, correo al cliente):
  // los mismos que cuando el estado cambia por la API o el asistente
  if (ticket) {
    await afterTicketStatusChange({
      ticketId,
      title: ticket.title,
      from: ticket.status,
      to: status as TicketStatus,
      actorId: session.user.id,
      clientId: ticket.clientId,
      createdById: ticket.createdById,
      assignedToId: ticket.assignedToId,
      client: ticket.client,
      autoStartTimer: true,
      reason: motivo.value ?? null,
    });
  }

  if (ticket && ticket.status !== status) {
    emitTicketHook("ticket.status_changed", ticketId, {
      actor: session.user,
      changes: { status: { from: ticket.status, to: status } },
    });
  }

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/tickets");
  return { success: true };
}

export async function assignTicket(ticketId: string, userId: string | null) {
  const session = await requireCan("TICKETS", "gestionar");

  if (userId) {
    const assignee = await prisma.user.findUnique({
      where: { id: userId, isActive: true },
      select: { id: true },
    });
    if (!assignee) return { error: "El usuario asignado no existe o está inactivo" };
  }

  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: { title: true, assignedToId: true, client: { select: { name: true, email: true } } },
  });

  await prisma.ticket.update({
    where: { id: ticketId },
    data: { assignedToId: userId },
  });

  if (userId && ticket) {
    await notify(
      userId,
      "ticket_assigned",
      "Ticket asignado",
      `Se te asignó: "${ticket.title}"`,
      `/tickets/${ticketId}`,
      true // asignación individual: no va al webhook de equipo (GChat)
    );

    if (ticket.client) {
      const url = `${APP_URL}/tickets/${ticketId}`;
      void sendTicketAssignedEmail(ticket.client, ticket.title, url).catch(console.error);
    }
  }

  if ((ticket?.assignedToId ?? null) !== userId) {
    emitTicketHook("ticket.assigned", ticketId, {
      actor: session.user,
      changes: { assignedToId: { from: ticket?.assignedToId ?? null, to: userId } },
    });
  }

  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

export async function updateTicket(ticketId: string, formData: FormData) {
  const session = await requireCan("TICKETS", "gestionar");

  const schema = z.object({
    title: z.string().min(1, "El título es requerido").max(200),
    description: z.string().min(1, "La descripción es requerida"),
    status: z.enum(["POR_ASIGNAR", "ABIERTO", "EN_PROGRESO", "EN_REVISION", "CERRADO", "ESPERA_CLIENTE", "ANULADO"]),
    statusReason: z.string().optional(),
    priority: z.enum(["BAJA", "MEDIA", "ALTA", "CRITICA"]),
    category: z.string().optional(),
    assignedToId: z.string().optional(),
    clientId: z.string().optional(),
    planId: z.string().optional(),
    siteId: z.string().optional(),
    dueDate: z.string().optional(),
  });

  const parsed = schema.safeParse({
    title: formData.get("title"),
    description: formData.get("description"),
    status: formData.get("status"),
    statusReason: formData.get("statusReason") || undefined,
    priority: formData.get("priority"),
    category: formData.get("category") || undefined,
    assignedToId: formData.get("assignedToId") || undefined,
    clientId: formData.get("clientId") || undefined,
    planId: formData.get("planId") || undefined,
    siteId: formData.get("siteId") || undefined,
    dueDate: formData.get("dueDate") || undefined,
  });

  if (!parsed.success) return { error: parsed.error.issues[0].message };

  if (parsed.data.assignedToId) {
    const assignee = await prisma.user.findUnique({
      where: { id: parsed.data.assignedToId, isActive: true },
      select: { id: true },
    });
    if (!assignee) return { error: "El usuario asignado no existe o está inactivo" };
  }

  const oldTicket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      title: true,
      dueDate: true,
      assignedToId: true,
      clientId: true,
      createdById: true,
      status: true,
      // Para el historial: sin la foto previa de estos, «editó el ticket» no
      // puede decir qué editó.
      priority: true,
      category: true,
      reviewers: { select: { name: true } },
      client: { select: { name: true, email: true } },
    },
  });

  const newDueDate = parsed.data.dueDate ? new Date(parsed.data.dueDate) : null;

  const motivo = resolverMotivo(parsed.data.status, oldTicket?.status, parsed.data.statusReason);
  if ("error" in motivo) return { error: motivo.error };

  // Revisores: si quedan vacíos, por defecto el creador del ticket
  const reviewerIds = await resolveReviewerIds(
    parseReviewerIds(formData),
    oldTicket?.createdById ?? session.user.id
  );

  await prisma.ticket.update({
    where: { id: ticketId },
    data: {
      title: parsed.data.title,
      description: parsed.data.description,
      status: parsed.data.status as never,
      ...(motivo.value !== undefined ? { statusReason: motivo.value } : {}),
      priority: parsed.data.priority as never,
      category: parsed.data.category ?? null,
      assignedToId: parsed.data.assignedToId ?? null,
      clientId: parsed.data.clientId ?? null,
      planId: parsed.data.planId ?? null,
      siteId: parsed.data.siteId ?? null,
      dueDate: newDueDate,
      reviewers: { set: reviewerIds.map((id) => ({ id })) },
    },
  });

  // Avisar a los revisores cuando el ticket entra en revisión
  if (parsed.data.status === "EN_REVISION" && oldTicket?.status !== "EN_REVISION") {
    await notifyReviewers("ticket", ticketId, parsed.data.title, `/tickets/${ticketId}`, session.user.id, true);
  }

  // Notificar cambio de fecha límite
  if (newDueDate?.toDateString() !== oldTicket?.dueDate?.toDateString()) {
    const fmt = (d: Date | null) =>
      d ? d.toLocaleDateString("es-CO", { day: "2-digit", month: "long", year: "numeric" }) : "Sin fecha";
    const recipients = [oldTicket?.createdById, oldTicket?.assignedToId, oldTicket?.clientId]
      .filter((id): id is string => Boolean(id));
    await notifyMany(
      recipients,
      "ticket_date_changed",
      "Fecha límite actualizada",
      `"${parsed.data.title}" — Límite: ${fmt(newDueDate)}`,
      `/tickets/${ticketId}`
    );
  }

  // Email al cliente en cada cambio de estado (CERRADO usa su propia plantilla)
  if (parsed.data.status !== oldTicket?.status && oldTicket?.client) {
    const url = `${APP_URL}/tickets/${ticketId}`;
    if (parsed.data.status === "CERRADO") {
      void sendTicketClosedEmail(oldTicket.client, parsed.data.title, url).catch(console.error);
    } else {
      const base = ticketStatusLabels[parsed.data.status] ?? parsed.data.status;
      const label = motivo.value ? `${base} — ${motivo.value}` : base;
      void sendTicketStatusChangedEmail(oldTicket.client, parsed.data.title, label, url).catch(console.error);
    }
  }

  if (parsed.data.status !== oldTicket?.status) {
    emitTicketHook("ticket.status_changed", ticketId, {
      actor: session.user,
      changes: { status: { from: oldTicket?.status ?? null, to: parsed.data.status } },
    });
  }
  if ((parsed.data.assignedToId ?? null) !== (oldTicket?.assignedToId ?? null)) {
    emitTicketHook("ticket.assigned", ticketId, {
      actor: session.user,
      changes: {
        assignedToId: { from: oldTicket?.assignedToId ?? null, to: parsed.data.assignedToId ?? null },
      },
    });
  }

  // El resto de campos, para que el historial diga qué se editó. Estado y
  // responsable ya salieron en sus propios eventos y no se repiten aquí; si no
  // cambió nada más, la entrada se descarta sola.
  const newReviewers = await prisma.user
    .findMany({ where: { id: { in: reviewerIds } }, select: { name: true } })
    .then((rows) => rows.map((u) => u.name))
    .catch(() => [] as string[]);

  emitTicketHook("ticket.updated", ticketId, {
    actor: session.user,
    changes: diffFields(
      "TICKET",
      { ...oldTicket, reviewers: oldTicket?.reviewers.map((r) => r.name) ?? [] },
      {
        title: parsed.data.title,
        priority: parsed.data.priority,
        category: parsed.data.category ?? null,
        dueDate: newDueDate,
        reviewers: newReviewers,
      },
    ),
  });

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath(`/tickets/${ticketId}/edit`);
  revalidatePath("/tickets");
  return { success: true };
}

export async function configureTicket(ticketId: string, formData: FormData) {
  const session = await getRequiredSession();
  if (!isAdmin(session.user.role as never)) return { error: "Sin permisos" };

  const assignedToId = (formData.get("assignedToId") as string) || null;
  const dueDateStr = (formData.get("dueDate") as string) || null;
  const priority = formData.get("priority") as string;
  const status = (formData.get("status") as string) || "ABIERTO";

  const validPriorities = ["BAJA", "MEDIA", "ALTA", "CRITICA"];
  const validStatuses = TICKET_STATUS_VALUES;
  if (!validPriorities.includes(priority)) return { error: "Prioridad inválida" };
  if (!validStatuses.includes(status)) return { error: "Estado inválido" };

  if (assignedToId) {
    const assignee = await prisma.user.findUnique({
      where: { id: assignedToId, isActive: true },
      select: { id: true },
    });
    if (!assignee) return { error: "El usuario asignado no existe o está inactivo" };
  }

  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      title: true,
      assignedToId: true,
      dueDate: true,
      clientId: true,
      createdById: true,
      status: true,
      // Para el historial: la prioridad también se toca aquí.
      priority: true,
      client: { select: { name: true, email: true } },
    },
  });

  const newDueDate = dueDateStr ? new Date(dueDateStr) : null;

  const motivo = resolverMotivo(status, ticket?.status, (formData.get("statusReason") as string) || undefined);
  if ("error" in motivo) return { error: motivo.error };

  await prisma.ticket.update({
    where: { id: ticketId },
    data: {
      dueDate: newDueDate,
      assignedToId,
      priority: priority as never,
      status: status as never,
      ...(motivo.value !== undefined ? { statusReason: motivo.value } : {}),
    },
  });

  const ticketUrl = `${APP_URL}/tickets/${ticketId}`;

  let assignedEmailSent = false;
  if (assignedToId && assignedToId !== ticket?.assignedToId && assignedToId !== session.user.id) {
    await notify(assignedToId, "ticket_assigned", "Ticket asignado", `Se te asignó: "${ticket?.title}"`, `/tickets/${ticketId}`, true);

    if (ticket?.client) {
      void sendTicketAssignedEmail(ticket.client, ticket.title, ticketUrl).catch(console.error);
      assignedEmailSent = true;
    }
  }

  if (status === "EN_REVISION" && ticket?.status !== "EN_REVISION") {
    await notifyReviewers("ticket", ticketId, ticket?.title ?? "", `/tickets/${ticketId}`, session.user.id, true);
  }

  // Email al cliente en cada cambio de estado (CERRADO usa su propia plantilla;
  // si ya se envió el correo de asignación en esta misma acción, no duplicamos)
  if (status !== ticket?.status && ticket?.client) {
    if (status === "CERRADO") {
      void sendTicketClosedEmail(ticket.client, ticket.title, ticketUrl).catch(console.error);
    } else if (!assignedEmailSent) {
      const base = ticketStatusLabels[status] ?? status;
      const label = motivo.value ? `${base} — ${motivo.value}` : base;
      void sendTicketStatusChangedEmail(ticket.client, ticket.title, label, ticketUrl).catch(console.error);
    }
  }

  // Notificar cambio de fecha límite
  if (newDueDate?.toDateString() !== ticket?.dueDate?.toDateString()) {
    const fmt = (d: Date | null) =>
      d ? d.toLocaleDateString("es-CO", { day: "2-digit", month: "long", year: "numeric" }) : "Sin fecha";
    const recipients = [ticket?.createdById, assignedToId ?? ticket?.assignedToId, ticket?.clientId]
      .filter((id): id is string => Boolean(id));
    await notifyMany(
      recipients,
      "ticket_date_changed",
      "Fecha límite actualizada",
      `"${ticket?.title}" — Límite: ${fmt(newDueDate)}`,
      `/tickets/${ticketId}`
    );
  }

  if (status !== ticket?.status) {
    emitTicketHook("ticket.status_changed", ticketId, {
      actor: session.user,
      changes: { status: { from: ticket?.status ?? null, to: status } },
    });
  }
  if (assignedToId !== (ticket?.assignedToId ?? null)) {
    emitTicketHook("ticket.assigned", ticketId, {
      actor: session.user,
      changes: { assignedToId: { from: ticket?.assignedToId ?? null, to: assignedToId } },
    });
  }
  emitTicketHook("ticket.updated", ticketId, {
    actor: session.user,
    changes: diffFields("TICKET", ticket, { priority, dueDate: newDueDate }),
  });

  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/tickets");
  return { success: true };
}

/**
 * Borra un ticket.
 *
 * `volverAlListado` distingue quién llama: desde la ficha hay que salir de una
 * página que ya no existe; desde el tablero no, y redirigir allí además tiraría
 * los filtros que lleve puestos la URL.
 */
export async function deleteTicket(ticketId: string, volverAlListado = true) {
  const session = await requireCan("TICKETS", "gestionar");

  // El retrato se toma antes de borrar: después no hay ticket que consultar y
  // el hook llegaría con un id y nada más.
  const snapshot = await ticketPayload(ticketId);

  // Comentarios y adjuntos son polimórficos: no hay clave foránea que los borre
  // en cascada, así que se eliminan explícitamente junto con el ticket.
  await prisma.$transaction(async (tx) => {
    await deleteCommentsFor("TICKET", ticketId, tx);
    await deleteAttachmentsFor("TICKET", ticketId, tx);
    await deleteChecklistsFor("TICKET", ticketId, tx);
    await deleteTimeEntriesFor("TICKET", ticketId, tx);
    await deleteVaultLinksFor("TICKET", ticketId, tx);
    await tx.ticket.delete({ where: { id: ticketId } });
  });

  if (snapshot) {
    emitDeletedHook("ticket.deleted", snapshot, {
      actor: session.user,
      entity: { type: "TICKET", id: ticketId, label: snapshot.title },
    });
  }

  revalidatePath("/tickets");
  if (volverAlListado) redirect("/tickets");
  return { ok: true as const };
}

export async function duplicateTicket(ticketId: string, includeChecklists = false) {
  const session = await getRequiredSession();
  if (!isStaff(session.user.role)) return { error: "Sin permisos" };

  const original = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: {
      title: true,
      description: true,
      priority: true,
      category: true,
      assignedToId: true,
      clientId: true,
      planId: true,
      siteId: true,
      prefix: true,
    },
  });
  if (!original) return { error: "Ticket no encontrado" };

  const copyPrefix = original.prefix ?? ticketPrefix(null);

  const copy = await prisma.$transaction(async (tx) => {
    const last = await tx.ticket.findFirst({
      where: { prefix: copyPrefix },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    const created = await tx.ticket.create({
      data: {
        title: `Copia de ${original.title}`,
        description: original.description,
        priority: original.priority,
        category: original.category,
        assignedToId: original.assignedToId,
        clientId: original.clientId,
        createdById: session.user.id,
        planId: original.planId,
        siteId: original.siteId,
        status: "POR_ASIGNAR",
        prefix: copyPrefix,
        number: (last?.number ?? 0) + 1,
      },
    });

    if (includeChecklists) {
      await copyChecklists(
        { entityType: "TICKET", entityId: ticketId },
        { entityType: "TICKET", entityId: created.id },
        session.user.id,
        tx,
      );
    }

    return created;
  });

  emitTicketHook("ticket.created", copy.id, { actor: session.user });

  revalidatePath("/tickets");
  redirect(`/tickets/${copy.id}`);
}
