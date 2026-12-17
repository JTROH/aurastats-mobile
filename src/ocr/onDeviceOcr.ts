/**
 * 100% On-Device Offline OCR Pipeline.
 * A table with printed lines is read cell by cell (gridDetect.ts, gridRead.ts). A table without
 * lines is read as a whole page: the photo is pre-processed on an offscreen canvas (grayscale +
 * contrast boost), Tesseract.js gives word boxes, and the boxes are clustered into a table.
 */

import { createWorker, PSM } from 'tesseract.js';
import { findTableGrid, grayToPgm, type GrayImage } from './gridDetect';
import { CHECK, readGrid, type Recognize } from './gridRead';
import {
  annotateTableAnomalies,
  clusterWordsIntoTable,
  dropBackgroundWords,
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

/** Gray pixels of the photo, with more detail than the page scan (a cell is only a small part) */
async function loadGray(imageDataUrl: string, crop?: CropRect): Promise<GrayImage> {
  const img = await loadImage(imageDataUrl);
  const sx = crop ? crop.x * img.naturalWidth : 0;
  const sy = crop ? crop.y * img.naturalHeight : 0;
  const sw = crop ? Math.max(1, crop.width * img.naturalWidth) : img.naturalWidth;
  const sh = crop ? Math.max(1, crop.height * img.naturalHeight) : img.naturalHeight;
  const scale = Math.min(1, 3200 / Math.max(sw, sh));
  const width = Math.max(1, Math.round(sw * scale));
  const height = Math.max(1, Math.round(sh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const data = new Uint8ClampedArray(width * height);
  for (let i = 0; i < data.length; i++) {
    data[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
  }
  return { width, height, data };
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
  onProgress?.(10, 'Looking for the table lines…');
  const gray = await loadGray(imageDataUrl, crop);
  const grid = findTableGrid(gray);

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
        if (!grid && m.status === 'recognizing text') {
          onProgress?.(25 + Math.round(m.progress * 65), 'Reading table cells offline…');
        }
      },
    }),
    engineFailure,
  ]);

  try {
    if (grid) {
      const modes = { block: PSM.SINGLE_BLOCK, line: PSM.SINGLE_LINE, char: PSM.SINGLE_CHAR };
      const recognize: Recognize = async (img, { layout, digitsOnly }) => {
        await worker.setParameters({
          tessedit_pageseg_mode: modes[layout],
          tessedit_char_whitelist: digitsOnly ? '0123456789.,-' : '',
        });
        const { data } = await worker.recognize(new Blob([grayToPgm(img)]));
        return { text: data.text, confidence: Math.max(0, Math.min(1, (data.confidence ?? 0) / 100)) };
      };
      const cells = await readGrid(gray, grid, recognize, (done) =>
        onProgress?.(25 + Math.round(done * 65), 'Reading table cells offline…')
      );
      const table = annotateTableAnomalies(cells);
      const toCheck = table.rows.flat().filter((c) => c.warning?.startsWith(CHECK)).length;
      return {
        engine: 'on-device',
        rows: table.rows,
        csv: ocrRowsToCSV(table.rows),
        suggestedMode: table.suggestedMode,
        modeReason: table.modeReason,
        notes: [`Found a table with lines: ${grid.rows} rows, ${grid.cols} columns.`, ...(toCheck ? [`${toCheck} number(s) were hard to read. Check the amber cells.`] : []), ...table.notes],
        elapsedMs: Math.round(performance.now() - t0),
      };
    }

    const { processedDataUrl, width, height } = await preprocessImageForOcr(imageDataUrl, crop, true);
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
    const kept = dropBackgroundWords(words);
    const { rows, suggestedMode, modeReason, notes } = annotateTableAnomalies(clusterWordsIntoTable(kept));
    if (words.length > kept.length) {
      notes.push(`Left out ${words.length - kept.length} mark(s) that do not look like text. Compare the table with the photo.`);
    }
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
