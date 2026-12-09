import { NextResponse, type NextRequest } from "next/server";
import { currentChatActor } from "@/lib/chat/access";

export const dynamic = "force-dynamic";

type GiphyImage = { url?: string; width?: string; height?: string; size?: string };
type GiphyItem = { id: string; title?: string; images?: Record<string, GiphyImage | undefined> };

/** Lo que pesa como máximo un GIF para el chat: los de más caen al siguiente tamaño. */
const MAX_GIF_BYTES = 4 * 1024 * 1024;

/**
 * Busca GIFs para el chat. La búsqueda pasa por aquí para que la clave de la
 * API no salga al navegador y Giphy no vea quién es cada persona. Sin
 * `GIPHY_API_KEY` responde `configured: false` y el chat lo explica.
 */
export async function GET(req: NextRequest) {
  const actor = await currentChatActor();
  if (!actor) return NextResponse.json({ error: "Sin acceso" }, { status: 403 });

  const key = process.env.GIPHY_API_KEY?.trim();
  if (!key) return NextResponse.json({ configured: false, results: [] });

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 50);
  const url = new URL(`https://api.giphy.com/v1/gifs/${q ? "search" : "trending"}`);
  url.searchParams.set("api_key", key);
  url.searchParams.set("limit", "24");
  url.searchParams.set("rating", "pg");
  url.searchParams.set("bundle", "messaging_non_clips");
  if (q) {
    url.searchParams.set("q", q);
    url.searchParams.set("lang", "es");
  }

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), next: { revalidate: 300 } });
    if (!res.ok) return NextResponse.json({ configured: true, error: "Giphy no respondió.", results: [] }, { status: 502 });
    const data = (await res.json()) as { data?: GiphyItem[] };
    const results = (data.data ?? []).flatMap((g) => {
      const preview = g.images?.fixed_width ?? g.images?.fixed_width_small;
      // El que se envía: el mayor que quepa en el límite
      const send = [g.images?.downsized, g.images?.fixed_height, g.images?.fixed_width].find(
        (i) => i?.url && Number(i.size ?? 0) <= MAX_GIF_BYTES,
      );
      if (!preview?.url || !send?.url) return [];
      return [{ id: g.id, title: g.title ?? "GIF", preview: preview.url, url: send.url, width: Number(preview.width) || 200, height: Number(preview.height) || 200 }];
    });
    return NextResponse.json({ configured: true, results });
  } catch {
    return NextResponse.json({ configured: true, error: "No se pudo buscar GIFs.", results: [] }, { status: 502 });
  }
}
