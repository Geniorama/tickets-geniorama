/**
 * Normaliza los cuerpos que n8n puede mandar: un JSON propio, el nodo de
 * correo, Evolution API o Meta Cloud API.
 */

import { z } from "zod";
import type { InboundFileInput } from "@/lib/inbound/files";
import { isAudioMime, normalizeMime } from "@/lib/inbound/files";
import { normalizeEmail, normalizeInboundPhone, phoneFromWhatsAppField, phoneFromWhatsAppJids } from "@/lib/inbound/normalize";

export type NormalizedInbound = {
  externalRef: string | null;
  senderName: string | null;
  senderEmail: string | null;
  senderPhone: string | null;
  subject: string | null;
  text: string;
  attachments: InboundFileInput[];
};

const fileSchema = z
  .object({
    filename: z.string().optional(),
    fileName: z.string().optional(),
    name: z.string().optional(),
    mimeType: z.string().optional(),
    mimetype: z.string().optional(),
    contentType: z.string().optional(),
    type: z.string().optional(),
    base64: z.string().optional(),
    data: z.string().optional(),
    content: z.string().optional(),
    encoding: z.string().optional(),
    url: z.string().optional(),
    href: z.string().optional(),
  })
  .passthrough();

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number") return String(value);
  return null;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function parseFromHeader(raw: string): { name: string | null; email: string | null } {
  const angle = /^(?:"?([^"<]*)"?\s*)?<([^>]+)>$/.exec(raw.trim());
  if (angle) {
    return { name: angle[1]?.trim() || null, email: normalizeEmail(angle[2]) };
  }
  return { name: null, email: normalizeEmail(raw) };
}

function fileFromUnknown(value: unknown): InboundFileInput | null {
  const parsed = fileSchema.safeParse(value);
  if (!parsed.success) return null;
  const f = parsed.data;
  const base64 = f.base64 ?? f.data ?? (f.encoding?.toLowerCase() === "base64" ? f.content : undefined) ?? f.content;
  const url = f.url ?? f.href;
  if (!base64 && !url) return null;
  return {
    filename: f.filename ?? f.fileName ?? f.name ?? null,
    mimeType: f.mimeType ?? f.mimetype ?? f.contentType ?? f.type ?? null,
    base64: base64 ?? null,
    url: url ?? null,
    content: f.content ?? null,
    encoding: f.encoding ?? null,
  };
}

function collectFiles(value: unknown): InboundFileInput[] {
  if (!value) return [];
  if (Array.isArray(value)) return value.flatMap((item) => {
    const file = fileFromUnknown(item);
    return file ? [file] : [];
  });
  const single = fileFromUnknown(value);
  return single ? [single] : [];
}

function unwrapN8n(body: unknown): unknown {
  const rec = asRecord(body);
  if (!rec) return body;
  if (rec.body && (asRecord(rec.body) || Array.isArray(rec.body))) return rec.body;
  if (rec.json && asRecord(rec.json)) return rec.json;
  return body;
}

function emailFromUnknown(value: unknown): { name: string | null; email: string | null } {
  if (typeof value === "string") return parseFromHeader(value);
  const rec = asRecord(value);
  if (!rec) return { name: null, email: null };

  const nestedValue = rec.value;
  if (Array.isArray(nestedValue) && nestedValue[0]) {
    return emailFromUnknown(nestedValue[0]);
  }

  const email =
    normalizeEmail(asString(rec.email) ?? asString(rec.address) ?? asString(rec.mail)) ??
    (typeof rec.text === "string" ? parseFromHeader(rec.text).email : null);
  const name = asString(rec.name) ?? (typeof rec.text === "string" ? parseFromHeader(rec.text).name : null);
  return { name, email };
}

export function parseEmailPayload(raw: unknown): { ok: true; data: NormalizedInbound } | { ok: false; error: string } {
  const body = unwrapN8n(raw);
  const rec = asRecord(body);
  if (!rec) return { ok: false, error: "El cuerpo debe ser un objeto JSON" };

  const from = emailFromUnknown(rec.from ?? rec.sender ?? rec.replyTo);
  const senderRec = asRecord(rec.sender);
  const senderName = asString(rec.fromName) ?? from.name ?? asString(senderRec?.name) ?? asString(rec.name);
  const senderEmail =
    from.email ??
    normalizeEmail(asString(rec.fromEmail) ?? asString(rec.email) ?? asString(senderRec?.email));

  const subject = asString(rec.subject) ?? asString(rec.title);
  const text =
    asString(rec.text) ??
    asString(rec.body) ??
    asString(rec.message) ??
    asString(rec.textPlain) ??
    (asString(rec.html) ? stripHtml(String(rec.html)) : null) ??
    (asString(rec.htmlBody) ? stripHtml(String(rec.htmlBody)) : null) ??
    "";

  if (!senderEmail && !senderName) {
    return { ok: false, error: "Falta el remitente (from / email)" };
  }
  if (!subject && !text) {
    return { ok: false, error: "El correo no trae asunto ni cuerpo" };
  }

  const attachments = [
    ...collectFiles(rec.attachments),
    ...collectFiles(rec.files),
    ...collectFiles(rec.attachment),
  ];

  return {
    ok: true,
    data: {
      externalRef: asString(rec.externalRef) ?? asString(rec.messageId) ?? asString(rec.message_id),
      senderName,
      senderEmail,
      senderPhone: normalizeInboundPhone(asString(rec.phone) ?? asString(senderRec?.phone)),
      subject,
      text,
      attachments,
    },
  };
}

function evolutionText(message: Record<string, unknown>): string {
  const conversation = asString(message.conversation);
  if (conversation) return conversation;
  const extended = asRecord(message.extendedTextMessage);
  if (extended) return asString(extended.text) ?? "";
  const image = asRecord(message.imageMessage);
  if (image) return asString(image.caption) ?? "";
  const video = asRecord(message.videoMessage);
  if (video) return asString(video.caption) ?? "";
  const doc = asRecord(message.documentMessage);
  if (doc) return asString(doc.caption) ?? asString(doc.fileName) ?? "";
  return "";
}

function evolutionMedia(message: Record<string, unknown>, base64?: string | null): InboundFileInput[] {
  const kinds: { key: string; fallback: string }[] = [
    { key: "imageMessage", fallback: "imagen" },
    { key: "videoMessage", fallback: "video" },
    { key: "audioMessage", fallback: "nota-de-voz" },
    { key: "documentMessage", fallback: "documento" },
    { key: "stickerMessage", fallback: "sticker" },
  ];
  const files: InboundFileInput[] = [];
  for (const { key, fallback } of kinds) {
    const media = asRecord(message[key]);
    if (!media) continue;
    files.push({
      filename: asString(media.fileName) ?? asString(media.filename) ?? fallback,
      mimeType: asString(media.mimetype) ?? asString(media.mimeType),
      url: asString(media.url) ?? asString(media.mediaUrl),
      base64: asString(media.base64) ?? base64 ?? asString(message.base64),
    });
  }
  return files.filter((f) => f.base64 || f.url);
}

function parseEvolution(rec: Record<string, unknown>): NormalizedInbound | null {
  const data = asRecord(rec.data) ?? rec;
  const key = asRecord(data.key);
  const message = asRecord(data.message);
  if (!message && !asString(data.conversation)) return null;

  const phone = phoneFromWhatsAppJids([
    asString(key?.remoteJidAlt),
    asString(data.remoteJidAlt),
    asString(key?.senderPn),
    asString(data.senderPn),
    asString(key?.participantAlt),
    asString(data.participantAlt),
    asString(key?.participant),
    asString(data.participant),
    asString(key?.remoteJid),
    asString(data.remoteJid),
    asString(rec.from),
  ]);
  const msg = message ?? data;
  const text = evolutionText(msg) || asString(data.body) || asString(rec.text) || "";
  const attachments = evolutionMedia(msg, asString(data.base64) ?? asString(rec.base64));

  if (!phone && attachments.length === 0 && !text) return null;

  return {
    externalRef: asString(key?.id) ?? asString(data.id) ?? asString(rec.externalRef),
    senderName: asString(data.pushName) ?? asString(rec.pushName) ?? asString(rec.name),
    senderEmail: normalizeEmail(asString(rec.email)),
    senderPhone: phone,
    subject: null,
    text,
    attachments,
  };
}

function parseMeta(rec: Record<string, unknown>): NormalizedInbound | null {
  const entry = Array.isArray(rec.entry) ? rec.entry[0] : null;
  const entryRec = asRecord(entry);
  const changes = entryRec && Array.isArray(entryRec.changes) ? entryRec.changes[0] : rec.changes;
  const changeRec = asRecord(Array.isArray(changes) ? changes[0] : changes);
  const value = asRecord(changeRec?.value) ?? asRecord(rec.value) ?? rec;
  const messages = Array.isArray(value.messages) ? value.messages : null;
  if (!messages || messages.length === 0) return null;

  const message = asRecord(messages[0]);
  if (!message) return null;
  const contacts = Array.isArray(value.contacts) ? asRecord(value.contacts[0]) : null;
  const profile = asRecord(contacts?.profile);

  const type = asString(message.type) ?? "text";
  const textObj = asRecord(message.text);
  const mediaObj = asRecord(message[type]);
  const text =
    asString(textObj?.body) ??
    asString(mediaObj?.caption) ??
    asString(message.caption) ??
    "";

  const attachments: InboundFileInput[] = [];
  if (mediaObj && type !== "text") {
    attachments.push({
      filename: asString(mediaObj.filename) ?? asString(mediaObj.fileName) ?? type,
      mimeType: asString(mediaObj.mime_type) ?? asString(mediaObj.mimeType),
      url: asString(mediaObj.url) ?? asString(mediaObj.link),
      base64: asString(mediaObj.base64) ?? asString(rec.base64),
    });
  }

  return {
    externalRef: asString(message.id) ?? asString(rec.externalRef),
    senderName: asString(profile?.name) ?? asString(rec.name),
    senderEmail: normalizeEmail(asString(rec.email)),
    senderPhone:
      phoneFromWhatsAppField(asString(message.from)) ??
      phoneFromWhatsAppField(asString(contacts?.wa_id)),
    subject: null,
    text,
    attachments: attachments.filter((f) => f.base64 || f.url),
  };
}

function parseCanonicalWhatsApp(rec: Record<string, unknown>): NormalizedInbound | null {
  const fromRec = asRecord(rec.from) ?? asRecord(rec.sender) ?? asRecord(rec.client);
  const phone = phoneFromWhatsAppField(
    asString(rec.phone) ??
      asString(rec.fromPhone) ??
      asString(fromRec?.phone) ??
      (typeof rec.from === "string" ? rec.from : null),
  );
  const text =
    asString(rec.text) ??
    asString(rec.body) ??
    asString(rec.message) ??
    asString(rec.caption) ??
    "";
  const attachments = [
    ...collectFiles(rec.attachments),
    ...collectFiles(rec.files),
    ...collectFiles(rec.media),
    ...collectFiles(rec.audio),
    ...collectFiles(rec.voice),
  ];

  if (!phone && !normalizeEmail(asString(rec.email) ?? asString(fromRec?.email)) && !text && attachments.length === 0) {
    return null;
  }

  return {
    externalRef: asString(rec.externalRef) ?? asString(rec.messageId) ?? asString(rec.id),
    senderName: asString(rec.name) ?? asString(fromRec?.name) ?? asString(rec.pushName),
    senderEmail: normalizeEmail(asString(rec.email) ?? asString(fromRec?.email)),
    senderPhone: phone,
    subject: asString(rec.subject),
    text,
    attachments,
  };
}

export function parseWhatsAppPayload(raw: unknown): { ok: true; data: NormalizedInbound } | { ok: false; error: string } {
  const body = unwrapN8n(raw);
  const rec = asRecord(body);
  if (!rec) return { ok: false, error: "El cuerpo debe ser un objeto JSON" };

  const data =
    parseMeta(rec) ??
    parseEvolution(rec) ??
    parseCanonicalWhatsApp(rec);

  if (!data) return { ok: false, error: "No se reconoció el payload de WhatsApp" };
  if (!data.senderPhone && !data.senderEmail) {
    return { ok: false, error: "Falta el teléfono o el correo del remitente" };
  }
  if (!data.text && data.attachments.length === 0) {
    return { ok: false, error: "El mensaje no trae texto ni adjuntos" };
  }
  return { ok: true, data };
}

export function splitAudioAttachments(attachments: InboundFileInput[]): {
  audio: InboundFileInput[];
  rest: InboundFileInput[];
} {
  const audio: InboundFileInput[] = [];
  const rest: InboundFileInput[] = [];
  for (const file of attachments) {
    if (isAudioMime(file.mimeType, file.filename) || normalizeMime(file.mimeType).startsWith("audio/")) {
      audio.push(file);
    } else {
      rest.push(file);
    }
  }
  return { audio, rest };
}
