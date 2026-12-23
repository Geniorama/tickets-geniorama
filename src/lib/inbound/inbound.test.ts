import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEmailPayload, parseWhatsAppPayload, splitAudioAttachments } from "@/lib/inbound/payload";
import { isAudioMime } from "@/lib/inbound/files";
import { transcriptionExtension } from "@/lib/agent-chat-audio";
import { isBlockedIp, assertSafeDownloadUrl, readResponseBytes } from "@/lib/inbound/safe-url";
import { clientEmailWhere } from "@/lib/inbound/match";
import { buildInboundTicketConfirmationHtml } from "@/lib/email";
import { parseTicketOriginChannels } from "@/lib/ticket-origin";
import { canViewTicketDraft } from "@/lib/ticket-access";
import { inboundConfirmationMessage, inboundPortalUrl } from "@/lib/inbound/confirmation";
import { phoneFromWhatsAppField, phoneFromWhatsAppJid } from "@/lib/inbound/normalize";

describe("inbound email parser", () => {
  it("reads the canonical n8n email JSON", () => {
    const parsed = parseEmailPayload({
      externalRef: "n8n-exec-1",
      from: { name: "Ana Ruiz", email: "Ana@Cliente.com" },
      subject: "El sitio no carga",
      text: "Desde esta mañana el home da error 500.",
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.data.senderEmail, "ana@cliente.com");
    assert.equal(parsed.data.senderName, "Ana Ruiz");
    assert.equal(parsed.data.externalRef, "n8n-exec-1");
    assert.equal(parsed.data.subject, "El sitio no carga");
  });

  it("reads n8n email-node from.value addresses", () => {
    const parsed = parseEmailPayload({
      from: { value: [{ name: "Ana", address: "ana@cliente.com" }] },
      subject: "Hola",
      text: "Cuerpo",
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.data.senderEmail, "ana@cliente.com");
  });
});

describe("inbound WhatsApp parsers", () => {
  it("reads canonical n8n JSON", () => {
    const parsed = parseWhatsAppPayload({
      externalRef: "wamid.1",
      from: { name: "Ana Ruiz", phone: "573001234567" },
      text: "Hola, el sitio no carga",
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.data.senderPhone, "+573001234567");
    assert.equal(parsed.data.senderName, "Ana Ruiz");
  });

  it("reads Evolution API person JIDs", () => {
    const parsed = parseWhatsAppPayload({
      data: {
        key: { remoteJid: "573001234567@s.whatsapp.net", id: "evo-1" },
        pushName: "Ana",
        message: { conversation: "Necesito ayuda" },
      },
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.data.senderPhone, "+573001234567");
    assert.equal(parsed.data.externalRef, "evo-1");
  });

  it("ignores Evolution @lid and @g.us JIDs", () => {
    assert.equal(phoneFromWhatsAppJid("123456789012345@lid"), null);
    assert.equal(phoneFromWhatsAppJid("120363012345678901@g.us"), null);
    assert.equal(phoneFromWhatsAppField("123456789012345@lid"), null);

    const lid = parseWhatsAppPayload({
      data: {
        key: { remoteJid: "123456789012345@lid", id: "lid-1" },
        pushName: "Ana",
        message: { conversation: "Hola" },
      },
    });
    assert.equal(lid.ok, false);

    const group = parseWhatsAppPayload({
      data: {
        key: { remoteJid: "120363012345678901@g.us", id: "g-1" },
        message: { conversation: "Hola grupo" },
      },
    });
    assert.equal(group.ok, false);
  });

  it("uses Evolution senderPn when remoteJid is a LID", () => {
    const parsed = parseWhatsAppPayload({
      data: {
        key: {
          remoteJid: "123456789012345@lid",
          senderPn: "573001234567@s.whatsapp.net",
          id: "lid-2",
        },
        pushName: "Ana",
        message: { conversation: "Hola" },
      },
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.data.senderPhone, "+573001234567");
  });

  it("reads Meta Cloud API payloads", () => {
    const parsed = parseWhatsAppPayload({
      entry: [
        {
          changes: [
            {
              value: {
                contacts: [{ profile: { name: "Ana" }, wa_id: "573001234567" }],
                messages: [{ from: "573001234567", id: "wamid.meta", type: "text", text: { body: "Hola" } }],
              },
            },
          ],
        },
      ],
    });
    assert.equal(parsed.ok, true);
    if (!parsed.ok) return;
    assert.equal(parsed.data.senderPhone, "+573001234567");
    assert.equal(parsed.data.externalRef, "wamid.meta");
    assert.equal(parsed.data.text, "Hola");
  });
});

describe("audio and video detection", () => {
  it("treats .aac as audio and video/webm as video", () => {
    assert.equal(isAudioMime("audio/aac", "nota.aac"), true);
    assert.equal(isAudioMime(null, "nota.aac"), true);
    assert.equal(isAudioMime("video/webm", "clip.webm"), false);
    assert.equal(isAudioMime("audio/webm", "nota.webm"), true);
    assert.equal(isAudioMime(null, "clip.webm"), false);
    assert.equal(isAudioMime(null, "nota-de-voz.webm"), true);
  });

  it("does not send video webm to transcription split", () => {
    const split = splitAudioAttachments([
      { filename: "clip.webm", mimeType: "video/webm", url: "https://cdn.example/clip.webm" },
      { filename: "nota.aac", mimeType: "audio/aac", url: "https://cdn.example/nota.aac" },
    ]);
    assert.equal(split.audio.length, 1);
    assert.equal(split.audio[0]?.filename, "nota.aac");
    assert.equal(split.rest.length, 1);
  });

  it("accepts Whisper-supported extensions including aac", () => {
    assert.equal(transcriptionExtension("audio/aac", "a.aac"), "aac");
    assert.equal(transcriptionExtension("", "a.aac"), "aac");
    assert.equal(transcriptionExtension("video/webm", "clip.webm"), null);
    assert.equal(transcriptionExtension("audio/webm", "nota.webm"), "webm");
  });
});

describe("SSRF and download limits", () => {
  it("blocks private, loopback, link-local and metadata addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.8",
      "192.168.1.20",
      "172.16.0.4",
      "169.254.169.254",
      "100.64.0.1",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
    ]) {
      assert.equal(isBlockedIp(ip), true, ip);
    }
    assert.equal(isBlockedIp("8.8.8.8"), false);
  });

  it("rejects http and internal https URLs", async () => {
    await assert.rejects(() => assertSafeDownloadUrl("http://example.com/a.png"), /https/);
    await assert.rejects(() => assertSafeDownloadUrl("https://127.0.0.1/secret"), /interno/);
    await assert.rejects(() => assertSafeDownloadUrl("https://169.254.169.254/latest/meta-data"), /interno/);
    await assert.rejects(() => assertSafeDownloadUrl("https://localhost/adjunto"), /interno/);
  });

  it("stops reading when the stream exceeds the byte limit", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8));
        controller.enqueue(new Uint8Array(8));
        controller.close();
      },
    });
    const res = new Response(stream);
    const result = await readResponseBytes(res, 10);
    assert.equal("error" in result, true);
  });

  it("reads a stream that stays under the limit", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("hola"));
        controller.close();
      },
    });
    const res = new Response(stream);
    const result = await readResponseBytes(res, 10);
    assert.equal("buffer" in result, true);
    if ("buffer" in result) assert.equal(result.buffer.toString(), "hola");
  });
});

describe("matching and confirmation", () => {
  it("matches User.email without caring about case", () => {
    assert.deepEqual(clientEmailWhere("ana@cliente.com"), {
      email: { equals: "ana@cliente.com", mode: "insensitive" },
    });
  });

  it("escapes user-supplied values in the confirmation email HTML", () => {
    const html = buildInboundTicketConfirmationHtml(
      { name: `<img src=x onerror=alert(1)>`, email: "ana@cliente.com" },
      {
        code: "ACM-1",
        title: `Sitio <script>alert(1)</script> & "caído"`,
        url: "https://app.example/tickets/abc",
        channelLabel: "correo",
      },
    );
    assert.equal(html.includes("<script>"), false);
    assert.equal(html.includes("<img"), false);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.match(html, /&amp;/);
  });

  it("omits the portal link when there is no matched client", () => {
    assert.equal(inboundPortalUrl("https://app.example", "t1", null), null);
    const message = inboundConfirmationMessage({
      name: "Ana",
      code: "TKT-3",
      url: null,
      channel: "WHATSAPP",
    });
    assert.equal(message.includes("https://"), false);
    assert.match(message, /te contactará/);

    const html = buildInboundTicketConfirmationHtml(
      { name: "Ana", email: "ana@cliente.com" },
      { code: "TKT-3", title: "Ayuda", url: null, channelLabel: "correo" },
    );
    assert.equal(html.includes("Ver ticket"), false);
  });
});

describe("originChannel query validation", () => {
  it("keeps allowed enum values and drops the rest", () => {
    assert.deepEqual(parseTicketOriginChannels("EMAIL,WHATSAPP"), ["EMAIL", "WHATSAPP"]);
    assert.deepEqual(parseTicketOriginChannels("EMAIL,DROP TABLE,APP"), ["EMAIL", "APP"]);
    assert.deepEqual(parseTicketOriginChannels("nope"), []);
    assert.deepEqual(parseTicketOriginChannels(undefined), []);
  });
});

describe("inbound draft visibility", () => {
  const inbound = {
    isDraft: true,
    createdById: "client-1",
    clientId: "client-1",
    originChannel: "EMAIL" as const,
  };

  it("lets staff and the matched client open an inbound draft", () => {
    assert.equal(canViewTicketDraft(inbound, "staff-1", true), true);
    assert.equal(canViewTicketDraft(inbound, "client-1", false), true);
  });

  it("lets a company colleague pass draft visibility when a client is matched", () => {
    assert.equal(canViewTicketDraft(inbound, "client-2", false), true);
  });

  it("hides unmatched inbound drafts from clients", () => {
    assert.equal(
      canViewTicketDraft({ ...inbound, clientId: null, createdById: "admin-1" }, "client-1", false),
      false,
    );
  });
});
