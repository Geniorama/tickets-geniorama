/**
 * Convierte un correo o WhatsApp ya normalizado en un ticket borrador.
 *
 * El ticket nace en borrador para que el equipo revise remitente, empresa y
 * plan antes de publicarlo. Aun así recibe código: el cliente lo necesita en
 * la confirmación. Los borradores personales de la app siguen sin número
 * hasta publicarse.
 *
 * El alta tiene dos partes: crear la fila y terminarla (adjuntos, correo al
 * cliente, aviso al equipo). La segunda se puede retomar: un reintento con el
 * mismo `externalRef` hace solo lo que falte, y `inboundReadyAt` la da por
 * cerrada.
 */

import { prisma } from "@/lib/prisma";
import { withAdvisoryLock, type AssertLockHeld } from "@/lib/advisory-lock";
import { addFileAttachments } from "@/lib/attachments";
import { isUniqueViolation, ticketUniqueClash } from "@/lib/prisma-errors";
import { validateFile } from "@/lib/s3";
import { ticketCode, ticketPrefix } from "@/lib/ticket-code";
import { transcribeAudio } from "@/lib/agent-chat-audio";
import { sendInboundTicketConfirmationEmail } from "@/lib/email";
import { notifyMany } from "@/lib/notify";
import { sendGChatNotification } from "@/lib/gchat";
import { APP_URL } from "@/lib/hooks/payload";
import type { TicketOriginChannel } from "@/generated/prisma";
import { inboundFileFromInput, isAudioMime } from "@/lib/inbound/files";
import { inboundFallbackAuthor, matchInboundSender, normalizeEmail } from "@/lib/inbound/match";
import type { NormalizedInbound } from "@/lib/inbound/payload";
import { fingerprintFile, pendingAttachments } from "@/lib/inbound/pending-attachments";
import { splitAudioAttachments } from "@/lib/inbound/payload";
import {
  inboundChannelLabel,
  inboundConfirmationMessage,
  inboundPortalUrl,
} from "@/lib/inbound/confirmation";

export type InboundCreateResult =
  | {
      ok: true;
      duplicate: boolean;
      ticketId: string;
      code: string;
      url: string;
      channel: TicketOriginChannel;
      confirmationMessage: string;
      confirmationEmailSent: boolean;
      matchedClientId: string | null;
      isDraft: boolean;
    }
  | { ok: false; status: number; error: string };

const TICKET_LOOKUP = {
  id: true,
  prefix: true,
  number: true,
  title: true,
  originChannel: true,
  inboundName: true,
  inboundEmail: true,
  clientId: true,
  createdById: true,
  isDraft: true,
  inboundReadyAt: true,
  inboundConfirmationSentAt: true,
  client: { select: { name: true, email: true } },
} as const;

type InboundTicketRow = {
  id: string;
  prefix: string | null;
  number: number;
  title: string;
  originChannel: TicketOriginChannel;
  inboundName: string | null;
  inboundEmail: string | null;
  clientId: string | null;
  createdById: string;
  isDraft: boolean;
  inboundReadyAt: Date | null;
  inboundConfirmationSentAt: Date | null;
  client: { name: string; email: string } | null;
};

function channelLabel(channel: TicketOriginChannel): string {
  return inboundChannelLabel(channel);
}

function scopedExternalRef(channel: "EMAIL" | "WHATSAPP", ref: string): string {
  if (ref.startsWith("EMAIL:") || ref.startsWith("WHATSAPP:")) return ref;
  return `${channel}:${ref}`;
}

function buildDescription(opts: {
  channel: TicketOriginChannel;
  data: NormalizedInbound;
  transcriptions: string[];
  matched: boolean;
}): string {
  const blocks: string[] = [];
  const body = opts.data.text.trim();
  if (body) blocks.push(body);

  if (opts.transcriptions.length > 0) {
    blocks.push(
      `**Transcripción de nota de voz**\n${opts.transcriptions.map((t) => t.trim()).join("\n\n")}`,
    );
  }

  const senderRows = [
    opts.data.senderName ? `- Nombre: ${opts.data.senderName}` : "",
    opts.data.senderEmail ? `- Email: ${opts.data.senderEmail}` : "",
    opts.data.senderPhone ? `- Teléfono: ${opts.data.senderPhone}` : "",
  ].filter(Boolean);

  blocks.push(
    [
      `**Origen:** ${channelLabel(opts.channel)}`,
      senderRows.length > 0 ? `**Remitente**\n${senderRows.join("\n")}` : "",
      opts.matched
        ? ""
        : "_No se encontró un cliente con estos datos. Vincula la empresa y el cliente desde Editar._",
    ]
      .filter(Boolean)
      .join("\n\n"),
  );

  return blocks.join("\n\n") || "(Sin texto)";
}

function resultFromTicket(
  ticket: InboundTicketRow,
  opts: { duplicate: boolean; confirmationEmailSent: boolean },
): InboundCreateResult {
  const code = ticketCode(ticket.prefix, ticket.number);
  const portalUrl = inboundPortalUrl(APP_URL, ticket.id, ticket.clientId);
  const name = ticket.client?.name ?? ticket.inboundName ?? "ahí";
  return {
    ok: true,
    duplicate: opts.duplicate,
    ticketId: ticket.id,
    code,
    url: portalUrl ?? `${APP_URL}/tickets/${ticket.id}`,
    channel: ticket.originChannel,
    confirmationMessage: inboundConfirmationMessage({
      name,
      code,
      url: portalUrl,
      channel: ticket.originChannel,
    }),
    confirmationEmailSent: opts.confirmationEmailSent,
    matchedClientId: ticket.clientId,
    isDraft: ticket.isDraft,
  };
}

async function findByExternalRef(channel: "EMAIL" | "WHATSAPP", ref: string): Promise<InboundTicketRow | null> {
  const scoped = scopedExternalRef(channel, ref);
  return prisma.ticket.findFirst({
    where: { OR: [{ externalRef: scoped }, { externalRef: ref }] },
    select: TICKET_LOOKUP,
  });
}

async function loadInboundFiles(
  data: NormalizedInbound,
  opts: { transcribe: boolean },
): Promise<{
  loadedAudio: File[];
  loadedFiles: File[];
  loadErrors: string[];
  transcriptions: string[];
}> {
  const { audio, rest } = splitAudioAttachments(data.attachments);
  const loadedAudio: File[] = [];
  const loadedFiles: File[] = [];
  const loadErrors: string[] = [];

  for (const [i, item] of audio.entries()) {
    const loaded = await inboundFileFromInput(item, `nota-de-voz-${i + 1}`);
    if ("error" in loaded) loadErrors.push(loaded.error);
    else loadedAudio.push(loaded.file);
  }
  for (const [i, item] of rest.entries()) {
    const loaded = await inboundFileFromInput(item, `adjunto-${i + 1}`);
    if ("error" in loaded) loadErrors.push(loaded.error);
    else if (isAudioMime(loaded.file.type, loaded.file.name)) loadedAudio.push(loaded.file);
    else loadedFiles.push(loaded.file);
  }

  const transcriptions: string[] = [];
  for (const file of opts.transcribe ? loadedAudio : []) {
    const result = await transcribeAudio(file);
    if (result.ok) transcriptions.push(result.text);
    else transcriptions.push(`_(No se pudo transcribir «${file.name}»: ${result.error})_`);
  }

  return { loadedAudio, loadedFiles, loadErrors, transcriptions };
}

/**
 * Sube los adjuntos que falten y separa los dos tipos de fallo:
 *
 * - `failed`: la subida o el registro no funcionó. Otro intento puede salir
 *   bien, así que el alta queda abierta.
 * - `rejected`: el archivo no cumple las reglas (tipo o tamaño). Reintentar da
 *   lo mismo, así que solo se anota.
 */
async function storeMissingAttachments(opts: {
  ticketId: string;
  createdById: string;
  files: File[];
  assertHeld: AssertLockHeld;
}): Promise<{ failed: string[]; rejected: string[] }> {
  const failed: string[] = [];
  const rejected: string[] = [];
  const valid: File[] = [];
  for (const file of opts.files) {
    const error = validateFile(file);
    if (error) rejected.push(`${file.name}: ${error}`);
    else valid.push(file);
  }
  if (valid.length === 0) return { failed, rejected };

  const stored = await prisma.attachment.findMany({
    where: { entityType: "TICKET", entityId: opts.ticketId, type: "file" },
    select: { fileName: true, storagePath: true },
  });
  const pending = pendingAttachments(await Promise.all(valid.map(fingerprintFile)), stored);

  for (const { file, fingerprint } of pending) {
    await opts.assertHeld();
    try {
      const { errors } = await addFileAttachments({
        entityType: "TICKET",
        entityId: opts.ticketId,
        storageKey: `${opts.ticketId}/${fingerprint}`,
        files: [file],
        uploadedById: opts.createdById,
      });
      failed.push(...errors);
    } catch (err) {
      console.error("[integrations:inbound] attachment upload failed", err);
      failed.push(`${file.name}: No se pudo guardar el adjunto`);
    }
  }
  return { failed, rejected };
}

const UNSAVED_HEADING = "**Adjuntos no guardados**";
const UNSAVED_NOTE = /\n\n\*\*Adjuntos no guardados\*\*(?:\n- .*)+/;

/** Deja en la descripción solo los fallos vigentes: un reintento puede haberlos resuelto. */
async function syncUnsavedNote(ticketId: string, errors: string[]): Promise<void> {
  const current = await prisma.ticket.findUnique({
    where: { id: ticketId },
    select: { description: true },
  });
  if (!current) return;
  const lines = errors.map((e) => `- ${e.replace(/\s+/g, " ")}`).join("\n");
  const note = errors.length > 0 ? `\n\n${UNSAVED_HEADING}\n${lines}` : "";
  const description = UNSAVED_NOTE.test(current.description)
    ? current.description.replace(UNSAVED_NOTE, () => note)
    : current.description + note;
  if (description !== current.description) {
    await prisma.ticket.update({ where: { id: ticketId }, data: { description } });
  }
}

/**
 * Avisa al equipo una sola vez por ticket. La marca es la propia notificación:
 * si algún administrador ya tiene la de este ticket, el aviso salió.
 */
async function notifyTeamOnce(opts: {
  ticket: InboundTicketRow;
  data: NormalizedInbound;
  justCreated: boolean;
  assertHeld: AssertLockHeld;
}): Promise<void> {
  const { ticket, data } = opts;
  const path = `/tickets/${ticket.id}`;
  const admins = await prisma.user.findMany({
    where: { role: "ADMINISTRADOR", isActive: true },
    select: { id: true },
  });
  const adminIds = admins.map((a) => a.id);

  if (adminIds.length > 0) {
    const previous = await prisma.notification.findFirst({
      where: { userId: { in: adminIds }, type: "ticket_new", link: path },
      select: { id: true },
    });
    if (previous) return;
  } else if (!opts.justCreated) {
    // Sin administradores no queda marca. Solo avisa a Google Chat quien creó
    // el ticket, para no repetirlo en cada reintento.
    return;
  }

  await opts.assertHeld();
  const code = ticketCode(ticket.prefix, ticket.number);
  const title = `Nuevo ticket por ${channelLabel(ticket.originChannel)}`;
  const fromLabel = data.senderName || data.senderEmail || data.senderPhone || "remitente desconocido";
  // `notifyMany` también escribe en Google Chat; se omite ahí porque abajo va
  // con su propio texto.
  await notifyMany(
    adminIds,
    "ticket_new",
    title,
    `${fromLabel} escribió: ${code} «${ticket.title}» (borrador)`,
    path,
    true,
  );
  await sendGChatNotification(
    "ticket_new",
    title,
    `${fromLabel} · ${code} · "${ticket.title}" · borrador pendiente de publicar`,
    path,
  );
}

type FinalizeOptions = {
  ticketId: string;
  data: NormalizedInbound;
  loadedAudio: File[];
  loadedFiles: File[];
  loadErrors: string[];
  /** Si esta petición insertó la fila (y no la encontró ya creada). */
  justCreated: boolean;
};

type FinalizeResult = { ticket: InboundTicketRow; confirmationEmailSent: boolean };

/**
 * Termina el alta con un bloqueo por ticket, para que dos peticiones con el
 * mismo `externalRef` no suban ni avisen dos veces. Sin `externalRef` nadie
 * más puede llegar a este ticket y no hace falta bloquear.
 */
function finalizeInboundTicket(opts: FinalizeOptions): Promise<FinalizeResult> {
  if (!opts.data.externalRef) return finalizeWithLock(opts, async () => {});
  return withAdvisoryLock(`inbound-ticket:${opts.ticketId}`, (assertHeld) =>
    finalizeWithLock(opts, assertHeld),
  );
}

async function finalizeWithLock(opts: FinalizeOptions, assertHeld: AssertLockHeld): Promise<FinalizeResult> {
  // Se lee aquí, con el bloqueo ya tomado: mientras se esperaba, otra petición
  // pudo terminar el alta o parte de ella.
  const ticket: InboundTicketRow | null = await prisma.ticket.findUnique({
    where: { id: opts.ticketId },
    select: TICKET_LOOKUP,
  });
  if (!ticket) throw new Error(`El ticket inbound ${opts.ticketId} ya no existe`);
  if (ticket.inboundReadyAt) {
    return { ticket, confirmationEmailSent: Boolean(ticket.inboundConfirmationSentAt) };
  }

  const { failed, rejected } = await storeMissingAttachments({
    ticketId: ticket.id,
    createdById: ticket.createdById,
    files: [...opts.loadedFiles, ...opts.loadedAudio],
    assertHeld,
  });

  // Los `loadErrors` (el adjunto no se pudo descargar o leer) no dejan el alta
  // abierta. Casi siempre son definitivos —enlace caducado, host bloqueado,
  // base64 roto, tamaño— y el ticket no se cerraría nunca. Quedan anotados en
  // la descripción, y si hay un reintento por otro motivo se vuelven a probar.
  // Si ya está todo guardado, el fallo es de un enlace que caducó después.
  const storedCount =
    opts.loadErrors.length > 0
      ? await prisma.attachment.count({ where: { entityType: "TICKET", entityId: ticket.id, type: "file" } })
      : 0;
  const loadErrors = storedCount >= opts.data.attachments.length ? [] : opts.loadErrors;
  await syncUnsavedNote(ticket.id, [...loadErrors, ...rejected, ...failed]);

  const confirmTo =
    normalizeEmail(ticket.client?.email) ?? opts.data.senderEmail ?? normalizeEmail(ticket.inboundEmail);

  let confirmationSentAt = ticket.inboundConfirmationSentAt;
  // Sin destinatario no hay nada que enviar, y eso no es un fallo.
  let emailFailed = false;
  if (confirmTo && !confirmationSentAt) {
    await assertHeld();
    try {
      await sendInboundTicketConfirmationEmail(
        { name: ticket.client?.name ?? opts.data.senderName ?? ticket.inboundName ?? "ahí", email: confirmTo },
        {
          code: ticketCode(ticket.prefix, ticket.number),
          title: ticket.title,
          url: inboundPortalUrl(APP_URL, ticket.id, ticket.clientId),
          channelLabel: channelLabel(ticket.originChannel),
        },
      );
      confirmationSentAt = new Date();
    } catch (err) {
      emailFailed = true;
      console.error("[integrations:inbound] confirmation email failed", err);
    }
    if (confirmationSentAt) await markConfirmationSent(ticket.id, confirmationSentAt);
  }

  await notifyTeamOnce({ ticket, data: opts.data, justCreated: opts.justCreated, assertHeld });

  if (failed.length === 0 && !emailFailed) {
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { inboundReadyAt: new Date() },
    });
  } else {
    console.error("[integrations:inbound] partial failure, retry can resume", {
      ticketId: ticket.id,
      attachmentErrors: failed,
      emailFailed,
    });
  }

  return { ticket, confirmationEmailSent: Boolean(confirmationSentAt) };
}

/**
 * Registra el envío. Se insiste porque el correo ya salió: sin esta marca, el
 * siguiente reintento lo mandaría otra vez.
 */
async function markConfirmationSent(ticketId: string, sentAt: Date): Promise<void> {
  const maxAttempts = 3;
  for (let attempt = 1; ; attempt++) {
    try {
      await prisma.ticket.update({
        where: { id: ticketId },
        data: { inboundConfirmationSentAt: sentAt },
      });
      return;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 200));
    }
  }
}

async function createTicketRow(opts: {
  channel: "EMAIL" | "WHATSAPP";
  data: NormalizedInbound;
  title: string;
  description: string;
  createdById: string;
  clientId: string | null;
  planId: string | null;
  siteId: string | null;
  prefix: string;
  reviewerId: string | null;
  externalRef: string | null;
}): Promise<{ ticket: InboundTicketRow; created: boolean }> {
  const maxAttempts = 5;
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const ticket = await prisma.$transaction(async (tx) => {
        const last = await tx.ticket.findFirst({
          where: { prefix: opts.prefix },
          orderBy: { number: "desc" },
          select: { number: true },
        });
        return tx.ticket.create({
          data: {
            title: opts.title,
            description: opts.description,
            status: "POR_ASIGNAR",
            priority: "MEDIA",
            isDraft: true,
            originChannel: opts.channel,
            createdById: opts.createdById,
            clientId: opts.clientId,
            planId: opts.planId,
            siteId: opts.siteId,
            prefix: opts.prefix,
            number: (last?.number ?? 0) + 1,
            inboundName: opts.data.senderName,
            inboundEmail: opts.data.senderEmail,
            inboundPhone: opts.data.senderPhone,
            externalRef: opts.externalRef,
            ...(opts.reviewerId ? { reviewers: { connect: [{ id: opts.reviewerId }] } } : {}),
          },
          select: TICKET_LOOKUP,
        });
      });
      return { ticket, created: true };
    } catch (err) {
      lastError = err;
      if (!isUniqueViolation(err)) throw err;
      // Otro alta se llevó el consecutivo: se pide el siguiente.
      if (ticketUniqueClash(err) === "number") continue;
      // Chocó `external_ref`, o Prisma no dice qué fue: si el ticket ya existe,
      // otra petición con la misma referencia ganó la carrera.
      if (opts.externalRef) {
        const existing = await findByExternalRef(opts.channel, opts.data.externalRef ?? opts.externalRef);
        if (existing) return { ticket: existing, created: false };
      }
    }
  }
  throw lastError;
}

export async function createInboundDraftTicket(
  channel: "EMAIL" | "WHATSAPP",
  data: NormalizedInbound,
): Promise<InboundCreateResult> {
  if (data.externalRef) {
    const existing = await findByExternalRef(channel, data.externalRef);
    if (existing?.inboundReadyAt) {
      return resultFromTicket(existing, {
        duplicate: true,
        confirmationEmailSent: Boolean(existing.inboundConfirmationSentAt),
      });
    }
    if (existing) {
      // La transcripción ya está en la descripción desde que se creó la fila.
      const { loadedAudio, loadedFiles, loadErrors } = await loadInboundFiles(data, { transcribe: false });
      const { ticket, confirmationEmailSent } = await finalizeInboundTicket({
        ticketId: existing.id,
        data,
        loadedAudio,
        loadedFiles,
        loadErrors,
        justCreated: false,
      });
      return resultFromTicket(ticket, { duplicate: true, confirmationEmailSent });
    }
  }

  const match = await matchInboundSender({ email: data.senderEmail, phone: data.senderPhone });
  const fallback = match.clientId ? null : await inboundFallbackAuthor();
  const createdById = match.clientId ?? fallback?.id;
  if (!createdById) {
    return { ok: false, status: 500, error: "No hay un administrador activo al que atribuir el ticket" };
  }

  const loaded = await loadInboundFiles(data, { transcribe: true });

  const titleSource =
    data.subject?.trim() ||
    data.text.trim().split("\n")[0] ||
    loaded.transcriptions.find((t) => !t.startsWith("_(")) ||
    (channel === "WHATSAPP" ? "Mensaje de WhatsApp" : "Correo de soporte");
  const title = titleSource.slice(0, 200);

  const prefix = ticketPrefix(match.companyName);
  const description = buildDescription({
    channel,
    data,
    transcriptions: loaded.transcriptions,
    matched: Boolean(match.clientId),
  });

  const storedRef = data.externalRef ? scopedExternalRef(channel, data.externalRef) : null;
  // El cliente no revisa su propio ticket. Si no hubo coincidencia, el staff
  // al que se atribuye queda como revisor, igual que en un ticket de la app.
  const reviewerId = match.clientId ? null : createdById;

  const row = await createTicketRow({
    channel,
    data,
    title,
    description,
    createdById,
    clientId: match.clientId,
    planId: match.planId,
    siteId: match.siteId,
    prefix,
    reviewerId,
    externalRef: storedRef,
  });

  // También pasa por aquí quien perdió la carrera del insert: bajo el bloqueo
  // se ve qué dejó hecho la otra petición.
  const { ticket, confirmationEmailSent } = await finalizeInboundTicket({
    ticketId: row.ticket.id,
    data,
    loadedAudio: loaded.loadedAudio,
    loadedFiles: loaded.loadedFiles,
    loadErrors: loaded.loadErrors,
    justCreated: row.created,
  });

  return resultFromTicket(ticket, { duplicate: !row.created, confirmationEmailSent });
}
