/**
 * Locale-safe numeric cell parsing and row-aligned extraction of grid data.
 *
 * Design rule: a cell is never silently reinterpreted. Anything that cannot be read
 * unambiguously is reported back (status !== 'ok') so the UI can show
 * "n used / n entered" and say exactly which cells were skipped and why.
 */

import type { DataColumn } from './types';

export type DecimalMode = 'auto' | 'dot' | 'comma';

export type CellStatus = 'ok' | 'empty' | 'censored' | 'ambiguous' | 'invalid';

export interface ParsedCell {
  value: number | null;
  status: CellStatus;
  note?: string;
}

const MISSING_TOKENS = /^(na|n\/a|nan|null|none|-|—|–|\.)$/i;
const CENSORED_TOKENS = /^(n\.?d\.?|nd|bql|blq|bloq|lod|<\s*lod|loq|<\s*loq|bdl|nq|uloq|>\s*uloq|tntc|ovrflw|overflow|over|out of range|oor|oor<|oor>)$/i;
const PLAIN_NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** Parse one cell into a number, refusing anything ambiguous. */
export function parseNumericCell(raw: string | null | undefined, mode: DecimalMode = 'auto'): ParsedCell {
  if (raw === null || raw === undefined) return { value: null, status: 'empty' };
  let s = String(raw).trim();
  if (s === '' || MISSING_TOKENS.test(s)) return { value: null, status: 'empty' };

  // Normalise unicode minus / dashes and non-breaking or thin spaces
  s = s.replace(/[−‒–—]/g, '-').replace(/[   ]/g, ' ');

  if (CENSORED_TOKENS.test(s) || /^[<>≤≥]/.test(s)) {
    return { value: null, status: 'censored', note: `Censored value "${s}" (below/above a limit) was not used` };
  }
  if (/^[+-]?0[xbo]/i.test(s) || /infinity/i.test(s)) {
    return { value: null, status: 'invalid', note: `"${s}" is not a decimal number` };
  }

  // Trailing percent sign is allowed (value is kept in percent units)
  if (s.endsWith('%')) s = s.slice(0, -1).trim();

  // "1.2 x 10^-3", "1.2×10-3", "1.2*10^3"
  const sci = s.match(/^([+-]?[\d.,]+)\s*[x×*]\s*10\s*\^?\s*([+-]?\d+)$/i);
  if (sci) {
    const mant = parseNumericCell(sci[1], mode);
    if (mant.status !== 'ok' || mant.value === null) return mant;
    return { value: mant.value * Math.pow(10, Number(sci[2])), status: 'ok' };
  }

  // Grouping with spaces: "1 234 567,5" or "1 234.5"
  if (/^[+-]?\d{1,3}( \d{3})+([.,]\d+)?$/.test(s)) s = s.replace(/ /g, '');
  if (/\s/.test(s)) return { value: null, status: 'invalid', note: `"${raw}" contains spaces` };

  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  let normalized = s;

  if (hasDot && hasComma) {
    // Both present: the LAST separator is the decimal mark, the other must be valid grouping
    const lastDot = s.lastIndexOf('.');
    const lastComma = s.lastIndexOf(',');
    const decimalIsComma = lastComma > lastDot;
    if (mode === 'dot' && decimalIsComma) return invalid(raw, 'decimal comma used but number format is set to dot');
    if (mode === 'comma' && !decimalIsComma) return invalid(raw, 'decimal dot used but number format is set to comma');
    const group = decimalIsComma ? '.' : ',';
    const dec = decimalIsComma ? ',' : '.';
    const [intPart, fracPart] = splitOnce(s, dec);
    const groupRe = new RegExp(`^[+-]?\\d{1,3}(\\${group}\\d{3})+$`);
    if (!groupRe.test(intPart) || fracPart.includes(group)) return invalid(raw, 'inconsistent digit grouping');
    normalized = intPart.split(group).join('') + '.' + fracPart;
  } else if (hasComma) {
    const commaCount = (s.match(/,/g) || []).length;
    const thousandsShape = /^[+-]?[1-9]\d{0,2}(,\d{3})+$/.test(s);
    if (mode === 'dot') {
      if (!thousandsShape) return invalid(raw, 'comma is not valid here with number format set to dot');
      normalized = s.replace(/,/g, '');
    } else if (mode === 'comma') {
      if (commaCount > 1) return invalid(raw, 'more than one decimal comma');
      normalized = s.replace(',', '.');
    } else {
      if (thousandsShape && commaCount === 1) {
        return {
          value: null,
          status: 'ambiguous',
          note: `"${s}" could be ${s.replace(',', '')} (thousands separator) or ${s.replace(',', '.')} (decimal comma). Set the number format in Settings`,
        };
      }
      if (thousandsShape) normalized = s.replace(/,/g, '');
      else if (commaCount === 1) normalized = s.replace(',', '.');
      else return invalid(raw, 'unrecognised comma usage');
    }
  } else if (hasDot) {
    const dotCount = (s.match(/\./g) || []).length;
    if (mode === 'comma') {
      if (!/^[+-]?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) return invalid(raw, 'dot is not valid here with number format set to comma');
      normalized = s.replace(/\./g, '');
    } else if (dotCount > 1) {
      if (/^[+-]?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) normalized = s.replace(/\./g, '');
      else return invalid(raw, 'more than one decimal point');
    }
  }

  if (!PLAIN_NUMBER.test(normalized)) return invalid(raw, 'not a number');
  const v = Number(normalized);
  if (!Number.isFinite(v)) return invalid(raw, 'not a finite number');
  return { value: v, status: 'ok' };
}

function invalid(raw: string, why: string): ParsedCell {
  return { value: null, status: 'invalid', note: `"${String(raw).trim()}": ${why}` };
}

function splitOnce(s: string, sep: string): [string, string] {
  const i = s.lastIndexOf(sep);
  return [s.slice(0, i), s.slice(i + 1)];
}

export interface CellIssue {
  col: number;
  row: number;
  raw: string;
  status: CellStatus;
  note?: string;
}

export interface ExcludedCell {
  col: number;
  row: number;
  value: number;
  reason: string;
}

export interface RowAlignedData {
  names: string[];
  /** matrix[col][row]: parsed value, or null (blank / excluded / unreadable) */
  values: (number | null)[][];
  /** same as values but with user exclusions put back (for sensitivity analysis) */
  valuesWithExcluded: (number | null)[][];
  issues: CellIssue[];
  excluded: ExcludedCell[];
  numRows: number;
}

/** Parse a grid into a row-aligned numeric matrix, keeping row identity intact. */
export function extractRowAligned(columns: DataColumn[], mode: DecimalMode = 'auto'): RowAlignedData {
  const names = columns.map((c, i) => (c.header || '').trim() || `Group ${i + 1}`);
  let numRows = 0;
  columns.forEach((c) =>
    c.cells.forEach((cell, r) => {
      if (cell.value.trim() !== '') numRows = Math.max(numRows, r + 1);
    })
  );
  const issues: CellIssue[] = [];
  const excluded: ExcludedCell[] = [];
  const values: (number | null)[][] = [];
  const valuesWithExcluded: (number | null)[][] = [];
  columns.forEach((col, c) => {
    const v: (number | null)[] = [];
    const vAll: (number | null)[] = [];
    for (let r = 0; r < numRows; r++) {
      const cell = col.cells[r];
      const parsed = parseNumericCell(cell?.value ?? '', mode);
      if (parsed.status !== 'ok' && parsed.status !== 'empty') {
        issues.push({ col: c, row: r, raw: cell?.value ?? '', status: parsed.status, note: parsed.note });
      }
      if (parsed.status === 'ok' && cell?.excluded) {
        excluded.push({ col: c, row: r, value: parsed.value as number, reason: cell.excludedReason || 'no reason recorded' });
        v.push(null);
        vAll.push(parsed.value);
      } else {
        v.push(parsed.value);
        vAll.push(parsed.value);
      }
    }
    values.push(v);
    valuesWithExcluded.push(vAll);
  });
  return { names, values, valuesWithExcluded, issues, excluded, numRows };
}

/** Numbers of one column, blanks removed (for independent designs). */
export function columnNumbers(col: (number | null)[]): number[] {
  return col.filter((v): v is number => v !== null && Number.isFinite(v));
}

/** Human summary of skipped cells for guardrails. */
export function describeIssues(issues: CellIssue[], names: string[]): string {
  const parts = issues.slice(0, 6).map((i) => `${names[i.col] ?? `Col ${i.col + 1}`} row ${i.row + 1}: ${i.note ?? i.status}`);
  if (issues.length > 6) parts.push(`…and ${issues.length - 6} more`);
  return parts.join(' · ');
}
