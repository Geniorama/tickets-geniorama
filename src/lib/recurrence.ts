import type { RecurrenceFrequency } from "@/generated/prisma";

export type RecurrencePattern = {
  frequency: RecurrenceFrequency;
  interval: number;
  daysOfWeek?: string | null;
  dayOfMonth?: number | null;
};

export function parseDaysOfWeek(daysOfWeek: string | null | undefined): number[] {
  if (!daysOfWeek) return [];
  return daysOfWeek
    .split(",")
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => !isNaN(n) && n >= 0 && n <= 6)
    .sort((a, b) => a - b);
}

export function serializeDaysOfWeek(days: number[]): string {
  return [...new Set(days)].sort((a, b) => a - b).join(",");
}

/** Suma días en UTC, conservando la hora. */
function sumarDias(fecha: Date, dias: number): Date {
  const d = new Date(fecha);
  d.setUTCDate(d.getUTCDate() + dias);
  return d;
}

/**
 * La ocurrencia que sigue a `from`.
 *
 * Todo en UTC, a propósito: las fechas programadas se guardan como medianoche
 * UTC del día tecleado. Leerlas en la zona del proceso hacía que, con el
 * servidor en Bogotá, un miércoles se viera como martes: la ocurrencia se
 * corría un día y salían dos seguidas.
 */
export function computeNextRunAt(from: Date, pattern: RecurrencePattern): Date {
  const interval = Math.max(1, pattern.interval);

  if (pattern.frequency === "DIARIA") {
    return sumarDias(from, interval);
  }

  if (pattern.frequency === "SEMANAL") {
    const days = parseDaysOfWeek(pattern.daysOfWeek);
    if (days.length === 0) {
      return sumarDias(from, 7 * interval);
    }

    const currentDay = from.getUTCDay();
    const remainingInWeek = days.filter((d) => d > currentDay);
    if (remainingInWeek.length > 0) {
      return sumarDias(from, remainingInWeek[0] - currentDay);
    }
    return sumarDias(from, 7 * interval - currentDay + days[0]);
  }

  if (pattern.frequency === "MENSUAL") {
    const targetDay = pattern.dayOfMonth ?? from.getUTCDate();
    // Primero el mes, con día 1 para que un 31 no salte al mes siguiente; luego
    // el día, recortado al último que exista.
    const candidate = new Date(from);
    candidate.setUTCDate(1);
    candidate.setUTCMonth(candidate.getUTCMonth() + interval);
    const ultimo = new Date(
      Date.UTC(candidate.getUTCFullYear(), candidate.getUTCMonth() + 1, 0),
    ).getUTCDate();
    candidate.setUTCDate(targetDay === -1 ? ultimo : Math.min(Math.max(targetDay, 1), ultimo));
    return candidate;
  }

  return sumarDias(from, 1);
}

export function describeRecurrence(pattern: RecurrencePattern): string {
  const interval = Math.max(1, pattern.interval);

  if (pattern.frequency === "DIARIA") {
    return interval === 1 ? "Todos los días" : `Cada ${interval} días`;
  }

  if (pattern.frequency === "SEMANAL") {
    const days = parseDaysOfWeek(pattern.daysOfWeek);
    const dayNames = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
    const cadence = interval === 1 ? "Cada semana" : `Cada ${interval} semanas`;
    if (days.length === 0) return cadence;
    const dayList = days.map((d) => dayNames[d]).join(", ");
    return `${cadence} (${dayList})`;
  }

  if (pattern.frequency === "MENSUAL") {
    const day = pattern.dayOfMonth;
    const cadence = interval === 1 ? "Cada mes" : `Cada ${interval} meses`;
    if (!day) return cadence;
    if (day === -1) return `${cadence} (último día)`;
    return `${cadence} (día ${day})`;
  }

  return "";
}
