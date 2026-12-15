/**
 * Calibration / dose-response fitting.
 *
 * - 4PL and 5PL logistic models in log10(EC50) parameterisation, optional 1/Y or 1/Y²
 *   weighting, optional fixed bottom/top. Levenberg-Marquardt with multi-start.
 * - Linear and quadratic standard curves with optional 1/X or 1/X² weighting.
 * - Back-calculation of unknowns WITH a 95% CI (delta method: parameter uncertainty +
 *   the unknown's own measurement noise), range checks against the standards, and
 *   %recovery of each standard back-calculated through the curve.
 */

import { mean } from './assumptions';
import { tCriticalValue, tTwoSidedP } from './distributions';
import type {
  BackCalcResult,
  Curve4PLResult,
  CurveOptions,
  LinearOptions,
  LinearRegressionResult,
  RecoveryRow,
} from './types';

/** 4PL / 5PL: y = bottom + (top - bottom) / (1 + 10^((log10EC50 - log10 x) * hill))^s */
export function eval4PL(x: number, bottom: number, top: number, log10Ec50: number, hillSlope: number, s = 1): number {
  if (x <= 0) return hillSlope >= 0 ? bottom : top;
  const expArg = Math.max(-50, Math.min(50, (log10Ec50 - Math.log10(x)) * hillSlope));
  return bottom + (top - bottom) / Math.pow(1 + Math.pow(10, expArg), s);
}

export function invertMatrix(mat: number[][]): number[][] | null {
  const n = mat.length;
  const aug = mat.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > maxVal) {
        maxVal = Math.abs(aug[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-300) return null;
    if (pivotRow !== col) [aug[col], aug[pivotRow]] = [aug[pivotRow], aug[col]];
    const pivot = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= pivot;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j++) aug[r][j] -= factor * aug[col][j];
    }
  }
  return aug.map((row) => row.slice(n));
}

/** Invert a symmetric positive (semi)definite matrix after diagonal scaling (better conditioning) */
function invertScaled(A: number[][]): number[][] | null {
  const n = A.length;
  const d = A.map((r, i) => (r[i] > 0 ? 1 / Math.sqrt(r[i]) : 1));
  const S = A.map((r, i) => r.map((v, j) => v * d[i] * d[j]));
  const inv = invertMatrix(S);
  if (!inv) return null;
  return inv.map((r, i) => r.map((v, j) => v * d[i] * d[j]));
}

type ModelFn = (x: number, p: number[]) => number;

interface NlsFit {
  params: number[];
  wssr: number;
  cov: number[][] | null; // covariance of free params (in full-param index space; fixed = 0)
  iters: number;
  df: number;
  s2: number;
}

/** Weighted Levenberg-Marquardt for a small parameter vector; `free` marks estimated params */
function levenbergMarquardt(
  xs: number[],
  ys: number[],
  w: number[],
  f: ModelFn,
  start: number[],
  free: boolean[],
  valid: (p: number[]) => boolean
): NlsFit {
  const n = xs.length;
  const P = start.length;
  const idx = free.map((fr, i) => (fr ? i : -1)).filter((i) => i >= 0);
  const q = idx.length;
  const wssrOf = (p: number[]) => {
    if (!valid(p)) return Infinity;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const r = ys[i] - f(xs[i], p);
      s += w[i] * r * r;
    }
    return Number.isFinite(s) ? s : Infinity;
  };
  const jac = (p: number[]) => {
    const J: number[][] = Array.from({ length: n }, () => new Array<number>(q).fill(0));
    idx.forEach((pi, c) => {
      const h = Math.max(1e-7, Math.abs(p[pi]) * 1e-6);
      const pp = [...p];
      const pm = [...p];
      pp[pi] += h;
      pm[pi] -= h;
      for (let i = 0; i < n; i++) J[i][c] = (f(xs[i], pp) - f(xs[i], pm)) / (2 * h);
    });
    return J;
  };
  let p = [...start];
  let cur = wssrOf(p);
  let lambda = 1e-3;
  let iters = 0;
  for (let it = 0; it < 300; it++) {
    iters = it + 1;
    const J = jac(p);
    const JtJ = Array.from({ length: q }, () => new Array<number>(q).fill(0));
    const Jtr = new Array<number>(q).fill(0);
    for (let i = 0; i < n; i++) {
      const r = ys[i] - f(xs[i], p);
      for (let a = 0; a < q; a++) {
        Jtr[a] += w[i] * J[i][a] * r;
        for (let b = 0; b < q; b++) JtJ[a][b] += w[i] * J[i][a] * J[i][b];
      }
    }
    const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v + lambda * Math.max(v, 1e-12) : v)));
    const inv = invertScaled(A);
    if (!inv) {
      lambda *= 10;
      if (lambda > 1e12) break;
      continue;
    }
    const delta = inv.map((row) => row.reduce((acc, v, b) => acc + v * Jtr[b], 0));
    const cand = [...p];
    idx.forEach((pi, c) => (cand[pi] += delta[c]));
    const cs = wssrOf(cand);
    if (cs < cur) {
      const rel = (cur - cs) / Math.max(cur, 1e-300);
      p = cand;
      cur = cs;
      lambda = Math.max(1e-10, lambda * 0.3);
      if (rel < 1e-14) break;
    } else {
      lambda *= 4;
      if (lambda > 1e12) break;
    }
  }
  const df = n - q;
  const s2 = df > 0 ? cur / df : NaN;
  // covariance s^2 (J^T W J)^-1 at the optimum
  const J = jac(p);
  const JtJ = Array.from({ length: q }, () => new Array<number>(q).fill(0));
  for (let i = 0; i < n; i++)
    for (let a = 0; a < q; a++) for (let b = 0; b < q; b++) JtJ[a][b] += w[i] * J[i][a] * J[i][b];
  const inv = invertScaled(JtJ);
  let cov: number[][] | null = null;
  if (inv && df > 0) {
    cov = Array.from({ length: P }, () => new Array<number>(P).fill(0));
    idx.forEach((pi, a) => idx.forEach((pj, b) => ((cov as number[][])[pi][pj] = s2 * inv[a][b])));
  }
  return { params: p, wssr: cur, cov, iters, df, s2 };
}

function weightsFor(ys: number[], scheme: string): { w: number[]; error?: string } {
  if (scheme === 'none') return { w: ys.map(() => 1) };
  if (ys.some((y) => !(Math.abs(y) > 0))) return { w: [], error: `${scheme} weighting needs non-zero responses` };
  return { w: ys.map((y) => (scheme === '1/Y' ? 1 / Math.abs(y) : 1 / (y * y))) };
}

function failedCurve(message: string): Curve4PLResult {
  return {
    success: false,
    message,
    iterations: 0,
    bottom: NaN,
    top: NaN,
    ec50: NaN,
    log10Ec50: NaN,
    hillSlope: NaN,
    ssr: NaN,
    r2: NaN,
    rmse: NaN,
    ci95: { bottom: [NaN, NaN], top: [NaN, NaN], log10Ec50: [NaN, NaN], ec50: [NaN, NaN], hillSlope: [NaN, NaN] },
    predict: () => NaN,
    interpolateX: () => null,
  };
}

/** Group replicate responses by unique standard concentration */
function standardsTable(xs: number[], ys: number[]): { x: number; meanY: number; n: number }[] {
  const map = new Map<number, number[]>();
  xs.forEach((x, i) => {
    if (!map.has(x)) map.set(x, []);
    (map.get(x) as number[]).push(ys[i]);
  });
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([x, v]) => ({ x, meanY: mean(v), n: v.length }));
}

/**
 * Generic delta-method back-calculation: x̂ = g(theta, y0) on log10(x) scale,
 * Var = grad_theta' Cov grad_theta + (dg/dy)^2 * sigma_y^2 / m
 */
function deltaBackCalc(
  y0: number,
  m: number,
  params: number[],
  cov: number[][] | null,
  invert: (y: number, p: number[]) => number | null, // returns x
  sigmaY2At: (y: number) => number,
  df: number,
  logScale: boolean,
  range: [number, number],
  describe: (x: number) => BackCalcResult['status'] | null
): BackCalcResult {
  const x = invert(y0, params);
  if (x === null || !Number.isFinite(x)) {
    return { x: null, ciLower: null, ciUpper: null, status: 'outside-asymptotes', message: 'Response is outside the curve’s asymptotes: no concentration corresponds to it.' };
  }
  if (logScale && !(x > 0)) {
    return { x: null, ciLower: null, ciUpper: null, status: 'invalid', message: 'Back-calculated concentration is not positive.' };
  }
  const g = (p: number[], y: number) => {
    const v = invert(y, p);
    if (v === null || !Number.isFinite(v) || (logScale && !(v > 0))) return NaN;
    return logScale ? Math.log10(v) : v;
  };
  const g0 = g(params, y0);
  let varG = 0;
  if (cov) {
    const grad = params.map((pv, i) => {
      if (cov[i][i] === 0) return 0;
      const h = Math.max(1e-7, Math.abs(pv) * 1e-6);
      const pp = [...params];
      const pm = [...params];
      pp[i] += h;
      pm[i] -= h;
      return (g(pp, y0) - g(pm, y0)) / (2 * h);
    });
    for (let i = 0; i < params.length; i++) for (let j = 0; j < params.length; j++) varG += grad[i] * cov[i][j] * grad[j];
  }
  const hy = Math.max(1e-9, Math.abs(y0) * 1e-6);
  const dgdy = (g(params, y0 + hy) - g(params, y0 - hy)) / (2 * hy);
  varG += dgdy * dgdy * (sigmaY2At(y0) / Math.max(1, m));
  const t = tCriticalValue(df, 0.05);
  const half = t * Math.sqrt(Math.max(0, varG));
  let lo: number | null = logScale ? Math.pow(10, g0 - half) : g0 - half;
  let hi: number | null = logScale ? Math.pow(10, g0 + half) : g0 + half;
  if (!Number.isFinite(lo as number) || !Number.isFinite(hi as number)) {
    lo = null;
    hi = null;
  }
  const extrap = x < range[0] * (1 - 1e-9) || x > range[1] * (1 + 1e-9);
  const special = describe(x);
  const status: BackCalcResult['status'] = extrap ? 'extrapolated' : special ?? 'ok';
  const message =
    status === 'extrapolated'
      ? `Extrapolated: outside the standards (${fmt(range[0])} to ${fmt(range[1])}). Dilute or concentrate the sample and re-run; do not report this value.`
      : status === 'near-asymptote'
        ? 'Near a plateau of the curve: small response changes mean large concentration changes, so precision is poor (see the CI).'
        : 'Within the calibrated range.';
  return { x, ciLower: lo, ciUpper: hi, status, message };
}

function fmt(v: number): string {
  return Number(v.toPrecision(4)).toString();
}

/** Fit a 4PL or 5PL dose-response / ELISA standard curve */
export function fit4PL(xRaw: number[], yRaw: number[], options: Partial<CurveOptions> = {}): Curve4PLResult {
  const opts: CurveOptions = { model: '4PL', weighting: 'none', fixBottom: null, fixTop: null, ...options };
  const xs: number[] = [];
  const ys: number[] = [];
  let droppedNonPositive = 0;
  for (let i = 0; i < Math.min(xRaw.length, yRaw.length); i++) {
    if (Number.isFinite(xRaw[i]) && Number.isFinite(yRaw[i])) {
      if (xRaw[i] > 0) {
        xs.push(xRaw[i]);
        ys.push(yRaw[i]);
      } else droppedNonPositive++;
    }
  }
  const is5 = opts.model === '5PL';
  const nFree = (is5 ? 5 : 4) - (opts.fixBottom != null ? 1 : 0) - (opts.fixTop != null ? 1 : 0);
  const n = xs.length;
  if (n < nFree + 1) {
    return failedCurve(`Need at least ${nFree + 1} points with concentration > 0 to fit a ${opts.model} curve (have ${n}).`);
  }
  const { w, error } = weightsFor(ys, opts.weighting);
  if (error) return failedCurve(error);

  const order = xs.map((x, i) => ({ lx: Math.log10(x), y: ys[i] })).sort((a, b) => a.lx - b.lx);
  const kEnd = Math.max(1, Math.floor(n * 0.2));
  const yStart = mean(order.slice(0, kEnd).map((p) => p.y));
  const yEnd = mean(order.slice(-kEnd).map((p) => p.y));
  const increasing = yEnd >= yStart;
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const yMid = 0.5 * (yMin + yMax);
  let lec = mean(order.map((p) => p.lx));
  let best = Infinity;
  for (const p of order) {
    if (Math.abs(p.y - yMid) < best) {
      best = Math.abs(p.y - yMid);
      lec = p.lx;
    }
  }
  const model: ModelFn = (x, p) => eval4PL(x, p[0], p[1], p[2], p[3], is5 ? p[4] : 1);
  const valid = (p: number[]) => p.every(Number.isFinite) && Math.abs(p[3]) <= 30 && (!is5 || (p[4] > 0.05 && p[4] < 20));
  const free = [opts.fixBottom == null, opts.fixTop == null, true, true, ...(is5 ? [true] : [])];
  const sign = increasing ? 1 : -1;
  const b0 = opts.fixBottom ?? (increasing ? yMin : yMin);
  const t0 = opts.fixTop ?? (increasing ? yMax : yMax);
  const starts = [
    [b0, t0, lec, sign * 1],
    [b0, t0, lec, sign * 2],
    [b0, t0, mean(order.map((p) => p.lx)), sign * 0.7],
    [b0, t0, lec - 0.5, sign * 1.5],
    [b0, t0, lec + 0.5, sign * 1.5],
  ].map((s) => (is5 ? [...s, 1] : s));
  let fit: NlsFit | null = null;
  for (const s of starts) {
    const f = levenbergMarquardt(xs, ys, w, model, s, free, valid);
    if (!fit || f.wssr < fit.wssr) fit = f;
  }
  if (!fit || !Number.isFinite(fit.wssr)) return failedCurve('The curve fit did not converge. Check that concentrations span the transition.');

  let [bottom, top, log10Ec50, hill] = fit.params;
  const sAsym = is5 ? fit.params[4] : 1;
  let cov = fit.cov;
  // Canonicalise 4PL so bottom <= top (identical curve with the Hill slope sign flipped)
  if (!is5 && bottom > top) {
    [bottom, top] = [top, bottom];
    hill = -hill;
    if (cov) {
      const perm = [1, 0, 2, 3];
      cov = perm.map((i) => perm.map((j) => (cov as number[][])[i][j]));
      cov[3] = cov[3].map((v, j) => (j === 3 ? v : -v));
      cov.forEach((row, i) => i !== 3 && (row[3] = -row[3]));
    }
  }
  const params = is5 ? [bottom, top, log10Ec50, hill, sAsym] : [bottom, top, log10Ec50, hill];
  const ssr = xs.reduce((acc, x, i) => acc + (ys[i] - model(x, params)) ** 2, 0);
  const yMean = mean(ys);
  const sst = ys.reduce((acc, y) => acc + (y - yMean) ** 2, 0);
  const df = Math.max(1, fit.df);
  const tCrit = tCriticalValue(df, 0.05);
  const se = params.map((_, i) => (cov ? Math.sqrt(Math.max(0, cov[i][i])) : NaN));
  const ci = (i: number): [number, number] => [params[i] - tCrit * se[i], params[i] + tCrit * se[i]];

  const invert = (y: number, p: number[]): number | null => {
    const [bt, tp, le, h] = p;
    const s = is5 ? p[4] : 1;
    if (h === 0) return null;
    const frac = (tp - bt) / (y - bt);
    if (!(frac > 0)) return null;
    const inner = Math.pow(frac, 1 / s) - 1;
    if (!(inner > 0)) return null;
    return Math.pow(10, le - Math.log10(inner) / h);
  };
  const s2 = fit.s2;
  const sigmaY2At = (y: number) => {
    if (opts.weighting === 'none') return s2;
    const wy = opts.weighting === '1/Y' ? 1 / Math.abs(y) : 1 / (y * y);
    return s2 / wy;
  };
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const lo = Math.min(bottom, top);
  const span = Math.abs(top - bottom);
  const backCalc = (y0: number, m = 1): BackCalcResult =>
    deltaBackCalc(y0, m, params, cov, invert, sigmaY2At, df, true, [xMin, xMax], () => {
      const frac = (y0 - lo) / span;
      return frac < 0.05 || frac > 0.95 ? 'near-asymptote' : null;
    });

  const recovery: RecoveryRow[] = standardsTable(xs, ys).map((s) => {
    const xb = invert(s.meanY, params);
    const rec = xb !== null && Number.isFinite(xb) ? (xb / s.x) * 100 : null;
    return { x: s.x, meanY: s.meanY, backCalcX: xb, recoveryPct: rec, pass: rec === null ? null : rec >= 80 && rec <= 120 };
  });

  const warnings: string[] = [];
  if (droppedNonPositive) warnings.push(`${droppedNonPositive} point(s) at concentration ≤ 0 (blanks) cannot be placed on a log axis and were left out of the fit.`);
  const dataSpan = yMax - yMin;
  if (opts.fixTop == null && (top > yMax + 0.2 * dataSpan || (top < yMin))) {
    warnings.push(`Top plateau (${fmt(top)}) is not defined by the data (highest response ${fmt(yMax)}). Extend the dose range or constrain Top.`);
  }
  if (opts.fixBottom == null && (bottom < yMin - 0.2 * dataSpan || bottom > yMax)) {
    warnings.push(`Bottom plateau (${fmt(bottom)}) is not defined by the data (lowest response ${fmt(yMin)}). Extend the dose range or constrain Bottom.`);
  }
  if (Number.isFinite(se[2]) && 2 * tCrit * se[2] > 1) {
    warnings.push('EC50 is poorly determined (95% CI spans more than 10-fold).');
  }
  if (log10Ec50 < Math.log10(xMin) || log10Ec50 > Math.log10(xMax)) {
    warnings.push('EC50 lies outside the tested concentrations: it is an extrapolation.');
  }
  const failRec = recovery.filter((r) => r.pass === false);
  if (failRec.length) {
    warnings.push(`${failRec.length} standard(s) back-calculate outside 80-120% recovery (${failRec.map((r) => `${fmt(r.x)}: ${r.recoveryPct === null ? 'n/a' : r.recoveryPct.toFixed(0) + '%'}`).join(', ')}). Consider weighting, 5PL, or masking that standard with a documented reason.`);
  }

  return {
    success: true,
    iterations: fit.iters,
    bottom,
    top,
    ec50: Math.pow(10, log10Ec50),
    log10Ec50,
    hillSlope: hill,
    asymmetry: is5 ? sAsym : undefined,
    ssr,
    r2: sst === 0 ? NaN : 1 - ssr / sst,
    rmse: Math.sqrt(ssr / df),
    ci95: {
      bottom: opts.fixBottom != null ? [bottom, bottom] : ci(0),
      top: opts.fixTop != null ? [top, top] : ci(1),
      log10Ec50: ci(2),
      ec50: [Math.pow(10, ci(2)[0]), Math.pow(10, ci(2)[1])],
      hillSlope: ci(3),
    },
    predict: (x: number) => model(x, params),
    interpolateX: (y: number) => invert(y, params),
    backCalc,
    model: opts.model,
    weighting: opts.weighting,
    standardsRange: [xMin, xMax],
    recovery,
    warnings,
  };
}

function rankArray(values: number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j < indexed.length - 1 && indexed[j + 1].v === indexed[i].v) j++;
    const avg = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) ranks[indexed[k].i] = avg;
    i = j + 1;
  }
  return ranks;
}

function pearsonCore(x: number[], y: number[]): { r: number; p: number } {
  const n = x.length;
  const mx = mean(x);
  const my = mean(y);
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
    sxy += (x[i] - mx) * (y[i] - my);
  }
  if (sxx === 0 || syy === 0) return { r: NaN, p: NaN };
  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  if (n <= 2) return { r, p: NaN };
  if (Math.abs(r) >= 1 - 1e-15) return { r, p: 0 };
  return { r, p: tTwoSidedP(r * Math.sqrt((n - 2) / (1 - r * r)), n - 2) };
}

function failedLinear(n: number, message: string): LinearRegressionResult {
  return {
    success: false,
    message,
    n,
    slope: NaN,
    intercept: NaN,
    r2: NaN,
    pearsonR: NaN,
    pearsonP: NaN,
    spearmanRho: NaN,
    spearmanP: NaN,
    slopeSE: NaN,
    interceptSE: NaN,
    slopeCI95: [NaN, NaN],
    rmse: NaN,
    predict: () => NaN,
    interpolateX: () => null,
  };
}

/** Weighted least squares via normal equations on a centred/scaled design (small p) */
function wls(X: number[][], y: number[], w: number[]) {
  const n = X.length;
  const p = X[0].length;
  const XtWX = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const XtWy = new Array<number>(p).fill(0);
  for (let i = 0; i < n; i++)
    for (let a = 0; a < p; a++) {
      XtWy[a] += w[i] * X[i][a] * y[i];
      for (let b = 0; b < p; b++) XtWX[a][b] += w[i] * X[i][a] * X[i][b];
    }
  const inv = invertScaled(XtWX);
  if (!inv) return null;
  const beta = inv.map((row) => row.reduce((acc, v, b) => acc + v * XtWy[b], 0));
  let wssr = 0;
  for (let i = 0; i < n; i++) {
    const r = y[i] - X[i].reduce((acc, v, a) => acc + v * beta[a], 0);
    wssr += w[i] * r * r;
  }
  const df = n - p;
  const s2 = wssr / df;
  return { beta, cov: inv.map((r) => r.map((v) => v * s2)), s2, df, wssr };
}

/** Linear or quadratic standard curve (Bradford, BCA, qPCR efficiency, XY correlation) */
export function fitLinear(xRaw: number[], yRaw: number[], options: Partial<LinearOptions> = {}): LinearRegressionResult {
  const opts: LinearOptions = { model: 'linear', weighting: 'none', ...options };
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < Math.min(xRaw.length, yRaw.length); i++) {
    if (Number.isFinite(xRaw[i]) && Number.isFinite(yRaw[i])) {
      xs.push(xRaw[i]);
      ys.push(yRaw[i]);
    }
  }
  const n = xs.length;
  const quad = opts.model === 'quadratic';
  const p = quad ? 3 : 2;
  if (n < p + 1) return failedLinear(n, `Need at least ${p + 1} valid (X, Y) pairs for a ${opts.model} fit.`);
  if (new Set(xs).size < p) return failedLinear(n, `Need at least ${p} distinct X values.`);
  if (opts.weighting !== 'none' && xs.some((x) => !(x > 0))) {
    return failedLinear(n, `${opts.weighting} weighting needs X > 0 (a zero standard would get infinite weight). Remove the blank or fit unweighted.`);
  }
  const w = xs.map((x) => (opts.weighting === '1/X' ? 1 / x : opts.weighting === '1/X2' ? 1 / (x * x) : 1));
  const X = xs.map((x) => (quad ? [1, x, x * x] : [1, x]));
  const fit = wls(X, ys, w);
  if (!fit) return failedLinear(n, 'Design matrix is singular.');
  const [b0, b1, b2 = 0] = fit.beta;
  const predict = (x: number) => b0 + b1 * x + b2 * x * x;
  const my = mean(ys);
  const ssr = xs.reduce((acc, x, i) => acc + (ys[i] - predict(x)) ** 2, 0);
  const syy = ys.reduce((acc, y) => acc + (y - my) ** 2, 0);
  const tCrit = tCriticalValue(fit.df, 0.05);
  const slopeSE = Math.sqrt(fit.cov[1][1]);
  const pearson = pearsonCore(xs, ys);
  const spearman = pearsonCore(rankArray(xs), rankArray(ys));
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);

  const invert = (y: number, beta: number[]): number | null => {
    const [c0, c1, c2 = 0] = beta;
    if (!quad || Math.abs(c2) < 1e-300) return c1 === 0 ? null : (y - c0) / c1;
    const disc = c1 * c1 - 4 * c2 * (c0 - y);
    if (disc < 0) return null;
    const r1 = (-c1 + Math.sqrt(disc)) / (2 * c2);
    const r2 = (-c1 - Math.sqrt(disc)) / (2 * c2);
    // choose the root on the monotone branch spanned by the standards
    const mid = 0.5 * (xMin + xMax);
    const inRange = [r1, r2].filter((r) => r >= xMin - (xMax - xMin) && r <= xMax + (xMax - xMin));
    if (!inRange.length) return Math.abs(r1 - mid) < Math.abs(r2 - mid) ? r1 : r2;
    return inRange.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
  };
  const sigmaY2At = (y: number) => {
    if (opts.weighting === 'none') return fit.s2;
    const x = invert(y, fit.beta) ?? mid0();
    const wx = opts.weighting === '1/X' ? 1 / Math.abs(x) : 1 / (x * x);
    return fit.s2 / wx;
  };
  const mid0 = () => 0.5 * (xMin + xMax);
  const backCalc = (y0: number, m = 1): BackCalcResult =>
    deltaBackCalc(y0, m, fit.beta, fit.cov, invert, sigmaY2At, fit.df, false, [xMin, xMax], () => null);

  const recovery: RecoveryRow[] = standardsTable(xs, ys).map((s) => {
    const xb = invert(s.meanY, fit.beta);
    const rec = s.x !== 0 && xb !== null ? (xb / s.x) * 100 : null;
    return { x: s.x, meanY: s.meanY, backCalcX: xb, recoveryPct: rec, pass: rec === null ? null : rec >= 80 && rec <= 120 };
  });
  const residuals = xs.map((x, i) => ({ x, resid: ys[i] - predict(x) }));

  const warnings: string[] = [];
  let curvatureP: number | null = null;
  // Curvature check: compare with quadratic when fitting a line
  if (!quad && n >= 5 && new Set(xs).size >= 3) {
    const qf = wls(xs.map((x) => [1, x, x * x]), ys, w);
    if (qf) {
      const tq = qf.beta[2] / Math.sqrt(qf.cov[2][2]);
      const pq = tTwoSidedP(tq, qf.df);
      if (Number.isFinite(pq)) curvatureP = pq;
      if (pq < 0.05) warnings.push(`Significant curvature (quadratic term ${pq < 0.0001 ? 'p < 0.0001' : `p = ${pq.toFixed(4)}`}). A straight line misplaces unknowns even when R² looks excellent. BCA or Bradford: run the standards again with new dilutions in a narrower range. Other assays: try the quadratic model or 4PL.`);
    }
  }
  const failRec = recovery.filter((r) => r.pass === false);
  if (failRec.length) {
    warnings.push(`${failRec.length} standard(s) back-calculate outside 80-120% recovery (${failRec.map((r) => `${fmt(r.x)}: ${(r.recoveryPct as number).toFixed(0)}%`).join(', ')}). Low standards are usually the first to fail: consider 1/X or 1/X² weighting.`);
  }

  return {
    success: true,
    n,
    slope: b1,
    intercept: b0,
    quadCoef: quad ? b2 : undefined,
    curvatureP,
    r2: syy === 0 ? NaN : 1 - ssr / syy,
    pearsonR: pearson.r,
    pearsonP: pearson.p,
    spearmanRho: spearman.r,
    spearmanP: spearman.p,
    slopeSE,
    interceptSE: Math.sqrt(fit.cov[0][0]),
    slopeCI95: [b1 - tCrit * slopeSE, b1 + tCrit * slopeSE],
    rmse: Math.sqrt(ssr / fit.df),
    predict,
    interpolateX: (y: number) => invert(y, fit.beta),
    backCalc,
    model: opts.model,
    weighting: opts.weighting,
    standardsRange: [xMin, xMax],
    recovery,
    warnings,
    residuals,
  };
}
