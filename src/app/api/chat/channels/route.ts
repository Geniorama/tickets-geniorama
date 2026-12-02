import { NextResponse, type NextRequest } from "next/server";
import { currentChatActor } from "@/lib/chat/access";
import { listChannels } from "@/lib/chat/queries";

// Las lecturas del chat van por rutas y no por Server Actions: Next ejecuta las
// acciones de una en una, y cargar el historial no debe frenar un envío.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const actor = await currentChatActor();
  if (!actor) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });
  const include = req.nextUrl.searchParams.get("include") ?? undefined;
  return NextResponse.json({ channels: await listChannels(actor, include) });
}
