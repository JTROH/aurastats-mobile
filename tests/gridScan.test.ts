import { describe, expect, it } from 'vitest';
import { cellBox, cellImage, findTableGrid, type GrayImage } from '../src/ocr/gridDetect';
import { matchesPicture, readGrid, restorePoint, trimMarks, type Recognize } from '../src/ocr/gridRead';
import { clusterWordsIntoTable, dropBackgroundWords } from '../src/ocr/tableCluster';

const W = 900;
const H = 1200;
const XS = [60, 200, 330, 520, 840];
const YS = [420, 500, 540, 580, 620];

/** A page with a ruled table, a noisy desk above it, a shadow edge, and a small tilt */
function photo({ lines = true, tilt = 0.02 } = {}): GrayImage {
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const data = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = y < 260 ? 90 + rand() * 90 : 225; // desk, then paper
      if (x > 430 && y < 700) v *= 0.7; // hard shadow edge
      const ty = y - (x - W / 2) * tilt;
      const tx = x + (y - H / 2) * tilt;
      if (lines && tx >= XS[0] - 2 && tx <= XS[4] + 2 && ty >= YS[0] - 2 && ty <= YS[4] + 2) {
        if (XS.some((l) => Math.abs(tx - l) < 1.5) || YS.some((l) => Math.abs(ty - l) < 1.5)) v *= 0.25;
        // A block of ink in the middle of every cell but row 3, column 2
        for (let r = 0; r < 4; r++) {
          for (let c = 0; c < 4; c++) {
            if (r === 2 && c === 1) continue;
            const cx = (XS[c] + XS[c + 1]) / 2;
            const cy = (YS[r] + YS[r + 1]) / 2;
            if (Math.abs(tx - cx) < 6 && Math.abs(ty - cy) < 9) v *= 0.25;
          }
        }
      }
      data[y * W + x] = v + rand() * 6;
    }
  }
  return { width: W, height: H, data };
}

describe('Finding a table with lines in a photo', () => {
  it('finds the rows and columns, and ignores the desk and the shadow', () => {
    const grid = findTableGrid(photo())!;
    expect([grid.rows, grid.cols]).toEqual([4, 4]);
    const first = cellBox(grid, 0, 0);
    const last = cellBox(grid, 3, 3);
    expect(first.y0).toBeGreaterThan(0.32); // the desk ends at 0.22
    expect(last.y1).toBeLessThan(0.54);
    expect(first.x0).toBeGreaterThan(0.04);
  });

  it('follows a table that is clearly tilted', () => {
    const grid = findTableGrid(photo({ tilt: 0.1 }))!;
    expect([grid.rows, grid.cols]).toEqual([4, 4]);
  });

  it('finds no table in a photo without lines', () => {
    expect(findTableGrid(photo({ lines: false }))).toBeNull();
  });

  it('keeps a blank cell blank and cuts the lines away', () => {
    const img = photo();
    const grid = findTableGrid(img)!;
    expect(cellImage(img, grid, 2, 1)).toBeNull();
    const cell = cellImage(img, grid, 1, 0)!;
    expect(cell.glyphs).toHaveLength(1);
    // Ink only in the middle: the border is white
    for (let x = 0; x < cell.width; x++) expect(cell.data[x]).toBe(255);
  });
});

describe('Checking each number against its picture', () => {
  const glyphs = (n: number) => Array.from({ length: n }, (_, i) => ({ x0: i * 10, x1: i * 10 + 8 }));

  it('puts back a decimal point that the picture shows', () => {
    const cell = { glyphs: glyphs(3), points: [{ after: 2, mark: '.' as const }] };
    expect(matchesPicture('825', cell)).toBe(false);
    expect(restorePoint('825', cell)).toBe('82.5');
    expect(matchesPicture('82.5', cell)).toBe(true);
  });

  it('does not make up a point, and sees a missing digit', () => {
    const cell = { glyphs: glyphs(2), points: [] };
    expect(restorePoint('11', cell)).toBe('11');
    expect(matchesPicture('11', cell)).toBe(true);
    expect(matchesPicture('1', cell)).toBe(false);
    expect(matchesPicture('LAB', cell)).toBe(false);
  });

  it('removes what is left of table lines, but keeps real brackets', () => {
    expect(trimMarks('| 12.5 |')).toBe('12.5');
    expect(trimMarks('[2')).toBe('2');
    expect(trimMarks('“Time (hour)\n')).toBe('Time (hour)');
    expect(trimMarks('[Drug] uM')).toBe('[Drug] uM');
    expect(trimMarks('Dose [uM]')).toBe('Dose [uM]');
    expect(trimMarks('-4.2')).toBe('-4.2');
  });

  it('reads every cell into its own row and column, and flags a number that does not match', async () => {
    const img = photo();
    const grid = findTableGrid(img)!;
    let n = 0;
    // Each cell shows one mark. The reader gives nothing for one cell (row 2, column 1)
    const recognize: Recognize = async (_img, { layout }) => {
      if (layout === 'char') return { text: '9', confidence: 0.9 };
      n++;
      if (n <= 4) return { text: `H${n}`, confidence: 0.95 };
      return { text: n === 5 ? '' : '7', confidence: 0.95 };
    };
    const rows = await readGrid(img, grid, recognize);
    expect(rows.map((r) => r.length)).toEqual([4, 4, 4, 4]);
    expect(rows[0].map((c) => c.value)).toEqual(['H1', 'H2', 'H3', 'H4']);
    expect(rows[2].map((c) => c.value)).toEqual(['7', '', '7', '7']);
    expect(rows[2][1].warning).toBeUndefined();
    expect(rows[1][0].value).not.toBe('');
    expect(rows[1][0].warning).toMatch(/Check this number/);
  });
});

describe('Marks from the background, in a table without lines', () => {
  it('drops symbols and guesses, so they make no extra rows or columns', () => {
    const w = (text: string, confidence: number, x: number, y: number) => ({ text, confidence, bbox: { x0: x, y0: y, x1: x + 0.08, y1: y + 0.03 } });
    const words = [
      w('[NEES', 0.12, 0.8, 0.02),
      w('|', 0.9, 0.5, 0.06),
      w('vel', 0.2, 0.7, 0.1),
      w('Control', 0.95, 0.1, 0.4),
      w('Treated', 0.95, 0.4, 0.4),
      w('1.2', 0.45, 0.1, 0.5),
      w('3.4', 0.9, 0.4, 0.5),
      w('-', 0.6, 0.1, 0.6),
      w('3.6', 0.9, 0.4, 0.6),
    ];
    const kept = dropBackgroundWords(words);
    expect(kept.map((x) => x.text)).toEqual(['Control', 'Treated', '1.2', '3.4', '-', '3.6']);
    const table = clusterWordsIntoTable(kept);
    expect([table.length, table[0].length]).toEqual([3, 2]);
  });
});
