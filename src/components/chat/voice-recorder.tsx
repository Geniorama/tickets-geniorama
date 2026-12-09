"use client";

import { useEffect, useRef, useState } from "react";
import { SendHorizontal, Trash2 } from "lucide-react";

/** Pasado este tiempo la nota se corta y se envía sola. */
const MAX_SECONDS = 300;
/** Una pulsación sin querer no manda un audio vacío. */
const MIN_SECONDS = 1;

/**
 * Cada navegador graba en lo suyo: Chrome y Android en webm, Safari en mp4
 * (AAC), Firefox en ogg. Se pide el primero que el navegador sepa hacer.
 */
const FORMATS: { mime: string; ext: string }[] = [
  { mime: "audio/webm;codecs=opus", ext: "webm" },
  { mime: "audio/mp4", ext: "m4a" },
  { mime: "audio/ogg;codecs=opus", ext: "ogg" },
  { mime: "audio/webm", ext: "webm" },
];

/** ¿Puede este navegador grabar audio? Solo se sabe en el cliente. */
export function canRecordVoice(): boolean {
  return typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

function stamp(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function clock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function microphoneError(err: unknown): string {
  const name = err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "No hay permiso para usar el micrófono. Actívalo en los ajustes del sitio o del navegador.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No se encontró ningún micrófono.";
  if (name === "NotReadableError") return "El micrófono está en uso por otra aplicación.";
  return "No se pudo empezar a grabar.";
}

/**
 * La barra que sustituye a la caja de escribir mientras se graba: empieza al
 * montarse y termina enviando la nota (`onSend`) o descartándola (`onCancel`).
 */
export function VoiceRecorder({
  onSend,
  onCancel,
  onError,
}: {
  onSend: (file: File) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [seconds, setSeconds] = useState(0);
  const [ready, setReady] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const discard = useRef(false);
  const elapsed = useRef(0);
  // Los callbacks cambian en cada render del padre; la grabación, no debe reiniciarse
  const callbacks = useRef({ onSend, onCancel, onError });
  useEffect(() => {
    callbacks.current = { onSend, onCancel, onError };
  });

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    const chunks: Blob[] = [];

    const release = () => {
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };

    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((s) => {
        // Se canceló mientras el navegador pedía el permiso
        if (closed) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const format = FORMATS.find((f) => MediaRecorder.isTypeSupported(f.mime));
        const rec = new MediaRecorder(s, format ? { mimeType: format.mime } : undefined);
        recorder.current = rec;
        rec.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        rec.onstop = () => {
          release();
          if (discard.current) return;
          if (elapsed.current < MIN_SECONDS || chunks.length === 0) return callbacks.current.onCancel();
          // Sin los parámetros («;codecs=opus»): el servidor compara el tipo exacto
          const mime = (rec.mimeType || format?.mime || "audio/webm").split(";")[0];
          const ext = format?.ext ?? (mime === "audio/mp4" ? "m4a" : mime === "audio/ogg" ? "ogg" : "webm");
          callbacks.current.onSend(new File(chunks, `nota-de-voz-${stamp(new Date())}.${ext}`, { type: mime }));
        };
        rec.start();
        setReady(true);
        timer = setInterval(() => {
          elapsed.current += 1;
          setSeconds(elapsed.current);
          if (elapsed.current >= MAX_SECONDS && rec.state === "recording") rec.stop();
        }, 1000);
      })
      .catch((err) => {
        if (closed) return;
        callbacks.current.onError(microphoneError(err));
        callbacks.current.onCancel();
      });

    return () => {
      // Se cerró la columna o cambió de canal: nada de enviar a medias
      closed = true;
      discard.current = true;
      if (recorder.current?.state === "recording") recorder.current.stop();
      release();
    };
  }, []);

  function finish(send: boolean) {
    discard.current = !send;
    const rec = recorder.current;
    if (rec && rec.state === "recording") rec.stop();
    // Al enviar, el cierre lo hace `onstop`; al descartar no hay nada que esperar
    if (!send) callbacks.current.onCancel();
  }

  return (
    <div
      role="group"
      aria-label="Grabando una nota de voz"
      className="flex items-center gap-2 rounded-lg px-2 py-1"
      style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--chat-canvas)" }}
    >
      <button
        type="button"
        data-compact
        onClick={() => finish(false)}
        aria-label="Descartar la nota de voz"
        title="Descartar"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg"
        style={{ color: "#dc2626" }}
      >
        <Trash2 className="h-5 w-5" />
      </button>
      <p role="timer" className="flex min-w-0 flex-1 items-center gap-2 text-sm" style={{ color: "var(--app-body-text)" }}>
        <span
          aria-hidden
          className={`h-2.5 w-2.5 shrink-0 rounded-full ${ready ? "animate-pulse" : "opacity-40"}`}
          style={{ backgroundColor: "#dc2626" }}
        />
        <span className="tabular-nums">{ready ? clock(seconds) : "Activando el micrófono…"}</span>
        {seconds >= MAX_SECONDS - 30 && (
          <span className="text-xs" style={{ color: "var(--app-text-muted)" }}>máx. {clock(MAX_SECONDS)}</span>
        )}
      </p>
      <button
        type="button"
        data-compact
        onClick={() => finish(true)}
        disabled={!ready}
        aria-label="Enviar la nota de voz"
        title="Enviar"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg disabled:opacity-50"
        style={{ backgroundColor: "#fd1384", color: "#ffffff" }}
      >
        <SendHorizontal className="h-4 w-4" />
      </button>
    </div>
  );
}
