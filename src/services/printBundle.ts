import type { PDFDocument as PDFDocumentType, PDFFont } from 'pdf-lib';
import { getDownloadURL, getMetadata, ref } from 'firebase/storage';
import { storage } from '../config/firebase';
import { getPreviewKind } from '../utils/fileHelpers';

export interface PrintSelection {
  /** Chemin complet dans le stockage (users/{uid}/...). */
  storagePath: string;
  name: string;
}

export interface PrintProgress {
  done: number;
  total: number;
}

export interface PrintBundle {
  pdf: Blob;
  /** Fichiers laissés de côté, avec la raison. */
  skipped: Array<{ name: string; reason: string }>;
}

export type PrintKind = 'pdf' | 'image' | 'text';

// Le PDF regroupé est construit en mémoire : au-delà, un téléphone risque de manquer de mémoire.
const MAX_TOTAL_BYTES = 300 * 1024 * 1024;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const CANVAS_IMAGE_TYPES = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'];

// A4 en points PDF
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN = 40;

export class PrintAbortedError extends Error {
  constructor() {
    super('Impression annulée');
    this.name = 'PrintAbortedError';
  }
}

export function getPrintKind(filename: string): PrintKind | null {
  const kind = getPreviewKind(filename);
  if (kind === 'pdf' || kind === 'text') return kind;
  if (kind === 'image') {
    const ext = filename.toLowerCase().split('.').pop() || '';
    return CANVAS_IMAGE_TYPES.includes(ext) ? 'image' : null;
  }
  return null;
}

export function unsupportedPrintReason(filename: string): string {
  const kind = getPreviewKind(filename);
  if (kind === 'docx' || kind === 'sheet') return 'Word et Excel s\'impriment un par un depuis l\'aperçu';
  return 'type de fichier non pris en charge';
}

function throwIfAborted(signal: AbortSignal) {
  if (signal.aborted) throw new PrintAbortedError();
}

async function fetchBytes(selection: PrintSelection, signal: AbortSignal): Promise<ArrayBuffer> {
  const url = await getDownloadURL(ref(storage, selection.storagePath));
  let response: Response;
  try {
    response = await fetch(url, { signal });
  } catch (error) {
    if (signal.aborted) throw new PrintAbortedError();
    console.error('Lecture du fichier pour l\'impression impossible:', error);
    throw new Error(
      'Le navigateur n\'a pas pu lire les fichiers. L\'impression groupée demande le réglage CORS du stockage (voir DEPLOYMENT.md).'
    );
  }
  if (!response.ok) throw new Error(`Impossible de lire « ${selection.name} »`);
  return await response.arrayBuffer();
}

// Passer par un canvas applique l'orientation des photos de téléphone et convertit WebP, GIF et BMP.
async function imageToEmbeddable(bytes: ArrayBuffer, filename: string): Promise<{ data: Uint8Array; png: boolean }> {
  const bitmap = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas indisponible');
    const png = filename.toLowerCase().endsWith('.png');
    if (!png) {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, png ? 'image/png' : 'image/jpeg', 0.92)
    );
    if (!blob) throw new Error('Conversion de l\'image impossible');
    return { data: new Uint8Array(await blob.arrayBuffer()), png };
  } finally {
    bitmap.close();
  }
}

async function addImage(doc: PDFDocumentType, bytes: ArrayBuffer, filename: string) {
  const { data, png } = await imageToEmbeddable(bytes, filename);
  const image = png ? await doc.embedPng(data) : await doc.embedJpg(data);
  const landscape = image.width > image.height;
  const pageWidth = landscape ? PAGE_HEIGHT : PAGE_WIDTH;
  const pageHeight = landscape ? PAGE_WIDTH : PAGE_HEIGHT;
  const scale = Math.min((pageWidth - 2 * MARGIN) / image.width, (pageHeight - 2 * MARGIN) / image.height, 1);
  const width = image.width * scale;
  const height = image.height * scale;
  const page = doc.addPage([pageWidth, pageHeight]);
  page.drawImage(image, { x: (pageWidth - width) / 2, y: (pageHeight - height) / 2, width, height });
}

// Les polices standard du PDF ne couvrent que l'alphabet latin (WinAnsi) : le reste devient « ? ».
function encodable(font: PDFFont, text: string): string {
  let result = '';
  for (const char of text.replace(/\t/g, '    ')) {
    try {
      font.encodeText(char);
      result += char;
    } catch {
      result += '?';
    }
  }
  return result;
}

function wrapLine(font: PDFFont, size: number, line: string, maxWidth: number): string[] {
  if (line === '') return [''];
  const parts: string[] = [];
  let current = '';
  for (const char of line) {
    const candidate = current + char;
    if (current && font.widthOfTextAtSize(candidate, size) > maxWidth) {
      const breakAt = current.lastIndexOf(' ');
      if (breakAt > 0) {
        parts.push(current.slice(0, breakAt));
        current = current.slice(breakAt + 1) + char;
      } else {
        parts.push(current);
        current = char;
      }
    } else {
      current = candidate;
    }
  }
  parts.push(current);
  return parts;
}

async function addText(doc: PDFDocumentType, bytes: ArrayBuffer, filename: string, fonts: { body: PDFFont; title: PDFFont }) {
  const size = 10;
  const lineHeight = 13;
  const maxWidth = PAGE_WIDTH - 2 * MARGIN;
  const raw = new TextDecoder('utf-8').decode(bytes).replace(/\r\n?/g, '\n');
  const lines = raw.split('\n').flatMap((line) => wrapLine(fonts.body, size, encodable(fonts.body, line), maxWidth));

  let page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;
  page.drawText(encodable(fonts.title, filename), { x: MARGIN, y: y - 12, size: 12, font: fonts.title });
  y -= 12 + 2 * lineHeight;
  for (const line of lines) {
    if (y < MARGIN) {
      page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN - size;
    }
    page.drawText(line, { x: MARGIN, y, size, font: fonts.body });
    y -= lineHeight;
  }
}

export async function buildPrintBundle(
  selection: PrintSelection[],
  signal: AbortSignal,
  onProgress: (progress: PrintProgress) => void
): Promise<PrintBundle> {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  throwIfAborted(signal);

  const skipped: PrintBundle['skipped'] = [];
  const planned: Array<PrintSelection & { kind: PrintKind }> = [];
  for (const item of selection) {
    const kind = getPrintKind(item.name);
    if (kind) planned.push({ ...item, kind });
    else skipped.push({ name: item.name, reason: unsupportedPrintReason(item.name) });
  }
  if (planned.length === 0) throw new Error('Aucun document imprimable dans la sélection (PDF, images ou textes).');

  const sizes = await Promise.all(
    planned.map(async (item) => (await getMetadata(ref(storage, item.storagePath))).size || 0)
  );
  if (sizes.reduce((sum, size) => sum + size, 0) > MAX_TOTAL_BYTES) {
    throw new Error('La sélection dépasse 300 Mo. Imprimez-la en plusieurs fois.');
  }

  const doc = await PDFDocument.create();
  const fonts = {
    body: await doc.embedFont(StandardFonts.Helvetica),
    title: await doc.embedFont(StandardFonts.HelveticaBold)
  };

  let done = 0;
  onProgress({ done, total: planned.length });
  for (const [index, item] of planned.entries()) {
    throwIfAborted(signal);
    if (item.kind === 'text' && sizes[index] > MAX_TEXT_BYTES) {
      skipped.push({ name: item.name, reason: 'fichier texte de plus de 2 Mo' });
    } else {
      const bytes = await fetchBytes(item, signal);
      throwIfAborted(signal);
      try {
        if (item.kind === 'pdf') {
          const source = await PDFDocument.load(bytes, { ignoreEncryption: true });
          const pages = await doc.copyPages(source, source.getPageIndices());
          pages.forEach((page) => doc.addPage(page));
        } else if (item.kind === 'image') {
          await addImage(doc, bytes, item.name);
        } else {
          await addText(doc, bytes, item.name, fonts);
        }
      } catch (error) {
        console.error('Document non imprimable:', item.name, error);
        skipped.push({
          name: item.name,
          reason: item.kind === 'pdf' ? 'PDF protégé ou illisible' : 'fichier illisible'
        });
      }
    }
    done += 1;
    onProgress({ done, total: planned.length });
  }

  if (doc.getPageCount() === 0) throw new Error('Aucun document n\'a pu être préparé pour l\'impression.');
  const bytes = await doc.save();
  return { pdf: new Blob([bytes as BlobPart], { type: 'application/pdf' }), skipped };
}

/** Ouvre la fenêtre d'impression du navigateur sur un PDF, sans quitter la page. */
export function printPdfInPage(pdf: Blob): void {
  const url = URL.createObjectURL(pdf);
  document.getElementById('mysafebox-print-frame')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'mysafebox-print-frame';
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.src = url;
  frame.onload = () => {
    window.setTimeout(() => {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    }, 300);
  };
  document.body.appendChild(frame);
  window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
}

/** Sur téléphone, le navigateur ne sait pas imprimer un PDF intégré : on l'ouvre dans un onglet. */
export function isMobilePrintTarget(): boolean {
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
