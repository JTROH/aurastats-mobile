/**
 * Group comparisons for wet-lab designs.
 *
 * Principles (see README "Statistical design decisions"):
 * - The test is chosen from the DESIGN the scientist declares (independent vs paired rows,
 *   all pairs vs compare-to-control), never from a normality pre-test.
 * - Default tests are robust to unequal variances: Welch t (k = 2), Welch ANOVA +
 *   Games-Howell (k >= 3, all pairs), Dunnett (k >= 3, vs control).
 * - Undefined statistics (zero variance) are reported as undefined, never as "ns".
 * - Rank tests use exact null distributions whenever there are no ties.
 */

import {
  describe,
  generalizedESD,
  leveneTest,
  mean,
  residualNormality,
  variance,
} from './assumptions';
import {
  chiSquareSF,
  dunnettCritical,
  dunnettPValue,
  formatStars,
  fSF,
  holmAdjust,
  mannWhitneyExactCDF,
  normalCDF,
  studentizedRangeInv,
  studentizedRangePValue,
  studentTCDF,
  tCriticalValue,
  tTwoSidedP,
  wilcoxonExactCDF,
  zTwoSidedP,
} from './distributions';
import { buildTrace, COMPARE_TREE, evaluate, FACT_DEFAULTS, groupFacts, kBand, LEAF_TEXT, structureOfDesign, testLabel } from './decision';
import { columnNumbers, describeIssues, type RowAlignedData } from './numeric';
import {
  DEFAULT_GROUP_OPTIONS,
  isMatchedDesign,
  type AnovaTableRow,
  type GroupAnalysisReport,
  type GroupOptions,
  type GroupTestChoice,
  type GuardrailItem,
  type HypothesisTestResult,
  type PostHocPair,
} from './types';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Significance levels offered in Compare Groups; CIs follow as (1 − α) */
export const ALPHA_CHOICES = [0.1, 0.05, 0.01, 0.005, 0.001] as const;

/** A usable α: anything outside (0, 0.5) falls back to 0.05 */
export function safeAlpha(a: unknown): number {
  return typeof a === 'number' && a > 0 && a < 0.5 ? a : 0.05;
}

/** "95" for 0.95, "99.9" for 0.999 */
export function ciPct(level: number): string {
  return String(+(level * 100).toPrecision(4));
}

export function fmtP(p: number): string {
  if (!Number.isFinite(p)) return 'p undefined';
  if (p < 0.0001) return 'p < 0.0001';
  return `p = ${p.toFixed(4)}`;
}

function computeRanks(values: number[]): { ranks: number[]; tieSum: number; hasTies: boolean } {
  const indexed = values.map((val, idx) => ({ val, idx })).sort((a, b) => a.val - b.val);
  const ranks = new Array<number>(values.length);
  let tieSum = 0;
  let hasTies = false;
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j < indexed.length - 1 && indexed[j + 1].val === indexed[i].val) j++;
    const t = j - i + 1;
    if (t > 1) {
      tieSum += t * t * t - t;
      hasTies = true;
    }
    const avgRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) ranks[indexed[k].idx] = avgRank;
    i = j + 1;
  }
  return { ranks, tieSum, hasTies };
}

function undefinedResult(
  base: Partial<HypothesisTestResult> & { testName: string; statName: string },
  reason: string
): HypothesisTestResult {
  return {
    stat: NaN,
    pValue: NaN,
    stars: '—',
    message: reason,
    undefinedReason: reason,
    ...base,
  } as HypothesisTestResult;
}

const ZERO_VAR_REASON = (diff: number) =>
  diff === 0
    ? 'Undefined: every value is identical within and between groups, so there is nothing to test.'
    : `Undefined: the groups differ (by ${fmtNum(diff)}) but there is no variability within groups, so no standard error exists. This usually means values were rounded to the instrument's resolution; record more digits or use the raw readings.`;

function fmtNum(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 1e-3 || a >= 1e5)) return v.toExponential(3);
  return Number(v.toPrecision(4)).toString();
}

function welchDf(v1: number, n1: number, v2: number, n2: number): number {
  const a = v1 / n1;
  const b = v2 / n2;
  const den = (a * a) / (n1 - 1) + (b * b) / (n2 - 1);
  return den === 0 ? n1 + n2 - 2 : ((a + b) * (a + b)) / den;
}

// ---------------------------------------------------------------------------
// Two-group tests
// ---------------------------------------------------------------------------

/** Unpaired Student's or Welch's t-test with a (1 − α) CI (95% by default) and Hedges' g */
export function tTestUnpaired(g1: number[], g2: number[], equalVar = true, alpha = 0.05): HypothesisTestResult | null {
  const n1 = g1.length;
  const n2 = g2.length;
  if (n1 < 2 || n2 < 2) return null;
  const m1 = mean(g1);
  const m2 = mean(g2);
  const v1 = variance(g1, true);
  const v2 = variance(g2, true);
  const meanDiff = m1 - m2;
  const testName = equalVar ? "Unpaired Student's t-test" : "Welch's t-test";
  const pooledVar = ((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2);

  let se: number;
  let df: number;
  if (equalVar) {
    se = Math.sqrt(pooledVar * (1 / n1 + 1 / n2));
    df = n1 + n2 - 2;
  } else {
    se = Math.sqrt(v1 / n1 + v2 / n2);
    df = welchDf(v1, n1, v2, n2);
  }
  if (se === 0) {
    return undefinedResult({ testName, statName: 't', df, meanDiff, se: 0 }, ZERO_VAR_REASON(meanDiff));
  }
  const tStat = meanDiff / se;
  const pValue = tTwoSidedP(tStat, df);
  const ciHalf = tCriticalValue(df, alpha) * se;
  const pooledSD = Math.sqrt(pooledVar);
  const jCorr = 1 - 3 / (4 * (n1 + n2 - 2) - 1);
  return {
    testName,
    statName: 't',
    stat: tStat,
    df,
    pValue,
    stars: formatStars(pValue),
    meanDiff,
    ci95Lower: meanDiff - ciHalf,
    ci95Upper: meanDiff + ciHalf,
    ciLevel: 1 - alpha,
    se,
    effectSizeName: "Hedges' g",
    effectSize: pooledSD === 0 ? NaN : (meanDiff / pooledSD) * jCorr,
    message: `t(${df.toFixed(Number.isInteger(df) ? 0 : 2)}) = ${tStat.toFixed(3)}, ${fmtP(pValue)}`,
  };
}

/** Paired t-test with a (1 − α) CI (95% by default) and Cohen's dz */
export function tTestPaired(g1: number[], g2: number[], alpha = 0.05): HypothesisTestResult | null {
  if (g1.length !== g2.length || g1.length < 2) return null;
  const diffs = g1.map((x, i) => x - g2[i]);
  const n = diffs.length;
  const mDiff = mean(diffs);
  const sdDiff = Math.sqrt(variance(diffs, true));
  const se = sdDiff / Math.sqrt(n);
  const df = n - 1;
  if (se === 0) {
    const reason =
      mDiff === 0
        ? 'Undefined: every paired difference is exactly zero.'
        : `Undefined: every pair differs by exactly ${fmtNum(mDiff)}, so the differences have no variability and no standard error. The shift is perfectly consistent, but a p-value cannot be computed; check whether values were rounded.`;
    return undefinedResult({ testName: 'Paired t-test', statName: 't', df, meanDiff: mDiff, se: 0 }, reason);
  }
  const tStat = mDiff / se;
  const pValue = tTwoSidedP(tStat, df);
  const tCrit = tCriticalValue(df, alpha);
  return {
    testName: 'Paired t-test',
    statName: 't',
    stat: tStat,
    df,
    pValue,
    stars: formatStars(pValue),
    meanDiff: mDiff,
    ci95Lower: mDiff - tCrit * se,
    ci95Upper: mDiff + tCrit * se,
    ciLevel: 1 - alpha,
    se,
    effectSizeName: "Cohen's dz",
    effectSize: mDiff / sdDiff,
    message: `t(${df}) = ${tStat.toFixed(3)}, ${fmtP(pValue)}`,
  };
}

/**
 * Mann-Whitney U test. Exact null distribution when there are no ties and both n <= 30;
 * otherwise tie-corrected normal approximation with continuity correction (same as
 * scipy.stats.mannwhitneyu(method='asymptotic') and R wilcox.test(exact = FALSE)).
 */
export function mannWhitneyU(g1: number[], g2: number[]): HypothesisTestResult | null {
  const n1 = g1.length;
  const n2 = g2.length;
  if (n1 < 1 || n2 < 1) return null;
  const { ranks, tieSum, hasTies } = computeRanks([...g1, ...g2]);
  let r1 = 0;
  for (let i = 0; i < n1; i++) r1 += ranks[i];
  const U1 = r1 - (n1 * (n1 + 1)) / 2; // scipy convention: U for sample 1
  const U2 = n1 * n2 - U1;
  const U = Math.min(U1, U2);
  const N = n1 + n2;
  const minP = Math.min(1, 2 / Math.exp(logChooseInt(N, n1)));

  let pValue: number;
  let pMethod: 'exact' | 'asymptotic';
  if (!hasTies && n1 <= 30 && n2 <= 30) {
    const cdf = mannWhitneyExactCDF(n1, n2);
    pValue = Math.min(1, 2 * cdf[Math.round(U)]);
    pMethod = 'exact';
  } else {
    const meanU = (n1 * n2) / 2;
    const varU = ((n1 * n2) / 12) * (N + 1 - (N > 1 ? tieSum / (N * (N - 1)) : 0));
    const sdU = Math.sqrt(Math.max(0, varU));
    if (sdU === 0) {
      return undefinedResult({ testName: 'Mann-Whitney U test', statName: 'U', stat: U1 }, 'Undefined: all values are tied.');
    }
    const z = (Math.abs(U1 - meanU) - 0.5) / sdU;
    pValue = Math.min(1, 2 * normalCDF(-Math.max(0, z)));
    pMethod = 'asymptotic';
  }
  return {
    testName: 'Mann-Whitney U test',
    statName: 'U',
    stat: U1,
    pValue,
    pMethod,
    minAttainableP: minP,
    stars: formatStars(pValue),
    effectSizeName: 'Rank-biserial r',
    effectSize: 1 - (2 * U2) / (n1 * n2),
    message: `U = ${U1.toFixed(1)}, ${fmtP(pValue)} (${pMethod})`,
  };
}

function logChooseInt(n: number, k: number): number {
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}

/**
 * Wilcoxon signed-rank test (zeros dropped, "wilcox" method). Exact when there are no
 * ties among |d| and n <= 50, otherwise normal approximation with tie and continuity
 * correction (scipy.stats.wilcoxon(method='approx', correction=True)).
 */
export function wilcoxonSignedRank(g1: number[], g2: number[]): HypothesisTestResult | null {
  if (g1.length !== g2.length || g1.length < 2) return null;
  const d = g1.map((x, i) => x - g2[i]).filter((v) => v !== 0);
  const n = d.length;
  if (n === 0) {
    return undefinedResult({ testName: 'Wilcoxon signed-rank test', statName: 'W' }, 'Undefined: all paired differences are zero.');
  }
  const { ranks, tieSum, hasTies } = computeRanks(d.map((v) => Math.abs(v)));
  let wPos = 0;
  let wNeg = 0;
  for (let i = 0; i < n; i++) {
    if (d[i] > 0) wPos += ranks[i];
    else wNeg += ranks[i];
  }
  const W = Math.min(wPos, wNeg);
  const minP = Math.min(1, 2 / Math.pow(2, n));
  let pValue: number;
  let pMethod: 'exact' | 'asymptotic';
  if (!hasTies && n <= 50) {
    const cdf = wilcoxonExactCDF(n);
    pValue = Math.min(1, 2 * cdf[Math.round(W)]);
    pMethod = 'exact';
  } else {
    const meanW = (n * (n + 1)) / 4;
    const varW = (n * (n + 1) * (2 * n + 1)) / 24 - tieSum / 48;
    const sdW = Math.sqrt(Math.max(0, varW));
    const z = sdW > 0 ? Math.max(0, Math.abs(W - meanW) - 0.5) / sdW : 0;
    pValue = Math.min(1, 2 * normalCDF(-z));
    pMethod = 'asymptotic';
  }
  return {
    testName: 'Wilcoxon signed-rank test',
    statName: 'W',
    stat: W,
    pValue,
    pMethod,
    minAttainableP: minP,
    stars: formatStars(pValue),
    effectSizeName: 'Matched-pairs rank-biserial r',
    effectSize: (wPos - wNeg) / (wPos + wNeg),
    message: `W = ${W.toFixed(1)}, ${fmtP(pValue)} (${pMethod})`,
  };
}

/**
 * Two one-sided tests (TOST) for equivalence within ±margin.
 * Independent groups use Welch's SE/df (statsmodels ttost_ind(usevar='unequal'));
 * paired data use the differences (statsmodels ttost_paired).
 */
export function tostEquivalence(
  g1: number[],
  g2: number[],
  margin: number,
  paired: boolean,
  alpha = 0.05
): HypothesisTestResult | null {
  if (!(margin > 0)) return null;
  let diff: number;
  let se: number;
  let df: number;
  if (paired) {
    if (g1.length !== g2.length || g1.length < 2) return null;
    const d = g1.map((x, i) => x - g2[i]);
    diff = mean(d);
    se = Math.sqrt(variance(d, true) / d.length);
    df = d.length - 1;
  } else {
    if (g1.length < 2 || g2.length < 2) return null;
    const v1 = variance(g1, true);
    const v2 = variance(g2, true);
    diff = mean(g1) - mean(g2);
    se = Math.sqrt(v1 / g1.length + v2 / g2.length);
    df = welchDf(v1, g1.length, v2, g2.length);
  }
  const testName = paired ? 'Equivalence (paired TOST)' : 'Equivalence (Welch TOST)';
  if (se === 0) {
    return undefinedResult({ testName, statName: 't', meanDiff: diff }, ZERO_VAR_REASON(diff));
  }
  const tLow = (diff + margin) / se; // H0: diff <= -margin
  const tUpp = (diff - margin) / se; // H0: diff >= +margin
  const pLower = studentTCDF(-tLow, df);
  const pUpper = studentTCDF(tUpp, df);
  const pValue = Math.max(pLower, pUpper);
  // (1 − 2α) CI <-> two one-sided tests at α (90% CI for α = 0.05)
  const tCrit = tCriticalValue(df, 2 * alpha);
  const ciPct = `${+((1 - 2 * alpha) * 100).toPrecision(4)}%`;
  const equivalent = pValue < alpha;
  return {
    testName,
    statName: 't',
    stat: Math.abs(tLow) < Math.abs(tUpp) ? tLow : tUpp,
    df,
    pValue,
    stars: equivalent ? 'equiv.' : 'not shown',
    meanDiff: diff,
    ci95Lower: diff - tCrit * se,
    ci95Upper: diff + tCrit * se,
    ciLevel: 1 - 2 * alpha,
    se,
    equivalence: { lower: -margin, upper: margin, pLower, pUpper, equivalent },
    message: equivalent
      ? `Equivalent within ±${fmtNum(margin)}: ${ciPct} CI [${fmtNum(diff - tCrit * se)}, ${fmtNum(diff + tCrit * se)}] lies inside the margin (TOST ${fmtP(pValue)})`
      : `Equivalence NOT demonstrated within ±${fmtNum(margin)}: ${ciPct} CI [${fmtNum(diff - tCrit * se)}, ${fmtNum(diff + tCrit * se)}] (TOST ${fmtP(pValue)}). Absence of a significant difference is not evidence of equivalence.`,
  };
}

// ---------------------------------------------------------------------------
// k-group tests
// ---------------------------------------------------------------------------

function groupStats(groups: number[][]) {
  return groups.map((g) => ({ n: g.length, m: mean(g), v: variance(g, true) }));
}

/** Tukey-Kramer HSD with simultaneous (1 − α) CIs (pooled variance) */
export function tukeyHSD(groups: number[][], names: string[], msWithin: number, dfWithin: number, alpha = 0.05): PostHocPair[] {
  const k = groups.length;
  const st = groupStats(groups);
  const qCrit = studentizedRangeInv(alpha, k, dfWithin);
  const pairs: PostHocPair[] = [];
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const diff = st[i].m - st[j].m;
      const se = Math.sqrt(0.5 * msWithin * (1 / st[i].n + 1 / st[j].n));
      const q = se === 0 ? NaN : Math.abs(diff) / se;
      const p = se === 0 ? NaN : studentizedRangePValue(q, k, dfWithin);
      pairs.push(makePair(names, i, j, diff, q, 'q', p, p, diff - qCrit * se, diff + qCrit * se, alpha));
    }
  }
  return pairs;
}

/** Games-Howell pairwise comparisons (no equal-variance assumption) with simultaneous CIs */
export function gamesHowell(groups: number[][], names: string[], alpha = 0.05): PostHocPair[] {
  const k = groups.length;
  const st = groupStats(groups);
  const pairs: PostHocPair[] = [];
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const a = st[i].v / st[i].n;
      const b = st[j].v / st[j].n;
      const diff = st[i].m - st[j].m;
      const se = Math.sqrt(a + b);
      const df = welchDf(st[i].v, st[i].n, st[j].v, st[j].n);
      const t = se === 0 ? NaN : diff / se;
      const p = se === 0 ? NaN : studentizedRangePValue(Math.abs(t) * Math.SQRT2, k, df);
      const qCrit = se === 0 ? NaN : studentizedRangeInv(alpha, k, df);
      const half = (qCrit / Math.SQRT2) * se;
      pairs.push(makePair(names, i, j, diff, t, 't', p, p, diff - half, diff + half, alpha));
    }
  }
  return pairs;
}

/** Dunnett's many-to-one comparisons against group 0 (pooled variance), exact multivariate-t */
export function dunnettVsControl(
  groups: number[][],
  names: string[],
  alpha = 0.05,
  /** Error term from another model (for example the block-adjusted error of a randomized-block ANOVA) */
  error?: { mse: number; df: number }
): { pairs: PostHocPair[]; mse: number; df: number } {
  const k = groups.length;
  const st = groupStats(groups);
  const N = st.reduce((s, g) => s + g.n, 0);
  const df = error ? error.df : N - k;
  const mse = error ? error.mse : st.reduce((s, g) => s + (g.n - 1) * g.v, 0) / df;
  const n0 = st[0].n;
  const lambdas = st.slice(1).map((g) => Math.sqrt(g.n / (g.n + n0)));
  const crit = dunnettCritical(alpha, lambdas, df);
  const pairs: PostHocPair[] = [];
  for (let i = 1; i < k; i++) {
    const diff = st[i].m - st[0].m;
    const se = Math.sqrt(mse * (1 / st[i].n + 1 / n0));
    const t = se === 0 ? NaN : diff / se;
    const p = se === 0 ? NaN : dunnettPValue(Math.abs(t), lambdas, df);
    pairs.push(makePair(names, i, 0, diff, t, 't', p, p, diff - crit * se, diff + crit * se, alpha));
  }
  return { pairs, mse, df };
}

/** Welch t-tests of each group against group 0, Holm-adjusted (unequal-variance alternative to Dunnett) */
export function welchVsControl(groups: number[][], names: string[], alpha = 0.05): PostHocPair[] {
  const raw = groups.slice(1).map((g, idx) => {
    const r = tTestUnpaired(g, groups[0], false, alpha);
    return { idx: idx + 1, r };
  });
  const adj = holmAdjust(raw.map((x) => x.r?.pValue ?? NaN));
  return raw.map((x, m) =>
    makePair(names, x.idx, 0, x.r?.meanDiff ?? NaN, x.r?.stat ?? NaN, 't', x.r?.pValue ?? NaN, adj[m], x.r?.ci95Lower, x.r?.ci95Upper, alpha)
  );
}

function makePair(
  names: string[],
  i: number,
  j: number,
  diff: number,
  stat: number,
  statName: string,
  p: number,
  adjP: number,
  lo?: number,
  hi?: number,
  alpha = 0.05
): PostHocPair {
  return {
    groupA: names[i],
    groupB: names[j],
    idxA: i,
    idxB: j,
    diff,
    ciLower: lo,
    ciUpper: hi,
    stat,
    statName,
    pValue: p,
    adjustedPValue: adjP,
    stars: formatStars(adjP),
    significant: Number.isFinite(adjP) && adjP < alpha,
  };
}

function anovaCore(groups: number[][]) {
  const k = groups.length;
  const all = groups.flat();
  const N = all.length;
  const grand = mean(all);
  let ssB = 0;
  let ssW = 0;
  for (const g of groups) {
    const gm = mean(g);
    ssB += g.length * (gm - grand) * (gm - grand);
    for (const x of g) ssW += (x - gm) * (x - gm);
  }
  return { k, N, ssB, ssW, dfB: k - 1, dfW: N - k };
}

/** Classic one-way ANOVA (equal variances) with Tukey-Kramer post-hoc */
export function oneWayAnova(groups: number[][], names?: string[], alpha = 0.05): HypothesisTestResult | null {
  const valid = groups.map((g, i) => ({ g, name: names?.[i] || `Group ${i + 1}` })).filter((x) => x.g.length > 0);
  const vg = valid.map((v) => v.g);
  const vn = valid.map((v) => v.name);
  const { k, N, ssB, ssW, dfB, dfW } = anovaCore(vg);
  if (k < 2 || N <= k) return null;
  const msB = ssB / dfB;
  const msW = ssW / dfW;
  const etaSq = ssB + ssW === 0 ? NaN : ssB / (ssB + ssW);
  if (msW === 0) {
    return undefinedResult(
      { testName: 'One-Way ANOVA', statName: 'F', dfBetween: dfB, dfWithin: dfW, effectSizeName: 'η²', effectSize: etaSq },
      ZERO_VAR_REASON(ssB === 0 ? 0 : Math.sqrt(ssB))
    );
  }
  const F = msB / msW;
  const pValue = fSF(F, dfB, dfW);
  const postHoc = k >= 3 ? tukeyHSD(vg, vn, msW, dfW, alpha) : undefined;
  return {
    testName: 'One-Way ANOVA',
    statName: 'F',
    stat: F,
    dfBetween: dfB,
    dfWithin: dfW,
    pValue,
    stars: formatStars(pValue),
    effectSizeName: 'η²',
    effectSize: etaSq,
    postHocMethod: postHoc ? 'Tukey-Kramer HSD' : undefined,
    postHoc,
    message: `F(${dfB}, ${dfW}) = ${F.toFixed(3)}, ${fmtP(pValue)}`,
  };
}

/** Welch's heteroscedastic one-way ANOVA with Games-Howell post-hoc */
export function welchAnova(groups: number[][], names?: string[], alpha = 0.05): HypothesisTestResult | null {
  const valid = groups.map((g, i) => ({ g, name: names?.[i] || `Group ${i + 1}` })).filter((x) => x.g.length > 0);
  const vg = valid.map((v) => v.g);
  const vn = valid.map((v) => v.name);
  const k = vg.length;
  if (k < 2 || vg.some((g) => g.length < 2)) return null;
  const st = groupStats(vg);
  const { ssB, ssW } = anovaCore(vg);
  const etaSq = ssB + ssW === 0 ? NaN : ssB / (ssB + ssW);
  if (st.some((g) => g.v === 0)) {
    const zeroNames = vn.filter((_, i) => st[i].v === 0).join(', ');
    return undefinedResult(
      { testName: "Welch's ANOVA", statName: 'F', effectSizeName: 'η²', effectSize: etaSq },
      `Undefined: ${zeroNames} ${zeroNames.includes(',') ? 'have' : 'has'} zero variance, so Welch weights (n/s²) are infinite. Check whether values were rounded to the instrument's resolution.`
    );
  }
  const w = st.map((g) => g.n / g.v);
  const W = w.reduce((a, b) => a + b, 0);
  const mw = st.reduce((acc, g, i) => acc + w[i] * g.m, 0) / W;
  const A = st.reduce((acc, g, i) => acc + w[i] * (g.m - mw) * (g.m - mw), 0) / (k - 1);
  const lam = st.reduce((acc, g, i) => acc + Math.pow(1 - w[i] / W, 2) / (g.n - 1), 0);
  const F = A / (1 + (2 * (k - 2) * lam) / (k * k - 1));
  const df1 = k - 1;
  const df2 = (k * k - 1) / (3 * lam);
  const pValue = fSF(F, df1, df2);
  const postHoc = k >= 3 ? gamesHowell(vg, vn, alpha) : undefined;
  return {
    testName: "Welch's ANOVA",
    statName: 'F',
    stat: F,
    dfBetween: df1,
    dfWithin: df2,
    pValue,
    stars: formatStars(pValue),
    effectSizeName: 'η²',
    effectSize: etaSq,
    postHocMethod: postHoc ? 'Games-Howell' : undefined,
    postHoc,
    message: `Welch F(${df1}, ${df2.toFixed(2)}) = ${F.toFixed(3)}, ${fmtP(pValue)}`,
  };
}

/** Dunnett test as a stand-alone result (classic ANOVA omnibus + many-to-one comparisons) */
export function dunnettTest(groups: number[][], names: string[], alpha = 0.05): HypothesisTestResult | null {
  const base = oneWayAnova(groups, names, alpha);
  if (!base) return null;
  if (base.undefinedReason) return { ...base, testName: "One-Way ANOVA + Dunnett's" };
  const { pairs } = dunnettVsControl(groups, names, alpha);
  return { ...base, testName: "One-Way ANOVA + Dunnett's", postHocMethod: `Dunnett vs ${names[0]}`, postHoc: pairs };
}

/** Dunn's post-hoc with Holm adjustment (all pairs, or vs control) */
export function dunnPostHoc(groups: number[][], names: string[], vsControl = false, alpha = 0.05): PostHocPair[] {
  const k = groups.length;
  const flat: number[] = [];
  const gi: number[] = [];
  groups.forEach((g, idx) => g.forEach((x) => (flat.push(x), gi.push(idx))));
  const N = flat.length;
  const { ranks, tieSum } = computeRanks(flat);
  const sums = new Array<number>(k).fill(0);
  for (let i = 0; i < N; i++) sums[gi[i]] += ranks[i];
  const mr = sums.map((s, i) => s / groups[i].length);
  const baseVar = (N * (N + 1)) / 12 - tieSum / (12 * (N - 1));
  const raw: PostHocPair[] = [];
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      if (vsControl && i !== 0) continue;
      const a = vsControl ? j : i;
      const b = vsControl ? 0 : j;
      const diff = mr[a] - mr[b];
      const se = Math.sqrt(Math.max(0, baseVar * (1 / groups[a].length + 1 / groups[b].length)));
      const z = se === 0 ? NaN : diff / se;
      const p = se === 0 ? NaN : zTwoSidedP(z);
      raw.push(makePair(names, a, b, diff, z, 'z', p, p));
    }
  }
  const adj = holmAdjust(raw.map((r) => r.pValue));
  raw.forEach((r, i) => {
    r.adjustedPValue = adj[i];
    r.stars = formatStars(adj[i]);
    r.significant = adj[i] < alpha;
  });
  return raw;
}

/** Kruskal-Wallis H test with tie correction and Dunn's Holm post-hoc */
export function kruskalWallis(groups: number[][], names?: string[], vsControl = false, alpha = 0.05): HypothesisTestResult | null {
  const valid = groups.map((g, i) => ({ g, name: names?.[i] || `Group ${i + 1}` })).filter((x) => x.g.length > 0);
  const vg = valid.map((v) => v.g);
  const vn = valid.map((v) => v.name);
  const k = vg.length;
  if (k < 2) return null;
  const flat = vg.flat();
  const N = flat.length;
  if (N <= k) return null;
  const { ranks, tieSum } = computeRanks(flat);
  const sums = new Array<number>(k).fill(0);
  let pos = 0;
  vg.forEach((g, gi) => g.forEach(() => (sums[gi] += ranks[pos++])));
  let hSum = 0;
  for (let g = 0; g < k; g++) hSum += (sums[g] * sums[g]) / vg[g].length;
  let H = (12 / (N * (N + 1))) * hSum - 3 * (N + 1);
  const tieCorr = 1 - tieSum / (N * N * N - N);
  if (tieCorr <= 0) {
    return undefinedResult({ testName: 'Kruskal-Wallis test', statName: 'H' }, 'Undefined: all values are tied.');
  }
  H /= tieCorr;
  const df = k - 1;
  const pValue = chiSquareSF(H, df);
  const postHoc = k >= 3 ? dunnPostHoc(vg, vn, vsControl, alpha) : undefined;
  return {
    testName: 'Kruskal-Wallis test',
    statName: 'H',
    stat: H,
    df,
    pValue,
    pMethod: 'asymptotic',
    stars: formatStars(pValue),
    postHocMethod: postHoc ? `Dunn's (Holm)${vsControl ? ` vs ${vn[0]}` : ''}` : undefined,
    postHoc,
    message: `H(${df}) = ${H.toFixed(3)}, ${fmtP(pValue)}`,
  };
}

/**
 * One-way repeated-measures / randomized-block ANOVA. Rows are subjects, experiment days,
 * or plates (blocks); columns are treatments. Rows must be complete.
 * Reports the Greenhouse-Geisser sphericity-corrected p-value, plus Holm-adjusted
 * paired t-tests as post-hoc.
 */
export function repeatedMeasuresAnova(
  matrix: number[][], // [block][treatment]
  names: string[],
  vsControl = false,
  alpha = 0.05
): HypothesisTestResult | null {
  const b = matrix.length;
  const k = names.length;
  if (b < 2 || k < 2) return null;
  const all = matrix.flat();
  const grand = mean(all);
  const colMeans = names.map((_, j) => mean(matrix.map((r) => r[j])));
  const rowMeans = matrix.map((r) => mean(r));
  const ssT = b * colMeans.reduce((s, m) => s + (m - grand) ** 2, 0);
  const ssB = k * rowMeans.reduce((s, m) => s + (m - grand) ** 2, 0);
  const ssTot = all.reduce((s, x) => s + (x - grand) ** 2, 0);
  const ssE = Math.max(0, ssTot - ssT - ssB);
  const dfT = k - 1;
  const dfB = b - 1;
  const dfE = dfT * dfB;
  const msT = ssT / dfT;
  const msE = ssE / dfE;

  // Greenhouse-Geisser epsilon from the double-centred covariance matrix
  const cov: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let i = 0; i < k; i++)
    for (let j = 0; j < k; j++) {
      let s = 0;
      for (let r = 0; r < b; r++) s += (matrix[r][i] - colMeans[i]) * (matrix[r][j] - colMeans[j]);
      cov[i][j] = s / (b - 1);
    }
  const rowAvg = cov.map((r) => mean(r));
  const allAvg = mean(rowAvg);
  const dc = cov.map((r, i) => r.map((v, j) => v - rowAvg[i] - rowAvg[j] + allAvg));
  let tr = 0;
  let tr2 = 0;
  for (let i = 0; i < k; i++) {
    tr += dc[i][i];
    for (let j = 0; j < k; j++) tr2 += dc[i][j] * dc[j][i];
  }
  const eps = tr2 > 0 ? Math.min(1, Math.max(1 / dfT, (tr * tr) / (dfT * tr2))) : 1;

  const testName = k === 2 ? 'Paired (blocked) ANOVA' : 'Repeated-measures / randomized-block ANOVA';
  const table: AnovaTableRow[] = [
    { source: 'Treatment', ss: ssT, df: dfT, ms: msT },
    { source: 'Block (row)', ss: ssB, df: dfB, ms: ssB / dfB },
    { source: 'Residual', ss: ssE, df: dfE, ms: msE },
  ];
  if (msE === 0) {
    return undefinedResult({ testName, statName: 'F', table }, ZERO_VAR_REASON(ssT === 0 ? 0 : Math.sqrt(ssT)));
  }
  const F = msT / msE;
  const p = fSF(F, dfT, dfE);
  const pGG = fSF(F, eps * dfT, eps * dfE);
  table[0].f = F;
  table[0].p = p;
  table[0].pGG = pGG;
  table[0].epsilon = eps;
  table[1].f = (ssB / dfB) / msE;
  table[1].p = fSF(table[1].f, dfB, dfE);

  // Post-hoc: paired t-tests, Holm-adjusted
  const raw: { i: number; j: number; r: HypothesisTestResult | null }[] = [];
  for (let i = 0; i < k; i++)
    for (let j = i + 1; j < k; j++) {
      if (vsControl && i !== 0) continue;
      const a = vsControl ? j : i;
      const c = vsControl ? 0 : j;
      raw.push({ i: a, j: c, r: tTestPaired(matrix.map((row) => row[a]), matrix.map((row) => row[c]), alpha) });
    }
  const adj = holmAdjust(raw.map((x) => x.r?.pValue ?? NaN));
  const postHoc = k >= 3
    ? raw.map((x, m) => makePair(names, x.i, x.j, x.r?.meanDiff ?? NaN, x.r?.stat ?? NaN, 't', x.r?.pValue ?? NaN, adj[m], x.r?.ci95Lower, x.r?.ci95Upper, alpha))
    : undefined;
  return {
    testName,
    statName: 'F',
    stat: F,
    dfBetween: dfT,
    dfWithin: dfE,
    pValue: k > 2 ? pGG : p,
    stars: formatStars(k > 2 ? pGG : p),
    effectSizeName: 'Partial η²',
    effectSize: ssT / (ssT + ssE),
    postHocMethod: postHoc ? `Paired t-tests (Holm)${vsControl ? ` vs ${names[0]}` : ''}` : undefined,
    postHoc,
    table,
    message:
      k > 2
        ? `F(${dfT}, ${dfE}) = ${F.toFixed(3)}, Greenhouse-Geisser ε = ${eps.toFixed(3)}, ${fmtP(pGG)}`
        : `F(${dfT}, ${dfE}) = ${F.toFixed(3)}, ${fmtP(p)}`,
  };
}

/**
 * Randomized complete block ANOVA: additive model condition + block, F on (k − 1, (b − 1)(k − 1)) df
 * with no sphericity correction (the order is randomized within each block). Pairwise comparisons
 * use the block-adjusted residual error: Tukey HSD for all pairs, Dunnett vs the first column.
 */
export function randomizedBlockAnova(
  matrix: number[][], // [block][treatment]
  names: string[],
  vsControl = false,
  alpha = 0.05
): HypothesisTestResult | null {
  const b = matrix.length;
  const k = names.length;
  if (b < 2 || k < 2) return null;
  const all = matrix.flat();
  const grand = mean(all);
  const colMeans = names.map((_, j) => mean(matrix.map((r) => r[j])));
  const rowMeans = matrix.map((r) => mean(r));
  const ssT = b * colMeans.reduce((s, m) => s + (m - grand) ** 2, 0);
  const ssB = k * rowMeans.reduce((s, m) => s + (m - grand) ** 2, 0);
  const ssTot = all.reduce((s, x) => s + (x - grand) ** 2, 0);
  const ssE = Math.max(0, ssTot - ssT - ssB);
  const dfT = k - 1;
  const dfB = b - 1;
  const dfE = dfT * dfB;
  const msT = ssT / dfT;
  const msE = ssE / dfE;
  const testName = 'Randomized-block ANOVA';
  const table: AnovaTableRow[] = [
    { source: 'Treatment', ss: ssT, df: dfT, ms: msT },
    { source: 'Block (row)', ss: ssB, df: dfB, ms: ssB / dfB },
    { source: 'Residual', ss: ssE, df: dfE, ms: msE },
  ];
  if (msE === 0) {
    return undefinedResult({ testName, statName: 'F', table }, ZERO_VAR_REASON(ssT === 0 ? 0 : Math.sqrt(ssT)));
  }
  const F = msT / msE;
  const p = fSF(F, dfT, dfE);
  table[0].f = F;
  table[0].p = p;
  table[1].f = ssB / dfB / msE;
  table[1].p = fSF(table[1].f, dfB, dfE);
  const columns = names.map((_, j) => matrix.map((r) => r[j]));
  let postHoc: PostHocPair[] | undefined;
  let postHocMethod: string | undefined;
  if (k >= 3) {
    if (vsControl) {
      postHoc = dunnettVsControl(columns, names, alpha, { mse: msE, df: dfE }).pairs;
      postHocMethod = `Dunnett vs ${names[0]} (block-adjusted error)`;
    } else {
      postHoc = tukeyHSD(columns, names, msE, dfE, alpha);
      postHocMethod = 'Tukey HSD (block-adjusted error)';
    }
  }
  // 2 conditions: the treatment contrast is the paired t-test; report its difference and CI
  const pairedT = k === 2 ? tTestPaired(columns[0], columns[1], alpha) : null;
  return {
    testName,
    statName: 'F',
    stat: F,
    dfBetween: dfT,
    dfWithin: dfE,
    pValue: p,
    stars: formatStars(p),
    effectSizeName: 'Partial η²',
    effectSize: ssT / (ssT + ssE),
    ...(pairedT ? { meanDiff: pairedT.meanDiff, ci95Lower: pairedT.ci95Lower, ci95Upper: pairedT.ci95Upper, ciLevel: pairedT.ciLevel } : {}),
    postHocMethod,
    postHoc,
    table,
    message: `F(${dfT}, ${dfE}) = ${F.toFixed(3)}, ${fmtP(p)}`,
  };
}

/** Friedman rank test for complete blocks (nonparametric repeated measures) */
export function friedmanTest(matrix: number[][], names: string[]): HypothesisTestResult | null {
  const b = matrix.length;
  const k = names.length;
  if (b < 2 || k < 2) return null;
  const rankSums = new Array<number>(k).fill(0);
  let tieTerm = 0;
  for (const row of matrix) {
    const { ranks, tieSum } = computeRanks(row);
    ranks.forEach((r, j) => (rankSums[j] += r));
    tieTerm += tieSum;
  }
  const ssr = rankSums.reduce((s, r) => s + r * r, 0);
  let Q = (12 / (b * k * (k + 1))) * ssr - 3 * b * (k + 1);
  const corr = 1 - tieTerm / (b * (k * k * k - k));
  if (corr <= 0) return undefinedResult({ testName: 'Friedman test', statName: 'χ²' }, 'Undefined: all values tied within every block.');
  Q /= corr;
  const pValue = chiSquareSF(Q, k - 1);
  return {
    testName: 'Friedman test',
    statName: 'χ²',
    stat: Q,
    df: k - 1,
    pValue,
    pMethod: 'asymptotic',
    stars: formatStars(pValue),
    message: `χ²(${k - 1}) = ${Q.toFixed(3)}, ${fmtP(pValue)}`,
  };
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export { testLabel };

/*
 * Routing lives in the decision tree (src/core/decision). These two functions are thin wrappers
 * kept for their callers; tests/routing.test.ts locks their output.
 */

/** The leaf for a design with the usual answers to everything else (measured value, difference) */
function defaultLeaf(design: GroupOptions['design'], comparison: GroupOptions['comparison'], k: number) {
  const { outcome } = evaluate({ ...FACT_DEFAULTS, structure: structureOfDesign(design), k: kBand(k), comparisons: comparison }, COMPARE_TREE);
  if (outcome.kind !== 'leaf') throw new Error('Decision tree: a default design reached a hand-off');
  return outcome;
}

/** Which tests make sense for a given design and number of groups (the leaf's manual menu) */
export function allowedTests(design: GroupOptions['design'], k: number): GroupTestChoice[] {
  // The menu does not depend on the comparison, response or question (tests/decision.test.ts checks this)
  return ['auto', ...defaultLeaf(design, 'all_pairs', k).menu];
}

export function recommendTest(design: GroupOptions['design'], comparison: GroupOptions['comparison'], k: number): { test: GroupTestChoice; reason: string } {
  const leaf = defaultLeaf(design, comparison, k);
  return { test: leaf.test, reason: LEAF_TEXT[leaf.id].reason };
}

interface PreparedData {
  groups: number[][]; // analysis scale
  groupsRaw: number[][]; // original scale
  pairedMatrix: number[][] | null; // [row][group] analysis scale (paired)
  nEntered: number[];
  dropped: number;
  techRep: GroupAnalysisReport['techRepSummary'];
  logError: string | null;
}

function aggregateTechReps(col: (number | null)[], m: number): { means: (number | null)[]; within: number[][] } {
  if (m <= 1) return { means: col, within: [] };
  const means: (number | null)[] = [];
  const within: number[][] = [];
  for (let start = 0; start < col.length; start += m) {
    const chunk = col.slice(start, start + m).filter((v): v is number => v !== null);
    means.push(chunk.length ? mean(chunk) : null);
    if (chunk.length >= 2) within.push(chunk);
  }
  return { means, within };
}

function prepare(values: (number | null)[][], opts: GroupOptions): PreparedData {
  const m = Math.max(1, Math.floor(opts.techReps || 1));
  const nEntered = values.map((c) => c.filter((v) => v !== null).length);
  const agg = values.map((c) => aggregateTechReps(c, m));
  let cols = agg.map((a) => a.means);

  let techRep: GroupAnalysisReport['techRepSummary'] = null;
  if (m > 1) {
    const chunks = agg.flatMap((a) => a.within);
    const dfW = chunks.reduce((s, ch) => s + ch.length - 1, 0);
    const ssW = chunks.reduce((s, ch) => s + variance(ch, true) * (ch.length - 1), 0);
    const techSD = dfW > 0 ? Math.sqrt(ssW / dfW) : NaN;
    const meanAll = mean(chunks.flat());
    const bioVars = cols.map((c) => columnNumbers(c)).filter((g) => g.length >= 2).map((g) => ({ v: variance(g, true), n: g.length }));
    const dfB = bioVars.reduce((s, x) => s + x.n - 1, 0);
    const pooledMeanVar = dfB > 0 ? bioVars.reduce((s, x) => s + x.v * (x.n - 1), 0) / dfB : NaN;
    const bioSD = Math.sqrt(Math.max(0, pooledMeanVar - (techSD * techSD) / m));
    techRep = { techSD, techCV: (techSD / Math.abs(meanAll)) * 100, bioSD, nBio: cols.map((c) => columnNumbers(c).length) };
  }

  let dropped = 0;
  let pairedMatrix: number[][] | null = null;
  if (isMatchedDesign(opts.design)) {
    const rows = Math.max(...cols.map((c) => c.length));
    const complete: number[][] = [];
    const keep: boolean[] = [];
    for (let r = 0; r < rows; r++) {
      const row = cols.map((c) => c[r] ?? null);
      const anyVal = row.some((v) => v !== null);
      const all = row.every((v) => v !== null);
      if (all) complete.push(row as number[]);
      else if (anyVal) dropped++;
      keep.push(all);
    }
    cols = cols.map((c) => c.filter((_, r) => keep[r]));
    pairedMatrix = complete;
  }

  const groupsRaw = cols.map((c) => columnNumbers(c));
  let logError: string | null = null;
  let groups = groupsRaw;
  if (opts.transform === 'log10') {
    const bad = groupsRaw.flat().filter((v) => !(v > 0));
    if (bad.length) {
      logError = `Log transform needs strictly positive values; found ${bad.length} value(s) ≤ 0 (e.g. ${bad[0]}). Switch the transform off or remove blank-subtracted negatives.`;
    } else {
      groups = groupsRaw.map((g) => g.map((v) => Math.log10(v)));
      if (pairedMatrix) pairedMatrix = pairedMatrix.map((r) => r.map((v) => Math.log10(v)));
    }
  }
  return { groups, groupsRaw, pairedMatrix, nEntered, dropped, techRep, logError };
}

function runTest(
  test: GroupTestChoice,
  d: PreparedData,
  names: string[],
  opts: GroupOptions
): HypothesisTestResult | null {
  const g = d.groups;
  const k = g.length;
  const vsControl = opts.comparison === 'vs_control';
  const a = opts.alpha;
  switch (test) {
    case 'welch':
      return k === 2 ? tTestUnpaired(g[0], g[1], false, a) : null;
    case 'unpaired':
      return k === 2 ? tTestUnpaired(g[0], g[1], true, a) : null;
    case 'paired':
      return k === 2 && d.pairedMatrix ? tTestPaired(d.pairedMatrix.map((r) => r[0]), d.pairedMatrix.map((r) => r[1]), a) : null;
    case 'mann_whitney':
      return k === 2 ? mannWhitneyU(g[0], g[1]) : null;
    case 'wilcoxon':
      return k === 2 && d.pairedMatrix ? wilcoxonSignedRank(d.pairedMatrix.map((r) => r[0]), d.pairedMatrix.map((r) => r[1])) : null;
    case 'tost': {
      if (k !== 2 || !(opts.tostMargin && opts.tostMargin > 0)) return null;
      const margin = opts.transform === 'log10' ? Math.abs(Math.log10(opts.tostMargin)) : opts.tostMargin;
      if (isMatchedDesign(opts.design) && d.pairedMatrix) {
        return tostEquivalence(d.pairedMatrix.map((r) => r[0]), d.pairedMatrix.map((r) => r[1]), margin, true, a);
      }
      return tostEquivalence(g[0], g[1], margin, false, a);
    }
    case 'welch_anova':
      return welchAnova(g, names, a);
    case 'anova':
      return oneWayAnova(g, names, a);
    case 'dunnett':
      return k >= 2 ? dunnettTest(g, names, a) : null;
    case 'welch_control': {
      const omni = welchAnova(g, names, a);
      if (!omni) return null;
      return { ...omni, testName: "Welch's ANOVA + Welch t vs control", postHocMethod: `Welch t vs ${names[0]} (Holm)`, postHoc: welchVsControl(g, names, a) };
    }
    case 'kruskal':
      return kruskalWallis(g, names, vsControl, a);
    case 'rm_anova':
      return d.pairedMatrix ? repeatedMeasuresAnova(d.pairedMatrix, names, vsControl, a) : null;
    case 'rcbd':
      return d.pairedMatrix ? randomizedBlockAnova(d.pairedMatrix, names, vsControl, a) : null;
    case 'friedman':
      return d.pairedMatrix ? friedmanTest(d.pairedMatrix, names) : null;
    default:
      return null;
  }
}

function backTransform(res: HypothesisTestResult | null, transform: GroupOptions['transform']): HypothesisTestResult | null {
  if (!res || transform !== 'log10') return res;
  const out = { ...res };
  if (res.meanDiff !== undefined && Number.isFinite(res.meanDiff)) {
    out.ratio = Math.pow(10, res.meanDiff);
    if (res.ci95Lower !== undefined && res.ci95Upper !== undefined) {
      out.ratioCI = [Math.pow(10, res.ci95Lower), Math.pow(10, res.ci95Upper)];
    }
  }
  if (res.postHoc) {
    out.postHoc = res.postHoc.map((p) => ({
      ...p,
      ratio: Number.isFinite(p.diff) && (p.statName === 't' || p.statName === 'q') ? Math.pow(10, p.diff) : undefined,
      ratioCI:
        p.ciLower !== undefined && p.ciUpper !== undefined && Number.isFinite(p.ciLower)
          ? [Math.pow(10, p.ciLower), Math.pow(10, p.ciUpper as number)]
          : undefined,
    }));
  }
  return out;
}

/**
 * Full group-comparison pipeline from a row-aligned grid.
 */
export function analyzeGroupData(
  data: RowAlignedData,
  options: Partial<GroupOptions> = {},
  selectedTest: GroupTestChoice = 'auto',
  /** Settings the scientist set (project.groupOptions), so the trace can tell them from defaults */
  declared: Partial<GroupOptions> = options
): GroupAnalysisReport {
  const merged: GroupOptions = { ...DEFAULT_GROUP_OPTIONS, ...options };
  const opts: GroupOptions = { ...merged, alpha: safeAlpha(merged.alpha) };
  // Active columns: anything with at least one numeric value
  const active = data.values.map((c, i) => ({ i, n: c.filter((v) => v !== null).length })).filter((x) => x.n > 0).map((x) => x.i);
  const names = active.map((i) => data.names[i]);
  const values = active.map((i) => data.values[i]);
  const guardrails: GuardrailItem[] = [];
  const k = names.length;

  if (data.issues.length) {
    const censored = data.issues.filter((i) => i.status === 'censored').length;
    guardrails.push({
      level: 'warn',
      topic: 'data',
      title: `${data.issues.length} cell${data.issues.length > 1 ? 's' : ''} could not be used${censored ? ` (${censored} censored, e.g. <LOD)` : ''}`,
      detail:
        describeIssues(data.issues, data.names) +
        (censored
          ? '. Dropping censored values biases means upward (or downward for >ULOQ). If many values are censored, a rank test or a censored-data method is more honest.'
          : ''),
    });
  }

  const d = prepare(values, opts);
  const nUsed = d.groupsRaw.map((g) => g.length);
  const descriptives = d.groupsRaw.map((g) => describe(g)!).filter(Boolean);

  const emptyReport = (reason: string): GroupAnalysisReport => ({
    groupNames: names,
    descriptives,
    normality: [],
    levene: null,
    outliers: [],
    esd: [],
    recommendedTest: 'auto',
    recommendationReason: reason,
    effectiveTest: 'auto',
    result: null,
    guardrails,
    options: opts,
    nEntered: d.nEntered,
    nUsed,
    droppedIncompleteRows: d.dropped,
    analysedGroups: d.groups,
    techRepSummary: d.techRep,
    sensitivityP: null,
    decision: null,
  });

  if (k < 2) {
    guardrails.push({ level: 'info', topic: 'data', title: 'Add at least 2 groups', detail: 'Enter, paste, or scan numeric values into at least two columns.' });
    return emptyReport('Need at least 2 groups');
  }
  if (d.logError) {
    guardrails.push({ level: 'warn', topic: 'data', title: 'Log transform not possible', detail: d.logError });
    return emptyReport(d.logError);
  }

  if (isMatchedDesign(opts.design)) {
    const nRows = d.pairedMatrix?.length ?? 0;
    if (d.dropped > 0) {
      guardrails.push({
        level: 'warn',
        topic: 'design',
        title: `${d.dropped} incomplete row${d.dropped > 1 ? 's' : ''} left out`,
        detail: `Paired / blocked analysis needs a value in every column of a row. ${nRows} complete row${nRows === 1 ? '' : 's'} analysed. Rows are never shifted to fill gaps.`,
      });
    }
    if (nRows < 2) {
      guardrails.push({ level: 'warn', topic: 'design', title: 'Not enough complete rows', detail: 'A paired design needs at least 2 rows with a value in every column.' });
      return emptyReport('Not enough complete rows for a paired design');
    }
  }

  if (d.techRep) {
    guardrails.push({
      level: 'info',
      topic: 'design',
      title: `Technical replicates averaged (${opts.techReps} per biological replicate)`,
      detail: `Statistics use n = ${d.techRep.nBio.join(' / ')} biological replicates, not wells. Technical SD ${fmtNum(d.techRep.techSD)} (CV ${d.techRep.techCV.toFixed(1)}%) vs biological SD ${fmtNum(d.techRep.bioSD)}. ${
        d.techRep.bioSD > d.techRep.techSD
          ? 'Biological variation dominates: more biological replicates will help more than more wells.'
          : 'Technical noise dominates: tighten the assay (pipetting, plate effects) before adding replicates.'
      }`,
    });
  } else if (Math.max(...nUsed) >= 6 && opts.techReps <= 1) {
    guardrails.push({
      level: 'info',
      topic: 'design',
      title: 'Are these biological or technical replicates?',
      detail: 'If some rows are repeat wells of the same sample, set "Wells per biological sample" so they are averaged first. Treating wells as independent samples (pseudoreplication) makes p-values far too small.',
    });
  }

  // Descriptive QC
  const highCv = descriptives.map((x, i) => ({ x, name: names[i] })).filter((o) => Number.isFinite(o.x.cvPercent) && o.x.cvPercent > 20);
  if (highCv.length && opts.transform === 'none') {
    guardrails.push({
      level: 'info',
      topic: 'data',
      title: 'Replicate CV above 20%',
      detail: `${highCv.map((o) => `${o.name}: ${o.x.cvPercent.toFixed(1)}%`).join(', ')}. Acceptable limits depend on the assay (cell-based assays often 20-30%, ELISA 10-15%). CV is meaningless for data already on a log scale such as Ct values.`,
    });
  }

  // Unequal variance: informational only
  const levene = leveneTest(d.groups, 'median');
  const sds = d.groups.map((g) => Math.sqrt(variance(g, true))).filter((v) => v > 0);
  const sdRatio = sds.length >= 2 ? Math.max(...sds) / Math.min(...sds) : 1;

  // Pooled-residual normality (diagnostic only)
  let residuals: number[] = [];
  if (isMatchedDesign(opts.design) && d.pairedMatrix) {
    const M = d.pairedMatrix;
    const grand = mean(M.flat());
    const cm = names.map((_, j) => mean(M.map((r) => r[j])));
    const rm = M.map((r) => mean(r));
    residuals = M.flatMap((r, i) => r.map((v, j) => v - rm[i] - cm[j] + grand));
    if (k === 2) residuals = M.map((r) => r[0] - r[1]);
  } else {
    residuals = d.groups.flatMap((g) => {
      const m = mean(g);
      return g.map((v) => v - m);
    });
  }
  const normality = residualNormality(residuals);
  if (normality.isNormal === false) {
    const allPos = d.groupsRaw.flat().every((v) => v > 0);
    guardrails.push({
      level: 'warn',
      topic: 'assumption',
      title: 'Residuals look non-normal (Shapiro-Wilk on pooled residuals)',
      detail: `${normality.message}. ${
        opts.transform === 'none' && allPos
          ? 'Most bench readouts (concentrations, titers, OD, fold changes, CFU) are multiplicative: try the log transform first.'
          : 'Consider a rank-based test from the test menu, and check for a single aberrant value.'
      } The test is not switched automatically; that two-stage habit distorts error rates.`,
    });
  } else if (normality.isNormal === null) {
    guardrails.push({ level: 'info', topic: 'assumption', title: 'Normality not assessable', detail: normality.message });
  } else {
    guardrails.push({ level: 'pass', topic: 'assumption', title: 'Residuals consistent with normality', detail: `${normality.message}. With small n this check has little power; it is a sanity check, not proof.` });
  }

  // Outliers: generalized ESD per group, on the analysis scale. Flags only.
  const esd = d.groups.map((g, gi) => {
    const r = generalizedESD(g, 0.05);
    const raw = r.outliers.map((o) => d.groupsRaw[gi][o.index]);
    return { ran: r.ran, reason: r.reason, values: raw };
  });
  const flagged = esd.map((e, i) => ({ e, name: names[i] })).filter((x) => x.e.values.length);
  if (flagged.length) {
    guardrails.push({
      level: 'warn',
      topic: 'assumption',
      title: 'Possible outliers (generalized ESD, α = 0.05)',
      detail:
        flagged.map((f) => `${f.name}: ${f.e.values.map(fmtNum).join(', ')}`).join(' · ') +
        '. A statistical flag is not a reason to exclude. Exclude only with an assignable cause (tap the ⚠ or ⊘ button beside the value; a reason is required and kept in exports).',
    });
  }

  if (data.excluded.length) {
    guardrails.push({
      level: 'info',
      topic: 'data',
      title: `${data.excluded.length} value${data.excluded.length > 1 ? 's' : ''} excluded by you`,
      detail: data.excluded.map((e) => `${data.names[e.col]} row ${e.row + 1} (${fmtNum(e.value)}): ${e.reason}`).join(' · '),
    });
  }

  // Test selection from the DESIGN, through the decision tree
  const { facts, provenance } = groupFacts(opts, k, declared);
  const { outcome } = evaluate(facts, COMPARE_TREE);
  const recTest: GroupTestChoice = outcome.kind === 'leaf' ? outcome.test : 'auto';
  const allowed: GroupTestChoice[] = outcome.kind === 'leaf' ? ['auto', ...outcome.menu] : allowedTests(opts.design, k);
  let effective: GroupTestChoice = selectedTest === 'auto' ? recTest : selectedTest;
  if (effective !== 'auto' && !allowed.includes(effective)) {
    guardrails.push({
      level: 'info',
      topic: 'design',
      title: `${testLabel(effective)} does not fit this design`,
      detail: `With ${k} ${isMatchedDesign(opts.design) ? 'matched' : 'independent'} groups it is not applicable; ${
        recTest === 'auto' ? 'no test was run' : `using ${testLabel(recTest)} instead`
      }.`,
    });
    effective = recTest;
  }
  if (outcome.kind === 'handoff') {
    guardrails.unshift(
      effective === 'auto'
        ? { level: 'info', topic: 'design', title: 'Not analysed here: this design needs another method', detail: 'See "Why this test?" for the method, where to run it and what to export.' }
        : { level: 'warn', topic: 'design', title: `Your design calls for another method, not ${testLabel(effective)}`, detail: 'You picked this test by hand. See "Why this test?" for the method the design needs.' }
    );
  }
  if (effective === 'tost' && !(opts.tostMargin && opts.tostMargin > 0)) {
    guardrails.push({ level: 'warn', topic: 'design', title: 'Set an equivalence margin', detail: 'TOST needs a pre-specified margin (± raw units, or a ratio such as 1.25 on log scale) chosen from scientific or regulatory grounds before looking at the data.' });
  }

  if (sdRatio > 2 && (effective === 'unpaired' || effective === 'anova' || effective === 'dunnett')) {
    guardrails.push({
      level: 'warn',
      topic: 'assumption',
      title: `Group SDs differ ${sdRatio.toFixed(1)}-fold`,
      detail: `${testLabel(effective)} pools variances, so the noisiest group sets the error for every comparison. ${
        effective === 'dunnett' ? 'Welch t vs control (Holm)' : effective === 'unpaired' ? "Welch's t-test" : "Welch's ANOVA + Games-Howell"
      } does not. ${levene ? `(Brown-Forsythe ${fmtP(levene.pValue)})` : ''}`,
    });
  }

  let result = effective === 'auto' ? null : runTest(effective, d, names, opts);
  result = backTransform(result, opts.transform);

  if (result?.undefinedReason) {
    guardrails.unshift({ level: 'warn', topic: 'data', title: 'Statistic undefined, not "non-significant"', detail: result.undefinedReason });
  }
  if (result?.minAttainableP !== undefined && result.minAttainableP > opts.alpha) {
    guardrails.unshift({
      level: 'warn',
      topic: 'design',
      title: `This test cannot reach p < ${opts.alpha} with these sample sizes`,
      detail: `The smallest p-value ${result.testName} can produce here is ${result.minAttainableP.toFixed(4)}. A non-significant result says nothing about the effect; add replicates or use a parametric test on transformed data.`,
    });
  }

  const decision = buildTrace(facts, {
    provenance,
    transform: opts.transform,
    techReps: d.techRep ? opts.techReps : 1,
    alpha: opts.alpha,
    ciPercent: ciPct(1 - opts.alpha),
    selectedTest,
    effectiveTest: effective,
  });

  // Sensitivity: rerun with excluded values restored
  let sensitivityP: number | null = null;
  if (data.excluded.length) {
    const full = active.map((i) => data.valuesWithExcluded[i]);
    const d2 = prepare(full, opts);
    if (!d2.logError && effective !== 'auto') {
      const r2 = runTest(effective, d2, names, opts);
      sensitivityP = r2 && Number.isFinite(r2.pValue) ? r2.pValue : null;
      if (sensitivityP !== null && result && Number.isFinite(result.pValue)) {
        const flips = (sensitivityP < opts.alpha) !== (result.pValue < opts.alpha);
        guardrails.push({
          level: flips ? 'warn' : 'info',
          topic: 'data',
          title: flips ? 'Conclusion depends on the excluded value(s)' : 'Conclusion is robust to your exclusions',
          detail: `With excluded values restored: ${fmtP(sensitivityP)} (vs ${fmtP(result.pValue)} as analysed).${flips ? ' Report both and the reason for exclusion.' : ''}`,
        });
      }
    }
  }

  return {
    groupNames: names,
    descriptives,
    normality: [normality],
    levene,
    outliers: [],
    esd,
    recommendedTest: recTest,
    recommendationReason: decision.reason,
    effectiveTest: effective,
    result,
    guardrails,
    options: opts,
    nEntered: d.nEntered,
    nUsed,
    droppedIncompleteRows: d.dropped,
    analysedGroups: d.groups,
    techRepSummary: d.techRep,
    sensitivityP,
    decision,
  };
}

/** Convenience wrapper for plain arrays (independent groups); used by tests and scripts */
export function analyzeGroups(
  groups: number[][],
  names: string[],
  selectedTest: GroupTestChoice = 'auto',
  options: Partial<GroupOptions> = {}
): GroupAnalysisReport {
  const rows = Math.max(0, ...groups.map((g) => g.length));
  const values = groups.map((g) => Array.from({ length: rows }, (_, r) => (r < g.length ? g[r] : null)));
  return analyzeGroupData(
    { names, values, valuesWithExcluded: values, issues: [], excluded: [], numRows: rows },
    options,
    selectedTest
  );
}
