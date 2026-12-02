import { NextResponse, type NextRequest } from "next/server";
import { canAccessChannel, currentChatActor } from "@/lib/chat/access";
import { searchChatRefs } from "@/lib/chat/refs";
import { GENERAL_CHANNEL } from "@/lib/chat/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const actor = await currentChatActor();
  if (!actor) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  const params = req.nextUrl.searchParams;
  const q = (params.get("q") ?? "").slice(0, 60);
  const channel = params.get("channel") ?? GENERAL_CHANNEL;
  if (!(await canAccessChannel(actor, channel))) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  return NextResponse.json({ results: await searchChatRefs(actor, q, channel) });
}
