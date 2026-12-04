import { NextResponse, type NextRequest } from "next/server";
import { canAccessChannel, currentChatActor, eligibleClients } from "@/lib/chat/access";
import { isCustomChannel } from "@/lib/chat/types";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Lo que necesita el formulario de un canal: el equipo y, si existe, sus miembros. */
export async function GET(req: NextRequest) {
  const actor = await currentChatActor();
  if (actor?.role !== "ADMINISTRADOR") return NextResponse.json({ error: "Sin acceso" }, { status: 403 });

  // Para el canal con el cliente de un proyecto: a quiénes se puede añadir
  const projectId = req.nextUrl.searchParams.get("project");
  if (projectId) {
    if (!(await canAccessChannel(actor, projectId))) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
    const [clients, found] = await Promise.all([
      eligibleClients(projectId),
      prisma.teamChannel.findUnique({ where: { projectId }, select: { name: true, members: { select: { userId: true } } } }),
    ]);
    return NextResponse.json({
      staff: clients.map((c) => ({ ...c, role: "CLIENTE" })),
      name: found?.name ?? "",
      memberIds: found?.members.map((m) => m.userId) ?? [],
    });
  }

  const id = req.nextUrl.searchParams.get("channel");
  // Quién está en un directo no se consulta por aquí
  if (id && !isCustomChannel(id)) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  const [staff, channel] = await Promise.all([
    prisma.user.findMany({
      where: { isActive: true, role: { in: ["ADMINISTRADOR", "COLABORADOR"] } },
      select: { id: true, name: true, role: true },
      orderBy: { name: "asc" },
    }),
    id ? prisma.teamChannel.findUnique({ where: { id }, select: { name: true, members: { select: { userId: true } } } }) : null,
  ]);
  if (id && !channel) return NextResponse.json({ error: "Ese canal ya no existe." }, { status: 404 });

  return NextResponse.json({ staff, name: channel?.name ?? "", memberIds: channel?.members.map((m) => m.userId) ?? [] });
}
