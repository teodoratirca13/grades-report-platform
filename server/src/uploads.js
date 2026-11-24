// Fișierele încărcate pe disc (Contracte → „Endpointuri → Importuri”):
// - uploadul ajunge întâi în UPLOAD_TMP_DIR, sub un nume generat (capcana C8: niciodată în memorie);
// - după ce importul e creat, fișierul se mută la UPLOAD_DIR/<id>.csv;
// - numele original nu e folosit niciodată ca nume pe disc.
//
// `imports.stored_path` păstrează calea RELATIVĂ la UPLOAD_DIR (ex. `17.csv`), ca baza să rămână
// validă dacă folderul proiectului se mută. Serverul și workerul o transformă în cale absolută cu
// resolveStoredPath(config, storedPath).
import { copyFile, mkdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

/** Numele pe disc al fișierului unui import, relativ la UPLOAD_DIR. */
export function storedPathFor(importId) {
  return `${importId}.csv`;
}

/** Calea absolută a fișierului unui import (acceptă și o cale deja absolută). */
export function resolveStoredPath(config, storedPath) {
  return path.resolve(config.upload.dir, storedPath);
}

/**
 * Mută un fișier, creând folderul destinație. Dacă sursa și destinația sunt pe sisteme de fișiere
 * diferite (EXDEV: UPLOAD_TMP_DIR și UPLOAD_DIR pe discuri diferite), copiază și șterge sursa.
 */
export async function moveFile(from, to) {
  await mkdir(path.dirname(to), { recursive: true });
  try {
    await rename(from, to);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    await copyFile(from, to);
    await unlink(from);
  }
}

/** Șterge un fișier; unul care nu (mai) există nu e o eroare. */
export async function removeFile(file) {
  if (!file) return;
  try {
    await unlink(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
