import { useEffect, useRef, useState } from "react";
import { FileText, Loader2, X } from "lucide-react";
import { ImageLightbox } from "@/components/ui/image-lightbox";
import { formatFileSize } from "@/lib/file-rules";

const isImage = (f: File) => f.type.startsWith("image/") || /.(jpe?g|png|gif|webp)$/i.test(f.name);

/** Miniatura de una imagen aún sin enviar; la URL blob se crea y libera en el mismo efecto. */
function Thumb({ file }: { file: File }) {
  const img = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (img.current) img.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element -- blob: local, no pasa por next/image
  return <img ref={img} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />;
}

/**
 * Los archivos elegidos y aún sin enviar, cada uno con su botón para quitarlo.
 * Las imágenes (una captura pegada, por ejemplo) se ven en miniatura y se
 * pueden ampliar antes de enviarlas.
 */
export function PendingFiles({ files, onRemove }: { files: File[]; onRemove: (index: number) => void }) {
  const [viewing, setViewing] = useState<{ urls: string[]; names: string[]; index: number } | null>(null);
  if (files.length === 0) return null;

  function open(index: number) {
    const picked = files.map((f, i) => ({ f, i })).filter(({ f }) => isImage(f));
    const urls = picked.map(({ f }) => URL.createObjectURL(f));
    setViewing({ urls, names: picked.map(({ f }) => f.name), index: Math.max(0, picked.findIndex(({ i }) => i === index)) });
  }
  function close() {
    viewing?.urls.forEach((u) => URL.revokeObjectURL(u));
    setViewing(null);
  }

  return (
    <>
      {viewing && (
        <ImageLightbox
          images={viewing.urls.map((src, i) => ({ src, name: viewing.names[i] }))}
          index={viewing.index}
          onIndex={(index) => setViewing((v) => (v ? { ...v, index } : v))}
          onClose={close}
        />
      )}
      <ul aria-label="Archivos por enviar" className="mb-2 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
        {files.map((f, i) => (
          <li
            key={`${f.name}-${i}`}
            className={`relative flex items-center gap-1.5 rounded-lg text-xs ${isImage(f) ? "overflow-hidden p-0" : "max-w-full px-2 py-1"}`}
            style={{ border: "1px solid var(--chat-divider)", backgroundColor: "var(--chat-canvas)", color: "var(--app-body-text)" }}
          >
            {isImage(f) ? (
              <>
                <button type="button" data-compact onClick={() => open(i)} aria-label={`Ampliar ${f.name}`} title={`${f.name} · ${formatFileSize(f.size)}`} className="block h-20 w-20 cursor-zoom-in md:h-16 md:w-16">
                  <Thumb file={f} />
                </button>
                <button
                  type="button"
                  data-compact
                  onClick={() => onRemove(i)}
                  aria-label={`Quitar ${f.name}`}
                  title="Quitar"
                  className="absolute right-0.5 top-0.5 flex h-6 w-6 items-center justify-center rounded-full"
                  style={{ backgroundColor: "rgba(0,0,0,0.65)", color: "#ffffff" }}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <>
                <FileText className="h-3.5 w-3.5 shrink-0" style={{ color: "#fd1384" }} aria-hidden />
                <span className="min-w-0 truncate">{f.name}</span>
                <span className="shrink-0" style={{ color: "var(--app-text-muted)" }}>{formatFileSize(f.size)}</span>
                <button type="button" data-compact onClick={() => onRemove(i)} aria-label={`Quitar ${f.name}`} title="Quitar" className="shrink-0 rounded p-0.5">
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </>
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
