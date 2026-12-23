/**
 * Reintentos y concurrencia del alta inbound.
 *
 * Corre el código real de punta a punta; solo se simulan los bordes: Prisma
 * (en memoria, por los globales que ya usa `lib/prisma`), R2 y ZeptoMail.
 * Los módulos se importan dentro de `before` porque leen el entorno al cargar.
 */

import assert from "node:assert/strict";
import { before, beforeEach, describe, it, mock } from "node:test";
import { S3Client } from "@aws-sdk/client-s3";
import { SendMailClient } from "zeptomail";
import type { NormalizedInbound } from "@/lib/inbound/payload";

type Row = Record<string, unknown>;
type Args = { where?: Row; data?: Row; orderBy?: Row };

const db = { ticket: [] as Row[], attachment: [] as Row[], notification: [] as Row[], user: [] as Row[] };
let sequence = 0;
let failEmails = 0;
let failUploadsOf = new Set<string>();
let hideExistingOnce = 0;
let onEmail: () => Promise<void> = async () => {};
const emails: string[] = [];
const uploads: string[] = [];
const gchat: string[] = [];
const lockKeys: string[] = [];

/** Error P2002 con la forma exacta que da Prisma 7.4.2 con adapter-pg. */
function p2002(index: string, fields: string[]) {
  return Object.assign(new Error("Unique constraint failed"), {
    code: "P2002",
    meta: {
      modelName: "Ticket",
      driverAdapterError: Object.assign(new Error("UniqueConstraintViolation"), {
        name: "DriverAdapterError",
        cause: {
          kind: "UniqueConstraintViolation",
          constraint: { fields },
          originalCode: "23505",
          originalMessage: `duplicate key value violates unique constraint "${index}"`,
        },
      }),
    },
  });
}

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === "OR") return (expected as Row[]).some((w) => matches(row, w));
    if (typeof expected === "object" && expected !== null && "in" in expected) {
      return (expected.in as unknown[]).includes(row[key]);
    }
    return row[key] === expected;
  });
}

function model(rows: Row[], defaults: Row = {}) {
  const find = (args: Args = {}) => {
    const found = rows.filter((r) => matches(r, args.where));
    const [field, direction] = Object.entries(args.orderBy ?? {})[0] ?? [];
    if (field) found.sort((a, b) => (Number(a[field]) - Number(b[field])) * (direction === "desc" ? -1 : 1));
    return found.map((r) => ({ ...r }));
  };
  const create = async ({ data }: Args) => {
    const row = { id: `id-${++sequence}`, ...defaults, ...data };
    rows.push(row);
    return { ...row };
  };
  return {
    findMany: async (args?: Args) => find(args),
    findFirst: async (args?: Args) => find(args)[0] ?? null,
    findUnique: async (args?: Args) => find(args)[0] ?? null,
    count: async (args?: Args) => find(args).length,
    create,
    createMany: async ({ data }: { data: Row[] }) => {
      for (const d of data) await create({ data: d });
      return { count: data.length };
    },
    update: async ({ where, data }: Args) => {
      const row = rows.find((r) => matches(r, where));
      assert.ok(row, "update sobre una fila que no existe");
      return { ...Object.assign(row, data) };
    },
  };
}

const ticketModel = model(db.ticket, {
  client: null,
  inboundReadyAt: null,
  inboundConfirmationSentAt: null,
});
const models: Record<string, unknown> = {
  ticket: {
    ...ticketModel,
    findFirst: async (args: Args) => {
      // Simula que otra petición inserta justo después de esta búsqueda.
      if (args.where?.OR && hideExistingOnce > 0) {
        hideExistingOnce--;
        return null;
      }
      return ticketModel.findFirst(args);
    },
    create: async (args: Args) => {
      const { prefix, number, externalRef } = args.data ?? {};
      if (db.ticket.some((t) => t.prefix === prefix && t.number === number)) {
        throw p2002("tickets_prefix_number_nonzero_key", ["prefix", "number"]);
      }
      if (externalRef && db.ticket.some((t) => t.externalRef === externalRef)) {
        throw p2002("tickets_external_ref_key", ["external_ref"]);
      }
      return ticketModel.create(args);
    },
  },
  attachment: model(db.attachment),
  notification: model(db.notification),
  user: model(db.user),
  appSetting: {
    findUnique: async ({ where }: Args) =>
      where?.key === "gchat_webhook_tickets" ? { value: "https://chat.example/hook" } : null,
  },
};
// El resto de modelos (webhooks, push, WhatsApp…) responde vacío.
const fakePrisma: unknown = new Proxy(models, {
  get: (target, name: string) => {
    if (name === "$transaction") return (work: (tx: unknown) => unknown) => work(fakePrisma);
    return target[name] ?? model([]);
  },
});

/** `pg_advisory_xact_lock` en memoria: espera su turno y suelta al cerrar la transacción. */
const queues = new Map<string, Promise<void>>();
const fakeLocks = {
  $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
    const releases: (() => void)[] = [];
    const tx = {
      $executeRaw: async (sql: TemplateStringsArray, ...values: string[]) => {
        if (!sql.join("?").includes("pg_advisory_xact_lock")) return;
        const key = values[0];
        lockKeys.push(key);
        const previous = queues.get(key);
        queues.set(key, new Promise((resolve) => releases.push(resolve)));
        await previous;
      },
      $queryRaw: async () => [],
    };
    try {
      return await work(tx);
    } finally {
      releases.forEach((release) => release());
    }
  },
};

let createInboundDraftTicket: typeof import("@/lib/inbound/create-ticket").createInboundDraftTicket;
let pending: typeof import("@/lib/inbound/pending-attachments");

before(async () => {
  Object.assign(globalThis, { prisma: fakePrisma, prismaLocks: fakeLocks });
  process.env.CLOUDFLARE_R2_PUBLIC_URL = "https://files.example";
  delete process.env.INTEGRATION_INBOUND_USER_ID;

  mock.method(S3Client.prototype, "send", async (command: { input: { Key: string; Body: Buffer } }) => {
    const body = command.input.Body.toString();
    if (failUploadsOf.has(body)) throw new Error("R2 no responde");
    uploads.push(body);
  });
  mock.method(SendMailClient.prototype, "sendMail", async (mail: { to: { email_address: { address: string } }[] }) => {
    await onEmail();
    if (failEmails > 0) {
      failEmails--;
      throw new Error("ZeptoMail no responde");
    }
    emails.push(mail.to[0].email_address.address);
  });
  mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    gchat.push(String(url));
    return new Response("{}");
  });
  // Los fallos provocados se registran a propósito; aquí solo serían ruido.
  mock.method(console, "error", () => {});

  ({ createInboundDraftTicket } = await import("@/lib/inbound/create-ticket"));
  pending = await import("@/lib/inbound/pending-attachments");
});

beforeEach(() => {
  for (const rows of Object.values(db)) rows.length = 0;
  for (const log of [emails, uploads, gchat, lockKeys]) log.length = 0;
  db.user.push({ id: "admin-1", name: "Admin", role: "ADMINISTRADOR", isActive: true });
  failEmails = 0;
  failUploadsOf = new Set();
  hideExistingOnce = 0;
  onEmail = async () => {};
});

function attachment(filename: string, content: string, mimeType = "image/png") {
  return { filename, mimeType, base64: Buffer.from(content).toString("base64") };
}

function inbound(overrides: Partial<NormalizedInbound> = {}): NormalizedInbound {
  return {
    externalRef: "msg-1",
    senderName: "Ana",
    senderEmail: "ana@cliente.com",
    senderPhone: null,
    subject: "El sitio no carga",
    text: "Error 500",
    attachments: [],
    ...overrides,
  } as NormalizedInbound;
}

async function post(data: NormalizedInbound) {
  const result = await createInboundDraftTicket("EMAIL", data);
  assert.ok(result.ok);
  return result;
}

const ticketNews = () => db.notification.filter((n) => n.type === "ticket_new");

describe("inbound retries", () => {
  it("closes a clean intake and does nothing on a retry", async () => {
    const data = inbound({ attachments: [attachment("a.png", "A")] });
    const first = await post(data);
    assert.equal(first.duplicate, false);
    assert.equal(first.confirmationEmailSent, true);
    assert.ok(db.ticket[0].inboundReadyAt);

    const retry = await post(data);
    assert.equal(retry.duplicate, true);
    assert.equal(retry.ticketId, first.ticketId);
    assert.deepEqual([uploads.length, emails.length, ticketNews().length, gchat.length], [1, 1, 1, 1]);
  });

  it("uploads only the missing attachments after a partial failure", async () => {
    const data = inbound({ attachments: [attachment("a.png", "A"), attachment("b.png", "B"), attachment("c.png", "C")] });
    failUploadsOf = new Set(["B"]);
    await post(data);
    assert.equal(db.ticket[0].inboundReadyAt, null);
    assert.match(String(db.ticket[0].description), /Adjuntos no guardados\*\*\n- b\.png: R2 no responde/);

    failUploadsOf.clear();
    await post(data);
    assert.deepEqual(uploads, ["A", "C", "B"]);
    assert.ok(db.ticket[0].inboundReadyAt);
    assert.equal(String(db.ticket[0].description).includes("Adjuntos no guardados"), false);
    assert.deepEqual([emails.length, ticketNews().length, gchat.length], [1, 1, 1]);
  });

  it("uploads the right file when two share a name", async () => {
    const data = inbound({ attachments: [attachment("image.png", "uno"), attachment("image.png", "dos")] });
    failUploadsOf = new Set(["uno"]);
    await post(data);
    failUploadsOf.clear();
    await post(data);
    assert.deepEqual(uploads, ["dos", "uno"]);
    assert.equal(db.attachment.length, 2);
  });

  it("retries the confirmation email only until it succeeds", async () => {
    const data = inbound({ attachments: [attachment("a.png", "A")] });
    failEmails = 1;
    const first = await post(data);
    assert.equal(first.confirmationEmailSent, false);
    assert.equal(db.ticket[0].inboundReadyAt, null);

    const retry = await post(data);
    assert.equal(retry.confirmationEmailSent, true);
    assert.ok(db.ticket[0].inboundReadyAt);
    await post(data);
    assert.deepEqual([uploads.length, emails.length, ticketNews().length], [1, 1, 1]);
  });

  it("does not resend a sent email while attachments are still pending", async () => {
    const data = inbound({ attachments: [attachment("a.png", "A")] });
    failUploadsOf = new Set(["A"]);
    await post(data);
    await post(data);
    assert.equal(db.ticket[0].inboundReadyAt, null);
    assert.equal(emails.length, 1);
  });

  it("treats a missing recipient as done, not as a failure", async () => {
    const result = await post(inbound({ senderEmail: null }));
    assert.equal(result.confirmationEmailSent, false);
    assert.ok(db.ticket[0].inboundReadyAt);
  });

  it("closes the intake when a file is unreadable or not allowed, leaving a note", async () => {
    await post(
      inbound({
        attachments: [
          attachment("virus.exe", "X", "application/x-msdownload"),
          { filename: "x.png", mimeType: "image/png", url: "http://cliente.example/x.png" },
        ] as NormalizedInbound["attachments"],
      }),
    );
    assert.ok(db.ticket[0].inboundReadyAt);
    assert.match(String(db.ticket[0].description), /- .*https[\s\S]*- virus\.exe: Tipo de archivo no permitido/);
  });

  it("notifies the team on a retry when the first run died before doing it", async () => {
    await post(inbound());
    // Estado de un proceso que murió tras insertar la fila.
    Object.assign(db.ticket[0], { inboundReadyAt: null, inboundConfirmationSentAt: null });
    db.notification.length = emails.length = gchat.length = 0;

    await post(inbound());
    assert.deepEqual([emails.length, ticketNews().length, gchat.length], [1, 1, 1]);
  });
});

describe("inbound concurrency", () => {
  it("does not repeat anything when two retries overlap", async () => {
    const data = inbound({ attachments: [attachment("a.png", "A"), attachment("b.png", "B")] });
    failUploadsOf = new Set(["A", "B"]);
    failEmails = 1;
    await post(data);
    failUploadsOf.clear();
    onEmail = () => new Promise((resolve) => setTimeout(resolve, 20));

    const results = await Promise.all([post(data), post(data), post(data)]);
    assert.ok(results.every((r) => r.confirmationEmailSent));
    assert.deepEqual([uploads.length, emails.length, ticketNews().length, gchat.length], [2, 1, 1, 1]);
    assert.equal(new Set(lockKeys).size, 1);
  });

  it("sends the loser of the insert race through the same guard", async () => {
    const data = inbound({ attachments: [attachment("a.png", "A")] });
    onEmail = () => new Promise((resolve) => setTimeout(resolve, 20));
    hideExistingOnce = 2;

    const results = await Promise.all([post(data), post(data)]);
    assert.equal(db.ticket.length, 1);
    assert.deepEqual(results.map((r) => r.duplicate).sort(), [false, true]);
    assert.deepEqual([uploads.length, emails.length, ticketNews().length, gchat.length], [1, 1, 1, 1]);
    assert.equal(lockKeys.length, 2);
  });

  it("takes the next number when different messages collide on (prefix, number)", async () => {
    await Promise.all([post(inbound({ externalRef: "m-1" })), post(inbound({ externalRef: "m-2" }))]);
    assert.deepEqual(db.ticket.map((t) => t.number).sort(), [1, 2]);
  });
});

describe("pending attachments", () => {
  const files = (...entries: [string, string][]) =>
    Promise.all(entries.map(([name, content]) => pending.fingerprintFile(new File([content], name))));

  it("counts same-name files stored without a fingerprint", async () => {
    const all = await files(["a.png", "1"], ["a.png", "2"], ["b.png", "3"]);
    const left = pending.pendingAttachments(all, [{ fileName: "a.png", storagePath: "tickets/t/uuid.png" }]);
    assert.deepEqual(left, [all[1], all[2]]);
  });

  it("keeps identical files with the same name as separate attachments", async () => {
    const all = await files(["a.png", "1"], ["a.png", "1"]);
    const stored = { fileName: "a.png", storagePath: `tickets/t/${all[0].fingerprint}/uuid.png` };
    assert.equal(pending.pendingAttachments(all, [stored]).length, 1);
    assert.equal(pending.pendingAttachments(all, [stored, stored]).length, 0);
  });
});
