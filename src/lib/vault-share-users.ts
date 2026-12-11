import type { Prisma, Role } from "@/generated/prisma";

/**
 * Qué usuarios puede ver alguien al compartir un acceso de la Bóveda.
 *
 * El equipo ve a todos. Un cliente ve al equipo y a los clientes de sus mismas
 * empresas: nunca a los clientes de otra. Se aplica tanto a la lista que se
 * pinta como a la acción de compartir, que si no se podría invocar con
 * cualquier id.
 */
export function vaultVisibleUsersWhere(viewer: { id: string; role: Role }): Prisma.UserWhereInput {
  if (viewer.role !== "CLIENTE") return {};

  return {
    OR: [
      { id: viewer.id },
      { role: { in: ["ADMINISTRADOR", "COLABORADOR"] } },
      { role: "CLIENTE", companies: { some: { users: { some: { id: viewer.id } } } } },
    ],
  };
}
