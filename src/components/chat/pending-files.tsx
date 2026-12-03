import { FileText, Loader2, X } from "lucide-react";
import { formatFileSize } from "@/lib/file-rules";

/** Los archivos elegidos y aún sin enviar, cada uno con su botón para quitarlo. */
export function PendingFiles({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Archivos por enviar" className="mb-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
      {files.map((f, i) => (
        <li
          key={`${f.name}-${i}`}
          className="flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-xs"
          style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--chat-canvas)", color: "var(--app-body-text)" }}
        >
          <FileText className="h-3.5 w-3.5 shrink-0" style={{ color: "#fd1384" }} aria-hidden />
          <span className="min-w-0 truncate">{f.name}</span>
          <span className="shrink-0" style={{ color: "var(--app-text-muted)" }}>{formatFileSize(f.size)}</span>
          <button type="button" data-compact onClick={() => onRemove(i)} aria-label={`Quitar ${f.name}`} title="Quitar" className="shrink-0 rounded p-0.5">
            <X className="h-3.5 w-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

export function UploadingNotice({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <p role="status" className="mb-1.5 flex items-center gap-1.5 text-xs" style={{ color: "var(--app-text-muted)" }}>
      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
      Subiendo {count === 1 ? "1 archivo" : `${count} archivos`}…
    </p>
  );
}
