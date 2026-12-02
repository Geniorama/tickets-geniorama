/**
 * Los cambios de estado de tareas y tickets, contados en los chats:
 *
 *   · En el chat de un proyecto, las tareas de ese proyecto. Encendido de
 *     entrada; se puede apagar.
 *   · En el General, los tickets y las tareas — salvo las de proyectos
 *     privados, que no salen de su proyecto. Apagado hasta que se active.
 *
 * Los borradores no se anuncian. El mensaje queda a nombre de quien hizo el
 * cambio, así que a esa persona no le cuenta como no leído.
 */

import { prisma } from "@/lib/prisma";
import { refToken, type RefKind } from "@/lib/refs";
import { statusLabel } from "@/lib/status-labels";
import { ticketCode } from "@/lib/ticket-code";
import { taskCode } from "@/lib/task-code";
import { publishChat } from "./bus";
import { messageSelect, toChatMessage } from "./queries";
import { defaultStatusFeed, GENERAL_CHANNEL } from "./types";

type Target = { kind: RefKind; id: string; label: string; channels: string[] };

async function taskTarget(taskId: string): Promise<Target | null> {
  const task = await prisma.task.findUnique({
    where: { id: taskId },
    select: {
      title: true,
      number: true,
      isDraft: true,
      project: { select: { id: true, name: true, isPrivate: true, isDraft: true } },
    },
  });
  if (!task || task.isDraft || task.project?.isDraft) return null;

  const wanted = [
    ...(task.project ? [task.project.id] : []),
    ...(task.project?.isPrivate ? [] : [GENERAL_CHANNEL]),
  ];
  const saved = await prisma.teamChatSetting.findMany({
    where: { channel: { in: wanted } },
    select: { channel: true, taskStatus: true },
  });
  const choice = new Map(saved.map((s) => [s.channel, s.taskStatus]));
  const channels = wanted.filter((c) => choice.get(c) ?? defaultStatusFeed(c).taskStatus);
  const label = task.project ? `${taskCode(task.project.name, task.number)} · ${task.title}` : task.title;
  return { kind: "task", id: taskId, label, channels };
}

async function ticketTarget(ticketId: string): Promise<Target | null> {
  const enabled = await prisma.teamChatSetting.count({ where: { channel: GENERAL_CHANNEL, ticketStatus: true } });
  if (!enabled) return null;
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: { title: true, prefix: true, number: true, isDraft: true },
  });
  if (!ticket || ticket.isDraft) return null;
  const label = `${ticketCode(ticket.prefix, ticket.number)} · ${ticket.title}`;
  return { kind: "ticket", id: ticketId, label, channels: [GENERAL_CHANNEL] };
}

/** Nunca lanza: un fallo aquí no puede tumbar el cambio de estado. */
export async function postStatusToChat(input: {
  kind: "task" | "ticket";
  entityId: string;
  actorId: string | null | undefined;
  from: unknown;
  to: unknown;
}): Promise<void> {
  try {
    const { actorId, from, to } = input;
    if (!actorId || typeof to !== "string" || from === to) return;
    const target = await (input.kind === "task" ? taskTarget(input.entityId) : ticketTarget(input.entityId));
    if (!target?.channels.length) return;

    const previous = typeof from === "string" ? ` de **${statusLabel(from)}**` : "";
    const body = `cambió ${refToken(target)}${previous} a **${statusLabel(to)}**`;

    for (const channel of target.channels) {
      const row = await prisma.teamMessage.create({
        data: { projectId: channel === GENERAL_CHANNEL ? null : channel, authorId: actorId, body, isSystem: true },
        select: messageSelect,
      });
      publishChat({ type: "message", message: toChatMessage(row) });
    }
  } catch (err) {
    console.error("[chat] no se pudo anunciar un cambio de estado", err);
  }
}
