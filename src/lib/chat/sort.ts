import type { ChannelKind, ChatChannel } from "./types";

const ORDER: Record<ChannelKind, number> = { general: 0, custom: 1, client: 2, project: 3 };

/** El General arriba, luego los canales propios, los de clientes y los proyectos; cada grupo, por actividad reciente. */
export function sortChannels(list: ChatChannel[]) {
  return [...list].sort(
    (a, b) =>
      ORDER[a.kind] - ORDER[b.kind] ||
      (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "") ||
      a.name.localeCompare(b.name, "es"),
  );
}
