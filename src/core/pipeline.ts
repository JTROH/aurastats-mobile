/**
 * One place that turns a saved project (the grid the scientist typed, scanned or imported)
 * into analysis results. Every mode goes through the same cell parser (numeric.ts), so a
 * value like "1,450" or "<LOD" is treated identically in the table, the statistics, the
 * plots and the exports. Pure function: no React, easy to test.
 */

import { dataMadeFor } from './dataMode';
import { analyzeFactorial, type DoeResult } from './doe';
import type { WhyView } from './decision/whyView';
import { analyzeGroupData } from './hypothesis';
import { groupMismatches } from './mismatch';
import { buildModeWhy } from './modeTrace';
import { extractRowAligned, parseNumericCell, type DecimalMode, type RowAlignedData } from './numeric';
import { analyzePower, DEFAULT_POWER_CONFIG } from './power';
import { analyzeDdct, type DdctResult, type DdctRow } from './qpcr';
import { fit4PL, fitLinear } from './regression';
import { analyzeSpc } from './spc';
import { analyzeTwoWay, type TwoWayResult } from './twoWay';
import {
  DEFAULT_GROUP_OPTIONS,
  type Curve4PLResult,
  type ExperimentProject,
  type GroupAnalysisReport,
  type LinearRegressionResult,
  type PowerAnalysisResult,
  type SpcAnalysisResult,
} from './types';

export interface XYData {
  xs: number[];
  ys: number[];
  /** Replicates grouped by standard level, for plotting mean ± SD */
  byX: { x: number; ys: number[] }[];
}

export interface AnalysisBundle {
  data: RowAlignedData | null;
  group: GroupAnalysisReport | null;
  twoWay: TwoWayResult | null;
  ddct: DdctResult | null;
  doe: DoeResult | null;
  curve: Curve4PLResult | null;
  linear: LinearRegressionResult | null;
  spc: SpcAnalysisResult | null;
  power: PowerAnalysisResult | null;
  xy: XYData | null;
  /** "Why this analysis?" for the modes outside Compare Groups (Compare Groups has report.decision) */
  modeWhy: WhyView | null;
}

const EMPTY: AnalysisBundle = {
  data: null,
  group: null,
  twoWay: null,
  ddct: null,
  doe: null,
  curve: null,
  linear: null,
  spc: null,
  power: null,
  xy: null,
  modeWhy: null,
};

/** Text of a cell for factor / label columns (no numeric parsing) */
function textCol(p: ExperimentProject, c: number, numRows: number): string[] {
  const col = p.columns[c];
  return Array.from({ length: numRows }, (_, r) => (col?.cells[r]?.value ?? '').trim());
}

/** Numeric value of a cell, honouring exclusions and the project's decimal convention */
function numCell(p: ExperimentProject, c: number, r: number, mode: DecimalMode): number | null {
  const cell = p.columns[c]?.cells[r];
  if (!cell || cell.excluded) return null;
  const parsed = parseNumericCell(cell.value, mode);
  return parsed.status === 'ok' ? parsed.value : null;
}

function rowCount(p: ExperimentProject): number {
  let n = 0;
  p.columns.forEach((c) =>
    c.cells.forEach((cell, r) => {
      if (cell.value.trim() !== '') n = Math.max(n, r + 1);
    })
  );
  return n;
}

/** X in column 1, replicate Y readings in columns 2+ (standard / dose-response layout) */
export function extractXY(data: RowAlignedData, positiveXOnly: boolean): XYData {
  const xs: number[] = [];
  const ys: number[] = [];
  const byX: { x: number; ys: number[] }[] = [];
  const xCol = data.values[0] ?? [];
  for (let r = 0; r < data.numRows; r++) {
    const x = xCol[r];
    if (x === null || x === undefined || !Number.isFinite(x)) continue;
    if (positiveXOnly && !(x > 0)) continue;
    const rowYs: number[] = [];
    for (let c = 1; c < data.values.length; c++) {
      const y = data.values[c][r];
      if (y !== null && Number.isFinite(y)) {
        xs.push(x);
        ys.push(y);
        rowYs.push(y);
      }
    }
    if (rowYs.length) {
      const existing = byX.find((g) => g.x === x);
      if (existing) existing.ys.push(...rowYs);
      else byX.push({ x, ys: rowYs });
    }
  }
  return { xs, ys, byX };
}

export function runAnalysis(p: ExperimentProject | undefined): AnalysisBundle {
  if (!p) return EMPTY;
  // The data was made for another mode: no result until the scientist says that it fits here
  if (dataMadeFor(p)) return EMPTY;
  const mode: DecimalMode = p.numberFormat ?? 'auto';
  const out: AnalysisBundle = { ...EMPTY };

  switch (p.mode) {
    case 'group': {
      const data = extractRowAligned(p.columns, mode);
      out.data = data;
      out.group = analyzeGroupData(data, { ...DEFAULT_GROUP_OPTIONS, ...(p.groupOptions ?? {}) }, p.testChoice, p.groupOptions ?? {});
      // Declared vs detected: warnings only, the analysis does not change
      out.group.guardrails.push(...groupMismatches(p, data));
      break;
    }
    case 'curve':
    case 'linear': {
      const data = extractRowAligned(p.columns, mode);
      out.data = data;
      // 4PL needs positive concentrations (log x); linear keeps the zero blank
      out.xy = extractXY(data, p.mode === 'curve');
      if (p.mode === 'curve') out.curve = fit4PL(out.xy.xs, out.xy.ys, p.curveOptions ?? {});
      else out.linear = fitLinear(out.xy.xs, out.xy.ys, p.linearOptions ?? {});
      break;
    }
    case 'spc': {
      const data = extractRowAligned(p.columns, mode);
      out.data = data;
      const subgroups: number[][] = [];
      const labels: string[] = [];
      for (let r = 0; r < data.numRows; r++) {
        const vals = data.values.map((c) => c[r]).filter((v): v is number => v !== null && Number.isFinite(v));
        if (vals.length) {
          subgroups.push(vals);
          labels.push(`${r + 1}`);
        }
      }
      out.spc = analyzeSpc(subgroups, labels, p.spcConfig);
      break;
    }
    case 'twoway': {
      // Long or semi-wide layout: Factor A | Factor B | Response [| more replicate columns]
      const n = rowCount(p);
      const a = textCol(p, 0, n);
      const b = textCol(p, 1, n);
      const aRows: string[] = [];
      const bRows: string[] = [];
      const y: number[] = [];
      for (let r = 0; r < n; r++) {
        for (let c = 2; c < p.columns.length; c++) {
          const v = numCell(p, c, r, mode);
          if (v === null) continue;
          aRows.push(a[r]);
          bRows.push(b[r]);
          y.push(v);
        }
      }
      out.twoWay = analyzeTwoWay(aRows, bRows, y, {
        factorA: p.columns[0]?.header,
        factorB: p.columns[1]?.header,
        transform: p.groupOptions?.transform ?? 'none',
        vsControl: p.groupOptions?.comparison === 'vs_control',
      });
      break;
    }
    case 'ddct': {
      // Group | Biological replicate ID | Target Ct | Reference Ct
      const n = rowCount(p);
      const g = textCol(p, 0, n);
      const bio = textCol(p, 1, n);
      const rows: DdctRow[] = [];
      for (let r = 0; r < n; r++) {
        const ctT = numCell(p, 2, r, mode);
        const ctR = numCell(p, 3, r, mode);
        if (!g[r] || ctT === null || ctR === null) continue;
        rows.push({ group: g[r], bio: bio[r] || undefined, ctTarget: ctT, ctRef: ctR });
      }
      out.ddct = analyzeDdct(rows, {
        efficiencyTarget: p.ddctOptions?.efficiencyTarget ?? 100,
        efficiencyRef: p.ddctOptions?.efficiencyRef ?? 100,
      });
      break;
    }
    case 'doe': {
      // Factor columns first, response in the LAST column
      const data = extractRowAligned(p.columns, mode);
      out.data = data;
      const k = data.values.length - 1;
      const factors = data.values.slice(0, k).map((values, i) => ({ name: data.names[i], values }));
      out.doe = analyzeFactorial(factors, data.values[k] ?? []);
      break;
    }
    case 'power': {
      out.power = analyzePower(p.powerConfig ?? DEFAULT_POWER_CONFIG);
      break;
    }
  }
  out.modeWhy = buildModeWhy(p, out);
  return out;
}
