/**
 * Descriptive statistics, assumption tests (Shapiro-Wilk for n >= 3,
 * D'Agostino-Pearson for n >= 8, Brown-Forsythe / Levene's variance test),
 * and iterative Grubbs' outlier detection.
 */

import {
  chiSquareSF,
  fSF,
  normalInvCDF,
  normalSF,
  studentTCDF,
  studentTInvCDF,
  tCriticalValue,
} from './distributions';
import type {
  DescriptiveStats,
  LeveneResult,
  NormalityResult,
  OutlierFlag,
} from './types';

export function sum(arr: number[]): number {
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s;
}

export function mean(arr: number[]): number {
  return arr.length === 0 ? NaN : sum(arr) / arr.length;
}

export function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0];
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (idx - lo) * (sorted[hi] - sorted[lo]);
}

export function median(arr: number[]): number {
  if (arr.length === 0) return NaN;
  const sorted = [...arr].sort((a, b) => a - b);
  return quantile(sorted, 0.5);
}

export function variance(arr: number[], isSample = true): number {
  if (arr.length === 0) return NaN;
  if (arr.length === 1) return 0;
  const m = mean(arr);
  let ss = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - m;
    ss += d * d;
  }
  return ss / (arr.length - (isSample ? 1 : 0));
}

export function stdDev(arr: number[], isSample = true): number {
  return Math.sqrt(variance(arr, isSample));
}

export function sem(arr: number[]): number {
  return arr.length === 0 ? NaN : stdDev(arr, true) / Math.sqrt(arr.length);
}

export function describe(arr: number[]): DescriptiveStats | null {
  if (arr.length === 0) return null;
  const n = arr.length;
  const sorted = [...arr].sort((a, b) => a - b);
  const m = mean(arr);
  const med = quantile(sorted, 0.5);
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const v = variance(arr, true);
  const sd = Math.sqrt(v);
  const se = sd / Math.sqrt(n);
  const cvPercent = m !== 0 ? (sd / Math.abs(m)) * 100 : NaN;
  const tCrit = n > 1 ? tCriticalValue(n - 1, 0.05) : 0;
  const ciRadius = tCrit * se;

  return {
    n,
    mean: m,
    median: med,
    variance: v,
    sd,
    sem: se,
    cvPercent,
    q1,
    q3,
    iqr: q3 - q1,
    ci95Lower: m - ciRadius,
    ci95Upper: m + ciRadius,
    min: sorted[0],
    max: sorted[n - 1],
  };
}

/** Evaluate polynomial using Horner's method: c[0] + c[1]*x + c[2]*x^2 + ... */
function poly(c: number[], x: number): number {
  let acc = c[c.length - 1];
  for (let i = c.length - 2; i >= 0; i--) {
    acc = acc * x + c[i];
  }
  return acc;
}

/**
 * Shapiro-Wilk W test for normality (Royston AS R94 algorithm, 1995).
 * Valid for 3 <= n <= 5000. Matches R's shapiro.test() and SciPy's scipy.stats.shapiro().
 */
export function shapiroWilk(arr: number[]): NormalityResult {
  const n = arr.length;
  if (n < 3) {
    return {
      method: 'Insufficient n',
      stat: NaN,
      pValue: NaN,
      isNormal: null,
      message: 'Need at least n = 3 observations for Shapiro-Wilk normality test',
    };
  }

  const x = [...arr].sort((a, b) => a - b);
  const range = x[n - 1] - x[0];
  if (range === 0) {
    return {
      method: 'Shapiro-Wilk',
      stat: NaN,
      pValue: NaN,
      isNormal: null,
      message: 'All values are identical (zero variance): normality cannot be assessed',
    };
  }

  // Scale to avoid floating point issues on large offsets
  const scaled = x.map((v) => (v - x[0]) / range);
  const mVal = mean(scaled);
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = scaled[i] - mVal;
    ss += d * d;
  }

  if (n === 3) {
    const sqrth = Math.SQRT1_2;
    const num = sqrth * (scaled[2] - scaled[0]);
    const W = Math.min(1, (num * num) / ss);
    const stqr = 1.047198; // asin(sqrt(3/4))
    const pValue = Math.max(
      0,
      Math.min(1, (6 / Math.PI) * (Math.asin(Math.sqrt(W)) - stqr))
    );
    return {
      method: 'Shapiro-Wilk',
      stat: W,
      pValue,
      isNormal: pValue > 0.05,
      message:
        pValue > 0.05
          ? `Consistent with normality (W = ${W.toFixed(4)}, p = ${pValue.toFixed(4)})`
          : `Deviates from normality (W = ${W.toFixed(4)}, p = ${pValue.toFixed(4)})`,
    };
  }

  const nn2 = Math.floor(n / 2);
  const a = new Array<number>(nn2 + 1).fill(0); // 1-indexed

  // Blom's normal order statistic approximations m_i
  const m = new Array<number>(nn2 + 1).fill(0);
  let summ2 = 0;
  for (let i = 1; i <= nn2; i++) {
    // Upper half normal quantiles (positive)
    const mi = normalInvCDF((n - i + 1 - 0.375) / (n + 0.25));
    m[i] = mi;
    summ2 += 2 * mi * mi;
  }
  const ssumm2 = Math.sqrt(summ2);
  const rsn = 1 / Math.sqrt(n);

  const c1 = [0.0, 0.221157, -0.147981, -2.07119, 4.434685, -2.706056];
  const c2 = [0.0, 0.042981, -0.293762, -1.752461, 5.682633, -3.582633];

  a[1] = m[1] / ssumm2 + poly(c1, rsn);

  let i1: number;
  let fac: number;
  if (n <= 5) {
    i1 = 2;
    const phi = (summ2 - 2 * m[1] * m[1]) / (1 - 2 * a[1] * a[1]);
    fac = Math.sqrt(phi);
  } else {
    i1 = 3;
    a[2] = m[2] / ssumm2 + poly(c2, rsn);
    const phi =
      (summ2 - 2 * m[1] * m[1] - 2 * m[2] * m[2]) /
      (1 - 2 * a[1] * a[1] - 2 * a[2] * a[2]);
    fac = Math.sqrt(phi);
  }

  for (let i = i1; i <= nn2; i++) {
    a[i] = m[i] / fac;
  }

  // Compute W = (sum a_i (x_{n+1-i} - x_i))^2 / ss
  let b = 0;
  for (let i = 1; i <= nn2; i++) {
    b += a[i] * (scaled[n - i] - scaled[i - 1]);
  }
  const W = Math.min(1, Math.max(0, (b * b) / ss));
  const w1 = Math.max(1e-15, 1 - W);

  // Royston's p-value transformation
  const c3 = [0.544, -0.39978, 0.025054, -0.0006714];
  const c4 = [1.3822, -0.77857, 0.062767, -0.0020322];
  const c5 = [-1.5861, -0.31082, -0.083751, 0.0038915];
  const c6 = [-0.4803, -0.082676, 0.0030302];
  const g = [-2.273, 0.459];

  let y = Math.log(w1);
  let mu: number;
  let sigma: number;

  if (n <= 11) {
    const gamma = poly(g, n);
    if (y >= gamma) {
      return {
        method: 'Shapiro-Wilk',
        stat: W,
        pValue: 1e-16,
        isNormal: false,
        message: `Deviates from normality (W = ${W.toFixed(4)}, p < 0.0001)`,
      };
    }
    y = -Math.log(gamma - y);
    mu = poly(c3, n);
    sigma = Math.exp(poly(c4, n));
  } else {
    const xx = Math.log(n);
    mu = poly(c5, xx);
    sigma = Math.exp(poly(c6, xx));
  }

  const z = (y - mu) / sigma;
  const pValue = Math.max(0, Math.min(1, normalSF(z)));

  return {
    method: 'Shapiro-Wilk',
    stat: W,
    pValue,
    isNormal: pValue > 0.05,
    message:
      pValue > 0.05
        ? `Consistent with normality (W = ${W.toFixed(4)}, p = ${pValue.toFixed(4)})`
        : `Deviates from normality (W = ${W.toFixed(4)}, p = ${pValue.toFixed(4)})`,
  };
}

/** D'Agostino-Pearson omnibus K^2 test (n >= 8) */
export function dagostinoPearson(arr: number[]): NormalityResult {
  const n = arr.length;
  if (n < 8) {
    return {
      method: 'Insufficient n',
      stat: NaN,
      pValue: NaN,
      isNormal: null,
      message: "D'Agostino-Pearson requires n >= 8",
    };
  }
  const m = mean(arr);
  let m2 = 0;
  let m3 = 0;
  let m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = arr[i] - m;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  m2 /= n;
  m3 /= n;
  m4 /= n;

  if (m2 === 0) {
    return {
      method: "D'Agostino-Pearson",
      stat: 0,
      pValue: 1,
      isNormal: true,
      message: 'Zero variance data',
    };
  }

  const skew = m3 / Math.pow(m2, 1.5);
  const kurt = m4 / Math.pow(m2, 2) - 3;

  const Y = skew * Math.sqrt(((n + 1) * (n + 3)) / (6 * (n - 2)));
  const beta2b2 =
    (3 * (n * n + 27 * n - 70) * (n + 1) * (n + 3)) /
    ((n - 2) * (n + 5) * (n + 7) * (n + 9));
  const W2 = Math.sqrt(2 * beta2b2 - 2) - 1;
  const delta = 1 / Math.sqrt(Math.log(Math.sqrt(W2)));
  const alpha = Math.sqrt(2 / (W2 - 1));
  const Z1 = delta * Math.log(Y / alpha + Math.sqrt((Y / alpha) * (Y / alpha) + 1));

  const meanK = (3 * (n - 1)) / (n + 1);
  const varK = (24 * n * (n - 2) * (n - 3)) / (Math.pow(n + 1, 2) * (n + 3) * (n + 5));
  const standardKurt = (kurt + 3 - meanK) / Math.sqrt(varK);
  const beta1g2 =
    ((6 * (n * n - 5 * n + 2)) / ((n + 7) * (n + 9))) *
    Math.sqrt((6 * (n + 3) * (n + 5)) / (n * (n - 2) * (n - 3)));
  const A = 6 + (8 / beta1g2) * (2 / beta1g2 + Math.sqrt(1 + 4 / (beta1g2 * beta1g2)));
  const denom = 1 + standardKurt * Math.sqrt(2 / (A - 4));
  const posVal = (1 - 2 / A) / denom;
  const cubeRoot = Math.cbrt(posVal);
  const Z2 = (1 - 2 / (9 * A) - cubeRoot) / Math.sqrt(2 / (9 * A));

  const K2 = Z1 * Z1 + Z2 * Z2;
  const pValue = Math.max(0, Math.min(1, chiSquareSF(K2, 2)));

  return {
    method: "D'Agostino-Pearson",
    stat: K2,
    pValue,
    isNormal: pValue > 0.05,
    message:
      pValue > 0.05
        ? `Consistent with normality (K² = ${K2.toFixed(3)}, p = ${pValue.toFixed(4)})`
        : `Deviates from normality (K² = ${K2.toFixed(3)}, p = ${pValue.toFixed(4)})`,
  };
}

/** Default normality check: uses Shapiro-Wilk (gold standard for academic n = 3..5000) */
export function checkNormality(arr: number[]): NormalityResult {
  return shapiroWilk(arr);
}

/**
 * Levene's / Brown-Forsythe test for homogeneity of variance.
 * Defaults to center = 'median' (Brown-Forsythe), matching SciPy scipy.stats.levene().
 */
export function leveneTest(
  groups: number[][],
  center: 'median' | 'mean' = 'median'
): LeveneResult | null {
  const valid = groups.filter((g) => g.length >= 2);
  const k = valid.length;
  if (k < 2) return null;

  const zGroups = valid.map((g) => {
    const c = center === 'median' ? median(g) : mean(g);
    return g.map((x) => Math.abs(x - c));
  });

  const allZ = zGroups.flat();
  const N = allZ.length;
  if (N <= k) return null;

  const grandMean = mean(allZ);
  let ssBetween = 0;
  let ssWithin = 0;

  for (const zg of zGroups) {
    const gm = mean(zg);
    ssBetween += zg.length * (gm - grandMean) * (gm - grandMean);
    for (const z of zg) {
      ssWithin += (z - gm) * (z - gm);
    }
  }

  const dfBetween = k - 1;
  const dfWithin = N - k;
  const msBetween = ssBetween / dfBetween;
  const msWithin = ssWithin / dfWithin;
  const stat = msWithin === 0 ? 0 : msBetween / msWithin;
  const pValue = msWithin === 0 ? NaN : Math.max(0, Math.min(1, fSF(stat, dfBetween, dfWithin)));

  return {
    stat,
    dfBetween,
    dfWithin,
    pValue,
    equalVariance: Number.isFinite(pValue) ? pValue > 0.05 : null,
    message: !Number.isFinite(pValue)
      ? 'Variance test undefined: no spread in absolute deviations'
      : pValue > 0.05
        ? `Variances appear homogeneous (Levene F = ${stat.toFixed(3)}, p = ${pValue.toFixed(4)})`
        : `Unequal variances detected (Levene F = ${stat.toFixed(3)}, p = ${pValue.toFixed(4)})`,
  };
}

/**
 * Two-sided Grubbs' test for outliers (iterative up to floor(n/4) max flags).
 * Ideal for small wet-lab replicate groups (n >= 3).
 */
export function grubbsOutliers(arr: number[], alpha = 0.05): OutlierFlag[] {
  const flags: OutlierFlag[] = [];
  if (arr.length < 3) return flags;

  const indexed = arr.map((value, index) => ({ value, index }));
  const maxRemovals = Math.max(1, Math.floor(arr.length / 4));

  for (let step = 0; step < maxRemovals; step++) {
    const n = indexed.length;
    if (n < 3) break;

    const vals = indexed.map((item) => item.value);
    const m = mean(vals);
    const s = stdDev(vals, true);
    if (s === 0) break;

    let maxPos = 0;
    let maxAbsDev = -1;
    for (let i = 0; i < n; i++) {
      const dev = Math.abs(vals[i] - m);
      if (dev > maxAbsDev) {
        maxAbsDev = dev;
        maxPos = i;
      }
    }

    const G = maxAbsDev / s;
    const tCrit = tCriticalValue(n - 2, alpha / n); // two-sided Bonferroni t_{alpha/(2N), N-2}
    const gCrit = ((n - 1) / Math.sqrt(n)) * Math.sqrt((tCrit * tCrit) / (n - 2 + tCrit * tCrit));

    // Approximate two-sided p-value from G
    const ratio = (G * Math.sqrt(n)) / (n - 1);
    let pValue = 1;
    if (ratio < 1) {
      const tVal = Math.sqrt(((n - 2) * ratio * ratio) / (1 - ratio * ratio));
      pValue = Math.min(1, n * 2 * (1 - studentTCDF(tVal, n - 2)));
    } else {
      pValue = 0;
    }

    if (G > gCrit) {
      const flagged = indexed.splice(maxPos, 1)[0];
      flags.push({
        index: flagged.index,
        value: flagged.value,
        gStat: G,
        gCrit,
        pValue,
      });
    } else {
      break;
    }
  }

  return flags;
}

export interface EsdOutlier {
  index: number;
  value: number;
  /** R_i test statistic at the step this point was removed */
  stat: number;
  /** lambda_i critical value */
  crit: number;
}

export interface EsdResult {
  ran: boolean;
  reason?: string;
  outliers: EsdOutlier[];
  maxTested: number;
}

/**
 * Rosner's generalized ESD (extreme Studentized deviate) many-outlier test.
 * Unlike iterated Grubbs it is not fooled by masking: it computes R_1..R_r and
 * declares the largest i with R_i > lambda_i, so two adjacent outliers are found together.
 * Refuses to run below n = 7, where outlier tests have essentially no reliability.
 */
export function generalizedESD(arr: number[], alpha = 0.05, maxOutliers?: number): EsdResult {
  const n = arr.length;
  if (n < 7) {
    return {
      ran: false,
      reason: `n = ${n}: outlier tests are not reliable below n = 7, so none was run. Judge unusual values by assignable cause (pipetting, bubble, edge well), not by a test.`,
      outliers: [],
      maxTested: 0,
    };
  }
  const r = Math.max(1, Math.min(maxOutliers ?? Math.floor(n / 4), n - 3));
  const work = arr.map((value, index) => ({ value, index }));
  const steps: EsdOutlier[] = [];
  let lastSig = -1;
  for (let i = 1; i <= r; i++) {
    const vals = work.map((w) => w.value);
    const m = mean(vals);
    const s = stdDev(vals, true);
    if (!(s > 0)) break;
    let pos = 0;
    let maxDev = -1;
    for (let j = 0; j < vals.length; j++) {
      const d = Math.abs(vals[j] - m);
      if (d > maxDev) {
        maxDev = d;
        pos = j;
      }
    }
    const R = maxDev / s;
    const nn = n - i + 1;
    const p = 1 - alpha / (2 * nn);
    const t = studentTInvCDF(p, nn - 2);
    const lambda = ((nn - 1) * t) / Math.sqrt((nn - 2 + t * t) * nn);
    const removed = work.splice(pos, 1)[0];
    steps.push({ index: removed.index, value: removed.value, stat: R, crit: lambda });
    if (R > lambda) lastSig = i;
  }
  return { ran: true, outliers: lastSig > 0 ? steps.slice(0, lastSig) : [], maxTested: r };
}

/**
 * Normality diagnostic on pooled residuals (all observations, not per tiny group).
 * Returns 'Insufficient n' below 8 residuals instead of a meaningless "pass".
 */
export function residualNormality(residuals: number[]): NormalityResult {
  const finite = residuals.filter((v) => Number.isFinite(v));
  if (finite.length < 8) {
    return {
      method: 'Insufficient n',
      stat: NaN,
      pValue: NaN,
      isNormal: null,
      message: `Only ${finite.length} residuals: too few to assess normality. This is not a pass; rely on how this assay usually behaves.`,
    };
  }
  return shapiroWilk(finite);
}

