/**
 * Lectura de los errores de restricción única (P2002) de Prisma.
 *
 * Con un driver adapter, Prisma 7 ya no rellena `meta.target`: el detalle
 * viaja en `meta.driverAdapterError`, y con `pg` llega así:
 *
 *   cause: {
 *     kind: "UniqueConstraintViolation",
 *     constraint: { fields: ["prefix", "number"] },
 *     originalCode: "23505",
 *     originalMessage: 'duplicate key value violates unique constraint "…_key"',
 *   }
 *
 * Los campos salen del «Key (a, b)» de Postgres, así que son nombres de
 * columna. Se siguen leyendo las dos formas para no depender del motor.
 */

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function asStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function isUniqueViolation(err: unknown): boolean {
  return asRecord(err)?.code === "P2002";
}

/** Columnas y nombres de índice que Prisma o el driver señalan como repetidos. */
export function uniqueTargets(err: unknown): string[] {
  const meta = asRecord(asRecord(err)?.meta);
  const cause = asRecord(asRecord(meta?.driverAdapterError)?.cause);
  const constraint = asRecord(cause?.constraint);
  // Del mensaje solo interesa el nombre entre comillas; el texto cambia con
  // el idioma del servidor.
  const message = typeof cause?.originalMessage === "string" ? cause.originalMessage : "";
  const named = /["«“]\s*([^"»”]+?)\s*["»”]/.exec(message)?.[1];

  const targets = [
    ...asStrings(meta?.target),
    ...asStrings(constraint?.fields),
    ...asStrings(constraint?.index),
    ...asStrings(named),
  ].map((t) => t.replaceAll('"', "").trim());
  return [...new Set(targets)].filter(Boolean);
}

/**
 * Qué restricción de `tickets` chocó. `external_ref` significa que el ticket
 * ya existe; `number`, que otro alta se llevó el consecutivo y hay que pedir
 * el siguiente; `recurrence_period`, que esa recurrencia ya tiene su instancia
 * del periodo.
 */
export function ticketUniqueClash(
  err: unknown,
): "external_ref" | "number" | "recurrence_period" | null {
  if (!isUniqueViolation(err)) return null;
  const targets = uniqueTargets(err);
  if (targets.some((t) => t.includes("external_ref") || t.includes("externalRef"))) return "external_ref";
  if (targets.some((t) => t.includes("recurrence_period") || t.includes("recurrencePeriod"))) {
    return "recurrence_period";
  }
  if (targets.some((t) => t === "number" || t.includes("prefix_number"))) return "number";
  return null;
}
