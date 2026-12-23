/**
 * Qué adjuntos del payload faltan por guardar cuando se retoma un alta.
 *
 * `Attachment` no guarda tamaño ni hash, así que se cuenta por nombre: si el
 * payload trae dos «image.png» y hay una guardada, falta una. Para saber cuál
 * de las dos, la huella del contenido va en la ruta de R2
 * (`tickets/<id>/<huella>/<uuid>.png`). Con filas sin huella se descartan por
 * orden de llegada.
 */

import { createHash } from "node:crypto";

export type StoredAttachment = { fileName: string; storagePath: string | null };
export type FingerprintedFile = { file: File; fingerprint: string };

export async function fingerprintFile(file: File): Promise<FingerprintedFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { file, fingerprint: createHash("sha256").update(bytes).digest("hex").slice(0, 16) };
}

export function pendingAttachments(
  files: FingerprintedFile[],
  stored: StoredAttachment[],
): FingerprintedFile[] {
  const unclaimed = [...stored];
  const claim = (matches: (row: StoredAttachment) => boolean): boolean => {
    const index = unclaimed.findIndex(matches);
    if (index === -1) return false;
    unclaimed.splice(index, 1);
    return true;
  };

  // Primero las coincidencias exactas, para que un homónimo no se quede con
  // la fila de otro.
  const withoutExactMatch = files.filter(
    ({ file, fingerprint }) =>
      !claim((row) => row.fileName === file.name && Boolean(row.storagePath?.includes(`/${fingerprint}/`))),
  );
  return withoutExactMatch.filter(({ file }) => !claim((row) => row.fileName === file.name));
}
