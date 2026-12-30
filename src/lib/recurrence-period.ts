/**
 * A qué periodo pertenece una instancia de una recurrencia.
 *
 * Un periodo es un día, una semana (lunes a domingo) o un mes, según la
 * frecuencia. Su clave es lo que la base guarda como única por plantilla
 * (`tickets.recurrence_period`), así que tiene que salir igual la calcule quien
 * la calcule: se lee siempre en UTC, que es como se guarda el día tecleado en
 * el formulario, y nunca en la zona horaria del proceso.
 */

import { fromZonedTime } from "date-fns-tz";
import type { RecurrenceFrequency } from "@/generated/prisma";
import { computeNextRunAt, type RecurrencePattern } from "@/lib/recurrence";

/** El calendario del equipo: decide en qué día cayó un ticket ya creado. */
const TZ = "America/Bogota";
const DIA = 86400000;

export type Periodo = {
  /** `SEMANAL:2026-11-16`: la frecuencia y el primer día del periodo. */
  clave: string;
  /** Los instantes que abarca en hora de Bogotá, con `fin` excluido. */
  inicio: Date;
  fin: Date;
};

const dia = (d: Date) => d.toISOString().slice(0, 10);

/** El periodo de un día del calendario, que llega como medianoche UTC. */
export function periodoDe(frequency: RecurrenceFrequency, fecha: Date): Periodo {
  const y = fecha.getUTCFullYear();
  const m = fecha.getUTCMonth();
  const d = fecha.getUTCDate();

  let desde: Date;
  let hasta: Date;
  if (frequency === "MENSUAL") {
    desde = new Date(Date.UTC(y, m, 1));
    hasta = new Date(Date.UTC(y, m + 1, 1));
  } else if (frequency === "SEMANAL") {
    const desdeLunes = (fecha.getUTCDay() + 6) % 7;
    desde = new Date(Date.UTC(y, m, d - desdeLunes));
    hasta = new Date(desde.getTime() + 7 * DIA);
  } else {
    desde = new Date(Date.UTC(y, m, d));
    hasta = new Date(desde.getTime() + DIA);
  }

  return {
    clave: `${frequency}:${dia(desde)}`,
    inicio: fromZonedTime(`${dia(desde)}T00:00:00`, TZ),
    fin: fromZonedTime(`${dia(hasta)}T00:00:00`, TZ),
  };
}

/** El periodo en el que cayó un instante cualquiera, visto desde Bogotá. */
export function periodoDelInstante(frequency: RecurrenceFrequency, instante: Date): Periodo {
  const enBogota = instante.toLocaleDateString("en-CA", { timeZone: TZ });
  return periodoDe(frequency, new Date(`${enBogota}T00:00:00Z`));
}

/**
 * Qué ocurrencia toca atender y cuál es la siguiente.
 *
 * Se encadena desde `nextRunAt` y no desde ahora: la cadencia la marca el
 * calendario previsto, no el momento en que se ejecutó. Si no, una mensual
 * atendida con dos días de retraso se iría corriendo mes a mes, y un domingo
 * atendido el lunes consumiría la semana que empieza.
 *
 * Con varias vencidas —el barrido no corrió, o editar el patrón devolvió la
 * programación a su fecha de inicio— cuenta la última: las anteriores no se
 * recuperan de golpe. `vencida` es null si todavía no toca ninguna.
 */
export function resolverProgramacion(
  nextRunAt: Date,
  pattern: RecurrencePattern,
  ahora: Date,
): { vencida: Date | null; siguiente: Date } {
  let vencida: Date | null = null;
  let siguiente = nextRunAt;
  while (siguiente.getTime() <= ahora.getTime()) {
    vencida = siguiente;
    siguiente = computeNextRunAt(siguiente, pattern);
  }
  return { vencida, siguiente };
}
