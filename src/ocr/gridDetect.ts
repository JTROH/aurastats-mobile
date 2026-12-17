/**
 * Finds a ruled table (a table with printed lines) in a photo and cuts it into cells.
 *
 * A photo of a page also shows the desk, shadows and other marks. Reading words from the whole
 * photo picks those up as text, and the columns must then be guessed from word positions. When
 * the table has lines, the lines say exactly where each cell is, so this module:
 *   1. marks thin dark lines (a pixel darker than BOTH sides, so a shadow edge is not a line),
 *   2. takes the largest connected set of lines as the table,
 *   3. flattens tilt and perspective from its four corners,
 *   4. finds the row and column lines, and returns one clean image per cell.
 * Pure functions on gray pixels: no canvas, so it can be tested without a browser.
 */

import type { NormalizedBBox } from './types';

export interface GrayImage {
  width: number;
  height: number;
  /** 0 = black, 255 = white */
  data: Uint8ClampedArray;
}

interface Pt {
  x: number;
  y: number;
}

export interface TableGrid {
  rows: number;
  cols: number;
  /** Size of the flattened table, in pixels of the searched image */
  flatWidth: number;
  flatHeight: number;
  /** Flattened table → image, both normalized to [0, 1] */
  toImage: (p: Pt) => Pt;
  /** Line positions in the flattened table. rowLines[i][c]: line i above row i, at column c */
  rowLines: number[][];
  /** colLines[j][r]: line j left of column j, at row r */
  colLines: number[][];
}

/** Longest side used to look for lines */
const SEARCH_MAX = 1600;

/** Shrink by averaging whole blocks (keeps thin lines visible) */
export function shrinkGray(img: GrayImage, maxDim: number): GrayImage {
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  if (scale === 1) return img;
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const data = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * img.height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * img.height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * img.width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * img.width) / w));
      let sum = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += img.data[yy * img.width + xx];
      data[y * w + x] = sum / ((y1 - y0) * (x1 - x0));
    }
  }
  return { width: w, height: h, data };
}

/** Pixels of thin dark lines along one axis, at least minRun long */
function lineMask(img: GrayImage, axis: 'h' | 'v', minRun: number): Uint8Array {
  const { width: w, height: h, data } = img;
  const d = Math.max(4, Math.round(Math.max(w, h) / 150));
  const across = axis === 'h' ? w : 1; // step to a neighbour across the line
  const along = axis === 'h' ? 1 : w;
  const nAcross = axis === 'h' ? h : w;
  const nAlong = axis === 'h' ? w : h;
  const at = (i: number, j: number) => (axis === 'h' ? i * w + j : j * w + i);

  const ridge = new Uint8Array(w * h);
  for (let i = d; i < nAcross - d; i++) {
    for (let j = 1; j < nAlong - 1; j++) {
      const p = at(i, j);
      // Average along the line: noise goes down, the line stays
      const v = (data[p - along] + data[p] + data[p + along]) / 3;
      const side = Math.min(data[p - d * across], data[p + d * across]);
      if (v < side * 0.86 && side - v > 6) ridge[p] = 1;
    }
  }

  // Keep long runs. A tilted line moves to the next pixel row now and then, so follow it there:
  // the longest path that ends at each pixel, from both sides
  const out = new Uint8Array(w * h);
  const before = new Uint16Array(w * h);
  const after = new Uint16Array(w * h);
  const longest = (len: Uint16Array, p: number, step: number) =>
    Math.max(len[p + step], len[p + step - across], len[p + step + across]);
  for (let j = 1; j < nAlong - 1; j++) {
    for (let i = d; i < nAcross - d; i++) if (ridge[at(i, j)]) before[at(i, j)] = 1 + longest(before, at(i, j), -along);
  }
  for (let j = nAlong - 2; j > 0; j--) {
    for (let i = d; i < nAcross - d; i++) if (ridge[at(i, j)]) after[at(i, j)] = 1 + longest(after, at(i, j), along);
  }
  for (let p = 0; p < out.length; p++) if (ridge[p] && before[p] + after[p] - 1 >= minRun) out[p] = 1;
  return out;
}

interface Component {
  pixels: number[];
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Connected sets of line pixels; small breaks (up to 3 px) are bridged */
function components(mask: Uint8Array, w: number, h: number): Component[] {
  const seen = new Uint8Array(w * h);
  const out: Component[] = [];
  const R = 3;
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    const c: Component = { pixels: [], x0: w, x1: 0, y0: h, y1: 0 };
    const stack = [s];
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      c.pixels.push(p);
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R); yy++) {
        for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) {
          const q = yy * w + xx;
          if (mask[q] && !seen[q]) {
            seen[q] = 1;
            stack.push(q);
          }
        }
      }
    }
    out.push(c);
  }
  return out;
}

/** Projective map from the unit square to four corners (top-left, top-right, bottom-right, bottom-left) */
function unitToQuad([a, b, c, d]: Pt[]): (p: Pt) => Pt {
  const sx = a.x - b.x + c.x - d.x;
  const sy = a.y - b.y + c.y - d.y;
  const dx1 = b.x - c.x;
  const dx2 = d.x - c.x;
  const dy1 = b.y - c.y;
  const dy2 = d.y - c.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = det ? (sx * dy2 - dx2 * sy) / det : 0;
  const h = det ? (dx1 * sy - sx * dy1) / det : 0;
  return ({ x, y }) => {
    const k = g * x + h * y + 1;
    return {
      x: ((b.x - a.x + g * b.x) * x + (d.x - a.x + h * d.x) * y + a.x) / k,
      y: ((b.y - a.y + g * b.y) * x + (d.y - a.y + h * d.y) * y + a.y) / k,
    };
  };
}

/** Lines across the flattened table: places where the mask covers most of the width */
function findLines(mask: Uint8Array, w: number, h: number, axis: 'h' | 'v'): number[] {
  const n = axis === 'h' ? h : w;
  const m = axis === 'h' ? w : h;
  const at = (i: number, j: number) => (axis === 'h' ? i * w + j : j * w + i);
  const k = Math.max(3, Math.round(n * 0.006));
  const cover = new Float64Array(n);
  const last = new Int32Array(m).fill(-1e6); // last line pixel seen in each column, for a sliding window
  for (let i = 0; i < n + k; i++) {
    if (i < n) for (let j = 0; j < m; j++) if (mask[at(i, j)]) last[j] = i;
    const centre = i - k;
    if (centre < 0) continue;
    let c = 0;
    for (let j = 0; j < m; j++) if (last[j] >= centre - k) c++;
    cover[centre] = c / m;
  }
  const lines: number[] = [];
  for (let i = 0; i < n; i++) {
    if (cover[i] < 0.5) continue;
    let e = i;
    while (e + 1 < n && cover[e + 1] >= 0.5) e++;
    // Middle of the best-covered part of this band
    let best = 0;
    for (let t = i; t <= e; t++) best = Math.max(best, cover[t]);
    let a = i;
    while (cover[a] < best - 0.02) a++;
    let b = e;
    while (cover[b] < best - 0.02) b--;
    lines.push((a + b) / 2);
    i = e;
  }
  // The table edge counts as a line also when it is not printed
  const minGap = n * 0.02;
  if (!lines.length || lines[0] > minGap) lines.unshift(0);
  if (lines[lines.length - 1] < n - 1 - minGap) lines.push(n - 1);
  return lines;
}

/** Paper is never perfectly flat: follow a line inside one cell's width */
function localLine(mask: Uint8Array, w: number, h: number, axis: 'h' | 'v', line: number, from: number, to: number, reach: number): number {
  const n = axis === 'h' ? h : w;
  let sum = 0;
  let count = 0;
  const a = Math.round(from + (to - from) * 0.1);
  const b = Math.round(to - (to - from) * 0.1);
  for (let i = Math.max(0, Math.round(line - reach)); i <= Math.min(n - 1, Math.round(line + reach)); i++) {
    for (let j = a; j <= b; j++) {
      if (mask[axis === 'h' ? i * w + j : j * w + i]) {
        sum += i;
        count++;
      }
    }
  }
  return count >= (b - a) * 0.4 ? sum / count : line;
}

/** The ruled table in a photo, or null when there is none */
export function findTableGrid(source: GrayImage): TableGrid | null {
  const img = shrinkGray(source, SEARCH_MAX);
  const { width: w, height: h } = img;
  if (w < 60 || h < 60) return null;
  const minRun = Math.max(18, Math.round(Math.max(w, h) / 50));
  const hm = lineMask(img, 'h', minRun);
  const vm = lineMask(img, 'v', minRun);
  const both = new Uint8Array(w * h);
  for (let p = 0; p < both.length; p++) both[p] = hm[p] | vm[p];

  const area = (c: Component) => (c.x1 - c.x0) * (c.y1 - c.y0);
  const table = components(both, w, h).reduce<Component | null>((best, c) => (!best || area(c) > area(best) ? c : best), null);
  if (!table || area(table) < w * h * 0.015) return null;

  // Four corners: the farthest line pixels along the two diagonals
  let tl = table.pixels[0];
  let tr = tl;
  let br = tl;
  let bl = tl;
  const sum = (p: number) => (p % w) + Math.floor(p / w);
  const dif = (p: number) => (p % w) - Math.floor(p / w);
  for (const p of table.pixels) {
    if (sum(p) < sum(tl)) tl = p;
    if (sum(p) > sum(br)) br = p;
    if (dif(p) > dif(tr)) tr = p;
    if (dif(p) < dif(bl)) bl = p;
  }
  const pt = (p: number): Pt => ({ x: (p % w) / (w - 1), y: Math.floor(p / w) / (h - 1) });
  const corners = [pt(tl), pt(tr), pt(br), pt(bl)];
  const len = (a: Pt, b: Pt) => Math.hypot((a.x - b.x) * (w - 1), (a.y - b.y) * (h - 1));
  const fw = Math.round(Math.max(len(corners[0], corners[1]), len(corners[3], corners[2])));
  const fh = Math.round(Math.max(len(corners[0], corners[3]), len(corners[1], corners[2])));
  if (fw < 40 || fh < 40) return null;
  const toImage = unitToQuad(corners);

  // Flatten the two line masks of this table only
  const own = new Uint8Array(w * h);
  for (const p of table.pixels) own[p] = 1;
  const fhm = new Uint8Array(fw * fh);
  const fvm = new Uint8Array(fw * fh);
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const q = toImage({ x: x / (fw - 1), y: y / (fh - 1) });
      const ix = Math.round(q.x * (w - 1));
      const iy = Math.round(q.y * (h - 1));
      if (ix < 0 || iy < 0 || ix >= w || iy >= h) continue;
      const p = iy * w + ix;
      if (!own[p]) continue;
      fhm[y * fw + x] = hm[p];
      fvm[y * fw + x] = vm[p];
    }
  }

  const ys = findLines(fhm, fw, fh, 'h');
  const xs = findLines(fvm, fw, fh, 'v');
  const rows = ys.length - 1;
  const cols = xs.length - 1;
  // A single box or a few rules under a title is not a table
  if (rows < 2 || cols < 2 || rows > 200 || cols > 40) return null;

  const reachY = Math.min(...ys.slice(1).map((y, i) => y - ys[i])) * 0.3;
  const reachX = Math.min(...xs.slice(1).map((x, i) => x - xs[i])) * 0.3;
  return {
    rows,
    cols,
    flatWidth: fw,
    flatHeight: fh,
    toImage,
    rowLines: ys.map((y) => xs.slice(1).map((x1, c) => localLine(fhm, fw, fh, 'h', y, xs[c], x1, reachY))),
    colLines: xs.map((x) => ys.slice(1).map((y1, r) => localLine(fvm, fw, fh, 'v', x, ys[r], y1, reachX))),
  };
}

/** Box of a cell in the photo, for the overlay */
export function cellBox(grid: TableGrid, r: number, c: number): NormalizedBBox {
  const x0 = grid.colLines[c][r] / (grid.flatWidth - 1);
  const x1 = grid.colLines[c + 1][r] / (grid.flatWidth - 1);
  const y0 = grid.rowLines[r][c] / (grid.flatHeight - 1);
  const y1 = grid.rowLines[r + 1][c] / (grid.flatHeight - 1);
  const q = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ].map(grid.toImage);
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return {
    x0: clamp(Math.min(...q.map((p) => p.x))),
    x1: clamp(Math.max(...q.map((p) => p.x))),
    y0: clamp(Math.min(...q.map((p) => p.y))),
    y1: clamp(Math.max(...q.map((p) => p.y))),
  };
}

/** Height, in pixels, that a normal row is drawn at before reading */
const ROW_PX = 110;
const PAD = 24;

export interface CellImage extends GrayImage {
  /** More than one line of text */
  multiLine: boolean;
  /** Tall marks (digits, letters) from left to right: x range in this image. Used to check the reading */
  glyphs: { x0: number; x1: number }[];
  /** Small marks on the baseline: a decimal point or comma, after how many glyphs */
  points: { after: number; mark: '.' | ',' }[];
}

/**
 * One cell as clean dark text on white: flattened, with even light, without the table lines.
 * Null when the cell is blank.
 */
export function cellImage(source: GrayImage, grid: TableGrid, r: number, c: number): CellImage | null {
  const heights = grid.rowLines.slice(1).map((l, i) => l[c] - grid.rowLines[i][c]).sort((a, b) => a - b);
  const scale = ROW_PX / heights[Math.floor(heights.length / 2)];
  const inset = (heights[Math.floor(heights.length / 2)] * 4) / ROW_PX;
  const fx0 = grid.colLines[c][r] + inset;
  const fx1 = grid.colLines[c + 1][r] - inset;
  const fy0 = grid.rowLines[r][c] + inset;
  const fy1 = grid.rowLines[r + 1][c] - inset;
  const w = Math.round((fx1 - fx0) * scale);
  const h = Math.round((fy1 - fy0) * scale);
  if (w < 12 || h < 12) return null;

  // 1. Flatten (bilinear)
  const px = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const q = grid.toImage({
        x: (fx0 + (x + 0.5) / scale) / (grid.flatWidth - 1),
        y: (fy0 + (y + 0.5) / scale) / (grid.flatHeight - 1),
      });
      const sx = Math.max(0, Math.min(source.width - 1.001, q.x * (source.width - 1)));
      const sy = Math.max(0, Math.min(source.height - 1.001, q.y * (source.height - 1)));
      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      const tx = sx - ix;
      const ty = sy - iy;
      const i = iy * source.width + ix;
      const d = source.data;
      px[y * w + x] = (d[i] * (1 - tx) + d[i + 1] * tx) * (1 - ty) + (d[i + source.width] * (1 - tx) + d[i + source.width + 1] * tx) * ty;
    }
  }

  // 2. Even light: compare with the paper around each pixel (a bright percentile of its block)
  const B = 24;
  const bw = Math.max(1, Math.ceil(w / B));
  const bh = Math.max(1, Math.ceil(h / B));
  const paper = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const vals: number[] = [];
      for (let y = Math.max(0, (by - 1) * B); y < Math.min(h, (by + 2) * B); y += 2) {
        for (let x = Math.max(0, (bx - 1) * B); x < Math.min(w, (bx + 2) * B); x += 2) vals.push(px[y * w + x]);
      }
      vals.sort((a, b) => a - b);
      paper[by * bw + bx] = Math.max(1, vals[Math.floor(vals.length * 0.8)]);
    }
  }
  const paperAt = (x: number, y: number) => {
    const gx = Math.max(0, Math.min(bw - 1, (x + 0.5) / B - 0.5));
    const gy = Math.max(0, Math.min(bh - 1, (y + 0.5) / B - 0.5));
    const ix = Math.min(bw - 1, Math.floor(gx));
    const iy = Math.min(bh - 1, Math.floor(gy));
    const jx = Math.min(bw - 1, ix + 1);
    const jy = Math.min(bh - 1, iy + 1);
    const tx = gx - ix;
    const ty = gy - iy;
    return (paper[iy * bw + ix] * (1 - tx) + paper[iy * bw + jx] * tx) * (1 - ty) + (paper[jy * bw + ix] * (1 - tx) + paper[jy * bw + jx] * tx) * ty;
  };
  let darkest = 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = px[y * w + x] / paperAt(x, y);
      px[y * w + x] = v;
      if (v < darkest) darkest = v;
    }
  }
  // Nothing clearly darker than the paper: a blank cell
  if (darkest > 0.78) return null;
  const cut = (darkest + 1) / 2;

  // 3. Remove what is left of the table lines: dark marks at the edge that are long and thin, and specks
  const label = new Int32Array(w * h);
  let next = 0;
  let ix0 = w;
  let ix1 = -1;
  let iy0 = h;
  let iy1 = -1;
  const rowInk = new Uint32Array(h);
  const drop = new Set<number>();
  const marks: { x0: number; x1: number; y0: number; y1: number }[] = [];
  for (let s = 0; s < px.length; s++) {
    if (px[s] >= cut || label[s]) continue;
    next++;
    const pixels = [s];
    label[s] = next;
    let x0 = w;
    let x1 = 0;
    let y0 = h;
    let y1 = 0;
    for (let k = 0; k < pixels.length; k++) {
      const p = pixels[k];
      const x = p % w;
      const y = (p - x) / w;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && px[q] < cut && !label[q]) {
          label[q] = next;
          pixels.push(q);
        }
      }
    }
    const edge = x0 <= 1 || y0 <= 1 || x1 >= w - 2 || y1 >= h - 2;
    // One straight line, or an L-shaped corner (it fills very little of its box)
    const thin = Math.min(x1 - x0, y1 - y0) + 1 <= ROW_PX * 0.12 || pixels.length < (x1 - x0 + 1) * (y1 - y0 + 1) * 0.15;
    if ((edge && thin) || pixels.length < 12) {
      drop.add(next);
      continue;
    }
    ix0 = Math.min(ix0, x0);
    ix1 = Math.max(ix1, x1);
    iy0 = Math.min(iy0, y0);
    iy1 = Math.max(iy1, y1);
    marks.push({ x0, x1, y0, y1 });
    for (const p of pixels) rowInk[Math.floor(p / w)]++;
  }
  if (ix1 < 0 || (iy1 - iy0 < ROW_PX * 0.12 && ix1 - ix0 < ROW_PX * 0.12)) return null;

  // 4. Cut to the text and add a white border, which the OCR engine needs
  const ow = ix1 - ix0 + 1 + PAD * 2;
  const oh = iy1 - iy0 + 1 + PAD * 2;
  const data = new Uint8ClampedArray(ow * oh).fill(255);
  const lo = darkest + (1 - darkest) * 0.15;
  const hi = 1 - (1 - darkest) * 0.2;
  for (let y = Math.max(0, iy0 - 3); y <= Math.min(h - 1, iy1 + 3); y++) {
    for (let x = Math.max(0, ix0 - 3); x <= Math.min(w - 1, ix1 + 3); x++) {
      const p = y * w + x;
      if (label[p] && drop.has(label[p])) continue;
      data[(y - iy0 + PAD) * ow + (x - ix0 + PAD)] = ((px[p] - lo) / (hi - lo)) * 255;
    }
  }
  // Blank pixel rows between two blocks of text: more than one line
  let blocks = 0;
  let run = 0;
  for (let y = iy0; y <= iy1 + 1; y++) {
    if (y <= iy1 && rowInk[y] > 0) run++;
    else {
      if (run > ROW_PX * 0.15) blocks++;
      run = 0;
    }
  }
  const textH = iy1 - iy0 + 1;
  const glyphs = marks
    .filter((m) => m.y1 - m.y0 + 1 > textH * 0.5)
    .sort((a, b) => a.x0 - b.x0);
  const points = marks
    .filter((m) => m.y1 - m.y0 + 1 < textH * 0.4 && m.x1 - m.x0 + 1 < textH * 0.3 && (m.y0 + m.y1) / 2 > iy0 + textH * 0.7)
    .sort((a, b) => a.x0 - b.x0)
    .map((m) => ({
      after: glyphs.filter((g) => (g.x0 + g.x1) / 2 < (m.x0 + m.x1) / 2).length,
      mark: (m.y1 - m.y0 + 1 > (m.x1 - m.x0 + 1) * 1.5 ? ',' : '.') as '.' | ',',
    }));
  // A blurry point is lighter than the text limit: a small dark dip on the baseline, between two glyphs
  const dip = (a: number, b: number, from: number, to: number): { depth: number; x: number } => {
    const col: number[] = [];
    for (let x = a; x <= b; x++) {
      let v = 1;
      for (let y = Math.round(from); y <= Math.round(to); y++) v = Math.min(v, px[y * w + x]);
      col.push(v);
    }
    let best = { depth: 0, x: a };
    for (let k = 1; k < col.length - 1; k++) {
      const depth = Math.min(Math.max(...col.slice(0, k)), Math.max(...col.slice(k + 1))) - col[k];
      if (depth > best.depth) best = { depth, x: a + k };
    }
    return best;
  };
  for (let i = 0; i + 1 < glyphs.length; i++) {
    if (points.some((p) => p.after === i + 1)) continue;
    const a = glyphs[i].x1 + 1;
    const b = glyphs[i + 1].x0 - 1;
    if (b - a < textH * 0.15) continue;
    const low = dip(a, b, iy0 + textH * 0.72, iy1);
    const high = dip(a, b, iy0, iy0 + textH * 0.6);
    // Measured on blurry test photos: real points 0.19 and up, noise 0.11 and less
    if (low.depth > (1 - darkest) * 0.15 && low.depth > high.depth * 2.5) points.push({ after: i + 1, mark: '.' });
  }
  return {
    width: ow,
    height: oh,
    data,
    multiLine: blocks > 1 || iy1 - iy0 > ROW_PX * 0.85,
    glyphs: glyphs.map((g) => ({ x0: g.x0 - ix0 + PAD, x1: g.x1 - ix0 + PAD })),
    points,
  };
}

/** One digit of a cell, for a second reading */
export function glyphImage(cell: CellImage, g: { x0: number; x1: number }): GrayImage {
  const width = g.x1 - g.x0 + 1 + PAD * 2;
  const data = new Uint8ClampedArray(width * cell.height).fill(255);
  for (let y = 0; y < cell.height; y++) {
    for (let x = g.x0; x <= g.x1; x++) data[y * width + (x - g.x0 + PAD)] = cell.data[y * cell.width + x];
  }
  return { width, height: cell.height, data };
}

/** Plain image file (PGM), which the OCR engine reads without a canvas */
export function grayToPgm(img: GrayImage): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(`P5 ${img.width} ${img.height} 255\n`);
  const out = new Uint8Array(head.length + img.data.length);
  out.set(head);
  out.set(img.data, head.length);
  return out;
}
