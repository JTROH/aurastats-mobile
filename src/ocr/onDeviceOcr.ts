/**
 * 100% On-Device Offline OCR Pipeline.
 * Pre-processes the captured lab photo on an offscreen canvas (grayscale + contrast boost),
 * extracts word bounding boxes locally using Tesseract.js (with a clean hook for native
 * Apple Vision / Google ML Kit Capacitor plugins), and clusters them into a CSV table.
 */

import { createWorker } from 'tesseract.js';
import {
  annotateTableAnomalies,
  clusterWordsIntoTable,
  ocrRowsToCSV,
} from './tableCluster';
import type { OcrTableResult, OcrWordBox } from './types';

export interface CropRect {
  /** Normalized crop coordinates in [0, 1] */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Crop & apply high-contrast grayscale preprocessing for crisper lab OCR */
export async function preprocessImageForOcr(
  imageDataUrl: string,
  crop?: CropRect,
  enhanceContrast = true
): Promise<{ processedDataUrl: string; width: number; height: number }> {
  const img = await loadImage(imageDataUrl);
  const sx = crop ? Math.round(crop.x * img.naturalWidth) : 0;
  const sy = crop ? Math.round(crop.y * img.naturalHeight) : 0;
  const sw = crop ? Math.max(1, Math.round(crop.width * img.naturalWidth)) : img.naturalWidth;
  const sh = crop ? Math.max(1, Math.round(crop.height * img.naturalHeight)) : img.naturalHeight;

  // Cap max dimension at 1800px so OCR stays snappy on phones
  const maxDim = 1800;
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const tw = Math.max(1, Math.round(sw * scale));
  const th = Math.max(1, Math.round(sh * scale));

  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);

  if (enhanceContrast) {
    const imgData = ctx.getImageData(0, 0, tw, th);
    const d = imgData.data;
    const contrast = 1.35;
    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const boosted = Math.max(0, Math.min(255, (gray - 128) * contrast + 128));
      d[i] = boosted;
      d[i + 1] = boosted;
      d[i + 2] = boosted;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return {
    processedDataUrl: canvas.toDataURL('image/jpeg', 0.92),
    width: tw,
    height: th,
  };
}

/**
 * Where the OCR engine files are. scripts/copy-ocr-assets.mjs copies them into
 * public/tesseract/ at build time, so the app ships them and the scan needs no
 * network, not even the first time. The paths are absolute because the worker
 * resolves them, and they follow the page, so they work on GitHub Pages under
 * /aurastats-mobile/ and in the iOS and Android WebViews.
 */
export function localOcrEnginePaths(baseUri: string = document.baseURI) {
  const root = new URL('tesseract/', baseUri).href;
  return {
    workerPath: `${root}worker.min.js`,
    corePath: `${root}core`,
    langPath: `${root}lang`,
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

/** Run 100% offline on-device OCR and reconstruct a verified CSV table */
export async function runOnDeviceTableOcr(
  imageDataUrl: string,
  crop?: CropRect,
  onProgress?: (pct: number, status: string) => void
): Promise<OcrTableResult> {
  const t0 = performance.now();
  onProgress?.(10, 'Preprocessing table image locally…');

  const { processedDataUrl, width, height } = await preprocessImageForOcr(
    imageDataUrl,
    crop,
    true
  );

  onProgress?.(25, 'Initializing offline OCR engine…');
  // Tesseract.js never settles createWorker() when the engine fails to load
  // (it only calls errorHandler), so race it against that error. Without this
  // the scan would hang on "Initializing…" with no message.
  let engineFailed: (err: Error) => void = () => {};
  const engineFailure = new Promise<never>((_, reject) => {
    engineFailed = reject;
  });
  engineFailure.catch(() => {}); // later errors also reject recognize(), so ignore them here
  const worker = await Promise.race([
    createWorker('eng', 1, {
      ...localOcrEnginePaths(),
      // Load the worker straight from its same-origin URL (no blob: wrapper),
      // which also works on the capacitor:// scheme on iOS
      workerBlobURL: false,
      // The data ships unpacked (see scripts/copy-ocr-assets.mjs)
      gzip: false,
      // The data is already inside the app, so do not keep a 2nd copy in IndexedDB
      cacheMethod: 'none',
      errorHandler: (e) => engineFailed(new Error(`The on-device OCR engine could not start: ${String(e)}`)),
      logger: (m) => {
        if (m.status === 'recognizing text') {
          onProgress?.(25 + Math.round(m.progress * 65), 'Reading table cells offline…');
        }
      },
    }),
    engineFailure,
  ]);

  try {
    const res = await worker.recognize(processedDataUrl, {}, { blocks: true });
    const words: OcrWordBox[] = [];

    // Extract word-level bounding boxes from Tesseract blocks/paragraphs/lines/words
    const blocks = res.data.blocks ?? [];
    for (const block of blocks) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          for (const w of line.words ?? []) {
            if (!w.text || !w.text.trim()) continue;
            words.push({
              text: w.text.trim(),
              confidence: Math.max(0, Math.min(1, (w.confidence ?? 80) / 100)),
              bbox: {
                x0: w.bbox.x0 / width,
                y0: w.bbox.y0 / height,
                x1: w.bbox.x1 / width,
                y1: w.bbox.y1 / height,
              },
            });
          }
        }
      }
    }

    onProgress?.(95, 'Reconstructing columns & checking decimals…');
    const rawTable = clusterWordsIntoTable(words);
    const { rows, suggestedMode, modeReason, notes } = annotateTableAnomalies(rawTable);
    const csv = ocrRowsToCSV(rows);

    return {
      engine: 'on-device',
      rows,
      csv,
      suggestedMode,
      modeReason,
      notes,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } finally {
    await worker.terminate();
  }
}
