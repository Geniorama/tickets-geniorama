import type { ChannelKind, ChatChannel } from "./types";

const ORDER: Record<ChannelKind, number> = { general: 0, direct: 1, custom: 2, client: 3, project: 4 };

/** El General arriba, luego los mensajes directos, los canales propios, los de clientes y los proyectos; cada grupo, por actividad reciente. */
export function sortChannels(list: ChatChannel[]) {
  return [...list].sort(
    (a, b) =>
      ORDER[a.kind] - ORDER[b.kind] ||
      (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "") ||
      a.name.localeCompare(b.name, "es"),
  );
}
