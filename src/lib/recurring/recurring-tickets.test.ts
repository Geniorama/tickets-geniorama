/**
 * AG·P-12: una instancia por periodo en los tickets recurrentes.
 * Las pruebas de integración usan una base PostgreSQL desechable indicada en
 * RECURRING_TEST_DATABASE_URL, con las migraciones aplicadas.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { periodoDe, periodoDelInstante } from "@/lib/recurrence-period";
import { computeNextRunAt } from "@/lib/recurrence";

const d = (s: string) => new Date(s.length === 10 ? s + "T00:00:00Z" : s);

describe("periodos de recurrencia", () => {
  it("la semana va de lunes a domingo", () => {
    assert.equal(periodoDe("SEMANAL", d("2026-11-16")).clave, "SEMANAL:2026-11-16");
    assert.equal(periodoDe("SEMANAL", d("2026-11-22")).clave, "SEMANAL:2026-11-16");
    assert.equal(periodoDe("SEMANAL", d("2026-11-23")).clave, "SEMANAL:2026-11-23");
    assert.equal(periodoDe("MENSUAL", d("2026-12-31")).clave, "MENSUAL:2026-12-01");
    assert.equal(periodoDe("DIARIA", d("2026-12-31")).clave, "DIARIA:2026-12-31");
  });

  it("un ticket creado se ubica según la hora de Bogotá", () => {
    // Domingo 22 de noviembre, 23:30 en Bogotá.
    assert.equal(periodoDelInstante("SEMANAL", d("2026-11-23T04:30:00Z")).clave, "SEMANAL:2026-11-16");
    assert.equal(periodoDelInstante("SEMANAL", d("2026-11-23T05:00:00Z")).clave, "SEMANAL:2026-11-23");
  });

  it("calcula las siguientes fechas en el calendario guardado", () => {
    const p = { frequency: "SEMANAL" as const, interval: 1, daysOfWeek: "2,3" };
    assert.equal(computeNextRunAt(d("2026-11-17"), p).toISOString(), d("2026-11-18").toISOString());
    assert.equal(computeNextRunAt(d("2026-11-18"), p).toISOString(), d("2026-11-24").toISOString());
    assert.equal(
      computeNextRunAt(d("2027-01-31"), { frequency: "MENSUAL", interval: 1, dayOfMonth: 31 }).toISOString(),
      d("2027-02-28").toISOString(),
    );
  });
});

const db = process.env.RECURRING_TEST_DATABASE_URL;

describe("generación de tickets recurrentes en PostgreSQL", { skip: db ? false : "falta RECURRING_TEST_DATABASE_URL" }, () => {
  let prisma: typeof import("@/lib/prisma").prisma;
  let generar: typeof import("@/lib/recurring-tickets").generarTicketRecurrente;
  let userId: string;
  let otherId: string;
  const templates: string[] = [];
  const auto = { tipo: "AUTOMATICA" as const };

  before(async () => {
    const url = new URL(db!);
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      throw new Error("Estas pruebas solo se ejecutan contra una base local desechable.");
    }
    process.env.DATABASE_URL = db;
    ({ prisma } = await import("@/lib/prisma"));
    ({ generarTicketRecurrente: generar } = await import("@/lib/recurring-tickets"));
    const suffix = Math.random().toString(36).slice(2);
    const u = await prisma.user.create({
      data: { name: "Autor", email: `autor-${suffix}@example.com`, passwordHash: "x", role: "ADMINISTRADOR" },
    });
    const o = await prisma.user.create({
      data: { name: "Persona", email: `persona-${suffix}@example.com`, passwordHash: "x", role: "ADMINISTRADOR" },
    });
    userId = u.id;
    otherId = o.id;
  });

  after(async () => {
    if (!prisma) return;
    const tickets = await prisma.ticket.findMany({
      where: { createdById: { in: [userId, otherId] } },
      select: { id: true },
    });
    const ids = tickets.map((t) => t.id);
    await prisma.activityLog.deleteMany({ where: { entityType: "TICKET", entityId: { in: ids } } });
    await prisma.ticket.deleteMany({ where: { id: { in: ids } } });
    await prisma.recurringTicketTemplate.deleteMany({ where: { id: { in: templates } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId].filter(Boolean) } } });
    await prisma.$disconnect();
  });

  async function plantilla(start = "2026-11-17", daysOfWeek = "2,3") {
    const t = await prisma.recurringTicketTemplate.create({
      data: {
        title: "Seguimiento semanal",
        description: "Prueba",
        checklist: [],
        createdById: userId,
        frequency: "SEMANAL",
        interval: 1,
        daysOfWeek,
        startDate: d(start),
        nextRunAt: d(start),
      },
    });
    templates.push(t.id);
    return t;
  }

  const leer = (id: string) => prisma.recurringTicketTemplate.findUniqueOrThrow({ where: { id } });
  const tickets = (id: string) =>
    prisma.ticket.findMany({ where: { recurringTemplateId: id }, orderBy: { createdAt: "asc" } });
  async function barrido(id: string, fecha: string) {
    return generar(await leer(id), auto, { ahora: d(fecha.length === 10 ? fecha + "T11:00:00Z" : fecha) });
  }

  it("martes y miércoles: una instancia por semana durante dos periodos", async () => {
    const t = await plantilla();
    const primero = await barrido(t.id, "2026-11-17");
    assert.ok(primero);
    assert.equal(await barrido(t.id, "2026-11-18"), null);
    assert.equal((await tickets(t.id)).length, 1);
    assert.equal((await leer(t.id)).nextRunAt.toISOString(), d("2026-11-24").toISOString());

    // El anterior sigue abierto: el nuevo periodo crea el suyo.
    const segundo = await barrido(t.id, "2026-11-24");
    assert.ok(segundo);
    await prisma.ticket.update({ where: { id: segundo.id }, data: { status: "CERRADO" } });
    assert.equal(await barrido(t.id, "2026-11-25"), null);
    assert.deepEqual(
      (await tickets(t.id)).map((x) => x.recurrencePeriod),
      ["SEMANAL:2026-11-16", "SEMANAL:2026-11-23"],
    );
  });

  it("reprogramar no vuelve a crear una instancia cerrada o anulada del mismo periodo", async () => {
    for (const status of ["CERRADO", "ANULADO"] as const) {
      const t = await plantilla();
      const first = await barrido(t.id, "2026-11-17");
      assert.ok(first);
      await prisma.ticket.update({ where: { id: first.id }, data: { status } });
      await prisma.recurringTicketTemplate.update({ where: { id: t.id }, data: { nextRunAt: d("2026-11-17") } });
      assert.equal(await barrido(t.id, "2026-11-18"), null);
      assert.equal((await tickets(t.id)).length, 1);
      assert.ok((await leer(t.id)).nextRunAt > d("2026-11-18T11:00:00Z"));
    }
  });

  it("ejecuciones simultáneas crean exactamente una instancia", async () => {
    const t = await plantilla();
    const ahora = d("2026-11-17T11:00:00Z");
    const results = await Promise.all(Array.from({ length: 8 }, () => generar(t, auto, { ahora })));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal((await tickets(t.id)).length, 1);
  });

  it("plantillas distintas en paralelo no chocan en la numeración", async () => {
    const ts = await Promise.all([plantilla(), plantilla(), plantilla(), plantilla()]);
    const results = await Promise.all(ts.map((t) => generar(t, auto, { ahora: d("2026-11-17T11:00:00Z") })));
    assert.equal(results.filter(Boolean).length, 4);
  });

  it("la base rechaza dos tickets de la misma plantilla y periodo", async () => {
    const t = await plantilla();
    const first = await barrido(t.id, "2026-11-17");
    assert.ok(first);
    await assert.rejects(
      prisma.ticket.create({
        data: {
          title: "Duplicado",
          description: "Duplicado",
          createdById: userId,
          recurringTemplateId: t.id,
          recurrencePeriod: "SEMANAL:2026-11-16",
          recurrenceOrigin: "AUTOMATICA",
          prefix: "DUP",
          number: 0,
        },
      }),
      (e: unknown) => (e as { code?: string }).code === "P2002",
    );
  });

  it("respeta los duplicados históricos sin modificarlos", async () => {
    const t = await plantilla();
    for (const day of ["2026-11-16", "2026-11-17"]) {
      await prisma.ticket.create({
        data: {
          title: "Anterior",
          description: "Anterior",
          status: "CERRADO",
          createdById: userId,
          recurringTemplateId: t.id,
          createdAt: d(day + "T15:00:00Z"),
          number: 0,
        },
      });
    }
    assert.equal(await barrido(t.id, "2026-11-17"), null);
    const old = await tickets(t.id);
    assert.equal(old.length, 2);
    assert.ok(old.every((x) => x.status === "CERRADO" && x.recurrencePeriod === null));
    assert.ok(await barrido(t.id, "2026-11-24"));
    assert.equal((await tickets(t.id)).length, 3);
  });

  it("un barrido tardío del domingo no ocupa la semana siguiente", async () => {
    const t = await plantilla("2026-11-22", "0,6");
    const late = await barrido(t.id, "2026-11-23T03:00:00Z"); // domingo en Bogotá
    assert.ok(late);
    const t2 = await plantilla("2026-11-22", "6");
    assert.ok(await barrido(t2.id, "2026-11-23T11:00:00Z")); // lunes
    assert.equal((await tickets(t2.id))[0].recurrencePeriod, "SEMANAL:2026-11-16");
    assert.ok(await barrido(t2.id, "2026-11-28"));
  });

  it("el historial distingue la recurrencia automática de «Generar ahora»", async () => {
    const t = await plantilla();
    const a = await barrido(t.id, "2026-11-17");
    assert.ok(a);
    const m = await generar(await leer(t.id), { tipo: "MANUAL", actor: { id: otherId, name: "Persona" } }, {
      ahora: d("2026-11-17T12:00:00Z"),
    });
    assert.ok(m);
    const logs = await prisma.activityLog.findMany({ where: { entityType: "TICKET", entityId: { in: [a.id, m.id] } } });
    const la = logs.find((l) => l.entityId === a.id);
    const lm = logs.find((l) => l.entityId === m.id);
    assert.equal(logs.length, 2);
    assert.equal(la?.action, "ticket.recurrence_auto_generated");
    assert.equal(la?.actorId, null);
    assert.equal(lm?.action, "ticket.recurrence_manual_generated");
    assert.equal(lm?.actorId, otherId);
    const rows = await tickets(t.id);
    assert.equal(rows.find((x) => x.id === m.id)?.recurrencePeriod, null);
  });
});
