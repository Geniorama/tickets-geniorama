/**
 * Convierte un correo o WhatsApp ya normalizado en un ticket borrador.
 *
 * El ticket nace en borrador para que el equipo revise remitente, empresa y
 * plan antes de publicarlo. Aun así recibe código: el cliente lo necesita en
 * la confirmación. Los borradores personales de la app siguen sin número
 * hasta publicarse.
 */

import { prisma } from "@/lib/prisma";
import { addFileAttachments } from "@/lib/attachments";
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

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "P2002";
}

function uniqueTargets(err: unknown): string[] {
  if (typeof err !== "object" || err === null || !("meta" in err)) return [];
  const target = (err as { meta?: { target?: unknown } }).meta?.target;
  if (Array.isArray(target)) return target.map(String);
  if (typeof target === "string") return [target];
  return [];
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

async function loadInboundFiles(data: NormalizedInbound): Promise<{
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
  for (const file of loadedAudio) {
    const result = await transcribeAudio(file);
    if (result.ok) transcriptions.push(result.text);
    else transcriptions.push(`_(No se pudo transcribir «${file.name}»: ${result.error})_`);
  }

  return { loadedAudio, loadedFiles, loadErrors, transcriptions };
}

async function storeAttachments(opts: {
  ticketId: string;
  createdById: string;
  files: File[];
}): Promise<string[]> {
  if (opts.files.length === 0) return [];
  try {
    const uploaded = await addFileAttachments({
      entityType: "TICKET",
      entityId: opts.ticketId,
      storageKey: opts.ticketId,
      files: opts.files,
      uploadedById: opts.createdById,
    });
    return uploaded.errors;
  } catch (err) {
    console.error("[integrations:inbound] attachment upload failed", err);
    return ["No se pudieron guardar los adjuntos"];
  }
}

async function finalizeInboundTicket(opts: {
  ticket: InboundTicketRow;
  data: NormalizedInbound;
  loadedAudio: File[];
  loadedFiles: File[];
  loadErrors: string[];
  notifyTeam: boolean;
}): Promise<{ confirmationEmailSent: boolean }> {
  const existingAttachments = await prisma.attachment.count({
    where: { entityType: "TICKET", entityId: opts.ticket.id },
  });

  const loadErrors = [...opts.loadErrors];
  if (existingAttachments === 0) {
    const uploadErrors = await storeAttachments({
      ticketId: opts.ticket.id,
      createdById: opts.ticket.createdById,
      files: [...opts.loadedFiles, ...opts.loadedAudio],
    });
    loadErrors.push(...uploadErrors);
  }

  if (loadErrors.length > 0) {
    const current = await prisma.ticket.findUnique({
      where: { id: opts.ticket.id },
      select: { description: true },
    });
    if (current && !current.description.includes("**Adjuntos no guardados**")) {
      await prisma.ticket.update({
        where: { id: opts.ticket.id },
        data: {
          description: `${current.description}\n\n**Adjuntos no guardados**\n${loadErrors.map((e) => `- ${e}`).join("\n")}`,
        },
      });
    }
  }

  const code = ticketCode(opts.ticket.prefix, opts.ticket.number);
  const path = `/tickets/${opts.ticket.id}`;
  const portalUrl = inboundPortalUrl(APP_URL, opts.ticket.id, opts.ticket.clientId);
  const displayName = opts.ticket.client?.name ?? opts.data.senderName ?? opts.ticket.inboundName ?? "ahí";
  const confirmTo =
    normalizeEmail(opts.ticket.client?.email) ??
    opts.data.senderEmail ??
    normalizeEmail(opts.ticket.inboundEmail);

  let confirmationEmailSent = Boolean(opts.ticket.inboundConfirmationSentAt);
  if (confirmTo && !opts.ticket.inboundConfirmationSentAt) {
    try {
      await sendInboundTicketConfirmationEmail(
        { name: displayName, email: confirmTo },
        {
          code,
          title: opts.ticket.title,
          url: portalUrl,
          channelLabel: channelLabel(opts.ticket.originChannel),
        },
      );
      confirmationEmailSent = true;
      await prisma.ticket.update({
        where: { id: opts.ticket.id },
        data: { inboundConfirmationSentAt: new Date() },
      });
    } catch (err) {
      console.error("[integrations:inbound] confirmation email failed", err);
    }
  }

  if (opts.notifyTeam) {
    const admins = await prisma.user.findMany({
      where: { role: "ADMINISTRADOR", isActive: true },
      select: { id: true },
    });
    const fromLabel =
      opts.data.senderName || opts.data.senderEmail || opts.data.senderPhone || "remitente desconocido";
    await notifyMany(
      admins.map((a) => a.id),
      "ticket_new",
      `Nuevo ticket por ${channelLabel(opts.ticket.originChannel)}`,
      `${fromLabel} escribió: ${code} «${opts.ticket.title}» (borrador)`,
      path,
    );
    await sendGChatNotification(
      "ticket_new",
      `Nuevo ticket por ${channelLabel(opts.ticket.originChannel)}`,
      `${fromLabel} · ${code} · "${opts.ticket.title}" · borrador pendiente de publicar`,
      path,
    );
  }

  const attachmentsFailed = loadErrors.some((e) => e.includes("No se pudieron guardar"));
  if (!attachmentsFailed) {
    await prisma.ticket.update({
      where: { id: opts.ticket.id },
      data: { inboundReadyAt: new Date() },
    });
  } else {
    console.error("[integrations:inbound] partial failure, retry can resume", {
      ticketId: opts.ticket.id,
      loadErrors,
    });
  }

  return { confirmationEmailSent };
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
      const targets = uniqueTargets(err);
      const refClash = targets.some((t) => t.includes("external_ref") || t.includes("externalRef"));
      if (refClash && opts.externalRef) {
        const existing = await findByExternalRef(opts.channel, opts.data.externalRef ?? opts.externalRef);
        if (existing) return { ticket: existing, created: false };
      }
      const numberClash = targets.some((t) => t.includes("prefix") || t.includes("number"));
      if (numberClash || targets.length === 0) continue;
      throw err;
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
      const loaded = await loadInboundFiles(data);
      const finalized = await finalizeInboundTicket({
        ticket: existing,
        data,
        ...loaded,
        notifyTeam: false,
      });
      return resultFromTicket(existing, {
        duplicate: true,
        confirmationEmailSent: finalized.confirmationEmailSent,
      });
    }
  }

  const match = await matchInboundSender({ email: data.senderEmail, phone: data.senderPhone });
  const fallback = match.clientId ? null : await inboundFallbackAuthor();
  const createdById = match.clientId ?? fallback?.id;
  if (!createdById) {
    return { ok: false, status: 500, error: "No hay un administrador activo al que atribuir el ticket" };
  }

  const loaded = await loadInboundFiles(data);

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

  let created: { ticket: InboundTicketRow; created: boolean };
  try {
    created = await createTicketRow({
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
  } catch (err) {
    if (data.externalRef && isUniqueViolation(err)) {
      const existing = await findByExternalRef(channel, data.externalRef);
      if (existing) {
        if (existing.inboundReadyAt) {
          return resultFromTicket(existing, {
            duplicate: true,
            confirmationEmailSent: Boolean(existing.inboundConfirmationSentAt),
          });
        }
        const finalized = await finalizeInboundTicket({
          ticket: existing,
          data,
          ...loaded,
          notifyTeam: false,
        });
        return resultFromTicket(existing, {
          duplicate: true,
          confirmationEmailSent: finalized.confirmationEmailSent,
        });
      }
    }
    throw err;
  }

  if (!created.created && created.ticket.inboundReadyAt) {
    return resultFromTicket(created.ticket, {
      duplicate: true,
      confirmationEmailSent: Boolean(created.ticket.inboundConfirmationSentAt),
    });
  }

  const finalized = await finalizeInboundTicket({
    ticket: created.ticket,
    data,
    ...loaded,
    notifyTeam: created.created,
  });

  return resultFromTicket(created.ticket, {
    duplicate: !created.created,
    confirmationEmailSent: finalized.confirmationEmailSent,
  });
}
