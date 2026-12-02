/**
 * Referencias a tickets, tareas y proyectos dentro de un texto:
 * `#[Título](ticket:id)`. Sin Prisma: lo usan componentes cliente.
 */

export type RefKind = "ticket" | "task" | "project";

export type RefSuggestion = {
  kind: RefKind;
  id: string;
  /** Lo que queda escrito en el mensaje: código y título. */
  label: string;
  /** Contexto que solo se ve en el desplegable. */
  detail: string;
};

export const REF_KIND_LABEL: Record<RefKind, string> = { ticket: "Ticket", task: "Tarea", project: "Proyecto" };

export const REF_PATTERN = /#\[([^\]]+)\]\((ticket|task|project):([\w-]+)\)/g;

export function refToken({ kind, id, label }: Pick<RefSuggestion, "kind" | "id" | "label">): string {
  // Los corchetes del título romperían la sintaxis
  const safe = label.replace(/\[/g, "(").replace(/\]/g, ")").replace(/\s+/g, " ");
  return `#[${safe}](${kind}:${id})`;
}

export function refHref(kind: RefKind, id: string): string {
  if (kind === "ticket") return `/tickets/${id}`;
  if (kind === "project") return `/proyectos/${id}`;
  // La ruta de una tarea depende de su proyecto, que puede cambiar
  return `/chat/tarea/${id}`;
}
