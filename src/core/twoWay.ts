/**
 * Two-way ANOVA (factor A x factor B, with replicates), Type III sums of squares with
 * sum-to-zero coding (identical to statsmodels anova_lm(typ=3) with C(x, Sum) and to
 * SAS/Prism for unbalanced data). Simple-effects comparisons of A within each level of B
 * use the full-model MSE, Holm-adjusted.
 */

import { mean, residualNormality, stdDev } from './assumptions';
import { formatStars, holmAdjust, tCriticalValue, tTwoSidedP } from './distributions';
import { sumCoding, typeIIIAnova, type TermSpec } from './linearModel';
import type { AnovaTableRow, GuardrailItem, NormalityResult, PostHocPair } from './types';

export interface TwoWayResult {
  success: boolean;
  message?: string;
  factorA: string;
  factorB: string;
  levelsA: string[];
  levelsB: string[];
  table: AnovaTableRow[];
  cellMeans: { a: string; b: string; n: number; mean: number; sd: number }[];
  simpleEffects: PostHocPair[];
  additiveOnly: boolean;
  normality: NormalityResult | null;
  guardrails: GuardrailItem[];
  transform: 'none' | 'log10';
}

export function analyzeTwoWay(
  aRaw: string[],
  bRaw: string[],
  yRaw: number[],
  opts: { factorA?: string; factorB?: string; transform?: 'none' | 'log10'; vsControl?: boolean } = {}
): TwoWayResult {
  const factorA = opts.factorA || 'Factor A';
  const factorB = opts.factorB || 'Factor B';
  const transform = opts.transform ?? 'none';
  const guardrails: GuardrailItem[] = [];
  const rows = aRaw
    .map((a, i) => ({ a: (a ?? '').trim(), b: (bRaw[i] ?? '').trim(), y: yRaw[i] }))
    .filter((r) => r.a !== '' && r.b !== '' && Number.isFinite(r.y));
  const empty = (message: string): TwoWayResult => ({
    success: false,
    message,
    factorA,
    factorB,
    levelsA: [],
    levelsB: [],
    table: [],
    cellMeans: [],
    simpleEffects: [],
    additiveOnly: false,
    normality: null,
    guardrails,
    transform,
  });
  if (transform === 'log10' && rows.some((r) => !(r.y > 0))) return empty('Log transform needs strictly positive responses.');
  const ys = rows.map((r) => (transform === 'log10' ? Math.log10(r.y) : r.y));
  const levelsA = [...new Set(rows.map((r) => r.a))];
  const levelsB = [...new Set(rows.map((r) => r.b))];
  if (levelsA.length < 2 || levelsB.length < 2) {
    return empty(`Need at least 2 levels of each factor (found ${levelsA.length} × ${levelsB.length}). Put factor A labels in column 1, factor B labels in column 2, and the response in column 3.`);
  }
  const cells = levelsA.flatMap((a) =>
    levelsB.map((b) => {
      const v = rows.map((r, i) => ({ r, y: ys[i] })).filter((x) => x.r.a === a && x.r.b === b).map((x) => x.y);
      return { a, b, n: v.length, mean: v.length ? mean(v) : NaN, sd: v.length > 1 ? stdDev(v, true) : NaN };
    })
  );
  const emptyCells = cells.filter((c) => c.n === 0);
  const ca = sumCoding(rows.map((r) => r.a), levelsA);
  const cb = sumCoding(rows.map((r) => r.b), levelsB);
  const pa = levelsA.length - 1;
  const pb = levelsB.length - 1;
  const additiveOnly = emptyCells.length > 0 || rows.length <= levelsA.length * levelsB.length;
  const X = rows.map((_, i) => {
    const row = [1, ...ca[i], ...cb[i]];
    if (!additiveOnly) for (let j = 0; j < pa; j++) for (let k = 0; k < pb; k++) row.push(ca[i][j] * cb[i][k]);
    return row;
  });
  const terms: TermSpec[] = [
    { name: factorA, cols: Array.from({ length: pa }, (_, j) => 1 + j) },
    { name: factorB, cols: Array.from({ length: pb }, (_, j) => 1 + pa + j) },
  ];
  if (!additiveOnly) terms.push({ name: `${factorA} × ${factorB}`, cols: Array.from({ length: pa * pb }, (_, j) => 1 + pa + pb + j) });
  if (additiveOnly) {
    guardrails.push({
      level: 'warn',
      title: emptyCells.length ? 'Interaction not estimable (empty cells)' : 'No replicates: interaction not testable',
      detail: emptyCells.length
        ? `No data for ${emptyCells.map((c) => `${c.a}/${c.b}`).join(', ')}. Fitted an additive (no-interaction) model instead.`
        : 'With one value per cell the interaction is confounded with error. Fitted the additive model (like a randomized block design).',
    });
  }
  const { rows: an, full } = typeIIIAnova(X, ys, terms);
  if (!(full.df > 0)) return empty('No residual degrees of freedom: add replicates.');
  const table: AnovaTableRow[] = an.map((r) => ({ source: r.source, ss: r.ss, df: r.df, ms: r.ms, f: Number.isFinite(r.f) ? r.f : undefined, p: Number.isFinite(r.p) ? r.p : undefined }));
  const normality = residualNormality(full.residuals);

  const inter = table.find((t) => t.source.includes('×'));
  if (inter?.p !== undefined && inter.p < 0.05) {
    guardrails.push({
      level: 'info',
      title: 'Significant interaction',
      detail: `The effect of ${factorA} depends on ${factorB}. Interpret the simple effects (${factorA} within each ${factorB}) rather than the main effects.`,
    });
  }
  const ns = cells.filter((c) => c.n > 0).map((c) => c.n);
  if (Math.max(...ns) !== Math.min(...ns)) {
    guardrails.push({ level: 'info', title: 'Unbalanced design', detail: 'Cell sizes differ; Type III sums of squares are used, so each effect is adjusted for the others.' });
  }

  // Simple effects: A within each level of B, using full-model MSE
  const mse = full.s2;
  const df = full.df;
  const tCrit = tCriticalValue(df, 0.05);
  const raw: PostHocPair[] = [];
  levelsB.forEach((b) => {
    for (let i = 0; i < levelsA.length; i++)
      for (let j = i + 1; j < levelsA.length; j++) {
        if (opts.vsControl && i !== 0) continue;
        const ai = opts.vsControl ? j : i;
        const aj = opts.vsControl ? 0 : j;
        const ci = cells.find((c) => c.a === levelsA[ai] && c.b === b)!;
        const cj = cells.find((c) => c.a === levelsA[aj] && c.b === b)!;
        if (!ci.n || !cj.n) continue;
        const diff = ci.mean - cj.mean;
        const se = Math.sqrt(mse * (1 / ci.n + 1 / cj.n));
        const t = diff / se;
        const p = tTwoSidedP(t, df);
        raw.push({
          groupA: `${levelsA[ai]} @ ${b}`,
          groupB: `${levelsA[aj]} @ ${b}`,
          idxA: ai,
          idxB: aj,
          diff,
          ciLower: diff - tCrit * se,
          ciUpper: diff + tCrit * se,
          ratio: transform === 'log10' ? Math.pow(10, diff) : undefined,
          stat: t,
          statName: 't',
          pValue: p,
          adjustedPValue: p,
          stars: '',
          significant: false,
        });
      }
  });
  const adj = holmAdjust(raw.map((r) => r.pValue));
  raw.forEach((r, i) => {
    r.adjustedPValue = adj[i];
    r.stars = formatStars(adj[i]);
    r.significant = adj[i] < 0.05;
  });

  return {
    success: true,
    factorA,
    factorB,
    levelsA,
    levelsB,
    table,
    cellMeans: cells,
    simpleEffects: raw,
    additiveOnly,
    normality,
    guardrails,
    transform,
  };
}
