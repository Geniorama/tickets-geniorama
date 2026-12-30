/**
 * Informa de los periodos con más de un ticket de la misma recurrencia y, solo
 * si alguien lo decidió antes ticket por ticket, anula los que sobran.
 *
 * No elige: para cada grupo enseña los tickets y ya. Quien revisa escribe en un
 * JSON cuál se anula y cuál se conserva, y el script solo comprueba que la
 * decisión sigue teniendo sentido. No borra, no fusiona y no mueve comentarios
 * ni horas: anular se deshace cambiando el estado. No avisa a nadie.
 *
 * No lee .env: la conexión se pasa a propósito en DATABASE_URL.
 *
 * Uso:
 *   DATABASE_URL=… npx tsx scripts/duplicados-recurrentes.ts             # informe
 *   … scripts/duplicados-recurrentes.ts --conteos                        # sin títulos ni códigos
 *   … scripts/duplicados-recurrentes.ts --decisiones=d.json              # simula
 *   … scripts/duplicados-recurrentes.ts --decisiones=d.json --aplicar    # escribe
 *
 * d.json: [{ "anular": "<id>", "conservar": "<id>" }]
 */

import { readFileSync } from "node:fs";
import { z } from "zod";
import { createPrismaClient } from "@/lib/prisma";
import { periodoDelInstante } from "@/lib/recurrence-period";
import { ticketCode } from "@/lib/ticket-code";

const args = process.argv.slice(2);
const APLICAR = args.includes("--aplicar");
const SOLO_CONTEOS = args.includes("--conteos");
const archivo = args.find((a) => a.startsWith("--decisiones="))?.slice("--decisiones=".length);

const desconocido = args.find(
  (a) => a !== "--aplicar" && a !== "--conteos" && !a.startsWith("--decisiones="),
);
if (desconocido) throw new Error(`Opción desconocida: ${desconocido}`);
if (!process.env.DATABASE_URL) throw new Error("Falta DATABASE_URL");
if (APLICAR && !archivo) throw new Error("--aplicar necesita --decisiones=<archivo>");

const decisiones = archivo
  ? z
      .array(z.object({ anular: z.string().min(1), conservar: z.string().min(1) }))
      .parse(JSON.parse(readFileSync(archivo, "utf8")))
  : [];

const CERRADOS = ["CERRADO", "ANULADO"];
const prisma = createPrismaClient(2);

async function buscarGrupos() {
  const tickets = await prisma.ticket.findMany({
    where: { recurringTemplateId: { not: null } },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      title: true,
      prefix: true,
      number: true,
      status: true,
      createdAt: true,
      recurrencePeriod: true,
      recurrenceOrigin: true,
      recurringTemplateId: true,
      recurringTemplate: { select: { title: true, frequency: true } },
    },
  });

  const grupos = new Map<string, typeof tickets>();
  for (const t of tickets) {
    // Los extras de «Generar ahora» se abrieron a propósito: no son duplicados.
    if (!t.recurringTemplate || (t.recurrenceOrigin === "MANUAL" && !t.recurrencePeriod)) continue;
    const clave =
      t.recurrencePeriod ?? periodoDelInstante(t.recurringTemplate.frequency, t.createdAt).clave;
    const id = `${t.recurringTemplateId} ${clave}`;
    grupos.set(id, [...(grupos.get(id) ?? []), t]);
  }
  return [...grupos].filter(([, g]) => g.length > 1);
}

async function main() {
  const grupos = await buscarGrupos();
  const sobrantes = grupos.reduce((n, [, g]) => n + g.length - 1, 0);
  const conVariosAbiertos = grupos.filter(
    ([, g]) => g.filter((t) => !CERRADOS.includes(t.status)).length > 1,
  ).length;

  console.log(`Periodos con más de un ticket: ${grupos.length}`);
  console.log(`Tickets de más: ${sobrantes}`);
  console.log(`Periodos con varios todavía abiertos: ${conVariosAbiertos}`);
  console.log("Los anteriores a la v1.178.0 pueden incluir extras de «Generar ahora».");

  if (!SOLO_CONTEOS) {
    for (const [id, g] of grupos) {
      console.log(`\n${id.split(" ")[1]} · ${g[0].recurringTemplate?.title}`);
      for (const t of g) {
        const [comentarios, tiempos] = await Promise.all([
          prisma.comment.count({ where: { entityType: "TICKET", entityId: t.id } }),
          prisma.timeEntry.count({ where: { entityType: "TICKET", entityId: t.id } }),
        ]);
        console.log(
          `  ${ticketCode(t.prefix, t.number)}  ${t.id}  ${t.status}  ${t.createdAt.toISOString()}` +
            `  comentarios=${comentarios} tiempos=${tiempos}`,
        );
      }
    }
  }

  if (!archivo) return;

  console.log(`\nDecisiones (${APLICAR ? "APLICAR" : "simulación"}):`);
  const anulados = new Set(decisiones.map((d) => d.anular));
  for (const { anular, conservar } of decisiones) {
    const grupo = grupos.find(([, g]) => g.some((t) => t.id === anular))?.[1];
    const sobra = grupo?.find((t) => t.id === anular);
    const queda = grupo?.find((t) => t.id === conservar);

    if (!sobra || !queda || anular === conservar) {
      console.log(`  ✗ ${anular}: no comparte periodo con ${conservar}. Se omite.`);
      continue;
    }
    if (anulados.has(conservar)) {
      console.log(`  ✗ ${anular}: el que se conserva (${conservar}) también está por anular. Se omite.`);
      continue;
    }
    if (CERRADOS.includes(sobra.status)) {
      console.log(`  – ${anular}: ya está ${sobra.status}. Se omite.`);
      continue;
    }

    const codigo = ticketCode(queda.prefix, queda.number);
    if (APLICAR) {
      const hecho = await prisma.$transaction(async (tx) => {
        // Solo si sigue en el estado que se acaba de leer.
        const { count } = await tx.ticket.updateMany({
          where: { id: anular, status: sobra.status },
          data: { status: "ANULADO", statusReason: `Duplicado de ${codigo} (misma recurrencia y periodo)` },
        });
        if (count === 0) return false;
        await tx.activityLog.create({
          data: {
            entityType: "TICKET",
            entityId: anular,
            entityLabel: sobra.title.slice(0, 300),
            action: "ticket.status_changed",
            changes: { status: { from: sobra.status, to: "ANULADO" } },
            meta: { note: `Duplicado de ${codigo}: misma recurrencia y periodo` },
          },
        });
        return true;
      });
      if (!hecho) {
        console.log(`  ✗ ${anular}: cambió de estado mientras tanto. Se omite.`);
        continue;
      }
    }
    console.log(`  ✓ ${ticketCode(sobra.prefix, sobra.number)} ${APLICAR ? "anulado" : "se anularía"}; se conserva ${codigo}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
