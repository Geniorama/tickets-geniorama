import { NextResponse, type NextRequest } from "next/server";
import { canAccessChannel, canConfigureChannel, channelPeople, currentChatActor, visibleSince } from "@/lib/chat/access";
import { getStatusFeed, listMessages } from "@/lib/chat/queries";
import { NO_ACCESS, postChatMessage } from "@/lib/chat/send";
import { CHAT_UPLOAD_HEADER } from "@/lib/chat/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const channel = req.nextUrl.searchParams.get("channel") ?? "";
  const before = req.nextUrl.searchParams.get("before") ?? undefined;

  const actor = await currentChatActor();
  if (!actor || !channel || !(await canAccessChannel(actor, channel))) {
    return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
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

/**
 * Un mensaje con archivos. No es un Server Action porque Next los ejecuta de uno
 * en uno: una subida larga dejaría en cola lo que se escriba mientras tanto.
 */
export async function POST(req: NextRequest) {
  if (!req.headers.has(CHAT_UPLOAD_HEADER)) {
    return NextResponse.json({ error: NO_ACCESS }, { status: 403 });
  }
  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "No llegaron los archivos completos. Intenta de nuevo." }, { status: 400 });

  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  const result = await postChatMessage(String(form.get("channel") ?? ""), String(form.get("body") ?? ""), files);
  return NextResponse.json(result, { status: result.error === undefined ? 200 : 400 });
}
