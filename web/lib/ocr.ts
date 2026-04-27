"use client";

// Tesseract.js OCR agent. Used to recover text from scanned PDFs that pdfjs's
// `getTextContent()` returns near-empty for. We render each PDF page to a
// canvas at 2× scale and feed it to Tesseract — accuracy is acceptable for
// typewritten / printed pages; handwriting and unusual layouts are not the
// target use case here.
//
// Worker is lazy-initialised: a Tesseract worker boots a separate Web Worker
// and downloads ~10 MB of language data on first use. Subsequent calls reuse
// the same worker.

import type { Worker } from "tesseract.js";

let workerPromise: Promise<Worker> | null = null;

export type OcrProgress = (info: {
  status: string;
  progress: number;
}) => void;

async function getWorker(onProgress?: OcrProgress): Promise<Worker> {
  if (workerPromise) return workerPromise;
  workerPromise = (async () => {
    const tesseract = await import("tesseract.js");
    const worker = await tesseract.createWorker("eng", undefined, {
      logger: (m) => {
        if (onProgress && typeof m.progress === "number") {
          onProgress({ status: m.status, progress: m.progress });
        }
      },
    });
    return worker;
  })();
  return workerPromise;
}

export interface OcrPdfOptions {
  /** Render scale. Higher = better OCR but slower & larger memory. 2.0 is a
   * decent balance; bump to 3.0 for tiny print, drop to 1.5 for speed. */
  scale?: number;
  /** Optional page subset (1-indexed) to OCR. Default: all. */
  pages?: number[];
  onPageProgress?: (current: number, total: number) => void;
  onWorkerProgress?: OcrProgress;
}

/** OCR every page of a PDF and concatenate the recognized text. */
export async function ocrPdfFile(
  file: File,
  opts: OcrPdfOptions = {},
): Promise<string> {
  const pdfjs: typeof import("pdfjs-dist") = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url,
  ).toString();

  const buf = await file.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: buf }).promise;
  const total = doc.numPages;
  const pageList = opts.pages ?? Array.from({ length: total }, (_, i) => i + 1);

  const worker = await getWorker(opts.onWorkerProgress);
  const scale = opts.scale ?? 2.0;
  const parts: string[] = [];

  for (let i = 0; i < pageList.length; i++) {
    opts.onPageProgress?.(i + 1, pageList.length);
    const pageNum = pageList[i];
    const page = await doc.getPage(pageNum);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Failed to get 2D canvas context");
    await page.render({ canvasContext: ctx, viewport }).promise;
    const result = await worker.recognize(canvas);
    parts.push(result.data.text);
  }

  await doc.destroy();
  return parts.join("\n\n");
}

/** Heuristic: if `getTextContent()` produces fewer than this many non-whitespace
 * chars, the PDF is probably scanned and OCR is worth running. */
export const SPARSE_TEXT_THRESHOLD = 200;

export function isSparseText(text: string): boolean {
  return text.replace(/\s+/g, "").length < SPARSE_TEXT_THRESHOLD;
}
