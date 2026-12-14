import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/auth";
import { markSubjectRead } from "@/lib/notification-read";
import { subjectKey } from "@/lib/notification-groups";

export const maxDuration = 10;

const bodySchema = z.object({ path: z.string().startsWith("/").max(500) });

/**
 * Marca leídas las notificaciones de la página que se está viendo y devuelve el
 * contador. Es una ruta y no un Server Action por lo mismo que `unread-count`.
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }

  const count = await markSubjectRead(session.user.id, subjectKey(parsed.data.path)!);
  return NextResponse.json({ count }, { headers: { "Cache-Control": "no-store" } });
}
