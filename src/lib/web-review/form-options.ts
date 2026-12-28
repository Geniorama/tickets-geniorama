import { prisma } from "@/lib/prisma";
import type { Actor } from "@/lib/access/can";

/** Empresas, proyectos y sitios que se pueden enlazar a una revisión. */
export async function loadReviewFormOptions(actor: Actor) {
  const projectWhere =
    actor.role === "ADMINISTRADOR"
      ? { isActive: true, isDraft: false }
      : {
          isActive: true,
          isDraft: false,
          OR: [
            { isPrivate: false },
            { managerId: actor.id },
            { createdById: actor.id },
            { members: { some: { userId: actor.id } } },
          ],
        };

  const [companies, projects, sites] = await Promise.all([
    prisma.company.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.project.findMany({ where: projectWhere, orderBy: { name: "asc" }, select: { id: true, name: true, companyId: true } }),
    prisma.site.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, domain: true, companyId: true } }),
  ]);
  return { companies, projects, sites };
}
