/**
 * Small linear-model engine (OLS via incremental modified Gram-Schmidt QR) used by
 * two-way ANOVA (Type III sums of squares with sum-to-zero coding), randomized-block
 * designs, and 2^k factorial screening. Aliased (linearly dependent) columns are
 * detected and reported rather than silently producing garbage.
 */

import { fSF, tTwoSidedP } from './distributions';

export interface OlsFit {
  beta: number[]; // NaN for aliased columns
  se: number[];
  aliased: boolean[];
  rank: number;
  ssr: number;
  df: number;
  s2: number;
  fitted: number[];
  residuals: number[];
}

export function fitOLS(X: number[][], y: number[]): OlsFit {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  const Q: number[][] = [];
  const keep: number[] = [];
  const Rcols: number[][] = []; // R entries per accepted column (length = #accepted at that time + 1)
  const aliased = new Array<boolean>(p).fill(false);
  for (let j = 0; j < p; j++) {
    let v = X.map((row) => row[j]);
    const norm0 = Math.sqrt(v.reduce((a, b) => a + b * b, 0));
    const r = new Array<number>(Q.length + 1).fill(0);
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < Q.length; k++) {
        let dot = 0;
        for (let i = 0; i < n; i++) dot += Q[k][i] * v[i];
        r[k] += dot;
        for (let i = 0; i < n; i++) v[i] -= dot * Q[k][i];
      }
    }
    const nv = Math.sqrt(v.reduce((a, b) => a + b * b, 0));
    if (norm0 === 0 || nv < 1e-9 * norm0) {
      aliased[j] = true;
      continue;
    }
    v = v.map((x) => x / nv);
    r[Q.length] = nv;
    Q.push(v);
    Rcols.push(r);
    keep.push(j);
  }
  const q = Q.length;
  // R (q x q) upper triangular
  const R: number[][] = Array.from({ length: q }, () => new Array<number>(q).fill(0));
  Rcols.forEach((col, c) => col.forEach((val, rIdx) => (R[rIdx][c] = val)));
  const qty = Q.map((qc) => qc.reduce((acc, v, i) => acc + v * y[i], 0));
  const b = new Array<number>(q).fill(0);
  for (let i = q - 1; i >= 0; i--) {
    let s = qty[i];
    for (let j = i + 1; j < q; j++) s -= R[i][j] * b[j];
    b[i] = s / R[i][i];
  }
  // R^{-1}
  const Rinv: number[][] = Array.from({ length: q }, () => new Array<number>(q).fill(0));
  for (let c = 0; c < q; c++) {
    for (let i = q - 1; i >= 0; i--) {
      let s = i === c ? 1 : 0;
      for (let j = i + 1; j < q; j++) s -= R[i][j] * Rinv[j][c];
      Rinv[i][c] = s / R[i][i];
    }
  }
  const fitted = X.map((row) => keep.reduce((acc, col, k) => acc + row[col] * b[k], 0));
  const residuals = y.map((v, i) => v - fitted[i]);
  const ssr = residuals.reduce((a, r) => a + r * r, 0);
  const df = n - q;
  const s2 = df > 0 ? ssr / df : NaN;
  const beta = new Array<number>(p).fill(NaN);
  const se = new Array<number>(p).fill(NaN);
  keep.forEach((col, k) => {
    beta[col] = b[k];
    let v = 0;
    for (let j = 0; j < q; j++) v += Rinv[k][j] * Rinv[k][j];
    se[col] = Math.sqrt(s2 * v);
  });
  return { beta, se, aliased, rank: q, ssr, df, s2, fitted, residuals };
}

/** Sum-to-zero (effect) coding columns for a factor */
export function sumCoding(values: string[], levels: string[]): number[][] {
  const L = levels.length;
  return values.map((v) => {
    const idx = levels.indexOf(v);
    return Array.from({ length: L - 1 }, (_, j) => (idx === j ? 1 : idx === L - 1 ? -1 : 0));
  });
}

export interface TermSpec {
  name: string;
  cols: number[]; // indices into the design matrix
}

export interface AnovaRow {
  source: string;
  ss: number;
  df: number;
  ms: number;
  f: number;
  p: number;
}

/** Type III ANOVA table for the given model terms (design must use sum-to-zero coding) */
export function typeIIIAnova(X: number[][], y: number[], terms: TermSpec[]): { rows: AnovaRow[]; full: OlsFit } {
  const full = fitOLS(X, y);
  const rows: AnovaRow[] = terms.map((t) => {
    const keepCols = X[0].map((_, j) => j).filter((j) => !t.cols.includes(j));
    const reduced = fitOLS(X.map((r) => keepCols.map((j) => r[j])), y);
    const ss = Math.max(0, reduced.ssr - full.ssr);
    const df = reduced.df - full.df;
    const ms = df > 0 ? ss / df : NaN;
    const f = full.s2 > 0 ? ms / full.s2 : NaN;
    return { source: t.name, ss, df, ms, f, p: Number.isFinite(f) ? fSF(f, df, full.df) : NaN };
  });
  rows.push({ source: 'Residual', ss: full.ssr, df: full.df, ms: full.s2, f: NaN, p: NaN });
  return { rows, full };
}

export function coefP(beta: number, se: number, df: number): number {
  if (!(se > 0) || !(df > 0)) return NaN;
  return tTwoSidedP(beta / se, df);
}
