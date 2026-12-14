/**
 * Cómo se agrupan las notificaciones: por **asunto** (el ticket, la tarea o la
 * conversación), que se deduce del enlace. Lo usan la campana, el contador, el
 * marcado como leído y la etiqueta del push, para que todos entiendan lo mismo.
 */

export type GroupableNotification = {
  id: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  isRead: boolean;
};

export type NotificationGroup<T extends GroupableNotification> = {
  key: string;
  /** La más reciente primero. */
  items: T[];
  unread: boolean;
  hasMention: boolean;
  heading: string;
  detail: string;
  /** A dónde lleva la fila: a la mención si la hay, si no a la más reciente. */
  link: string | null;
};

/**
 * El asunto de un enlace. Una tarea es la misma se abra como `/tareas/x`, dentro
 * de su proyecto o desde el chat. Sin enlace no hay asunto: cada aviso va solo.
 */
export function subjectKey(link: string | null | undefined): string | null {
  if (!link) return null;
  const ticket = /^\/tickets\/(?!new\b|plantillas\b)([^/?#]+)/.exec(link);
  if (ticket) return `ticket:${ticket[1]}`;
  const task = /^\/(?:proyectos\/[^/]+\/tareas|tareas|chat\/tarea)\/(?!new\b|plantillas\b)([^/?#]+)/.exec(link);
  if (task) return `task:${task[1]}`;
  return `link:${link}`;
}

/**
 * La etiqueta del push: un aviso reemplaza en el dispositivo a otro **del mismo
 * asunto**, nunca al de otro. El prefijo `chat_` lo lee `public/sw.js`.
 */
export function pushTag(type: string, link?: string | null): string {
  if (type.startsWith("chat_")) return `chat_${link ?? ""}`;
  return subjectKey(link) ?? type;
}

/** El nombre del asunto, que los mensajes citan entre comillas. */
function quotedSubject(items: GroupableNotification[]): string | null {
  for (const { message } of items) {
    const found = /«(.+?)»|"(.+)"/.exec(message);
    if (found) return found[1] ?? found[2];
  }
  return null;
}

/** «Ana te mencionó · 3 comentarios · cambió a En revisión». */
function summarize(items: GroupableNotification[]): string {
  const mentions = items.filter((n) => n.type === "mention");
  const parts: string[] = [];
  if (mentions.length === 1) parts.push(mentions[0].title);
  if (mentions.length > 1) parts.push(`${mentions.length} menciones`);

  const comments = items.filter((n) => n.type.endsWith("_comment")).length;
  let commentsAdded = false;
  let statusAdded = false;
  const titles = new Map<string, number>();

  for (const n of items) {
    if (n.type === "mention") continue;
    if (n.type.endsWith("_comment")) {
      if (!commentsAdded) parts.push(comments === 1 ? "1 comentario" : `${comments} comentarios`);
      commentsAdded = true;
    } else if (n.type.endsWith("_status")) {
      // Solo cuenta el último estado: los anteriores ya no valen.
      if (!statusAdded) {
        const status = /cambió a: (.+?)(?: — |$)/.exec(n.message)?.[1];
        parts.push(status ? `cambió a ${status}` : n.title);
      }
      statusAdded = true;
    } else {
      titles.set(n.title, (titles.get(n.title) ?? 0) + 1);
    }
  }

  for (const [title, count] of titles) parts.push(count > 1 ? `${title} (${count})` : title);
  return parts.join(" · ");
}

function toGroup<T extends GroupableNotification>(key: string, items: T[]): NotificationGroup<T> {
  const [latest] = items;
  const mention = items.find((n) => n.type === "mention");
  const single = items.length === 1;
  return {
    key,
    items,
    unread: items.some((n) => !n.isRead),
    hasMention: !!mention,
    heading: single ? latest.title : (quotedSubject(items) ?? latest.message),
    detail: single ? latest.message : summarize(items),
    link: (mention ?? latest).link,
  };
}

/**
 * Agrupa una lista que llega de la más reciente a la más antigua: primero los
 * asuntos con algo sin leer (y solo con lo que falta por leer), después los ya
 * leídos.
 */
export function groupNotifications<T extends GroupableNotification>(items: T[]): NotificationGroup<T>[] {
  const unread = new Map<string, T[]>();
  const read = new Map<string, T[]>();

  for (const item of [...items].sort((a, b) => Number(a.isRead) - Number(b.isRead))) {
    const key = subjectKey(item.link) ?? `id:${item.id}`;
    if (item.isRead && unread.has(key)) continue;
    const bucket = item.isRead ? read : unread;
    const group = bucket.get(key);
    if (group) group.push(item);
    else bucket.set(key, [item]);
  }

  return [...unread, ...read].map(([key, group]) => toGroup(key, group));
}
