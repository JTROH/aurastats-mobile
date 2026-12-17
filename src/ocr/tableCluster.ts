/**
 * Geometric 2D table reconstruction from OCR word bounding boxes,
 * scientific token normalization, and lab-specific anomaly detection
 * (e.g., missed decimal points like 128 vs 1.28 and low-confidence cells).
 */

import { median } from '../core/assumptions';
import { firstRowLooksLikeHeader } from '../core/csv';
import type { AnalysisMode } from '../core/types';
import type { NormalizedBBox, OcrCellResult, OcrWordBox } from './types';

const UNIT_RE = /(µM|uM|nM|mM|pM|M|mg\/mL|ug\/mL|µg\/mL|ng\/mL|pg\/mL|mg|ug|µg|ng|mL|uL|µL|%)$/i;

export interface CleanToken {
  value: string;
  /** Unit that was attached to the number and removed (kept so mixed units can be flagged) */
  unit?: string;
  /** "1,450": thousands separator or decimal comma? Left as typed for the scientist to resolve */
  ambiguous?: boolean;
}

/**
 * Normalize common OCR confusions inside numeric-looking lab tokens (O→0, l/I→1),
 * remember any unit that was attached, and never guess on an ambiguous separator.
 */
export function cleanLabTokenDetailed(raw: string): CleanToken {
  const trimmed = raw.trim();
  if (!trimmed) return { value: '' };

  const digitCount = (trimmed.match(/\d/g) || []).length;
  if (digitCount >= 1 && /^[0-9.,\-+eE\sOlIS%µuMnmgpL/]+$/.test(trimmed)) {
    const unitMatch = trimmed.match(UNIT_RE);
    const unit = unitMatch ? unitMatch[1] : undefined;
    let candidate = (unit ? trimmed.slice(0, -unit.length) : trimmed).trim();
    const typoLetters = (candidate.match(/[OlI]/g) || []).length;
    if (/^[0-9.,\-+OlI]+$/.test(candidate) && typoLetters <= 2) {
      candidate = candidate.replace(/O/g, '0').replace(/[lI]/g, '1');
      // "1,450" could be 1450 (thousands) or 1.450 (decimal comma): do not guess
      if (/^-?\d{1,3},\d{3}$/.test(candidate)) return { value: candidate, unit, ambiguous: true };
      // "1,45" / "12,5": a single decimal comma with 1-2 or 4+ decimals is unambiguous
      if (/^-?\d+,\d+$/.test(candidate)) candidate = candidate.replace(',', '.');
      if (!Number.isNaN(Number(candidate))) return { value: candidate, unit };
    }
  }
  return { value: trimmed };
}

/** Back-compatible string form */
export function cleanLabToken(raw: string): string {
  return cleanLabTokenDetailed(raw).value;
}

/** Cell from a raw token, carrying the unit and an ambiguity warning */
export function cellFromToken(raw: string, confidence: number, bbox?: NormalizedBBox): OcrCellResult {
  const t = cleanLabTokenDetailed(raw);
  return {
    value: t.value,
    confidence,
    bbox,
    unit: t.unit,
    warning: t.ambiguous ? `Ambiguous separator: "${t.value}" could be ${t.value.replace(',', '')} or ${t.value.replace(',', '.')}. Edit to confirm.` : undefined,
  };
}

/**
 * A desk, a shadow or a line is also "read" as text, with low confidence or as symbols only.
 * Words with a digit stay unless the engine is close to guessing, so no number goes missing
 * without a trace: the caller reports how many marks were left out.
 */
export function dropBackgroundWords(words: OcrWordBox[]): OcrWordBox[] {
  return words.filter((w) => {
    if (!/[\p{L}\p{N}]/u.test(w.text) && !/^[-–—+*]$/.test(w.text)) return false;
    return w.confidence >= (/\d/.test(w.text) ? 0.2 : 0.35);
  });
}

/** Cluster normalized OCR word boxes into a 2D table preserving blank cells */
export function clusterWordsIntoTable(words: OcrWordBox[]): OcrCellResult[][] {
  const valid = words.filter((w) => w.text.trim().length > 0);
  if (valid.length === 0) return [];

  const heights = valid.map((w) => Math.max(0.005, w.bbox.y1 - w.bbox.y0));
  const medHeight = median(heights);
  const rowTol = Math.max(0.012, medHeight * 0.65);

  // 1. Group words into horizontal rows by y-center
  const byY = [...valid].sort(
    (a, b) => 0.5 * (a.bbox.y0 + a.bbox.y1) - 0.5 * (b.bbox.y0 + b.bbox.y1)
  );
  const rawRows: { yCenter: number; items: OcrWordBox[] }[] = [];

  for (const w of byY) {
    const yc = 0.5 * (w.bbox.y0 + w.bbox.y1);
    const match = rawRows.find((r) => Math.abs(r.yCenter - yc) <= rowTol);
    if (match) {
      match.items.push(w);
      match.yCenter =
        match.items.reduce((acc, it) => acc + 0.5 * (it.bbox.y0 + it.bbox.y1), 0) /
        match.items.length;
    } else {
      rawRows.push({ yCenter: yc, items: [w] });
    }
  }

  // Merge adjacent words within the same row that are very close horizontally (e.g. "Treatment A")
  const widths = valid.map((w) => Math.max(0.01, w.bbox.x1 - w.bbox.x0));
  const medCharGap = Math.max(0.014, Math.min(0.035, median(widths) * 0.38));

  const mergedRows: OcrWordBox[][] = rawRows.map((row) => {
    const sorted = [...row.items].sort((a, b) => a.bbox.x0 - b.bbox.x0);
    const merged: OcrWordBox[] = [];
    for (const w of sorted) {
      const prev = merged[merged.length - 1];
      const gap = prev ? w.bbox.x0 - prev.bbox.x1 : Infinity;
      const bothNumeric =
        prev &&
        !Number.isNaN(Number(cleanLabToken(prev.text))) &&
        !Number.isNaN(Number(cleanLabToken(w.text)));

      // Only merge adjacent words if close AND not two distinct numbers
      if (prev && gap >= -0.005 && gap <= medCharGap && !bothNumeric) {
        prev.text = `${prev.text} ${w.text}`.trim();
        prev.confidence = Math.min(prev.confidence, w.confidence);
        prev.bbox = {
          x0: Math.min(prev.bbox.x0, w.bbox.x0),
          y0: Math.min(prev.bbox.y0, w.bbox.y0),
          x1: Math.max(prev.bbox.x1, w.bbox.x1),
          y1: Math.max(prev.bbox.y1, w.bbox.y1),
        };
      } else {
        merged.push({ ...w, bbox: { ...w.bbox } });
      }
    }
    return merged;
  });

  // 2. Discover column X-centers across all merged cells
  const allCells = mergedRows.flat();
  const xCenters = allCells
    .map((c) => 0.5 * (c.bbox.x0 + c.bbox.x1))
    .sort((a, b) => a - b);

  // Estimate column separation threshold from intra-row gaps
  const intraGaps: number[] = [];
  for (const row of mergedRows) {
    for (let i = 1; i < row.length; i++) {
      const cPrev = 0.5 * (row[i - 1].bbox.x0 + row[i - 1].bbox.x1);
      const cCur = 0.5 * (row[i].bbox.x0 + row[i].bbox.x1);
      if (cCur > cPrev) intraGaps.push(cCur - cPrev);
    }
  }
  const colTol =
    intraGaps.length > 0
      ? Math.max(0.035, Math.min(0.12, Math.min(...intraGaps) * 0.45))
      : 0.06;

  const colClusters: number[][] = [];
  for (const xc of xCenters) {
    const last = colClusters[colClusters.length - 1];
    if (last && xc - last[last.length - 1] <= colTol) {
      last.push(xc);
    } else {
      colClusters.push([xc]);
    }
  }
  const colCentroids = colClusters.map(
    (cl) => cl.reduce((s, v) => s + v, 0) / cl.length
  );
  const numCols = Math.max(1, colCentroids.length);

  // 3. Place each merged cell into its nearest column slot
  const table: OcrCellResult[][] = mergedRows.map((row) => {
    const slots: OcrCellResult[] = Array.from({ length: numCols }, () => ({
      value: '',
      confidence: 1,
    }));

    for (const item of row) {
      const xc = 0.5 * (item.bbox.x0 + item.bbox.x1);
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < numCols; c++) {
        const d = Math.abs(xc - colCentroids[c]);
        if (d < bestDist) {
          bestDist = d;
          bestCol = c;
        }
      }

      const cell = cellFromToken(item.text, item.confidence, item.bbox);
      const cleaned = cell.value;
      const existing = slots[bestCol];
      if (!existing.value) {
        slots[bestCol] = cell;
      } else {
        slots[bestCol] = {
          value: `${existing.value} ${cleaned}`.trim(),
          confidence: Math.min(existing.confidence, item.confidence),
          bbox: existing.bbox
            ? unionBBox(existing.bbox, item.bbox)
            : item.bbox,
        };
      }
    }

    return slots;
  });

  return table;
}

function unionBBox(a: NormalizedBBox, b: NormalizedBBox): NormalizedBBox {
  return {
    x0: Math.min(a.x0, b.x0),
    y0: Math.min(a.y0, b.y0),
    x1: Math.max(a.x1, b.x1),
    y1: Math.max(a.y1, b.y1),
  };
}

/**
 * Inspect a parsed OCR table for low-confidence cells and likely OCR decimal errors
 * (e.g., 128 in a column whose median is 1.25 -> ~100x jump).
 */
export function annotateTableAnomalies(rows: OcrCellResult[][]): {
  rows: OcrCellResult[][];
  suggestedMode: AnalysisMode;
  /** Why the layout suggests that mode, in one sentence (a detected hint, never a silent switch) */
  modeReason: string;
  notes: string[];
} {
  if (rows.length === 0) {
    return { rows: [], suggestedMode: 'group', modeReason: 'No table was found.', notes: ['No table cells detected.'] };
  }

  const numCols = Math.max(...rows.map((r) => r.length));
  const padded: OcrCellResult[][] = rows.map((r) =>
    Array.from({ length: numCols }, (_, c) =>
      r[c] ? { ...r[c] } : { value: '', confidence: 1 }
    )
  );

  const strMatrix = padded.map((r) => r.map((c) => c.value));
  const hasHeader = firstRowLooksLikeHeader(strMatrix);
  const startRow = hasHeader ? 1 : 0;
  const notes: string[] = [];

  // Heuristic mode detection (Dose-Response vs Linear vs Group)
  let suggestedMode: AnalysisMode = 'group';
  const firstHeader = (hasHeader ? padded[0][0]?.value : '').toLowerCase();
  const col0Nums: number[] = [];
  for (let r = startRow; r < padded.length; r++) {
    const v = Number(padded[r][0].value);
    if (padded[r][0].value !== '' && Number.isFinite(v)) col0Nums.push(v);
  }
  const posCol0 = col0Nums.filter((v) => v > 0);
  const dynamicRange =
    posCol0.length >= 5 ? Math.max(...posCol0) / Math.min(...posCol0) : 1;

  const headerText = hasHeader ? padded[0][0]?.value.trim() : '';
  let modeReason = 'No dose or standards column was found, so each column is read as a group.';
  if (/(conc|dose|ic50|ec50|µm|um|nm|mm|dilution)/i.test(firstHeader)) {
    suggestedMode = 'curve';
    modeReason = `The first column header ("${headerText}") looks like a concentration or dose, so the table looks like a dose series.`;
  } else if (dynamicRange >= 50) {
    suggestedMode = 'curve';
    modeReason = `The first column spans a ${Math.round(dynamicRange).toLocaleString('en-US')}-fold range, like a dilution series.`;
  } else if (/(std|standard|calib|protein|bsa|mg\/ml|^x$)/i.test(firstHeader)) {
    suggestedMode = 'linear';
    modeReason = `The first column header ("${headerText}") looks like standards, so the table looks like a standard curve.`;
  }

  // Flag low-confidence cells & suspected missed decimal points per numeric column
  let lowConfCount = 0;
  let decimalWarnCount = 0;

  for (let c = 0; c < numCols; c++) {
    // Skip missed-decimal check on log-scale concentration column (col 0 in curve mode)
    const skipOrderCheck = c === 0 && suggestedMode === 'curve';
    const colNums: { row: number; val: number }[] = [];

    for (let r = startRow; r < padded.length; r++) {
      const cell = padded[r][c];
      if (!cell.value) continue;

      if (cell.confidence < 0.8 && !cell.warning) {
        lowConfCount++;
        cell.warning = `Low OCR confidence (${Math.round(cell.confidence * 100)}%) — tap to verify`;
      }

      const num = Number(cell.value);
      if (Number.isFinite(num)) {
        colNums.push({ row: r, val: Math.abs(num) });
      }
    }

    if (!skipOrderCheck && colNums.length >= 3) {
      const positiveVals = colNums.map((x) => x.val).filter((v) => v > 0);
      if (positiveVals.length >= 3) {
        const med = median(positiveVals);
        for (const item of colNums) {
          if (med > 0 && item.val > 0) {
            const ratio = item.val / med;
            if (ratio >= 8 || ratio <= 0.125) {
              decimalWarnCount++;
              const factor = ratio >= 8 ? `${Math.round(ratio)}× larger` : `${Math.round(1 / ratio)}× smaller`;
              padded[item.row][c].warning = `Possible missed decimal (${factor} than column median ${med.toPrecision(3)})`;
            }
          }
        }
      }
    }
  }

  // Units: removed from numbers, so they must agree within a column and belong in the header
  for (let c = 0; c < numCols; c++) {
    const units = new Set<string>();
    for (let r = startRow; r < padded.length; r++) {
      const u = padded[r][c].unit;
      if (u) units.add(u.replace('µ', 'u').toLowerCase());
    }
    const header = hasHeader ? padded[0][c]?.value ?? `column ${c + 1}` : `column ${c + 1}`;
    if (units.size > 1) {
      for (let r = startRow; r < padded.length; r++) {
        if (padded[r][c].unit) padded[r][c].warning = `Mixed units in this column (${[...units].join(', ')}): value NOT converted (${padded[r][c].unit})`;
      }
      notes.push(`Column "${header}" mixes units (${[...units].join(', ')}). Convert to one unit before analysis.`);
    } else if (units.size === 1) {
      const u = [...units][0];
      if (!header.toLowerCase().replace('µ', 'u').includes(u)) notes.push(`Unit "${u}" was removed from the numbers in "${header}"; add it to the column header.`);
    }
  }
  let ambiguousCount = 0;
  padded.forEach((row) => row.forEach((cell) => cell.warning?.startsWith('Ambiguous separator') && ambiguousCount++));
  if (ambiguousCount) notes.push(`${ambiguousCount} value(s) like "1,450" are ambiguous (thousands or decimal comma) and are left out until you edit them.`);

  if (decimalWarnCount > 0) {
    notes.push(
      `Flagged ${decimalWarnCount} cell${decimalWarnCount > 1 ? 's' : ''} for possible missed decimal points.`
    );
  }
  if (lowConfCount > 0) {
    notes.push(
      `${lowConfCount} cell${lowConfCount > 1 ? 's' : ''} had <80% OCR confidence (highlighted in amber).`
    );
  }
  if (notes.length === 0) {
    notes.push('All parsed cells passed automated confidence and decimal checks.');
  }

  return { rows: padded, suggestedMode, modeReason, notes };
}

/** Serialize OcrCellResult[][] to clean CSV */
export function ocrRowsToCSV(rows: OcrCellResult[][]): string {
  const esc = (v: string) =>
    /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  return rows.map((row) => row.map((c) => esc(c.value)).join(',')).join('\n');
}
