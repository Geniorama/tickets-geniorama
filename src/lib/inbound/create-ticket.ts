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

function confirmationMessage(opts: {
  name: string;
  code: string;
  url: string;
  channel: TicketOriginChannel;
}): string {
  const canal = opts.channel === "WHATSAPP" ? "WhatsApp" : "correo";
  return (
    `Hola ${opts.name}, recibimos tu mensaje por ${canal}. ` +
    `Tu ticket es ${opts.code}. Puedes seguirlo aquí: ${opts.url}`
  );
}

function channelLabel(channel: TicketOriginChannel): string {
  return channel === "WHATSAPP" ? "WhatsApp" : "correo";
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

function existingResponse(
  ticket: {
    id: string;
    prefix: string | null;
    number: number;
    originChannel: TicketOriginChannel;
    inboundName: string | null;
    clientId: string | null;
    client: { name: string } | null;
    isDraft: boolean;
  },
): InboundCreateResult {
  const code = ticketCode(ticket.prefix, ticket.number);
  const url = `${APP_URL}/tickets/${ticket.id}`;
  const name = ticket.client?.name ?? ticket.inboundName ?? "ahí";
  return {
    ok: true,
    duplicate: true,
    ticketId: ticket.id,
    code,
    url,
    channel: ticket.originChannel,
    confirmationMessage: confirmationMessage({ name, code, url, channel: ticket.originChannel }),
    confirmationEmailSent: false,
    matchedClientId: ticket.clientId,
    isDraft: ticket.isDraft,
  };
}

export async function createInboundDraftTicket(
  channel: "EMAIL" | "WHATSAPP",
  data: NormalizedInbound,
): Promise<InboundCreateResult> {
  if (data.externalRef) {
    const existing = await prisma.ticket.findUnique({
      where: { externalRef: data.externalRef },
      select: {
        id: true,
        prefix: true,
        number: true,
        originChannel: true,
        inboundName: true,
        clientId: true,
        isDraft: true,
        client: { select: { name: true } },
      },
    });
    if (existing) return existingResponse(existing);
  }

  const match = await matchInboundSender({ email: data.senderEmail, phone: data.senderPhone });
  const fallback = match.clientId ? null : await inboundFallbackAuthor();
  const createdById = match.clientId ?? fallback?.id;
  if (!createdById) {
    return { ok: false, status: 500, error: "No hay un administrador activo al que atribuir el ticket" };
  }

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

  const titleSource =
    data.subject?.trim() ||
    data.text.trim().split("\n")[0] ||
    transcriptions.find((t) => !t.startsWith("_(")) ||
    (channel === "WHATSAPP" ? "Mensaje de WhatsApp" : "Correo de soporte");
  const title = titleSource.slice(0, 200);

  const prefix = ticketPrefix(match.companyName);
  const description = buildDescription({
    channel,
    data,
    transcriptions,
    matched: Boolean(match.clientId),
  });

  let ticket;
  try {
    ticket = await prisma.$transaction(async (tx) => {
      const last = await tx.ticket.findFirst({
        where: { prefix },
        orderBy: { number: "desc" },
        select: { number: true },
      });
      return tx.ticket.create({
        data: {
          title,
          description,
          status: "POR_ASIGNAR",
          priority: "MEDIA",
          isDraft: true,
          originChannel: channel,
          createdById,
          clientId: match.clientId,
          planId: match.planId,
          siteId: match.siteId,
          prefix,
          // El código viaja en la confirmación al cliente, así que se asigna ya.
          number: (last?.number ?? 0) + 1,
          inboundName: data.senderName,
          inboundEmail: data.senderEmail,
          inboundPhone: data.senderPhone,
          externalRef: data.externalRef,
          reviewers: { connect: [{ id: createdById }] },
        },
      });
    });
  } catch (err) {
    if (data.externalRef && typeof err === "object" && err && "code" in err && err.code === "P2002") {
      const existing = await prisma.ticket.findUnique({
        where: { externalRef: data.externalRef },
        select: {
          id: true,
          prefix: true,
          number: true,
          originChannel: true,
          inboundName: true,
          clientId: true,
          isDraft: true,
          client: { select: { name: true } },
        },
      });
      if (existing) return existingResponse(existing);
    }
    throw err;
  }

  const filesToStore = [...loadedFiles, ...loadedAudio];
  if (filesToStore.length > 0) {
    const uploaded = await addFileAttachments({
      entityType: "TICKET",
      entityId: ticket.id,
      storageKey: ticket.id,
      files: filesToStore,
      uploadedById: createdById,
    });
    if (uploaded.errors.length > 0) loadErrors.push(...uploaded.errors);
  }

  if (loadErrors.length > 0) {
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: {
        description: `${description}\n\n**Adjuntos no guardados**\n${loadErrors.map((e) => `- ${e}`).join("\n")}`,
      },
    });
  }

  const code = ticketCode(ticket.prefix, ticket.number);
  const path = `/tickets/${ticket.id}`;
  const url = `${APP_URL}${path}`;
  const displayName = match.clientName ?? data.senderName ?? "ahí";
  const message = confirmationMessage({ name: displayName, code, url, channel });

  const confirmTo = normalizeEmail(match.clientEmail) ?? data.senderEmail;
  let confirmationEmailSent = false;
  if (confirmTo) {
    try {
      await sendInboundTicketConfirmationEmail(
        { name: displayName, email: confirmTo },
        { code, title, url, channelLabel: channelLabel(channel) },
      );
      confirmationEmailSent = true;
    } catch (err) {
      console.error("[integrations:inbound] confirmation email failed", err);
    }
  }

  const admins = await prisma.user.findMany({
    where: { role: "ADMINISTRADOR", isActive: true },
    select: { id: true },
  });
  const fromLabel = data.senderName || data.senderEmail || data.senderPhone || "remitente desconocido";
  await notifyMany(
    admins.map((a) => a.id),
    "ticket_new",
    `Nuevo ticket por ${channelLabel(channel)}`,
    `${fromLabel} escribió: ${code} «${title}» (borrador)`,
    path,
  );
  await sendGChatNotification(
    "ticket_new",
    `Nuevo ticket por ${channelLabel(channel)}`,
    `${fromLabel} · ${code} · "${title}" · borrador pendiente de publicar`,
    path,
  );

  return {
    ok: true,
    duplicate: false,
    ticketId: ticket.id,
    code,
    url,
    channel,
    confirmationMessage: message,
    confirmationEmailSent,
    matchedClientId: match.clientId,
    isDraft: true,
  };
}
