import { Zip, ZipPassThrough } from 'fflate';
import { getDownloadURL, getMetadata, listAll, ref, type StorageReference } from 'firebase/storage';
import { storage } from '../config/firebase';

export interface ZipSelection {
  /** Chemin complet dans le stockage (users/{uid}/...). */
  storagePath: string;
  /** Nom de l'élément tel qu'il apparaîtra à la racine du ZIP. */
  name: string;
  isDirectory: boolean;
}

export interface ZipProgress {
  phase: 'listing' | 'downloading' | 'saving';
  filesDone: number;
  filesTotal: number;
  bytesDone: number;
  bytesTotal: number;
}

// Le ZIP est assemblé en mémoire avant d'être enregistré : au-delà, un téléphone risque de manquer de mémoire.
export const MAX_ZIP_BYTES = 1024 * 1024 * 1024;

const METADATA_CONCURRENCY = 8;

interface PlannedFile {
  resolveUrl: () => Promise<string>;
  zipName: string;
  size: number;
  updated: Date;
}

export class ZipAbortedError extends Error {
  constructor() {
    super('Téléchargement annulé');
    this.name = 'ZipAbortedError';
  }
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw new ZipAbortedError();
}

async function walkFolder(
  folder: StorageReference,
  prefix: string,
  files: Array<{ ref: StorageReference; zipName: string }>,
  emptyFolders: string[],
  signal: AbortSignal
): Promise<void> {
  throwIfAborted(signal);
  const listed = await listAll(folder);
  const realItems = listed.items.filter((item) => item.name !== '.keep');
  if (realItems.length === 0 && listed.prefixes.length === 0) {
    emptyFolders.push(`${prefix}/`);
    return;
  }
  for (const item of realItems) {
    files.push({ ref: item, zipName: `${prefix}/${item.name}` });
  }
  for (const sub of listed.prefixes) {
    await walkFolder(sub, `${prefix}/${sub.name}`, files, emptyFolders, signal);
  }
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function streamFileInto(
  file: PlannedFile,
  zip: Zip,
  signal: AbortSignal,
  onBytes: (count: number) => void
): Promise<void> {
  const url = await file.resolveUrl();
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (signal.aborted) throw new ZipAbortedError();
    console.error('Lecture du fichier pour le ZIP impossible:', error);
    throw new Error(
      'Le navigateur n\'a pas pu lire les fichiers. Le téléchargement groupé demande le réglage CORS du stockage (voir DEPLOYMENT.md).'
    );
  }
  if (!response.ok || !response.body) {
    throw new Error(`Impossible de lire « ${file.zipName} »`);
  }

  const entry = new ZipPassThrough(file.zipName);
  entry.mtime = file.updated;
  zip.add(entry);

  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      throwIfAborted(signal);
      entry.push(value, false);
      onBytes(value.byteLength);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  entry.push(new Uint8Array(0), true);
}

export async function buildZip(
  selection: ZipSelection[],
  signal: AbortSignal,
  onProgress: (progress: ZipProgress) => void
): Promise<Blob> {
  onProgress({ phase: 'listing', filesDone: 0, filesTotal: 0, bytesDone: 0, bytesTotal: 0 });

  const found: Array<{ ref: StorageReference; zipName: string }> = [];
  const emptyFolders: string[] = [];
  for (const item of selection) {
    const itemRef = ref(storage, item.storagePath);
    if (item.isDirectory) {
      await walkFolder(itemRef, item.name, found, emptyFolders, signal);
    } else {
      found.push({ ref: itemRef, zipName: item.name });
    }
  }
  throwIfAborted(signal);

  if (found.length === 0 && emptyFolders.length === 0) {
    throw new Error('La sélection ne contient aucun fichier');
  }

  const planned = await mapWithConcurrency(found, METADATA_CONCURRENCY, async (file): Promise<PlannedFile> => {
    throwIfAborted(signal);
    const metadata = await getMetadata(file.ref);
    return {
      zipName: file.zipName,
      resolveUrl: () => getDownloadURL(file.ref),
      size: metadata.size || 0,
      updated: new Date(metadata.updated || metadata.timeCreated)
    };
  });
  return await assembleZip(planned, emptyFolders, signal, onProgress);
}

/** ZIP de fichiers déjà accessibles par une adresse (page de partage). */
export async function buildZipFromUrls(
  files: Array<{ name: string; url: string; size: number }>,
  signal: AbortSignal,
  onProgress: (progress: ZipProgress) => void
): Promise<Blob> {
  const planned = files.map((file): PlannedFile => ({
    zipName: file.name,
    resolveUrl: async () => file.url,
    size: file.size,
    updated: new Date()
  }));
  return await assembleZip(planned, [], signal, onProgress);
}

async function assembleZip(
  planned: PlannedFile[],
  emptyFolders: string[],
  signal: AbortSignal,
  onProgress: (progress: ZipProgress) => void
): Promise<Blob> {
  const bytesTotal = planned.reduce((sum, file) => sum + file.size, 0);
  if (bytesTotal > MAX_ZIP_BYTES) {
    throw new Error('La sélection dépasse 1 Go. Téléchargez-la en plusieurs fois.');
  }

  const chunks: Uint8Array[] = [];
  const failure: { error: Error | null } = { error: null };
  let finished: () => void = () => undefined;
  const done = new Promise<void>((resolve) => {
    finished = resolve;
  });
  const zip = new Zip((error, data, final) => {
    if (error) {
      failure.error = error;
      finished();
      return;
    }
    chunks.push(data);
    if (final) finished();
  });

  for (const folder of emptyFolders) {
    const entry = new ZipPassThrough(folder);
    zip.add(entry);
    entry.push(new Uint8Array(0), true);
  }

  let bytesDone = 0;
  let filesDone = 0;
  const report = () =>
    onProgress({ phase: 'downloading', filesDone, filesTotal: planned.length, bytesDone, bytesTotal });
  report();

  try {
    for (const file of planned) {
      await streamFileInto(file, zip, signal, (count) => {
        bytesDone += count;
        report();
      });
      filesDone += 1;
      report();
    }
  } catch (error) {
    zip.terminate();
    throw error;
  }

  onProgress({ phase: 'saving', filesDone, filesTotal: planned.length, bytesDone, bytesTotal });
  zip.end();
  await done;
  if (failure.error) throw failure.error;
  return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
