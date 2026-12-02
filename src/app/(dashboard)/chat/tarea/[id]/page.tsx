import { notFound, redirect } from "next/navigation";
import { getRequiredSession } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";

/**
 * El enlace de una tarea citada en el chat: lleva a donde viva hoy. El acceso
 * lo decide la página de destino.
 */
export default async function ChatTaskLink({ params }: { params: Promise<{ id: string }> }) {
  await getRequiredSession();
  const { id } = await params;
  const task = await prisma.task.findUnique({ where: { id }, select: { projectId: true } });
  if (!task) notFound();
  redirect(task.projectId ? `/proyectos/${task.projectId}/tareas/${id}` : `/tareas/${id}`);
}
