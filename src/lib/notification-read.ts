import { prisma } from "@/lib/prisma";
import { subjectKey } from "@/lib/notification-groups";

/** Los enlaces con algo sin leer, con cuántas notificaciones tiene cada uno. */
function unreadByLink(userId: string) {
  return prisma.notification.groupBy({
    by: ["link"],
    where: { userId, isRead: false },
    _count: { _all: true },
  });
}

function countSubjects(rows: Awaited<ReturnType<typeof unreadByLink>>): number {
  const subjects = new Set<string>();
  let loose = 0;
  for (const row of rows) {
    const key = subjectKey(row.link);
    if (key) subjects.add(key);
    else loose += row._count._all;
  }
  return subjects.size + loose;
}

/** El número de la campana: asuntos con novedades, no notificaciones sueltas. */
export async function countUnreadSubjects(userId: string): Promise<number> {
  return countSubjects(await unreadByLink(userId));
}

/** Marca leído todo lo de un asunto y devuelve cuántos quedan pendientes. */
export async function markSubjectRead(userId: string, key: string): Promise<number> {
  const rows = await unreadByLink(userId);
  const links = rows.flatMap((r) => (r.link && subjectKey(r.link) === key ? [r.link] : []));
  if (links.length === 0) return countSubjects(rows);

  await prisma.notification.updateMany({
    where: { userId, isRead: false, link: { in: links } },
    data: { isRead: true, readAt: new Date() },
  });
  return countSubjects(rows.filter((r) => !r.link || !links.includes(r.link)));
}
