import { NextResponse, type NextRequest } from "next/server";
import { canAccessChannel, canConfigureChannel, channelPeople, currentChatActor, visibleSince } from "@/lib/chat/access";
import { getStatusFeed, listMessages } from "@/lib/chat/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const channel = req.nextUrl.searchParams.get("channel") ?? "";
  const before = req.nextUrl.searchParams.get("before") ?? undefined;

  const actor = await currentChatActor();
  if (!actor || !channel || !(await canAccessChannel(actor, channel))) {
    return NextResponse.json({ error: "No tienes acceso a este chat." }, { status: 403 });
  }

  // La gente del canal (para las menciones) y sus ajustes solo hacen falta en la
  // primera página. Los ajustes, únicamente para quien puede cambiarlos.
  const [page, people, statusFeed] = await Promise.all([
    visibleSince(actor, channel).then((since) => listMessages(channel, before, since)),
    before ? undefined : channelPeople(channel),
    before ? undefined : canConfigureChannel(actor, channel).then((ok) => (ok ? getStatusFeed(channel) : null)),
  ]);
  return NextResponse.json({ ...page, people, statusFeed });
}
