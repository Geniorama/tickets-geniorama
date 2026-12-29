/** Agrupa los comentarios de una revisión en hilos: cada raíz con sus respuestas. */

export type FlatComment = {
  id: string;
  parentId: string | null;
  createdAt: Date;
  [key: string]: unknown;
};

export type Thread<T extends FlatComment> = T & { replies: T[] };

/**
 * `rows` llega en cualquier orden. Las raíces salen de la más antigua a la más
 * nueva —el orden de los pines numerados de la pantalla— y las respuestas
 * igual. Una respuesta cuya raíz ya no está se descarta.
 */
export function groupThreads<T extends FlatComment>(rows: T[]): Thread<T>[] {
  const byDate = (a: T, b: T) => a.createdAt.getTime() - b.createdAt.getTime();
  const sorted = [...rows].sort(byDate);
  const roots = sorted.filter((r) => !r.parentId);
  return roots.map((root) => ({
    ...root,
    replies: sorted.filter((r) => r.parentId === root.id),
  }));
}
