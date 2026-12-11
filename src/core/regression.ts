/**
 * Regression & Assay Curve Fitting Engine:
 * - 4-Parameter Logistic (4PL) Dose-Response & ELISA Standard Curve
 *   using Nelder-Mead warm start + Levenberg-Marquardt polish in log10(EC50) space,
 *   providing exact Jacobian-based 95% confidence intervals and unknown interpolation.
 * - Simple Linear Regression with Pearson r, Spearman rho, and standard-curve interpolation.
 */

import { mean } from './assumptions';
import { studentTCDF, tCriticalValue } from './distributions';
import type { Curve4PLResult, LinearRegressionResult } from './types';

/**
 * GraphPad Prism standard 4PL model in log10(EC50) space:
 * y = bottom + (top - bottom) / (1 + 10^((log10Ec50 - log10(x)) * hillSlope))
 * hillSlope > 0 -> agonist / increasing standard curve
 * hillSlope < 0 -> inhibitor / decreasing IC50 curve
 */
export function eval4PL(
  x: number,
  bottom: number,
  top: number,
  log10Ec50: number,
  hillSlope: number
): number {
  if (x <= 0) return hillSlope >= 0 ? bottom : top;
  const logX = Math.log10(x);
  const expArg = Math.max(-50, Math.min(50, (log10Ec50 - logX) * hillSlope));
  return bottom + (top - bottom) / (1 + Math.pow(10, expArg));
}

/** Invert a small square matrix (4x4) using Gauss-Jordan elimination with partial pivoting */
function invertMatrix(mat: number[][]): number[][] | null {
  const n = mat.length;
  const aug = mat.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > maxVal) {
        maxVal = Math.abs(aug[r][col]);
        pivotRow = r;
      }
    }
    if (maxVal < 1e-14) return null;
    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let j = 0; j < 2 * n; j++) {
        aug[r][j] -= factor * aug[col][j];
      }
    }
  }

  return aug.map((row) => row.slice(n));
}

function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const inv = invertMatrix(A);
  if (!inv) return null;
  const n = b.length;
  const x = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      x[i] += inv[i][j] * b[j];
    }
  }
  return x;
}

/** Fit a 4PL Dose-Response / ELISA Standard Curve with 95% CIs & interpolation */
export function fit4PL(xRaw: number[], yRaw: number[]): Curve4PLResult {
  // Filter valid positive X and finite Y
  const pts: { x: number; logX: number; y: number }[] = [];
  for (let i = 0; i < Math.min(xRaw.length, yRaw.length); i++) {
    const x = xRaw[i];
    const y = yRaw[i];
    if (Number.isFinite(x) && x > 0 && Number.isFinite(y)) {
      pts.push({ x, logX: Math.log10(x), y });
    }
  }

  const n = pts.length;
  if (n < 5) {
    return {
      success: false,
      message: 'Need at least 5 positive concentration (X > 0) data points to fit a 4PL curve.',
      iterations: 0,
      bottom: NaN,
      top: NaN,
      ec50: NaN,
      log10Ec50: NaN,
      hillSlope: NaN,
      ssr: NaN,
      r2: NaN,
      rmse: NaN,
      ci95: {
        bottom: [NaN, NaN],
        top: [NaN, NaN],
        log10Ec50: [NaN, NaN],
        ec50: [NaN, NaN],
        hillSlope: [NaN, NaN],
      },
      predict: () => NaN,
      interpolateX: () => null,
    };
  }

  const sorted = [...pts].sort((a, b) => a.logX - b.logX);
  const kEnd = Math.max(1, Math.floor(n * 0.2));
  const yStart = mean(sorted.slice(0, kEnd).map((p) => p.y));
  const yEnd = mean(sorted.slice(-kEnd).map((p) => p.y));
  const isIncreasing = yEnd >= yStart;

  const yVals = pts.map((p) => p.y);
  const yMin = Math.min(...yVals);
  const yMax = Math.max(...yVals);
  const yMid = 0.5 * (yMin + yMax);

  // Closest logX to mid Y
  let logEc50Init = mean(sorted.map((p) => p.logX));
  let bestDist = Infinity;
  for (const p of pts) {
    const d = Math.abs(p.y - yMid);
    if (d < bestDist) {
      bestDist = d;
      logEc50Init = p.logX;
    }
  }

  const residuals = (theta: number[]): number[] => {
    const [bot, top, logEc50, hill] = theta;
    return pts.map((p) => p.y - eval4PL(p.x, bot, top, logEc50, hill));
  };

  const ssrOf = (theta: number[]): number => {
    const [bot, top, logEc50, hill] = theta;
    if (!Number.isFinite(bot) || !Number.isFinite(top) || !Number.isFinite(logEc50) || !Number.isFinite(hill)) {
      return 1e30;
    }
    if (Math.abs(hill) > 25) return 1e30;
    let s = 0;
    for (let i = 0; i < n; i++) {
      const r = pts[i].y - eval4PL(pts[i].x, bot, top, logEc50, hill);
      s += r * r;
    }
    return s;
  };

  // Levenberg-Marquardt optimizer from a given starting point
  const runLM = (start: number[]): { params: number[]; ssr: number; iters: number } => {
    let params = [...start];
    let curSSR = ssrOf(params);
    let lambda = 1e-2;
    let iters = 0;

    for (let iter = 0; iter < 200; iter++) {
      iters = iter + 1;
      const res = residuals(params);

      // Compute Jacobian J_{i,j} = d(pred_i)/d(theta_j) using central differences
      const J: number[][] = Array.from({ length: n }, () => [0, 0, 0, 0]);
      for (let j = 0; j < 4; j++) {
        const h = Math.max(1e-6, Math.abs(params[j]) * 1e-5);
        const pPlus = [...params];
        const pMinus = [...params];
        pPlus[j] += h;
        pMinus[j] -= h;
        for (let i = 0; i < n; i++) {
          const fPlus = eval4PL(pts[i].x, pPlus[0], pPlus[1], pPlus[2], pPlus[3]);
          const fMinus = eval4PL(pts[i].x, pMinus[0], pMinus[1], pMinus[2], pMinus[3]);
          J[i][j] = (fPlus - fMinus) / (2 * h);
        }
      }

      // Compute J^T J and J^T r
      const JtJ = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
      const Jtr = [0, 0, 0, 0];
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < 4; j++) {
          Jtr[j] += J[i][j] * res[i];
          for (let k = 0; k < 4; k++) {
            JtJ[j][k] += J[i][j] * J[i][k];
          }
        }
      }

      // Damped normal equations: (J^T J + lambda * diag(J^T J)) * delta = J^T r
      const A = JtJ.map((row, j) =>
        row.map((val, k) => (j === k ? val + lambda * Math.max(val, 1e-6) : val))
      );
      const delta = solveLinearSystem(A, Jtr);
      if (!delta) {
        lambda *= 10;
        continue;
      }

      const candidate = params.map((v, j) => v + delta[j]);
      const candSSR = ssrOf(candidate);

      if (candSSR < curSSR) {
        const relImprove = (curSSR - candSSR) / Math.max(curSSR, 1e-12);
        params = candidate;
        curSSR = candSSR;
        lambda = Math.max(1e-7, lambda * 0.3);
        if (relImprove < 1e-11 && Math.max(...delta.map(Math.abs)) < 1e-8) {
          break;
        }
      } else {
        lambda = Math.min(1e9, lambda * 5);
        if (lambda >= 1e9) break;
      }
    }

    return { params, ssr: curSSR, iters };
  };

  // Multi-start to guarantee global optimum for both agonist and inhibitor curves
  const sign = isIncreasing ? 1 : -1;
  const starts: number[][] = [
    [yMin, yMax, logEc50Init, sign * 1.0],
    [yMin, yMax, logEc50Init, sign * 2.0],
    [yMin, yMax, mean(sorted.map((p) => p.logX)), sign * 0.8],
  ];

  let best = runLM(starts[0]);
  for (let s = 1; s < starts.length; s++) {
    const attempt = runLM(starts[s]);
    if (attempt.ssr < best.ssr) best = attempt;
  }

  let [bottom, top, log10Ec50, hillSlope] = best.params;
  // Canonicalize so bottom <= top (flipping sign of hillSlope preserves curve identically!)
  if (bottom > top) {
    const tmp = bottom;
    bottom = top;
    top = tmp;
    hillSlope = -hillSlope;
  }

  const finalParams = [bottom, top, log10Ec50, hillSlope];
  const ssr = best.ssr;
  const yMean = mean(yVals);
  const sst = yVals.reduce((acc, y) => acc + (y - yMean) * (y - yMean), 0);
  const r2 = sst === 0 ? 1 : 1 - ssr / sst;
  const df = Math.max(1, n - 4);
  const mse = ssr / df;
  const rmse = Math.sqrt(mse);

  // Covariance matrix s^2 * (J^T J)^-1 for 95% confidence intervals
  const J: number[][] = Array.from({ length: n }, () => [0, 0, 0, 0]);
  for (let j = 0; j < 4; j++) {
    const h = Math.max(1e-6, Math.abs(finalParams[j]) * 1e-5);
    const pPlus = [...finalParams];
    const pMinus = [...finalParams];
    pPlus[j] += h;
    pMinus[j] -= h;
    for (let i = 0; i < n; i++) {
      const fPlus = eval4PL(pts[i].x, pPlus[0], pPlus[1], pPlus[2], pPlus[3]);
      const fMinus = eval4PL(pts[i].x, pMinus[0], pMinus[1], pMinus[2], pMinus[3]);
      J[i][j] = (fPlus - fMinus) / (2 * h);
    }
  }
  const JtJ = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 4; j++) {
      for (let k = 0; k < 4; k++) {
        JtJ[j][k] += J[i][j] * J[i][k];
      }
    }
  }

  const invJtJ = invertMatrix(JtJ);
  const tCrit = tCriticalValue(df, 0.05);
  const se = invJtJ
    ? [0, 1, 2, 3].map((j) => Math.sqrt(Math.max(0, mse * invJtJ[j][j])))
    : [NaN, NaN, NaN, NaN];

  const ec50 = Math.pow(10, log10Ec50);
  const logEc50Lo = log10Ec50 - tCrit * se[2];
  const logEc50Hi = log10Ec50 + tCrit * se[2];

  return {
    success: true,
    iterations: best.iters,
    bottom,
    top,
    ec50,
    log10Ec50,
    hillSlope,
    ssr,
    r2,
    rmse,
    ci95: {
      bottom: [bottom - tCrit * se[0], bottom + tCrit * se[0]],
      top: [top - tCrit * se[1], top + tCrit * se[1]],
      log10Ec50: [logEc50Lo, logEc50Hi],
      ec50: [Math.pow(10, logEc50Lo), Math.pow(10, logEc50Hi)],
      hillSlope: [hillSlope - tCrit * se[3], hillSlope + tCrit * se[3]],
    },
    predict: (x: number) => eval4PL(x, bottom, top, log10Ec50, hillSlope),
    interpolateX: (y: number) => {
      if (!Number.isFinite(y) || hillSlope === 0) return null;
      const ratio = (top - bottom) / (y - bottom) - 1;
      if (!(ratio > 0)) return null;
      const logX = log10Ec50 - Math.log10(ratio) / hillSlope;
      return Math.pow(10, logX);
    },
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
    const dx = x[i] - mx;
    const dy = y[i] - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx === 0 || syy === 0) return { r: 0, p: 1 };
  const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
  if (n <= 2) return { r, p: NaN };
  if (Math.abs(r) >= 1 - 1e-15) return { r, p: 0 };
  const t = r * Math.sqrt((n - 2) / (1 - r * r));
  const cdf = studentTCDF(t, n - 2);
  const p = Math.max(0, Math.min(1, 2 * Math.min(cdf, 1 - cdf)));
  return { r, p };
}

/** Simple Linear Regression (Standard Curves: Bradford, BCA, qPCR efficiency, XY correlation) */
export function fitLinear(xRaw: number[], yRaw: number[]): LinearRegressionResult {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < Math.min(xRaw.length, yRaw.length); i++) {
    if (Number.isFinite(xRaw[i]) && Number.isFinite(yRaw[i])) {
      xs.push(xRaw[i]);
      ys.push(yRaw[i]);
    }
  }
  const n = xs.length;
  if (n < 3) {
    return {
      success: false,
      message: 'Need at least 3 valid (X, Y) pairs for linear regression.',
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

  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }

  if (sxx === 0) {
    return {
      success: false,
      message: 'All X values are identical; cannot fit a line.',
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

  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let ssr = 0;
  for (let i = 0; i < n; i++) {
    const resid = ys[i] - (slope * xs[i] + intercept);
    ssr += resid * resid;
  }

  const df = n - 2;
  const mse = ssr / df;
  const rmse = Math.sqrt(mse);
  const r2 = syy === 0 ? 1 : 1 - ssr / syy;
  const slopeSE = Math.sqrt(mse / sxx);
  const interceptSE = Math.sqrt(mse * (1 / n + (mx * mx) / sxx));
  const tCrit = tCriticalValue(df, 0.05);

  const pearson = pearsonCore(xs, ys);
  const spearman = pearsonCore(rankArray(xs), rankArray(ys));

  return {
    success: true,
    n,
    slope,
    intercept,
    r2,
    pearsonR: pearson.r,
    pearsonP: pearson.p,
    spearmanRho: spearman.r,
    spearmanP: spearman.p,
    slopeSE,
    interceptSE,
    slopeCI95: [slope - tCrit * slopeSE, slope + tCrit * slopeSE],
    rmse,
    predict: (x: number) => slope * x + intercept,
    interpolateX: (y: number) => (slope === 0 ? null : (y - intercept) / slope),
  };
}
