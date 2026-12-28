/**
 * Quién puede qué en una revisión web.
 *
 * Misma frontera que Proyectos: el equipo necesita el módulo (y, si la
 * revisión cuelga de un proyecto privado, ser parte de él); un cliente solo ve
 * las revisiones de sus empresas o de proyectos a los que ya tiene acceso. Una
 * revisión sin empresa ni proyecto es interna.
 */

import { prisma } from "@/lib/prisma";
import { can, canOpenModule, type Actor } from "@/lib/access/can";
import { canClientAccessProject, canWriteInProject } from "@/lib/project-access";
import { isStaff } from "@/lib/roles";

type ReviewScope = { companyId: string | null; projectId: string | null };

export async function canViewReview(actor: Actor, review: ReviewScope): Promise<boolean> {
  if (actor.role === "ADMINISTRADOR") return true;

  if (actor.role === "COLABORADOR") {
    if (!(await canOpenModule(actor, "PROYECTOS"))) return false;
    return review.projectId ? canWriteInProject(actor, review.projectId) : true;
  }

  // Cliente
  if (review.projectId && (await canClientAccessProject(review.projectId, actor.id))) return true;
  if (!review.companyId) return false;
  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: { companies: { where: { id: review.companyId }, select: { id: true } } },
  });
  return (user?.companies.length ?? 0) > 0;
}

/** Crear, editar, compartir, cerrar y borrar revisiones: solo el equipo. */
export async function canManageReviews(actor: Actor): Promise<boolean> {
  return isStaff(actor.role) && (await can(actor, "PROYECTOS", "crear"));
}

/** Filtro de Prisma con las revisiones que el actor puede listar. */
export async function reviewVisibilityWhere(actor: Actor) {
  if (actor.role === "ADMINISTRADOR") return {};

  if (actor.role === "COLABORADOR") {
    // Los proyectos privados donde no participa quedan fuera.
    return {
      OR: [
        { projectId: null },
        { project: { isPrivate: false } },
        {
          project: {
            OR: [
              { managerId: actor.id },
              { createdById: actor.id },
              { members: { some: { userId: actor.id } } },
            ],
          },
        },
      ],
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: actor.id },
    select: { companies: { select: { id: true } } },
  });
  const companyIds = user?.companies.map((c) => c.id) ?? [];
  return {
    OR: [
      { companyId: { in: companyIds }, OR: [{ projectId: null }, { project: { isPrivate: false } }] },
      { project: { isPrivate: true, members: { some: { userId: actor.id } } } },
    ],
  };
}
