/**
 * GENIA ante «¿Cuánto debo?» (AG·P-26).
 *
 * Corre el código real —permisos, frontera de `facturasDeCliente`, `askAgent`—
 * con Prisma en memoria y el webhook de n8n simulado. Los módulos se importan en
 * `before` porque leen el entorno y los globales al cargar.
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, beforeEach, describe, it, mock } from "node:test";
import type { AgentClient } from "@/lib/api/agent";

type Row = Record<string, unknown>;
type BillingWhere = { companyId: { in: string[] }; status: { in: string[] } };

const NO_HISTORY = /^No hay historial de facturación registrado en tu cuenta/;
const JD = {
  id: "jd", name: "Cliente 901", email: "cliente@example.com", role: "CLIENTE" as const,
  companies: [{ id: "c901", name: "901 Remodeling" }],
};

/** Las que el informe de QA encontró sin reconocer. */
const QA_QUESTIONS = [
  "¿Cuál fue mi última factura?", "¿Estoy al día?", "¿Tengo algo por pagar?", "¿Qué facturas tengo?",
  "¿Cuánto es mi deuda?", "¿Tengo facturas pendientes de pago?",
];

const PLAN = {
  id: "p1", name: "Soporte", companyId: "c901", type: "SOPORTE_MENSUAL", totalHours: null, durationDays: null,
  startedAt: new Date(), expiresAt: new Date(Date.now() + 30 * 86_400_000), isActive: true, aiAgent: true,
};

/** Rol de la cuenta y rol con el que se la atiende como cliente. */
let role: string;
let clientRole: string;
let items: Row[];
let billingFails: boolean;
let apiKey: Row | null;
let webhook: () => Response;
let calls: Row[];
let logged: { mock: { calls: { arguments: unknown[] }[]; resetCalls(): void } };

/** Llave de API ficticia, con la forma que espera `parseToken`. */
const TOKEN = `gnr_${"a".repeat(8)}_${"b".repeat(43)}`;

function item(over: Row = {}): Row {
  return {
    id: "f1", companyId: "c901", concept: "Hosting", status: "FACTURADO", amount: 500_000, paidAmount: 0,
    invoiceNumber: "FE-1", invoicedAt: new Date("2026-11-01"), invoiceDueDate: null, paidAt: null, payToken: null,
    company: { name: "901 Remodeling" }, payments: [], ...over,
  };
}

const empty = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null };
const models: Record<string, unknown> = {
  user: {
    findMany: async () => [{ ...JD, role: clientRole }],
    findFirst: async () => ({ ...JD, role }),
    // Lo piden `getGrants` (perfil y accesos), `facturasDeCliente` (empresas) y
    // `getClientActivePlans` (los planes de esas empresas).
    findUnique: async () => ({
      companies: JD.companies.map((c) => ({ ...c, plans: [PLAN], users: [{ id: JD.id }] })), profile: null,
      // Sin ningún nivel concedido, como un cliente dado de alta sin tocar permisos.
      appAccess: [],
    }),
  },
  apiKey: {
    findMany: async () => [{ id: "k1", label: "GENIA", scopes: ["agent"] }],
    findUnique: async () => apiKey,
    update: async () => ({}),
  },
  appSetting: {
    findMany: async () => [
      { key: keys.AGENT_CHAT_URL_KEY, value: "https://n8n.example/webhook" },
      { key: keys.AGENT_CHAT_SECRET_KEY, value: "secreto-de-prueba" },
    ],
  },
  billingItem: {
    findMany: async ({ where }: { where: BillingWhere }) => {
      if (billingFails) throw new Error("conexión perdida");
      return items.filter((i) => where.companyId.in.includes(i.companyId as string) && where.status.in.includes(i.status as string));
    },
  },
};

let keys: typeof import("@/lib/agent-chat-keys");
let agent: typeof import("@/lib/api/agent");
let chat: typeof import("@/lib/agent-chat");
let route: typeof import("@/app/api/v1/agent/context/route");

before(async () => {
  process.env.AUTH_SECRET = "secreto-de-prueba";
  (globalThis as Row).prisma = new Proxy(models, { get: (t, name: string) => t[name] ?? empty });
  mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)));
    return webhook();
  });
  logged = mock.method(console, "error", () => {});
  keys = await import("@/lib/agent-chat-keys");
  agent = await import("@/lib/api/agent");
  chat = await import("@/lib/agent-chat");
  route = await import("@/app/api/v1/agent/context/route");
});

after(() => {
  mock.restoreAll();
  delete (globalThis as Row).prisma;
});

beforeEach(() => {
  role = "CLIENTE";
  clientRole = "CLIENTE";
  items = [];
  billingFails = false;
  apiKey = {
    id: "k1", label: "GENIA", scopes: ["agent"], isActive: true, expiresAt: null,
    tokenHash: createHash("sha256").update(TOKEN).digest("hex"),
    user: { id: "bot", name: "GENIA", email: "genia@example.com", role: "COLABORADOR", isActive: true },
  };
  logged.mock.resetCalls();
  calls = [];
  webhook = () => Response.json({ reply: "respuesta del modelo" });
});

const ask = (message: string) => chat.askAgent({ userId: JD.id, conversationId: "conv", message, history: [] });
const billing = async () => (await agent.agentContext(JD as AgentClient)).billing as Row;

describe("/agent/context · billing", () => {
  it("sin facturas dice que no hay historial y conserva los campos de siempre", async () => {
    const { message, ...rest } = await billing();
    assert.match(String(message), NO_HISTORY);
    assert.deepEqual(rest, { available: true, hasHistory: false, totalPending: 0, currency: "COP", pending: [], lastPaid: [] });
  });

  it("todo pagado no es lo mismo que sin historial", async () => {
    items = [item({ status: "PAGADO", paidAmount: 500_000 })];
    const b = await billing();
    assert.equal(b.hasHistory, true);
    assert.equal(b.message, null);
    assert.equal(b.totalPending, 0);
    assert.equal((b.lastPaid as Row[]).length, 1);
  });

  it("una factura archivada es historial y cuenta como pagada", async () => {
    items = [item({ status: "ARCHIVADO", paidAmount: 500_000 })];
    const b = await billing();
    assert.equal(b.hasHistory, true);
    assert.equal(b.message, null);
    assert.equal(b.totalPending, 0);
    assert.deepEqual(b.pending, []);
    assert.equal((b.lastPaid as Row[]).length, 1);
  });

  it("con una factura pendiente entrega el saldo", async () => {
    items = [item({ status: "ABONADO", paidAmount: 200_000 })];
    const b = await billing();
    assert.equal(b.hasHistory, true);
    assert.equal(b.message, null);
    assert.equal(b.totalPending, 300_000);
  });

  it("lo interno y lo de otra empresa no cuentan como historial ni se filtran", async () => {
    items = [
      item({ status: "BACKLOG" }), item({ status: "POR_FACTURAR" }), item({ status: "ANULADO" }),
      item({ companyId: "otra", concept: "Ajeno" }),
    ];
    const b = await billing();
    assert.equal(b.hasHistory, false);
    assert.deepEqual(b.pending, []);
  });

  it("si el módulo no está disponible no entrega nada, aunque haya facturas", async () => {
    items = [item()];
    // El módulo es solo para clientes: es lo que hoy lo cierra (`allowedRoles`).
    const b = await agent.billingOf({ ...JD, role: "COLABORADOR" } as AgentClient);
    assert.equal(b.available, false);
    assert.deepEqual(Object.keys(b).sort(), ["available", "reason"]);
  });

  it("un fallo de la base se propaga", async () => {
    billingFails = true;
    await assert.rejects(billing(), /conexión perdida/);
  });
});

describe("GET /api/v1/agent/context", () => {
  const get = (client: string | null, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
    route.GET(new Request(`https://app.example/api/v1/agent/context${client ? `?client=${client}` : ""}`, { headers }));
  const clientToken = () => agent.issueClientToken("k1", JD.id).token;

  it("responde 200 con el contexto", async () => {
    const res = await get(clientToken());
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.context.client.id, JD.id);
    assert.equal(body.context.billing.hasHistory, false);
    assert.equal(logged.mock.calls.length, 0);
  });

  it("si falla la base responde 503 genérico y deja el detalle en el servidor", async () => {
    billingFails = true;
    const token = clientToken();
    const res = await get(token);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { ok: false, error: "No se pudo consultar el contexto. Inténtalo de nuevo en un momento." });
    assert.equal(logged.mock.calls.length, 1);
    const line = logged.mock.calls[0].arguments.map(String).join(" ");
    assert.match(line, /conexión perdida/);
    assert.ok(!line.includes(token) && !line.includes(TOKEN));
  });

  it("también si falla al buscar al cliente", async (t) => {
    t.mock.method(models.user as { findMany: () => Promise<Row[]> }, "findMany", async () => { throw new Error("conexión perdida"); });
    assert.equal((await get(clientToken())).status, 503);
  });

  it("los errores de autenticación y de cliente no cambian", async (t) => {
    assert.equal((await get(clientToken(), {})).status, 401);
    assert.equal((await get(null)).status, 400);
    assert.equal((await get("otro-token")).status, 403);
    apiKey = { ...apiKey, scopes: ["read"] };
    assert.equal((await get(clientToken())).status, 403);
    apiKey = { ...apiKey, scopes: ["agent"] };
    t.mock.method(models.user as { findMany: () => Promise<Row[]> }, "findMany", async () => []);
    assert.equal((await get(clientToken())).status, 404);
    apiKey = null;
    assert.equal((await get(clientToken())).status, 401);
    assert.equal(logged.mock.calls.length, 0);
  });
});

describe("askAgent · preguntas de facturación", () => {
  it("cliente de 901 sin facturas ni permisos especiales: lo dice aunque el proveedor esté fallando", async () => {
    webhook = () => new Response("token limit exceeded", { status: 500 });
    const r = await ask("¿Cuánto debo actualmente?");
    assert.ok(r.ok);
    assert.match(r.reply, NO_HISTORY);
    assert.equal(calls.length, 0);
  });

  it("las frases de QA tampoco dependen del proveedor si no hay historial", async () => {
    webhook = () => new Response("token limit exceeded", { status: 500 });
    for (const m of QA_QUESTIONS) {
      const r = await ask(m);
      assert.ok(r.ok, m);
      assert.match(r.reply, NO_HISTORY, m);
    }
    assert.equal(calls.length, 0);
  });

  it("si el proveedor falla o responde vacío, lo ambiguo y lo mixto dan error, no «sin historial»", async () => {
    for (const w of [() => new Response("caído", { status: 500 }), () => new Response("")]) {
      webhook = w;
      for (const m of ["¿Cuál es mi saldo?", "¿Cuánto debo esperar?", "¿Cuánto debo y cómo va mi ticket ACM-12?", "¿Estoy al día con mis tickets?"]) {
        assert.equal((await ask(m)).ok, false, m);
      }
    }
    assert.equal(calls.length, 8);
  });

  it("con facturas, pendientes, pagadas o archivadas, contesta el modelo", async () => {
    for (const i of [item(), item({ status: "PAGADO", paidAmount: 500_000 }), item({ status: "ARCHIVADO", paidAmount: 500_000 })]) {
      items = [i];
      assert.deepEqual(await ask("¿Cuánto debo?"), { ok: true, reply: "respuesta del modelo" });
    }
    assert.equal(calls.length, 3);
  });

  it("si available es false lo dice, sin revelar si hay facturas", async () => {
    clientRole = "COLABORADOR";
    const without = await ask("¿Cuánto debo?");
    items = [item()];
    assert.deepEqual(await ask("¿Cuánto debo?"), without);
    assert.ok(without.ok);
    assert.match(without.reply, /no tiene autorizado ver la facturación/);
    assert.equal(calls.length, 0);
  });

  it("un fallo de la base es un error, no «sin historial»", async () => {
    billingFails = true;
    const r = await ask("¿Cuánto debo?");
    assert.ok(!r.ok);
    assert.match(r.error, /No pudimos consultar tu facturación/);
  });

  it("los errores del proveedor siguen siendo errores en otras consultas y con facturas", async () => {
    webhook = () => new Response("token limit exceeded", { status: 500 });
    assert.equal((await ask("¿Cómo van mis tickets?")).ok, false);
    items = [item()];
    assert.equal((await ask("¿Cuánto debo?")).ok, false);
  });

  it("al equipo no se le contesta como cliente", async () => {
    role = "COLABORADOR";
    assert.deepEqual(await ask("¿Cuánto debo?"), { ok: true, reply: "respuesta del modelo" });
    assert.equal(calls[0].audience, "staff");
  });
});

describe("isBillingQuestion", () => {
  let isBillingQuestion: (m: string) => boolean;
  before(async () => ({ isBillingQuestion } = await import("@/lib/genia/billing-question")));

  it("reconoce la pregunta directa", () => {
    for (const m of [
      "¿Cuánto debo actualmente?", "cuanto debo", "Hola Genia, ¿cuánto les debo hoy?", "¿Cuánto debo pagar?",
      "¿Cuánto tengo pendiente por pagar?", "¿Tengo facturas pendientes?", "¿Tenemos alguna factura vencida?",
      "Quiero ver mis facturas", "¿Me puedes decir cuál es mi saldo pendiente?", "Muéstrame mi historial de facturación",
      "¿Debo algo?", "Quisiera saber si tengo pagos pendientes, por favor",
      ...QA_QUESTIONS, "¿Estamos al día con los pagos?", "Muéstrame mi última factura", "¿Qué facturas tengo pendientes?",
    ]) assert.equal(isBillingQuestion(m), true, m);
  });

  it("deja al modelo lo ambiguo, lo mixto y lo que no es de facturas", () => {
    for (const m of [
      "", "Hola", "¿Cuánto debo esperar?", "¿Cuánto debo y cómo va mi ticket ACM-12?", "¿Qué debo hacer?", "¿Cuál es mi saldo?",
      "¿Tengo tickets pendientes?", "Mis facturas no se generan en la tienda", "¿Cuántas horas me quedan?",
      "¿Hay pagos en mi tienda?", "Abre un ticket: no puedo ver mis facturas",
      "¿Estoy al día con mis tickets?", "¿Tengo algo pendiente?", "¿Tengo algo por pagar en la tienda?",
      "¿Qué facturas tengo que subir a la web?", "¿Cuál fue mi última factura y cómo va mi ticket?",
      "Mi última factura no se ve en la tienda", "¿Tengo facturas pendientes de pago en mi tienda?",
    ]) assert.equal(isBillingQuestion(m), false, m);
  });
});
