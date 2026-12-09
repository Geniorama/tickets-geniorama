import { redirect } from "next/navigation";
import { getRequiredSession } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { canAccessChannel, findChatActor } from "@/lib/chat/access";
import { listChannels } from "@/lib/chat/queries";
import { GENERAL_CHANNEL, isDirectChannel, isProjectChannel, isStoredChannel } from "@/lib/chat/types";
import { isStaff } from "@/lib/roles";
import { ChatView } from "@/components/chat/chat-view";
import { PushToggle } from "@/components/settings/push-toggle";
import { VAPID_PUBLIC_KEY } from "@/lib/push/config";

export const metadata = { title: "Chat" };

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ c?: string; t?: string }> }) {
  const session = await getRequiredSession();
  const actor = await findChatActor(session.user.id);
  if (!actor) redirect("/dashboard");

  const staff = isStaff(actor.role);
  const { c: requested, t: threadId } = await searchParams;
  // Un cliente no tiene General: entra al primero de sus canales, si tiene alguno
  const channel = requested || (staff ? GENERAL_CHANNEL : (await listChannels(actor))[0]?.channel);
  if (!channel) redirect("/dashboard");
  if (!(await canAccessChannel(actor, channel))) redirect(requested ? "/chat" : "/dashboard");

  const query = { where: { id: channel }, select: { name: true } };
  const stored = isStoredChannel(channel)
    ? await prisma.teamChannel.findUnique({ where: { id: channel }, select: { name: true, projectId: true, project: { select: { name: true } } } })
    : null;
  const project = isProjectChannel(channel) ? await prisma.project.findUnique(query) : null;
  // Para los mensajes directos: con quién se puede abrir uno
  const teammates = staff
    ? await prisma.user.findMany({
        where: { isActive: true, role: { in: ["ADMINISTRADOR", "COLABORADOR"] }, id: { not: actor.id } },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      })
    : [];
  // Un directo se llama como la otra persona, aunque ya no esté activa
  const partner = isDirectChannel(channel)
    ? await prisma.teamChannelMember.findFirst({
        where: { channelId: channel, userId: { not: actor.id } },
        select: { user: { select: { name: true } } },
      })
    : null;

  return (
    // En el móvil el chat ocupa todo el ancho: se anula el padding de <main>
    <div className="-m-4 flex h-[calc(100%+2rem)] min-h-0 flex-col md:m-0 md:h-full md:gap-3">
      {/* Solo aparece si hay algo que hacer: activarlas o, en iPhone, instalar la app */}
      <div className="px-3 pt-3 empty:hidden md:p-0">
        <PushToggle publicKey={VAPID_PUBLIC_KEY} compact />
      </div>
      <div className="min-h-0 flex-1">
    <ChatView
      channel={channel}
      channelName={partner?.user.name ?? stored?.project?.name ?? stored?.name ?? project?.name ?? "General"}
      clientProjectId={stored?.projectId ?? null}
      isAdmin={actor.role === "ADMINISTRADOR"}
      isClient={!staff}
      teammates={teammates}
      threadId={threadId ?? null}
    />
      </div>
    </div>
  );
}
