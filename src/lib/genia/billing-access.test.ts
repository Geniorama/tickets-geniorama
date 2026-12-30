/**
 * GENIA y el permiso «Mi facturación» (AG·P-28).
 *
 * Corre el código real —permisos, llave, token del cliente, rutas y `askAgent`—
 * con Prisma en memoria. El webhook simulado hace lo que el workflow de n8n:
 * con el `clientToken` que recibe, llama a `/api/v1/agent/context`. Los módulos
 * se importan en `before` porque leen el entorno y los globales al cargar.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, beforeEach, describe, it, mock } from "node:test";

type Row = Record<string, unknown>;

const KEY = `gnr_0a1b2c3d_${"x".repeat(32)}`;
const PHONE = "+573001234567";
const COMPANY = { id: "c1", name: "Empresa Uno" };
const PLAN = {
  id: "p1", name: "Soporte", companyId: "c1", type: "SOPORTE_MENSUAL", totalHours: null, durationDays: null,
  startedAt: new Date(), expiresAt: new Date(Date.now() + 30 * 86_400_000), isActive: true, aiAgent: true,
  prioritySupport: false, company: COMPANY,
};
const ITEM = {
  companyId: "c1", invoicedAt: new Date("2026-11-01"), invoiceDueDate: new Date("2026-11-15"), company: COMPANY, payments: [],
};
const ITEMS = [
  { ...ITEM, id: "f1", concept: "Hosting anual", status: "FACTURADO", amount: 512_345, paidAmount: 0, invoiceNumber: "FE-901", paidAt: null, payToken: "tok-pago" },
  { ...ITEM, id: "f2", concept: "Rediseño web", status: "PAGADO", amount: 987_654, paidAmount: 987_654, invoiceNumber: "FE-900", paidAt: new Date("2026-10-01"), payToken: null },
];
/** Cualquier rastro de las facturas de arriba. */
const LEAK = /512|987|FE-90|Hosting anual|Rediseño web|tok-pago|\/pagar\//;

/** Lo que cada caso cambia: el nivel del perfil, el explícito y las facturas. */
let profileLevel: string | null;
let explicitLevel: string | null;
let items: Row[];
let waHistory: Row[];
let billingReads: number;
let sent: Row[];
let contexts: Row[];

const client = () => ({
  id: "u1", name: "Cliente", email: "cliente@example.com", role: "CLIENTE", companies: [COMPANY],
});
const empty = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null };
const models: Record<string, unknown> = {
  user: {
    findMany: async () => [client()],
    findFirst: async () => client(),
    findUnique: async () => ({
      companies: [{ ...COMPANY, plans: [PLAN], users: [{ id: "u1" }] }],
      profile: profileLevel ? { grants: { PORTAL_FACTURACION: profileLevel } } : null,
      appAccess: explicitLevel ? [{ app: "PORTAL_FACTURACION", level: explicitLevel }] : [],
    }),
  },
  plan: { findMany: async () => [PLAN] },
  project: {
    findMany: async () => [{ id: "pr1", name: "Proyecto", startDate: null, dueDate: null, company: COMPANY, manager: null, tasks: [] }],
  },
  service: {
    findMany: async () => [{ id: "s1", name: "ejemplo.com", type: "DOMINIO", provider: "GENIORAMA", dueDate: null, company: COMPANY }],
  },
  site: { findMany: async () => [{ id: "st1", name: "Sitio", domain: "ejemplo.com", company: COMPANY }] },
  billingItem: {
    findMany: async () => {
      billingReads++;
      return items;
    },
  },
  apiKey: {
    findMany: async () => [{ id: "k1", label: "GENIA", scopes: ["agent"] }],
    findUnique: async () => ({
      id: "k1", label: "GENIA", scopes: ["agent"], isActive: true, expiresAt: null,
      tokenHash: crypto.createHash("sha256").update(KEY).digest("hex"),
      user: { id: "bot", name: "Agente", email: "bot@example.com", role: "COLABORADOR", isActive: true },
    }),
    update: async () => ({}),
  },
  appSetting: {
    findMany: async () => [
      { key: keys.AGENT_CHAT_URL_KEY, value: "https://n8n.example/webhook" },
      { key: keys.AGENT_CHAT_SECRET_KEY, value: "secreto-de-prueba" },
    ],
  },
  agentMessage: { ...empty, findMany: async () => [...waHistory], create: async () => ({ id: "m1" }) },
};

let keys: typeof import("@/lib/agent-chat-keys");
let agent: typeof import("@/lib/api/agent");
let chat: typeof import("@/lib/agent-chat");
let access: typeof import("@/lib/genia/billing-access");
let contextRoute: typeof import("@/app/api/v1/agent/context/route");
let byPhoneRoute: typeof import("@/app/api/v1/agent/clients/by-phone/route");
let messagesRoute: typeof import("@/app/api/v1/agent/messages/route");

const ENV: Record<string, string> = {
  AUTH_SECRET: "secreto-de-prueba",
  // Con la pasarela lista, la factura pendiente trae su link de pago.
  PAYMENTSWAY_MERCHANT_ID: "1", PAYMENTSWAY_FORM_ID: "1", PAYMENTSWAY_TERMINAL_ID: "1", PAYMENTSWAY_API_KEY: "prueba",
};
const previousEnv = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));

before(async () => {
  Object.assign(process.env, ENV);
  (globalThis as Row).prisma = new Proxy(models, { get: (t, name: string) => t[name] ?? empty });
  mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Row;
    sent.push(body);
    contexts.push(await getContext(String(body.clientToken)));
    return Response.json({ reply: "respuesta del modelo" });
  });
  keys = await import("@/lib/agent-chat-keys");
  agent = await import("@/lib/api/agent");
  chat = await import("@/lib/agent-chat");
  access = await import("@/lib/genia/billing-access");
  contextRoute = await import("@/app/api/v1/agent/context/route");
  byPhoneRoute = await import("@/app/api/v1/agent/clients/by-phone/route");
  messagesRoute = await import("@/app/api/v1/agent/messages/route");
});

after(() => {
  mock.restoreAll();
  delete (globalThis as Row).prisma;
  for (const [k, v] of Object.entries(previousEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

beforeEach(() => {
  profileLevel = null;
  explicitLevel = null;
  items = ITEMS;
  waHistory = [];
  billingReads = 0;
  sent = [];
  contexts = [];
});

const headers = { Authorization: `Bearer ${KEY}` };

async function getContext(token = agent.issueClientToken("k1", "u1").token): Promise<Row> {
  const res = await contextRoute.GET(
    new Request(`https://app.example/api/v1/agent/context?client=${encodeURIComponent(token)}`, { headers }),
  );
  assert.equal(res.status, 200);
  return ((await res.json()) as { context: Row }).context;
}

const DENIED: [string, string | null, string | null][] = [
  ["sin ningún nivel", null, null],
  ["SIN_ACCESO explícito", null, "SIN_ACCESO"],
  ["SIN_ACCESO explícito sobre un perfil con LECTURA", "LECTURA", "SIN_ACCESO"],
  ["perfil con SIN_ACCESO", "SIN_ACCESO", null],
];
const ALLOWED: [string, string | null, string | null][] = [
  ["LECTURA explícita", null, "LECTURA"],
  ["LECTURA heredada del perfil", "LECTURA", null],
  ["LECTURA explícita sobre un perfil con SIN_ACCESO", "SIN_ACCESO", "LECTURA"],
];

function assertDenied(context: Row) {
  assert.deepEqual(context.billing, { available: false, reason: access.NO_BILLING_ACCESS_REASON });
  assert.doesNotMatch(JSON.stringify(context), LEAK);
  assert.equal(billingReads, 0, "ni siquiera debe consultar las facturas");
}

function assertAllowed(context: Row) {
  const b = context.billing as { available: boolean; totalPending: number; pending: Row[]; lastPaid: Row[] };
  assert.equal(b.available, true);
  assert.equal(b.totalPending, 512_345);
  assert.equal(b.pending[0].invoiceNumber, "FE-901");
  assert.match(String(b.pending[0].payUrl), /\/pagar\/tok-pago$/);
  assert.equal(b.lastPaid[0].invoiceNumber, "FE-900");
}

describe("GET /api/v1/agent/context · facturación", () => {
  for (const [name, profile, explicit] of DENIED) {
    it(`${name}: no recibe nada, ni si hay historial`, async () => {
      [profileLevel, explicitLevel] = [profile, explicit];
      const withInvoices = await getContext();
      assertDenied(withInvoices);
      items = [];
      assert.deepEqual((await getContext()).billing, withInvoices.billing);
    });
  }

  for (const [name, profile, explicit] of ALLOWED) {
    it(`${name}: recibe su facturación`, async () => {
      [profileLevel, explicitLevel] = [profile, explicit];
      assertAllowed(await getContext());
    });
  }

  it("los módulos que en clientes van por rol siguen llegando sin ningún nivel", async () => {
    const c = await getContext();
    for (const name of ["plans", "projects", "services", "sites"]) assert.equal((c[name] as Row[]).length, 1, name);
    assert.deepEqual(c.tickets, { open: [], recentlyClosed: [] });
  });
});

const HISTORY = [
  { role: "user", content: "¿Cuánto debo?" },
  { role: "assistant", content: "Debes $512.345 de la FE-901: https://app.example/pagar/tok-pago" },
  { role: "assistant", content: "Tu ticket ACM-12 está en progreso." },
];
const CLEAN = () => [HISTORY[0], { role: "assistant", content: access.OMITTED_BILLING_REPLY }, HISTORY[2]];

describe("chat de GENIA · facturación", () => {
  // Pregunta mixta: siempre le toca al workflow, nunca a una respuesta fija de la plataforma.
  const message = "¿Cuánto debo y cómo va mi ticket?";
  const ask = () => chat.askAgent({ userId: "u1", conversationId: "conv", message, history: HISTORY });

  for (const [name, profile, explicit] of DENIED) {
    it(`${name}: ni el mensaje al workflow ni el contexto llevan facturación`, async () => {
      [profileLevel, explicitLevel] = [profile, explicit];
      assert.deepEqual(await ask(), { ok: true, reply: "respuesta del modelo" });
      assert.deepEqual(sent[0].history, CLEAN());
      assert.doesNotMatch(JSON.stringify(sent[0].history), LEAK);
      assertDenied(contexts[0]);
    });
  }

  for (const [name, profile, explicit] of ALLOWED) {
    it(`${name}: recibe su facturación y conserva el historial`, async () => {
      [profileLevel, explicitLevel] = [profile, explicit];
      await ask();
      assert.deepEqual(sent[0].history, HISTORY);
      assertAllowed(contexts[0]);
    });
  }
});

describe("historial de WhatsApp · facturación", () => {
  const contents = async (res: Response) =>
    ((await res.json()) as { history: { role: string; content: string }[] }).history.map(({ role, content }) => ({ role, content }));
  const byPhone = async () =>
    contents(await byPhoneRoute.GET(
      new Request(`https://app.example/api/v1/agent/clients/by-phone?phone=${encodeURIComponent(PHONE)}`, { headers }),
    ));
  const postMessage = async () =>
    contents(await messagesRoute.POST(
      new Request("https://app.example/api/v1/agent/messages", {
        method: "POST", headers, body: JSON.stringify({ phone: PHONE, role: "user", content: "hola", history: 10 }),
      }),
    ));

  beforeEach(() => {
    // La base los devuelve del más nuevo al más viejo.
    waHistory = HISTORY.map((m) => ({
      direction: m.role === "user" ? "IN" : "OUT", content: m.content, createdAt: new Date(),
    })).reverse();
  });

  it("sin permiso omite lo que GENIA dijo de facturación", async () => {
    assert.deepEqual(await byPhone(), CLEAN());
    assert.deepEqual(await postMessage(), CLEAN());
  });

  it("con permiso llega completo", async () => {
    profileLevel = "LECTURA";
    assert.deepEqual(await byPhone(), HISTORY);
    assert.deepEqual(await postMessage(), HISTORY);
  });

  it("si no se sabe de quién es el número, se omite", async () => {
    explicitLevel = "LECTURA";
    assert.deepEqual(await access.historyWithoutBilling(null, HISTORY), CLEAN());
  });
});
