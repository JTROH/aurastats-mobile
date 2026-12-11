/**
 * Core mathematical special functions, exact CDFs, and inverse CDFs
 * implemented in pure TypeScript for 100% offline mobile execution.
 */

export function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.505632730149868e-7,
  ];
  const z1 = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) {
    x += p[i] / (z1 + i);
  }
  const t = z1 + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + Math.log(t) * (z1 + 0.5) - t + Math.log(x);
}

/** Regularized Incomplete Beta Function I_x(a, b) via Lentz's continued fraction */
export function betaInc(x: number, a: number, b: number): number {
  if (x < 0 || x > 1) return NaN;
  if (x === 0) return 0;
  if (x === 1) return 1;

  if (x > (a + 1) / (a + b + 2)) {
    return 1 - betaInc(1 - x, b, a);
  }

  const lbeta = logGamma(a) + logGamma(b) - logGamma(a + b);
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lbeta) / a;

  const maxIterations = 300;
  const epsilon = 1e-12;
  const tiny = 1e-30;

  let f = 1.0;
  let c = 1.0;
  let d = 0.0;

  for (let i = 0; i <= maxIterations; i++) {
    const m = Math.floor(i / 2);
    let numerator: number;
    if (i === 0) {
      numerator = 1.0;
    } else if (i % 2 === 0) {
      numerator = (m * (b - m) * x) / ((a + 2.0 * m - 1.0) * (a + 2.0 * m));
    } else {
      numerator = -((a + m) * (a + b + m) * x) / ((a + 2.0 * m) * (a + 2.0 * m + 1.0));
    }

    d = 1.0 + numerator * d;
    if (Math.abs(d) < tiny) d = tiny;
    d = 1.0 / d;

    c = 1.0 + numerator / c;
    if (Math.abs(c) < tiny) c = tiny;

    const cd = c * d;
    f *= cd;

    if (Math.abs(1.0 - cd) < epsilon) {
      return front * (f - 1.0);
    }
  }

  return front * (f - 1.0);
}

/** Regularized Lower Incomplete Gamma Function P(a, x) */
export function gammaInc(a: number, x: number): number {
  if (x < 0 || a <= 0) return NaN;
  if (x === 0) return 0;

  const lgamma = logGamma(a);

  if (x < a + 1) {
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 300; n++) {
      term = (term * x) / (a + n);
      sum += term;
      if (Math.abs(term) < sum * 1e-15) break;
    }
    return Math.exp(a * Math.log(x) - x - lgamma) * sum;
  } else {
    // Lentz's method for Q(a, x) = 1 - P(a, x)
    const tiny = 1e-30;
    let b = x + 1 - a;
    let c = 1 / tiny;
    let d = 1 / b;
    let h = d;
    for (let i = 1; i <= 300; i++) {
      const an = -i * (i - a);
      b += 2;
      d = an * d + b;
      if (Math.abs(d) < tiny) d = tiny;
      c = b + an / c;
      if (Math.abs(c) < tiny) c = tiny;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 1e-15) break;
    }
    const q = Math.exp(-x + a * Math.log(x) - lgamma) * h;
    return Math.max(0, Math.min(1, 1 - q));
  }
}

/** Error function erf(x) — Abramowitz & Stegun 7.1.26 (max error 1.5e-7) */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

/** Standard Normal PDF */
export function normalPDF(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

/** Standard Normal CDF */
export function normalCDF(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/** Inverse Standard Normal CDF (Acklam's rational approximation, accuracy < 1.15e-9) */
export function normalInvCDF(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;

  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2,
    -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

/** Student's t CDF */
export function studentTCDF(t: number, df: number): number {
  if (df <= 0) return NaN;
  const x = df / (df + t * t);
  const prob = betaInc(x, df / 2, 0.5);
  return t >= 0 ? 1 - 0.5 * prob : 0.5 * prob;
}

/**
 * Exact Inverse Student's t CDF via bracketing + bisection.
 * Accurate even for small df (df = 1, 2, 3), critical for n = 3-6 wet-lab replicates.
 */
export function studentTInvCDF(p: number, df: number): number {
  if (df <= 0 || p <= 0 || p >= 1) return NaN;
  if (p === 0.5) return 0;
  if (p < 0.5) return -studentTInvCDF(1 - p, df);
  if (df > 1e6) return normalInvCDF(p);

  let lo = 0;
  let hi = Math.max(2, normalInvCDF(p) * 2);
  while (studentTCDF(hi, df) < p && hi < 1e8) {
    hi *= 2;
  }

  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (studentTCDF(mid, df) < p) {
      lo = mid;
    } else {
      hi = mid;
    }
    if (hi - lo < 1e-11) break;
  }
  return 0.5 * (lo + hi);
}

/** Two-tailed t critical value for significance level alpha (e.g. alpha = 0.05 -> 95% CI) */
export function tCriticalValue(df: number, alpha = 0.05): number {
  if (df <= 0) return normalInvCDF(1 - alpha / 2);
  return studentTInvCDF(1 - alpha / 2, df);
}

/** F-Distribution CDF */
export function fCDF(fVal: number, df1: number, df2: number): number {
  if (fVal <= 0 || df1 <= 0 || df2 <= 0) return 0;
  const x = (df1 * fVal) / (df1 * fVal + df2);
  return betaInc(x, df1 / 2, df2 / 2);
}

/** Chi-Square CDF */
export function chiSquareCDF(x: number, df: number): number {
  if (x <= 0 || df <= 0) return 0;
  return gammaInc(df / 2, x / 2);
}

/**
 * 16-point Gauss-Legendre nodes and weights on [-1, 1]
 * Used for exact Studentized Range (Tukey HSD) and Dunnett numerical integration.
 */
const GL16_X = [
  -0.9894009349916499, -0.9445750230732326, -0.8656312023878318, -0.755404408355003,
  -0.6178762444026438, -0.4580167776572274, -0.2816035507792589, -0.0950125098376374,
  0.0950125098376374, 0.2816035507792589, 0.4580167776572274, 0.6178762444026438,
  0.755404408355003, 0.8656312023878318, 0.9445750230732326, 0.9894009349916499,
];
const GL16_W = [
  0.0271524594117541, 0.0622535239386479, 0.0951585116824928, 0.1246289712555339,
  0.1495959888165767, 0.1691565193950025, 0.1826034150449236, 0.1894506104550685,
  0.1894506104550685, 0.1826034150449236, 0.1691565193950025, 0.1495959888165767,
  0.1246289712555339, 0.0951585116824928, 0.0622535239386479, 0.0271524594117541,
];

/**
 * Exact CDF of the range of k i.i.d. N(0,1) variables: P(max - min <= w)
 * = k * integral_{-inf}^{inf} phi(z) * (Phi(z + w) - Phi(z))^{k - 1} dz
 */
function normalRangeCDF(w: number, k: number): number {
  if (w <= 0) return 0;
  // Integrate z over [-8, 8] split into 4 sub-intervals using 16-pt Gauss-Legendre
  const segments = [-8, -3, 0, 3, 8];
  let total = 0;
  for (let s = 0; s < segments.length - 1; s++) {
    const a = segments[s];
    const b = segments[s + 1];
    const half = 0.5 * (b - a);
    const mid = 0.5 * (a + b);
    let sub = 0;
    for (let i = 0; i < GL16_X.length; i++) {
      const z = mid + half * GL16_X[i];
      const diff = Math.max(0, normalCDF(z + w) - normalCDF(z));
      sub += GL16_W[i] * normalPDF(z) * Math.pow(diff, k - 1);
    }
    total += half * sub;
  }
  return Math.max(0, Math.min(1, k * total));
}

/**
 * Upper-tail p-value for the Studentized Range distribution Q(k, df):
 * P(Q >= q) = 1 - integral_0^inf P(Range_k <= q * s) * f_S(s) ds,
 * where S = sqrt(chi2_df / df). Matches R ptukey(q, k, df, lower.tail = FALSE).
 */
export function studentizedRangePValue(q: number, k: number, df: number): number {
  if (q <= 0) return 1;
  if (k < 2 || df <= 0) return NaN;
  if (df > 500) {
    return Math.max(0, Math.min(1, 1 - normalRangeCDF(q, k)));
  }

  const halfDf = df / 2;
  const logConst =
    Math.log(2) + halfDf * Math.log(halfDf) - logGamma(halfDf);

  // s peaks near 1; integrate over s in [0, sMax] split into sub-intervals
  const sMax = Math.max(3.5, 1 + 8 / Math.sqrt(df));
  const cuts = [0, 0.4, 0.8, 1.2, 1.8, 2.6, sMax].filter((v, i, arr) => i === 0 || v > arr[i - 1]);

  let cdf = 0;
  for (let seg = 0; seg < cuts.length - 1; seg++) {
    const a = cuts[seg];
    const b = cuts[seg + 1];
    const half = 0.5 * (b - a);
    const mid = 0.5 * (a + b);
    let sub = 0;
    for (let i = 0; i < GL16_X.length; i++) {
      const s = mid + half * GL16_X[i];
      if (s <= 0) continue;
      const logFs = logConst + (df - 1) * Math.log(s) - halfDf * s * s;
      const fs = Math.exp(logFs);
      if (fs < 1e-18) continue;
      sub += GL16_W[i] * fs * normalRangeCDF(q * s, k);
    }
    cdf += half * sub;
  }

  return Math.max(0, Math.min(1, 1 - cdf));
}

/**
 * Exact Noncentral Student's t CDF: P(T_{df, ncp} <= x)
 * = integral_0^inf Phi(x * s - ncp) * f_S(s) ds, where S = sqrt(chi2_df / df).
 * Matches SciPy scipy.stats.nct.cdf() and G*Power.
 */
export function noncentralTCDF(x: number, df: number, ncp: number): number {
  if (df <= 0) return NaN;
  if (ncp === 0) return studentTCDF(x, df);
  if (df > 500) return normalCDF(x - ncp);

  const halfDf = df / 2;
  const logConst = Math.log(2) + halfDf * Math.log(halfDf) - logGamma(halfDf);
  const sMax = Math.max(3.5, 1 + 8 / Math.sqrt(df));
  const cuts = [0, 0.35, 0.7, 1.0, 1.35, 1.9, 2.7, sMax].filter(
    (v, i, arr) => i === 0 || v > arr[i - 1]
  );

  let cdf = 0;
  for (let seg = 0; seg < cuts.length - 1; seg++) {
    const a = cuts[seg];
    const b = cuts[seg + 1];
    const half = 0.5 * (b - a);
    const mid = 0.5 * (a + b);
    let sub = 0;
    for (let i = 0; i < GL16_X.length; i++) {
      const s = mid + half * GL16_X[i];
      if (s <= 0) continue;
      const fs = Math.exp(logConst + (df - 1) * Math.log(s) - halfDf * s * s);
      if (fs < 1e-18) continue;
      sub += GL16_W[i] * fs * normalCDF(x * s - ncp);
    }
    cdf += half * sub;
  }
  return Math.max(0, Math.min(1, cdf));
}

/** Inverse F-distribution CDF via bracketing + bisection */
export function fInvCDF(p: number, df1: number, df2: number): number {
  if (df1 <= 0 || df2 <= 0 || p <= 0 || p >= 1) return NaN;
  let lo = 0;
  let hi = 4;
  while (fCDF(hi, df1, df2) < p && hi < 1e8) {
    hi *= 2;
  }
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (fCDF(mid, df1, df2) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-10) break;
  }
  return 0.5 * (lo + hi);
}

/**
 * Exact Noncentral F CDF via Poisson-weighted series of regularized incomplete beta.
 * Matches SciPy scipy.stats.ncf.cdf() and G*Power.
 */
export function noncentralFCDF(
  fVal: number,
  df1: number,
  df2: number,
  lambda: number
): number {
  if (fVal <= 0) return 0;
  if (lambda <= 0) return fCDF(fVal, df1, df2);
  const x = (df1 * fVal) / (df1 * fVal + df2);
  const halfLam = lambda / 2;

  // Center series near Poisson mode k0 = floor(halfLam) to avoid underflow for large lambda
  const k0 = Math.floor(halfLam);
  const logP0 = -halfLam + k0 * Math.log(halfLam) - logGamma(k0 + 1);
  const p0 = Math.exp(logP0);

  let total = p0 * betaInc(x, df1 / 2 + k0, df2 / 2);

  // Sum upwards from k0 + 1
  let pk = p0;
  for (let k = k0 + 1; k <= k0 + 250; k++) {
    pk *= halfLam / k;
    const term = pk * betaInc(x, df1 / 2 + k, df2 / 2);
    total += term;
    if (pk < 1e-14 && term < 1e-14) break;
  }

  // Sum downwards from k0 - 1
  pk = p0;
  for (let k = k0 - 1; k >= 0; k--) {
    pk *= (k + 1) / halfLam;
    const term = pk * betaInc(x, df1 / 2 + k, df2 / 2);
    total += term;
    if (pk < 1e-14 && term < 1e-14) break;
  }

  return Math.max(0, Math.min(1, total));
}

/** Format p-value significance stars following GraphPad Prism / journal convention */
export function formatStars(p: number): string {
  if (!Number.isFinite(p)) return '—';
  if (p < 0.0001) return '****';
  if (p < 0.001) return '***';
  if (p < 0.01) return '**';
  if (p < 0.05) return '*';
  return 'ns';
}
