/**
 * Two-level factorial screening (2^k full or 2^(k-p) fractional), optional center points.
 *
 * - Factors are auto-coded to −1 / +1 from their two levels; the midpoint is a center point (0).
 * - Model: all main effects and interactions that the design can estimate; aliased terms are
 *   detected and reported ("AB = CD").
 * - Significance: residual t-tests when replicates/center points give error df; otherwise
 *   Lenth's pseudo standard error (PSE) with margin of error (ME) and simultaneous ME (SME).
 * - Curvature: center-point indicator term (Minitab "Ct Pt") when center points exist.
 */

import { fitOLS } from './linearModel';
import { formatStars, studentTInvCDF, tTwoSidedP } from './distributions';
import { median } from './assumptions';
import type { GuardrailItem } from './types';

export interface DoeEffect {
  term: string;
  order: number;
  effect: number;
  coef: number;
  se: number | null;
  t: number | null;
  p: number | null;
  stars: string;
  aliasedWith?: string;
  significant: boolean;
}

export interface DoeResult {
  success: boolean;
  message?: string;
  factors: { name: string; low: number; high: number }[];
  effects: DoeEffect[];
  method: 'residual' | 'lenth';
  pse?: number;
  me?: number;
  sme?: number;
  curvature?: { estimate: number; p: number | null } | null;
  r2: number;
  dfResidual: number;
  aliases: string[];
  guardrails: GuardrailItem[];
}

/** The label of each factor in effect names: a short name (3 characters or fewer) as is, else A, B, C… */
export function factorLabels(names: string[]): string[] {
  return names.map((n, i) => (n.length <= 3 ? n : String.fromCharCode(65 + i)));
}

export function lenthPSE(effects: number[]): { pse: number; me: number; sme: number; df: number } {
  const abs = effects.map((e) => Math.abs(e));
  const s0 = 1.5 * median(abs);
  const trimmed = abs.filter((a) => a < 2.5 * s0);
  const pse = 1.5 * median(trimmed);
  const m = effects.length;
  const df = m / 3;
  const me = studentTInvCDF(0.975, df) * pse;
  const gamma = (1 + Math.pow(0.95, 1 / m)) / 2;
  const sme = studentTInvCDF(gamma, df) * pse;
  return { pse, me, sme, df };
}

export function analyzeFactorial(factorCols: { name: string; values: (number | null)[] }[], yRaw: (number | null)[]): DoeResult {
  const guardrails: GuardrailItem[] = [];
  const k = factorCols.length;
  const fail = (message: string): DoeResult => ({ success: false, message, factors: [], effects: [], method: 'residual', r2: NaN, dfResidual: 0, aliases: [], guardrails });
  if (k < 2) return fail('Enter at least 2 factor columns followed by one response column (last column).');
  if (k > 7) return fail('Up to 7 factors are supported for screening on the bench.');
  const rowsIdx = yRaw.map((y, i) => i).filter((i) => yRaw[i] !== null && Number.isFinite(yRaw[i] as number) && factorCols.every((f) => f.values[i] !== null));
  if (rowsIdx.length < 4) return fail('Need at least 4 complete runs.');
  const y = rowsIdx.map((i) => yRaw[i] as number);

  const factors: DoeResult['factors'] = [];
  const coded: number[][] = rowsIdx.map(() => []);
  for (const f of factorCols) {
    const vals = rowsIdx.map((i) => f.values[i] as number);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    if (lo === hi) return fail(`Factor "${f.name}" has only one level.`);
    const mid = (lo + hi) / 2;
    const distinct = [...new Set(vals)];
    const off = distinct.filter((v) => v !== lo && v !== hi && Math.abs(v - mid) > 1e-12 * Math.max(1, Math.abs(mid)));
    if (off.length) return fail(`Factor "${f.name}" has levels other than low/high/center (${off.slice(0, 3).join(', ')}). Two-level screening needs exactly two levels (plus optional center points).`);
    factors.push({ name: f.name, low: lo, high: hi });
    vals.forEach((v, r) => coded[r].push(v === lo ? -1 : v === hi ? 1 : 0));
  }
  const isCenter = coded.map((row) => row.every((v) => v === 0));
  const partialCenter = coded.some((row, r) => !isCenter[r] && row.some((v) => v === 0));
  if (partialCenter) return fail('Some runs have a factor at its center level but others at low/high. Only full center points (all factors at center) are supported.');
  const nCenter = isCenter.filter(Boolean).length;

  // terms: all subsets by increasing order
  const letters = factorLabels(factors.map((f) => f.name));
  const subsets: number[][] = [];
  for (let order = 1; order <= k; order++) {
    const rec = (start: number, acc: number[]) => {
      if (acc.length === order) {
        subsets.push([...acc]);
        return;
      }
      for (let j = start; j < k; j++) rec(j + 1, [...acc, j]);
    };
    rec(0, []);
  }
  const termName = (s: number[]) => s.map((j) => letters[j]).join('×');
  const cols: { name: string; order: number; v: number[] }[] = subsets.map((s) => ({
    name: termName(s),
    order: s.length,
    v: coded.map((row) => s.reduce((acc, j) => acc * row[j], 1)),
  }));
  const X = coded.map((_, r) => [1, ...(nCenter ? [isCenter[r] ? 1 : 0] : []), ...cols.map((c) => c.v[r])]);
  const offset = nCenter ? 2 : 1;
  const fit = fitOLS(X, y);

  // alias detection
  const aliases: string[] = [];
  const aliasOf: Record<string, string> = {};
  cols.forEach((c, j) => {
    if (!fit.aliased[offset + j]) return;
    const match = cols.find((d, jj) => !fit.aliased[offset + jj] && (d.v.every((v, r) => v === c.v[r]) || d.v.every((v, r) => v === -c.v[r])));
    if (match) {
      const sign = match.v.every((v, r) => v === c.v[r]) ? '' : '−';
      aliasOf[c.name] = `${sign}${match.name}`;
      if (c.order <= 3) aliases.push(`${c.name} = ${sign}${match.name}`);
    }
  });

  const est = cols.map((c, j) => ({ c, j })).filter((x) => !fit.aliased[offset + x.j]);
  const effectsRaw = est.map((x) => ({ term: x.c.name, order: x.c.order, coef: fit.beta[offset + x.j], se: fit.se[offset + x.j] }));
  let method: DoeResult['method'] = fit.df > 0 ? 'residual' : 'lenth';
  let pse: number | undefined;
  let me: number | undefined;
  let sme: number | undefined;
  let effects: DoeEffect[];
  if (method === 'residual') {
    effects = effectsRaw.map((e) => {
      const t = e.coef / e.se;
      const p = tTwoSidedP(t, fit.df);
      const aliasList = Object.entries(aliasOf).filter(([, v]) => v.replace('−', '') === e.term).map(([a]) => a);
      return { term: e.term, order: e.order, effect: 2 * e.coef, coef: e.coef, se: 2 * e.se, t, p, stars: formatStars(p), significant: p < 0.05, aliasedWith: aliasList.length ? aliasList.join(', ') : undefined };
    });
    if (fit.df < 3) guardrails.push({ level: 'info', title: `Only ${fit.df} residual df`, detail: 'Error estimate is weak; add center points or replicate runs for a firmer test.' });
  } else {
    const eff = effectsRaw.map((e) => 2 * e.coef);
    const L = lenthPSE(eff);
    pse = L.pse;
    me = L.me;
    sme = L.sme;
    effects = effectsRaw.map((e, i) => {
      const t = pse && pse > 0 ? eff[i] / pse : NaN;
      const p = Number.isFinite(t) ? tTwoSidedP(t, L.df) : null;
      const aliasList = Object.entries(aliasOf).filter(([, v]) => v.replace('−', '') === e.term).map(([a]) => a);
      return { term: e.term, order: e.order, effect: eff[i], coef: e.coef, se: null, t: Number.isFinite(t) ? t : null, p, stars: p === null ? '—' : formatStars(p), significant: Math.abs(eff[i]) > L.me, aliasedWith: aliasList.length ? aliasList.join(', ') : undefined };
    });
    guardrails.push({
      level: 'info',
      title: "Saturated design: Lenth's method",
      detail: `No error degrees of freedom, so significance uses Lenth's pseudo standard error (PSE = ${pse.toPrecision(3)}). Effects beyond ME = ${me.toPrecision(3)} are likely active; beyond SME = ${sme.toPrecision(3)} after accounting for testing ${eff.length} effects. Read with the Pareto chart of effects.`,
    });
  }

  let curvature: DoeResult['curvature'] = null;
  if (nCenter) {
    const b = fit.beta[1];
    const p = fit.df > 0 ? tTwoSidedP(b / fit.se[1], fit.df) : null;
    curvature = { estimate: b, p };
    guardrails.push({
      level: p !== null && p < 0.05 ? 'warn' : 'pass',
      title: p !== null && p < 0.05 ? 'Curvature detected (center points)' : 'No significant curvature',
      detail: `Center-point mean minus factorial mean = ${b.toPrecision(4)}${p !== null ? ` (p = ${p.toFixed(4)})` : ''}. ${p !== null && p < 0.05 ? 'A linear (two-level) model misses an optimum inside the region: augment to a response-surface design.' : 'A first-order model is adequate within this region.'}`,
    });
  } else {
    guardrails.push({ level: 'info', title: 'No center points', detail: 'Add 3-5 center-point runs to estimate pure error and check for curvature at almost no cost.' });
  }
  if (aliases.length) {
    guardrails.push({ level: 'info', title: 'Fractional design: aliased effects', detail: `${aliases.slice(0, 8).join('; ')}${aliases.length > 8 ? '…' : ''}. An aliased pair is estimated as one combined effect.` });
  }
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  const sst = y.reduce((a, v) => a + (v - my) ** 2, 0);
  return {
    success: true,
    factors,
    effects: effects.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)),
    method,
    pse,
    me,
    sme,
    curvature,
    r2: sst > 0 ? 1 - fit.ssr / sst : NaN,
    dfResidual: fit.df,
    aliases,
    guardrails,
  };
}
