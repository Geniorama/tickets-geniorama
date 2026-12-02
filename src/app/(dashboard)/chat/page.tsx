import { redirect } from "next/navigation";
import { getRequiredSession } from "@/lib/auth-helpers";
import { prisma } from "@/lib/prisma";
import { canAccessChannel, findChatActor } from "@/lib/chat/access";
import { listChannels } from "@/lib/chat/queries";
import { GENERAL_CHANNEL, isProjectChannel, isStoredChannel } from "@/lib/chat/types";
import { isStaff } from "@/lib/roles";
import { ChatView } from "@/components/chat/chat-view";

export const metadata = { title: "Chat" };

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const session = await getRequiredSession();
  const actor = await findChatActor(session.user.id);
  if (!actor) redirect("/dashboard");

  const staff = isStaff(actor.role);
  const requested = (await searchParams).c;
  // Un cliente no tiene General: entra al primero de sus canales, si tiene alguno
  const channel = requested || (staff ? GENERAL_CHANNEL : (await listChannels(actor))[0]?.channel);
  if (!channel) redirect("/dashboard");
  if (!(await canAccessChannel(actor, channel))) redirect(requested ? "/chat" : "/dashboard");

  const query = { where: { id: channel }, select: { name: true } };
  const stored = isStoredChannel(channel)
    ? await prisma.teamChannel.findUnique({ where: { id: channel }, select: { name: true, projectId: true, project: { select: { name: true } } } })
    : null;
  const project = isProjectChannel(channel) ? await prisma.project.findUnique(query) : null;

  return (
    <ChatView
      channel={channel}
      channelName={stored?.project?.name ?? stored?.name ?? project?.name ?? "General"}
      clientProjectId={stored?.projectId ?? null}
      isAdmin={actor.role === "ADMINISTRADOR"}
      isClient={!staff}
    />
  );
}
