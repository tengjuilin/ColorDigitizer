import type { PDFDocumentProxy, PDFWorker } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Turn uploaded PDFs and images into a canvas whose pixels are analysed.

// Auxiliary pdf.js data (CJK character maps, non-embedded fonts, JPEG 2000 /
// JBIG2 decoders, ICC profiles) is fetched on demand from here.
// Data folders copied from pdfjs-dist by scripts/copy-pdfjs-assets.mjs (before dev and build).
// Absolute, because pdf.js resolves relative URLs against its worker, not the page.
const PDFJS_DATA = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;
// Stay under the most restrictive browser canvas area limit (iOS Safari).
export const MAX_CANVAS_PIXELS = 16_000_000;

type PdfjsLib = typeof import('pdfjs-dist');

let pdfjsPromise: Promise<PdfjsLib> | null = null;

async function importPdfjs(): Promise<PdfjsLib> {
  const lib = await import('pdfjs-dist');
  lib.GlobalWorkerOptions.workerSrc = workerUrl;
  return lib;
}

function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = importPdfjs().catch((err) => {
      pdfjsPromise = null;
      throw err;
    });
  }
  return pdfjsPromise;
}

// One worker for every document. Starting one costs ~130 ms (it parses the
// 1.2 MB worker script); a started one opens a document in ~5 ms.
let workerPromise: Promise<PDFWorker> | null = null;

function sharedWorker(lib: PdfjsLib) {
  if (!workerPromise) {
    const worker = new lib.PDFWorker();
    workerPromise = worker.promise.then(
      () => worker,
      (err) => {
        workerPromise = null;
        throw err;
      },
    );
  }
  return workerPromise;
}

// Load pdf.js and start its worker before the first PDF is opened (on idle
// after page load), so opening one waits only for parsing and rendering.
export function preloadPdfjs() {
  loadPdfjs()
    .then(sharedWorker)
    .catch((err) => console.warn('Could not preload pdf.js', err));
}

export function fileKind(file: File | Blob) {
  const name = ((file as File).name || '').toLowerCase();
  const type = file.type || '';
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (type === 'application/zip' || type === 'application/x-zip-compressed' || name.endsWith('.zip')) return 'zip';
  if (type.startsWith('image/') || /\.(png|jpe?g|gif|bmp|webp|svg|tiff?)$/.test(name)) return 'image';
  return 'unknown';
}

export async function openPdf(blob: Blob): Promise<PDFDocumentProxy> {
  const [lib, buffer] = await Promise.all([loadPdfjs(), blob.arrayBuffer()]);
  // pdf.js destroys only workers it made itself, so this one outlives the document.
  const worker = await sharedWorker(lib);
  const options = {
    data: new Uint8Array(buffer),
    worker,
    isEvalSupported: false,
    cMapUrl: `${PDFJS_DATA}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDFJS_DATA}standard_fonts/`,
    wasmUrl: `${PDFJS_DATA}wasm/`,
    iccUrl: `${PDFJS_DATA}iccs/`,
  };
  return lib.getDocument(options).promise;
}

// Largest scale ≤ requested that keeps the canvas under MAX_CANVAS_PIXELS.
export function clampScale(width: number, height: number, scale: number) {
  const area = width * height * scale * scale;
  return area <= MAX_CANVAS_PIXELS ? scale : Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
}

// Render a 1-based page on a white background. Returns {canvas, scale}.
/** The scale a page is rendered at when `requested` is asked for (the canvas limit caps large pages). */
export async function pdfPageScale(doc: PDFDocumentProxy, pageNumber: number, requested: number) {
  const { width, height } = (await doc.getPage(pageNumber)).getViewport({ scale: 1 });
  return clampScale(width, height, requested);
}

export async function renderPdfPage(doc: PDFDocumentProxy, pageNumber: number, requestedScale: number) {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = clampScale(base.width, base.height, requestedScale);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  page.cleanup();
  return { canvas, scale };
}

// createImageBitmap rejects SVG blobs in Chrome ("could not be decoded"); an <img> draws them at their own size.
async function svgBitmap(blob: Blob): Promise<ImageBitmap> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return await createImageBitmap(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function imageToCanvas(blob: Blob) {
  const svg = blob.type === 'image/svg+xml' || /\.svg$/i.test((blob as File).name || '');
  const bitmap = await (svg ? svgBitmap(blob) : createImageBitmap(blob));
  const scale = clampScale(bitmap.width, bitmap.height, 1);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  // A transparent background is white paper, as for PDF pages: some of the chart finders read it as black.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

export function canvasImageData(canvas: HTMLCanvasElement) {
  return canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height);
}

// canvas.toBlob, without its waits: Chrome encodes in idle time, and a still page has none after a click until a
// timeout ends the wait (1 to 7 s a picture, for 50 ms of work). Asking for frames meanwhile gives it idle time
// between them. The picture is the same.
async function encodeCanvas(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  let frame = 0;
  const nextFrame = () => {
    frame = requestAnimationFrame(nextFrame);
  };
  nextFrame();
  try {
    return await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  } finally {
    cancelAnimationFrame(frame);
  }
}

export async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await encodeCanvas(canvas, 'image/png');
  if (!blob) throw new Error('Could not encode PNG.');
  return blob;
}

// canvas.toDataURL without blocking: the browser encodes off the main thread
// (a 1568 px PNG for the decision model took ~70 ms with toDataURL).
export async function canvasDataUrl(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<string> {
  const blob = await encodeCanvas(canvas, type, quality);
  if (!blob) throw new Error(`Could not encode ${type}.`);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function sha256Hex(blob: Blob) {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
