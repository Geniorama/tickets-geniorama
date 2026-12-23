/**
 * Adjuntos que llegan por el webhook de n8n: base64 o una URL descargable.
 *
 * Se convierten a `File` para reutilizar `addFileAttachments` y la subida a R2.
 */

import { MAX_FILE_BYTES, MAX_VIDEO_BYTES } from "@/lib/file-rules";

const MAX_DOWNLOAD_BYTES = MAX_VIDEO_BYTES;
const DOWNLOAD_TIMEOUT_MS = 20_000;

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/x-msvideo": "avi",
  "application/pdf": "pdf",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/opus": "ogg",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "application/zip": "zip",
};

export type InboundFileInput = {
  filename?: string | null;
  mimeType?: string | null;
  base64?: string | null;
  url?: string | null;
  content?: string | null;
  encoding?: string | null;
};

export function normalizeMime(mime: string | null | undefined): string {
  return (mime ?? "").split(";")[0].trim().toLowerCase();
}

export function isAudioMime(mime: string | null | undefined, filename?: string | null): boolean {
  const type = normalizeMime(mime);
  if (type.startsWith("audio/")) return true;
  const name = (filename ?? "").toLowerCase();
  return /\.(ogg|oga|opus|mp3|m4a|aac|wav|webm)$/.test(name);
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

function filenameFor(input: InboundFileInput, mime: string, fallback: string): string {
  const raw = input.filename?.trim();
  if (raw) return raw.slice(0, 180);
  const ext = EXT_BY_MIME[mime] ?? "bin";
  return `${fallback}.${ext}`;
}

function decodeBase64(raw: string): Buffer | null {
  const cleaned = raw.replace(/^data:[^;]+;base64,/, "").replace(/\s/g, "");
  if (!cleaned) return null;
  try {
    return Buffer.from(cleaned, "base64");
  } catch {
    return null;
  }
}

async function downloadUrl(url: string): Promise<{ buffer: Buffer; mime: string } | { error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { error: "URL de adjunto no válida" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { error: "Solo se descargan adjuntos http(s)" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(parsed, { signal: controller.signal, redirect: "follow" });
    if (!res.ok) return { error: `No se pudo descargar el adjunto (${res.status})` };
    const length = Number(res.headers.get("content-length") ?? "0");
    if (length > MAX_DOWNLOAD_BYTES) return { error: "El adjunto supera el tamaño máximo" };
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.byteLength > MAX_DOWNLOAD_BYTES) return { error: "El adjunto supera el tamaño máximo" };
    return { buffer, mime: normalizeMime(res.headers.get("content-type")) };
  } catch {
    return { error: "No se pudo descargar el adjunto" };
  } finally {
    clearTimeout(timer);
  }
}

export async function inboundFileFromInput(
  input: InboundFileInput,
  fallbackName: string,
): Promise<{ file: File } | { error: string }> {
  const declaredMime = normalizeMime(input.mimeType);
  let buffer: Buffer | null = null;
  let mime = declaredMime;

  const b64 = input.base64 ?? (input.encoding?.toLowerCase() === "base64" ? input.content : null) ?? input.content;
  if (b64 && !input.url) {
    buffer = decodeBase64(b64);
    if (!buffer) return { error: "El adjunto en base64 no se pudo leer" };
  } else if (input.url) {
    const downloaded = await downloadUrl(input.url);
    if ("error" in downloaded) return downloaded;
    buffer = downloaded.buffer;
    if (!mime) mime = downloaded.mime;
  } else if (b64) {
    buffer = decodeBase64(b64);
    if (!buffer) return { error: "El adjunto en base64 no se pudo leer" };
  }

  if (!buffer || buffer.byteLength === 0) return { error: "El adjunto llegó vacío" };

  const name = filenameFor(input, mime, fallbackName);
  if (!mime) {
    const ext = extensionOf(name);
    mime = Object.entries(EXT_BY_MIME).find(([, e]) => e === ext)?.[0] ?? "application/octet-stream";
  }

  const limit = mime.startsWith("video/") ? MAX_VIDEO_BYTES : MAX_FILE_BYTES;
  if (buffer.byteLength > limit) return { error: `«${name}» supera el tamaño máximo` };

  const file = new File([new Uint8Array(buffer)], name, { type: mime || "application/octet-stream" });
  return { file };
}
