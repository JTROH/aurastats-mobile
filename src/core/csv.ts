/**
 * CSV, TSV, Clipboard, and Excel (.xlsx/.xls) parsing & serialization,
 * plus lab-bench Serial Dilution Auto-Fill helper.
 */


import type { DataCell, DataColumn } from './types';

let colSeq = 1;
export function makeColumnId(): string {
  return `col_${Date.now().toString(36)}_${colSeq++}`;
}

export function makeCell(value = '', extras?: Partial<DataCell>): DataCell {
  return { value, ...extras };
}

/** Parse RFC-4180 CSV or tab-separated text into a 2D string matrix */
export function parseDelimitedText(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '').trim();
  if (!cleaned) return [];

  const firstLine = cleaned.split(/\r?\n/)[0] || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const delimiter =
    tabCount >= commaCount && tabCount > 0
      ? '\t'
      : semiCount > commaCount
        ? ';'
        : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"' && cleaned[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field.trim());
        field = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && cleaned[i + 1] === '\n') i++;
        row.push(field.trim());
        if (row.some((cell) => cell !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);

  return rows;
}

/** Detect whether the first row looks like text headers rather than numeric data */
export function firstRowLooksLikeHeader(matrix: string[][]): boolean {
  if (matrix.length < 2) return false;
  const first = matrix[0];
  let nonNumeric = 0;
  let nonEmpty = 0;
  for (const val of first) {
    if (val.trim() === '') continue;
    nonEmpty++;
    if (Number.isNaN(Number(val))) nonNumeric++;
  }
  return nonEmpty > 0 && nonNumeric / nonEmpty >= 0.5;
}

/** Convert a 2D string table into AuraStats DataColumn[] */
export function matrixToColumns(
  matrix: string[][],
  hasHeader?: boolean,
  minRows = 8
): DataColumn[] {
  if (matrix.length === 0) return [];
  const useHeader = hasHeader ?? firstRowLooksLikeHeader(matrix);
  const numCols = Math.max(...matrix.map((r) => r.length));
  const dataRows = useHeader ? matrix.slice(1) : matrix;
  const totalRows = Math.max(minRows, dataRows.length);

  return Array.from({ length: numCols }, (_, c) => {
    const header = useHeader
      ? matrix[0][c]?.trim() || `Col ${c + 1}`
      : `Col ${c + 1}`;
    const cells: DataCell[] = Array.from({ length: totalRows }, (_, r) =>
      makeCell(dataRows[r]?.[c]?.trim() ?? '')
    );
    return { id: makeColumnId(), header, cells };
  });
}

/** Transpose a 2D string matrix (handy when lab tables are printed horizontally) */
export function transposeMatrix(matrix: string[][]): string[][] {
  if (matrix.length === 0) return [];
  const cols = Math.max(...matrix.map((r) => r.length));
  return Array.from({ length: cols }, (_, c) =>
    matrix.map((row) => row[c] ?? '')
  );
}

/** Parse an uploaded CSV, TSV, or Excel (.xlsx/.xls) File into a 2D matrix */
export async function parseSpreadsheetFile(file: File): Promise<string[][]> {
  const ext = file.name.toLowerCase().split('.').pop() || '';
  if (ext === 'xls') {
    throw new Error('Legacy .xls files are not supported. In Excel use File → Save As → .xlsx (or CSV) and import again.');
  }
  if (ext === 'xlsx') {
    // read-excel-file: small, maintained, no known CVEs (replaces SheetJS 0.18.5). Loaded on demand.
    const { readSheet } = await import('read-excel-file/browser');
    const rows = (await readSheet(file)) as unknown as unknown[][]; // first sheet
    return rows
      .map((r) =>
        r.map((v) =>
          v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim()
        )
      )
      .filter((r) => r.some((cell) => cell !== ''));
  }

  const text = await file.text();
  return parseDelimitedText(text);
}

/** Serialize DataColumn[] to clean RFC-4180 CSV string */
export function columnsToCSV(columns: DataColumn[], includeExcluded = false): string {
  if (columns.length === 0) return '';
  const escape = (val: string): string => {
    if (/[",\n\r]/.test(val)) return `"${val.replace(/"/g, '""')}"`;
    return val;
  };

  const numRows = Math.max(...columns.map((c) => c.cells.length));
  const lines: string[] = [columns.map((c) => escape(c.header)).join(',')];

  for (let r = 0; r < numRows; r++) {
    const rowVals = columns.map((c) => {
      const cell = c.cells[r];
      if (!cell) return '';
      if (cell.excluded && !includeExcluded) return '';
      return escape(cell.value);
    });
    if (rowVals.some((v) => v !== '')) {
      lines.push(rowVals.join(','));
    }
  }
  return lines.join('\n');
}

/**
 * Wet-lab Serial Dilution Generator (e.g., topConc = 100, factor = 3, steps = 8)
 * Returns formatted concentrations from lowest to highest or highest to lowest.
 */
export function generateSerialDilution(
  topConc: number,
  dilutionFactor: number,
  steps: number,
  ascending = false
): string[] {
  if (!(topConc > 0) || !(dilutionFactor > 1) || steps < 2) return [];
  const vals: number[] = [];
  let cur = topConc;
  for (let i = 0; i < steps; i++) {
    vals.push(cur);
    cur /= dilutionFactor;
  }
  if (ascending) vals.reverse();
  return vals.map((v) => Number(v.toPrecision(4)).toString());
}
