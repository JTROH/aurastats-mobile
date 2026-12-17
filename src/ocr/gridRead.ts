/**
 * Reads a ruled table cell by cell. A number can lose its decimal point or a digit in a blurry
 * photo, and the OCR engine can still report high confidence ("82.5" read as "825", 96%). So
 * each number is checked against the marks in the picture: how many digits, and is there a point?
 */

import { cellBox, cellImage, glyphImage, type CellImage, type GrayImage, type TableGrid } from './gridDetect';
import { cellFromToken, cleanLabToken } from './tableCluster';
import type { OcrCellResult } from './types';

export interface ReadOptions {
  /** One block of text, one line, or one character */
  layout: 'block' | 'line' | 'char';
  /** Allow only number characters */
  digitsOnly?: boolean;
}

export type Recognize = (img: GrayImage, opts: ReadOptions) => Promise<{ text: string; confidence: number }>;

export const CHECK = 'Check this number against the photo';

const isNumber = (t: string) => t !== '' && !Number.isNaN(Number(cleanLabToken(t).replace(',', '.')));
const digits = (t: string) => t.replace(/\D/g, '').length;
/** Table lines and dust at the ends of a cell are read as quotes, pipes or brackets */
export const trimMarks = (t: string) =>
  t
    .replace(/\s+/g, ' ')
    .replace(/^[\s|‘’“”"'`_~—]+|[\s|‘’“”"'`_~—]+$/g, '')
    .replace(/^\[(?!.*\])|^\](?=.)|(?<!\[.*)\]$/g, '')
    .trim();

/** Put back a decimal point that is in the picture but not in the text */
export function restorePoint(text: string, cell: Pick<CellImage, 'glyphs' | 'points'>): string {
  if (!/^\d+$/.test(text) || cell.points.length !== 1 || cell.glyphs.length !== text.length) return text;
  const { after, mark } = cell.points[0];
  return after > 0 && after < text.length ? `${text.slice(0, after)}${mark}${text.slice(after)}` : text;
}

/** Does the number have all the digits and the point that the picture shows? */
export function matchesPicture(text: string, cell: Pick<CellImage, 'glyphs' | 'points'>): boolean {
  if (!isNumber(text) || digits(text) < cell.glyphs.length) return false;
  const inside = cell.points.some((p) => p.after > 0 && p.after < cell.glyphs.length);
  return !inside || /[.,]/.test(text);
}

export async function readGrid(
  source: GrayImage,
  grid: TableGrid,
  recognize: Recognize,
  onProgress?: (done: number) => void
): Promise<OcrCellResult[][]> {
  const images: (CellImage | null)[][] = [];
  const rows: OcrCellResult[][] = [];
  for (let r = 0; r < grid.rows; r++) {
    images.push([]);
    rows.push([]);
    for (let c = 0; c < grid.cols; c++) {
      const img = cellImage(source, grid, r, c);
      const bbox = cellBox(grid, r, c);
      images[r].push(img);
      if (!img) {
        rows[r].push({ value: '', confidence: 1, bbox });
        continue;
      }
      const res = await recognize(img, { layout: img.multiLine ? 'block' : 'line' });
      const text = trimMarks(res.text);
      rows[r].push(
        text
          ? cellFromToken(text, res.confidence, bbox)
          : { value: '', confidence: 0, bbox, warning: 'There is a mark in this cell, but it could not be read. Type the value.' }
      );
    }
    onProgress?.((r + 1) / grid.rows);
  }

  // Columns of numbers: check each number against its picture, and read it again when they differ
  for (let c = 0; c < grid.cols; c++) {
    const body = rows.slice(1).map((row) => row[c]).filter((cell, i) => images[i + 1][c] !== null);
    if (body.length < 2 || body.filter((cell) => isNumber(cell.value)).length < body.length * 0.5) continue;
    for (let r = 0; r < grid.rows; r++) {
      const img = images[r][c];
      const cell = rows[r][c];
      if (!img || img.multiLine || matchesPicture(cell.value, img)) continue;
      if (!isNumber(cell.value)) {
        // Row 1 can be the column names. "<LOD", "n.d." or "NA" are real values: keep clear text as it is
        if (r === 0 || /[<>≤≥]/.test(cell.value)) continue;
        if (!/\d/.test(cell.value) && cell.value && cell.confidence >= 0.6) continue;
      }

      const tries = [restorePoint(cell.value, img)];
      if (!matchesPicture(tries[0], img)) {
        const again = trimMarks((await recognize(img, { layout: 'line', digitsOnly: true })).text);
        tries.push(restorePoint(again, img));
        if (!matchesPicture(tries[1], img)) {
          let each = '';
          for (const g of img.glyphs) each += trimMarks((await recognize(glyphImage(img, g), { layout: 'char', digitsOnly: true })).text);
          tries.push(restorePoint(each, img));
        }
      }
      const fixed = tries.find((t) => matchesPicture(t, img));
      const next = cellFromToken(fixed ?? cell.value, Math.min(cell.confidence, 0.7), cell.bbox);
      rows[r][c] = {
        ...next,
        warning: next.warning ?? (fixed && fixed !== cell.value ? `${CHECK}. It was read as "${cell.value}" first, then as "${fixed}".` : `${CHECK}. Some marks in this cell could not be read.`),
      };
    }
  }
  return rows;
}
