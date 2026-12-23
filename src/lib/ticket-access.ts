import { prisma } from "@/lib/prisma";
import { isStaff } from "@/lib/roles";
import { canOpenModule } from "@/lib/access/can";
import { isInboundOrigin } from "@/lib/ticket-origin";
import type { Prisma, Role, TicketOriginChannel } from "@/generated/prisma";

/**
 * Acceso a un ticket.
 *
 * Es la misma regla que ya aplicaba la página de detalle
 * (`/tickets/[id]/page.tsx`), extraída para poder usarla también en las Server
 * Actions. Antes las acciones del checklist de ticket solo exigían sesión
 * iniciada: cualquier usuario autenticado que adivinara un `ticketId` podía
 * modificar su checklist, incluso el de otra empresa.
 *
 *   · Borrador de la app → solo su creador, sea staff o no.
 *   · Borrador de correo/WhatsApp → el equipo (bandeja de entrada) y, si hay
 *     cliente asociado, ese cliente y sus compañeros de empresa. El filtro de
 *     empresa lo aplica quien llama (`canAccessTicket` / el listado).
 *   · Staff    → todos los demás.
 *   · Cliente  → los que creó, o aquellos cuyo cliente asignado pertenece a
 *                alguna de sus empresas.
 */

/** Borradores que este usuario puede ver, en forma de `where`. */
export function ticketDraftVisibilityWhere(userId: string, staff: boolean): Prisma.TicketWhereInput {
  return {
    OR: [
      { isDraft: false },
      { createdById: userId },
      ...(staff ? [{ isDraft: true, originChannel: { in: ["EMAIL", "WHATSAPP"] as TicketOriginChannel[] } }] : []),
      ...(!staff
        ? [{
            isDraft: true,
            originChannel: { in: ["EMAIL", "WHATSAPP"] as TicketOriginChannel[] },
            clientId: { not: null },
          }]
        : []),
    ],
  };
}

export function canViewTicketDraft(
  ticket: { isDraft: boolean; createdById: string; clientId: string | null; originChannel: TicketOriginChannel },
  userId: string,
  staff: boolean,
): boolean {
  if (!ticket.isDraft) return true;
  if (ticket.createdById === userId) return true;
  if (!isInboundOrigin(ticket.originChannel)) return false;
  if (staff) return true;
  // Sin cliente asociado el borrador no es de ninguna empresa: el enlace de
  // confirmación no se envía y un cliente autenticado no debe abrirlo.
  return Boolean(ticket.clientId);
}

export async function canAccessTicket(
  ticketId: string,
  userId: string,
  role: Role,
): Promise<boolean> {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: { createdById: true, clientId: true, isDraft: true, originChannel: true },
  });
  if (!ticket) return false;

  const staff = isStaff(role);
  if (!canViewTicketDraft(ticket, userId, staff)) return false;

  // Ser del equipo ya no basta: hace falta tener el módulo de Tickets. Quien
  // solo lleva Facturación no abre un ticket ni por su dirección ni por la API.
  if (staff) return canOpenModule({ id: userId, role }, "TICKETS");

  if (ticket.createdById === userId) return true;
  if (!ticket.clientId) return false;

  // Clientes de las mismas empresas que este usuario.
  const currentUser = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      companies: {
        select: { users: { where: { role: "CLIENTE" }, select: { id: true } } },
      },
    },
  });

  const companyClientIds = [
    ...new Set((currentUser?.companies ?? []).flatMap((c) => c.users.map((u) => u.id))),
  ];

  // Sin empresas compartidas, el único cliente válido es él mismo.
  if (companyClientIds.length === 0) return ticket.clientId === userId;

  return companyClientIds.includes(ticket.clientId);
}
