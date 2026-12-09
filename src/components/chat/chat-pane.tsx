"use client";

import { useEffect, useRef, useState } from "react";
import { Paperclip, SendHorizontal } from "lucide-react";
import { sendChatMessage } from "@/actions/chat.actions";
import { MentionTextarea } from "@/components/ui/mention-textarea";
import { useChat } from "@/providers/chat-provider";
import { EmojiPicker } from "./emoji-picker";
import { PendingFiles, UploadingNotice } from "./pending-files";
import { callAction, notifyActionError } from "@/lib/run-action";
import { enterSends } from "@/lib/chat/keyboard";
import { chatFileRule, pickChatFiles } from "@/lib/chat/files";
import { uploadChatMessage } from "@/lib/chat/upload";
import { MAX_MESSAGE_LENGTH, type ChatMessage, type ChatPerson } from "@/lib/chat/types";
import type { RefSuggestion } from "@/lib/refs";

async function fetchRefs(channel: string, q: string): Promise<RefSuggestion[]> {
  const res = await fetch(`/api/chat/refs?${new URLSearchParams({ channel, q })}`);
  if (!res.ok || !res.headers.get("content-type")?.includes("application/json")) return [];
  return (await res.json()).results;
}

/**
 * Una columna donde se lee y se escribe: la conversación de un canal o un hilo.
 * Lo que va arriba son `children`; aquí vive la caja de escribir, con sus
 * archivos (también arrastrados a cualquier punto de la columna).
 */
export function ChatPane({
  label,
  className,
  channel,
  parentId,
  people,
  isClient,
  placeholder,
  notice,
  onSent,
  children,
}: {
  label: string;
  className: string;
  channel: string;
  /** En un hilo, el mensaje al que se responde. */
  parentId?: string;
  people: ChatPerson[];
  isClient: boolean;
  placeholder: string;
  /** Un fallo de fuera de la caja que conviene mostrar junto a ella. */
  notice?: string | null;
  onSent: (message: ChatMessage) => void;
  children: React.ReactNode;
}) {
  const { userId } = useChat()!;
  const [sendError, setSendError] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(0);
  const [isDragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  /** Para avisar por otro lado si una subida falla cuando ya se cerró la columna. */
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const field = e.currentTarget.elements.namedItem("body") as HTMLTextAreaElement;
    const body = field.value.trim();
    const sending = files;
    if (!body && sending.length === 0) return;
    // Se vacía al momento para seguir escribiendo; si falla, todo vuelve
    field.value = "";
    setFiles([]);
    setSendError(null);
    setUploading((n) => n + sending.length);
    const res = sending.length
      ? await uploadChatMessage(channel, body, sending, parentId)
      : await callAction(() => sendChatMessage(channel, body, parentId));
    setUploading((n) => n - sending.length);
    const sent = res.message;
    if (sent) {
      if (isOpen.current) onSent(sent);
    } else {
      const error = res.error ?? "No se pudo enviar el mensaje.";
      if (!isOpen.current) return notifyActionError(error);
      setSendError(error);
      setFiles((current) => [...sending, ...current]);
      if (!field.value) field.value = body;
    }
  }

  function addFiles(picked: File[]) {
    const next = pickChatFiles(files, picked, isClient);
    setFiles(next.files);
    setSendError(next.errors.length ? next.errors.join("\n") : null);
  }

  const composer = () => form.current?.elements.namedItem("body") as HTMLTextAreaElement | undefined;

  /** Donde estaba el cursor, o en lugar de lo seleccionado. */
  function insertEmoji(emoji: string) {
    const field = composer();
    if (!field) return;
    const { selectionStart: start, selectionEnd: end } = field;
    if (field.value.length - (end - start) + emoji.length > MAX_MESSAGE_LENGTH) return;
    field.setRangeText(emoji, start, end, "end");
  }

  const carriesFiles = (e: React.DragEvent) => e.dataTransfer.types.includes("Files");
  const error = sendError ?? notice;

  return (
    <section
      aria-label={label}
      className={`relative min-h-0 min-w-0 flex-1 flex-col ${className}`}
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDragging(false);
        addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {isDragging && (
        <div
          className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl text-sm font-semibold"
          style={{ border: "2px dashed #fd1384", backgroundColor: "var(--app-card-bg)", color: "var(--app-body-text)", opacity: 0.92 }}
        >
          Suelta los archivos para adjuntarlos
        </div>
      )}

      {children}

      <div className="px-2 pb-2 pt-2 md:px-3 md:pt-3" style={{ borderTop: "1px solid var(--chat-divider)" }}>
        {error && <p role="alert" className="mb-1.5 whitespace-pre-line text-xs" style={{ color: "#dc2626" }}>{error}</p>}
        <UploadingNotice count={uploading} />
        <PendingFiles files={files} onRemove={(i) => setFiles((current) => current.filter((_, idx) => idx !== i))} />
        <form
          ref={form}
          onSubmit={submit}
          onPaste={(e) => {
            // Pegar una captura la adjunta; si además hay texto, se pega como siempre
            const pasted = Array.from(e.clipboardData.files);
            if (pasted.length === 0 || e.clipboardData.getData("text/plain")) return;
            e.preventDefault();
            addFiles(pasted);
          }}
          className="relative flex items-end gap-1.5 md:gap-2"
        >
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept={chatFileRule(isClient).accept}
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <button
            type="button"
            data-compact
            onClick={() => fileInput.current?.click()}
            aria-label="Adjuntar archivos"
            title={`Adjuntar archivos: ${chatFileRule(isClient).description}`}
            className="mb-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
            style={{ border: "1px solid var(--chat-divider)", color: "var(--app-body-text)" }}
          >
            <Paperclip className="h-4 w-4" />
          </button>
          <EmojiPicker onPick={insertEmoji} onDismiss={() => composer()?.focus()} />
          <div className="min-w-0 flex-1">
            <MentionTextarea
              users={people.filter((p) => p.id !== userId)}
              rows={2}
              maxLength={MAX_MESSAGE_LENGTH}
              searchRefs={(q) => fetchRefs(channel, q)}
              placeholder={placeholder}
              className="w-full resize-none rounded-lg px-3 py-2 text-base md:text-sm"
              style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--chat-canvas)", color: "var(--app-body-text)" }}
              onKeyDown={(e) => {
                // Enter envía (en el ordenador); Mayús+Enter salta de línea
                if (enterSends(e)) {
                  e.preventDefault();
                  form.current?.requestSubmit();
                }
              }}
            />
          </div>
          <button
            type="submit"
            data-compact
            aria-label="Enviar"
            title="Enviar"
            className="mb-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
            style={{ backgroundColor: "#fd1384", color: "#ffffff" }}
          >
            <SendHorizontal className="h-4 w-4" />
          </button>
        </form>
      </div>
    </section>
  );
}
