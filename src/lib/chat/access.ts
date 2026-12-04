/**
 * Quién entra a cada canal del chat. Es la única regla: la usan la lectura, el
 * envío, la conexión en tiempo real y las menciones.
 *
 *   · General → todo el equipo activo.
 *   · Directo → las dos personas del equipo que lo forman, y nadie más: los
 *     administradores tampoco entran en conversaciones ajenas.
 *   · Canal propio → sus miembros del equipo y los administradores.
 *   · Canal con el cliente → del equipo, quien entre al chat del proyecto; de
 *     los clientes, solo los añadidos que además sigan pudiendo ver ese
 *     proyecto. Un cliente no entra a ningún otro canal, y en este solo ve lo
 *     escrito desde que se le añadió.
 *   · Proyecto → hay que tener el módulo Proyectos, y además:
 *       borrador: solo quien lo creó;
 *       administrador: todos los demás;
 *       privado: sus miembros;
 *       público: responsable, miembros y quien tenga tareas asignadas.
 */

import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { canOpenModule, usersWithModule } from "@/lib/access/can";
import { isStaff } from "@/lib/roles";
import type { Prisma, Role } from "@/generated/prisma";
import {
  GENERAL_CHANNEL,
  isClientChannel,
  isCustomChannel,
  isDirectChannel,
  isProjectChannel,
  type ChatPerson,
} from "./types";

export type ChatActor = { id: string; name: string; role: Role };

/** Se consulta la base y no la sesión: quitar el acceso surte efecto enseguida. */
export async function findChatActor(userId: string): Promise<ChatActor | null> {
  return prisma.user.findFirst({
    where: { id: userId, isActive: true },
    select: { id: true, name: true, role: true },
  });
}

/** Los proyectos que un cliente puede ver: la misma regla del resto de la app. */
export function clientProjectWhere(userId: string): Prisma.ProjectWhereInput {
  return {
    isDraft: false,
    OR: [
      { isPrivate: false, company: { users: { some: { id: userId } } } },
      { isPrivate: true, members: { some: { userId } } },
    ],
  };
}

/** Los canales con el cliente en los que un cliente está y sigue pudiendo estar. */
export async function clientMemberships(userId: string) {
  return prisma.teamChannelMember.findMany({
    where: { userId, channel: { project: clientProjectWhere(userId) } },
    select: { channelId: true, joinedAt: true, channel: { select: { projectId: true, project: { select: { name: true } } } } },
  });
}

/** Desde cuándo ve alguien un canal: sin límite para el equipo. */
export async function visibleSince(actor: ChatActor, channel: string): Promise<Date | undefined> {
  if (isStaff(actor.role)) return undefined;
  const mine = (await clientMemberships(actor.id)).find((m) => m.channelId === channel);
  // Sin membresía no hay nada que ver, por si alguien llega aquí sin pasar por el acceso
  return mine?.joinedAt ?? new Date(8.64e15);
}

export async function currentChatActor(): Promise<ChatActor | null> {
  const session = await auth();
  return session?.user ? findChatActor(session.user.id) : null;
}

/** Los proyectos a cuyo chat entra. No incluye la condición del módulo. */
export function chatProjectWhere(actor: ChatActor): Prisma.ProjectWhereInput {
  const notSomeoneElsesDraft: Prisma.ProjectWhereInput = {
    OR: [{ isDraft: false }, { createdById: actor.id }],
  };
  if (actor.role === "ADMINISTRADOR") return notSomeoneElsesDraft;

  const member = { some: { userId: actor.id } };
  return {
    AND: [
      notSomeoneElsesDraft,
      {
        OR: [
          { isPrivate: true, members: member },
          {
            isPrivate: false,
            OR: [
              { managerId: actor.id },
              { members: member },
              { tasks: { some: { assignedToId: actor.id, OR: [{ isDraft: false }, { createdById: actor.id }] } } },
            ],
          },
        ],
      },
    ],
  };
}

export async function canAccessChannel(actor: ChatActor, channel: string): Promise<boolean> {
  if (!isStaff(actor.role)) {
    return isClientChannel(channel) && (await clientMemberships(actor.id)).some((m) => m.channelId === channel);
  }
  if (channel === GENERAL_CHANNEL) return true;
  if (isClientChannel(channel)) {
    const found = await prisma.teamChannel.findUnique({ where: { id: channel }, select: { projectId: true } });
    return Boolean(found?.projectId) && canAccessChannel(actor, found!.projectId!);
  }
  if (isDirectChannel(channel)) {
    return (await prisma.teamChannelMember.count({ where: { channelId: channel, userId: actor.id } })) > 0;
  }
  if (isCustomChannel(channel)) {
    const mine = actor.role === "ADMINISTRADOR" ? {} : { members: { some: { userId: actor.id } } };
    return (await prisma.teamChannel.count({ where: { id: channel, ...mine } })) > 0;
  }
  if (!(await canOpenModule(actor, "PROYECTOS"))) return false;
  return (await prisma.project.count({ where: { AND: [{ id: channel }, chatProjectWhere(actor)] } })) > 0;
}

/**
 * Quién decide qué anuncia un canal: administradores y, en un proyecto, su
 * responsable. Los canales propios y los de clientes no anuncian nada.
 */
export async function canConfigureChannel(actor: ChatActor, channel: string): Promise<boolean> {
  if (!isStaff(actor.role) || !(channel === GENERAL_CHANNEL || isProjectChannel(channel))) return false;
  if (!(await canAccessChannel(actor, channel))) return false;
  if (actor.role === "ADMINISTRADOR") return true;
  if (channel === GENERAL_CHANNEL) return false;
  return (await prisma.project.count({ where: { id: channel, managerId: actor.id } })) > 0;
}

/** Quiénes están en un canal: a quién se puede mencionar en él. */
export async function channelPeople(channel: string): Promise<ChatPerson[]> {
  const staff = await prisma.user.findMany({
    where: { isActive: true, role: { in: ["ADMINISTRADOR", "COLABORADOR"] } },
    select: { id: true, name: true, role: true },
    orderBy: { name: "asc" },
  });
  if (channel === GENERAL_CHANNEL) return staff.map(({ id, name }) => ({ id, name }));
  if (isDirectChannel(channel)) {
    const members = await prisma.teamChannelMember.findMany({ where: { channelId: channel }, select: { userId: true } });
    const ids = new Set(members.map((m) => m.userId));
    return staff.filter((u) => ids.has(u.id)).map(({ id, name }) => ({ id, name }));
  }
  if (isClientChannel(channel)) {
    const found = await prisma.teamChannel.findUnique({
      where: { id: channel },
      select: { projectId: true, members: { select: { userId: true } } },
    });
    if (!found?.projectId) return [];
    const [team, clients] = await Promise.all([channelPeople(found.projectId), eligibleClients(found.projectId)]);
    const members = new Set(found.members.map((m) => m.userId));
    return [...team, ...clients.filter((c) => members.has(c.id)).map((c) => ({ ...c, isClient: true }))];
  }
  if (isCustomChannel(channel)) {
    const found = await prisma.teamChannel.findUnique({ where: { id: channel }, select: { members: { select: { userId: true } } } });
    if (!found) return [];
    const members = new Set(found.members.map((m) => m.userId));
    return staff.filter((u) => u.role === "ADMINISTRADOR" || members.has(u.id)).map(({ id, name }) => ({ id, name }));
  }

  const [project, withModule] = await Promise.all([
    prisma.project.findUnique({
      where: { id: channel },
      select: {
        isDraft: true,
        isPrivate: true,
        createdById: true,
        managerId: true,
        members: { select: { userId: true } },
        tasks: { where: { assignedToId: { not: null }, isDraft: false }, select: { assignedToId: true } },
      },
    }),
    usersWithModule("PROYECTOS"),
  ]);
  if (!project) return [];

  const allowedModule = new Set(withModule.map((u) => u.id));
  const members = new Set(project.members.map((m) => m.userId));
  const assigned = new Set(project.tasks.map((t) => t.assignedToId));

  return staff
    .filter((u) => {
      if (!allowedModule.has(u.id)) return false;
      if (project.isDraft && project.createdById !== u.id) return false;
      if (u.role === "ADMINISTRADOR") return true;
      if (project.isPrivate) return members.has(u.id);
      return project.managerId === u.id || members.has(u.id) || assigned.has(u.id);
    })
    .map(({ id, name }) => ({ id, name }));
}

/**
 * Los clientes de un canal que entraron después de escribirse un mensaje: no lo
 * ven, ni el hilo que cuelgue de él.
 */
export async function clientsJoinedAfter(channel: string, date: Date): Promise<string[]> {
  if (!isClientChannel(channel)) return [];
  const late = await prisma.teamChannelMember.findMany({
    where: { channelId: channel, joinedAt: { gt: date }, user: { role: "CLIENTE", isActive: true } },
    select: { userId: true },
  });
  return late.map((m) => m.userId);
}

/** Los clientes que se pueden añadir al canal de un proyecto: los que ya lo ven. */
export async function eligibleClients(projectId: string): Promise<{ id: string; name: string }[]> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, isDraft: false },
    select: { isPrivate: true, companyId: true, members: { select: { userId: true } } },
  });
  if (!project) return [];
  const withAccess: Prisma.UserWhereInput | null = project.isPrivate
    ? { id: { in: project.members.map((m) => m.userId) } }
    : project.companyId
      ? { companies: { some: { id: project.companyId } } }
      : null;
  if (!withAccess) return [];

  // Sin mirar niveles de módulo: a un cliente Proyectos se lo abre el rol (ver canOpenModule)
  return prisma.user.findMany({
    where: { AND: [{ isActive: true, role: "CLIENTE" }, withAccess] },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
