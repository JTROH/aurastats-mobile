/**
 * Statistical Power & Sample Size Planner ("Mobile G*Power").
 * Computes exact sample sizes and live power curves offline using:
 * - Exact Noncentral t CDF (Two-Sample t-test & Paired t-test)
 * - Exact Noncentral F CDF (One-Way ANOVA with k groups)
 * - Exact Unpooled/Pooled Normal Approximation (Two Proportions)
 * - Fisher z-transformation (Pearson Correlation r)
 * Includes dropout/attrition adjustment and ready-to-paste protocol justification text.
 */

import {
  fInvCDF,
  noncentralFCDF,
  noncentralTCDF,
  normalCDF,
  normalInvCDF,
  studentTInvCDF,
} from './distributions';
import type {
  PowerAnalysisResult,
  PowerConfig,
  PowerCurvePoint,
  PowerDesign,
} from './types';

export const DEFAULT_POWER_CONFIG: PowerConfig = {
  design: 'two_sample_t',
  alpha: 0.05,
  targetPower: 0.8,
  tails: 2,
  effectSize: 0.8,
  numGroups: 3,
  p1: 0.2,
  p2: 0.45,
  dropoutPercent: 10,
};

const DESIGN_LABELS: Record<PowerDesign, string> = {
  two_sample_t: 'Two-Sample t-test (Independent Means)',
  paired_t: 'Paired t-test (Before / After)',
  one_way_anova: 'One-Way ANOVA (k Groups)',
  two_proportions: 'Two Proportions (Pass/Fail or Response Rate)',
  correlation: 'Pearson Correlation (r)',
};

/** Compute achieved statistical power (1 - beta) for a given per-group sample size n */
export function computePowerForN(config: PowerConfig, n: number): number {
  const { design, alpha, tails, effectSize, numGroups, p1, p2 } = config;
  if (!(alpha > 0 && alpha < 1)) return NaN;

  switch (design) {
    case 'two_sample_t': {
      if (n < 2) return 0;
      const d = Math.abs(effectSize);
      const df = 2 * n - 2;
      const ncp = d * Math.sqrt(n / 2);
      const tCrit = studentTInvCDF(1 - alpha / tails, df);
      const upper = 1 - noncentralTCDF(tCrit, df, ncp);
      const lower = tails === 2 ? noncentralTCDF(-tCrit, df, ncp) : 0;
      return Math.max(0, Math.min(1, upper + lower));
    }

    case 'paired_t': {
      if (n < 2) return 0;
      const dz = Math.abs(effectSize);
      const df = n - 1;
      const ncp = dz * Math.sqrt(n);
      const tCrit = studentTInvCDF(1 - alpha / tails, df);
      const upper = 1 - noncentralTCDF(tCrit, df, ncp);
      const lower = tails === 2 ? noncentralTCDF(-tCrit, df, ncp) : 0;
      return Math.max(0, Math.min(1, upper + lower));
    }

    case 'one_way_anova': {
      const k = Math.max(2, Math.round(numGroups));
      if (n < 2) return 0;
      const f = Math.abs(effectSize);
      const df1 = k - 1;
      const df2 = k * (n - 1);
      const lambda = k * n * f * f;
      const fCrit = fInvCDF(1 - alpha, df1, df2);
      return Math.max(0, Math.min(1, 1 - noncentralFCDF(fCrit, df1, df2, lambda)));
    }

    case 'two_proportions': {
      if (n < 2) return 0;
      const diff = Math.abs(p1 - p2);
      if (diff === 0) return alpha;
      const pBar = 0.5 * (p1 + p2);
      const seNull = Math.sqrt((2 * pBar * (1 - pBar)) / n);
      const seAlt = Math.sqrt((p1 * (1 - p1) + p2 * (1 - p2)) / n);
      if (seAlt === 0) return 1;
      const zCrit = normalInvCDF(1 - alpha / tails);
      const upper = 1 - normalCDF((zCrit * seNull - diff) / seAlt);
      const lower = tails === 2 ? normalCDF((-zCrit * seNull - diff) / seAlt) : 0;
      return Math.max(0, Math.min(1, upper + lower));
    }

    case 'correlation': {
      if (n < 4) return 0;
      const r = Math.min(0.9999, Math.abs(effectSize));
      if (r === 0) return alpha;
      const zr = 0.5 * Math.log((1 + r) / (1 - r));
      const se = 1 / Math.sqrt(n - 3);
      const zCrit = normalInvCDF(1 - alpha / tails);
      const upper = 1 - normalCDF(zCrit - zr / se);
      const lower = tails === 2 ? normalCDF(-zCrit - zr / se) : 0;
      return Math.max(0, Math.min(1, upper + lower));
    }
  }
}

/** Binary search smallest integer nPerGroup achieving at least targetPower */
export function solveRequiredN(config: PowerConfig, targetPower: number): number {
  const minN = config.design === 'correlation' ? 4 : 2;
  const maxN = 50_000;

  if (computePowerForN(config, minN) >= targetPower) return minN;

  // Exponential bracketing
  let lo = minN;
  let hi = minN * 2;
  while (hi < maxN && computePowerForN(config, hi) < targetPower) {
    lo = hi;
    hi = Math.min(maxN, hi * 2);
  }
  if (computePowerForN(config, hi) < targetPower) return maxN;

  // Binary search exact integer
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (computePowerForN(config, mid) >= targetPower) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return hi;
}

/** Run full sample-size calculation, power curve generation, and protocol write-up */
export function analyzePower(config: PowerConfig): PowerAnalysisResult {
  const label = DESIGN_LABELS[config.design];

  // Validate inputs
  if (!(config.alpha > 0 && config.alpha < 0.5)) {
    return invalidPower(config, label, 'Significance level α must be between 0 and 0.5.');
  }
  if (!(config.targetPower > config.alpha && config.targetPower < 0.999)) {
    return invalidPower(config, label, 'Target power must be between α and 0.999.');
  }
  if (config.design === 'two_proportions') {
    if (
      !(config.p1 > 0 && config.p1 < 1 && config.p2 > 0 && config.p2 < 1) ||
      Math.abs(config.p1 - config.p2) < 1e-4
    ) {
      return invalidPower(
        config,
        label,
        'Enter two distinct proportions p₁ and p₂ strictly between 0 and 1.'
      );
    }
  } else if (config.design === 'correlation') {
    if (!(Math.abs(config.effectSize) > 0.01 && Math.abs(config.effectSize) < 0.999)) {
      return invalidPower(config, label, 'Expected correlation |r| must be between 0.01 and 0.999.');
    }
  } else if (!(Math.abs(config.effectSize) > 0.01)) {
    return invalidPower(config, label, 'Effect size must be greater than 0.01.');
  }

  const reqN = solveRequiredN(config, config.targetPower);
  const achievedPower = computePowerForN(config, reqN);
  const n80 = solveRequiredN(config, 0.8);
  const n90 = solveRequiredN(config, 0.9);
  const n95 = solveRequiredN(config, 0.95);

  const groupMultiplier =
    config.design === 'two_sample_t' || config.design === 'two_proportions'
      ? 2
      : config.design === 'one_way_anova'
        ? Math.max(2, Math.round(config.numGroups))
        : 1;

  const totalN = reqN * groupMultiplier;
  const dropout = Math.max(0, Math.min(50, config.dropoutPercent || 0)) / 100;
  const adjustedNPerGroup = Math.ceil(reqN / (1 - dropout));
  const adjustedTotalN = adjustedNPerGroup * groupMultiplier;

  // Build smooth power curve up to ~max(n95 * 1.15, reqN * 1.5)
  const minN = config.design === 'correlation' ? 4 : 2;
  const curveMax = Math.min(50_000, Math.max(minN + 12, Math.ceil(Math.max(n95 * 1.12, reqN * 1.45))));
  const steps = 40;
  const curve: PowerCurvePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const nVal = Math.max(minN, Math.round(minN + ((curveMax - minN) * i) / steps));
    if (curve.length === 0 || curve[curve.length - 1].nPerGroup !== nVal) {
      curve.push({ nPerGroup: nVal, power: computePowerForN(config, nVal) });
    }
  }

  // Generate publication/protocol-ready sample size justification paragraph
  const tailText =
    config.design === 'one_way_anova'
      ? `α = ${config.alpha}`
      : `${config.tails === 2 ? 'two-sided' : 'one-sided'} α = ${config.alpha}`;

  let effectText: string;
  if (config.design === 'two_sample_t') {
    effectText = `an effect size of Cohen's d = ${config.effectSize.toFixed(2)}`;
  } else if (config.design === 'paired_t') {
    effectText = `a paired effect size of Cohen's dz = ${config.effectSize.toFixed(2)}`;
  } else if (config.design === 'one_way_anova') {
    effectText = `an omnibus effect size of Cohen's f = ${config.effectSize.toFixed(2)} across ${groupMultiplier} groups`;
  } else if (config.design === 'two_proportions') {
    effectText = `a difference in proportions from ${(config.p1 * 100).toFixed(1)}% to ${(config.p2 * 100).toFixed(1)}%`;
  } else {
    effectText = `a Pearson correlation of r = ${config.effectSize.toFixed(2)}`;
  }

  const perGroupPhrase =
    groupMultiplier > 1
      ? `n = ${reqN} per group (total N = ${totalN})`
      : `N = ${reqN} total ${config.design === 'paired_t' ? 'pairs' : 'observations'}`;

  const dropoutPhrase =
    dropout > 0
      ? ` Accounting for ${(dropout * 100).toFixed(0)}% expected attrition/dropout, the target enrollment is ${
          groupMultiplier > 1
            ? `n = ${adjustedNPerGroup} per group (total N = ${adjustedTotalN})`
            : `N = ${adjustedTotalN}`
        }.`
      : '';

  const designProse: Record<PowerDesign, string> = {
    two_sample_t: 'two-sample independent t-test',
    paired_t: 'paired t-test',
    one_way_anova: 'One-Way ANOVA',
    two_proportions: 'two-proportion comparison test',
    correlation: 'Pearson correlation test',
  };

  const justificationText = `An a priori power analysis for a ${designProse[config.design]} indicated that ${perGroupPhrase} is required to detect ${effectText} with ${Math.round(
    config.targetPower * 100
  )}% statistical power (achieved power = ${(achievedPower * 100).toFixed(
    1
  )}%) at ${tailText}.${dropoutPhrase}`;

  return {
    success: true,
    design: config.design,
    designLabel: label,
    requiredNPerGroup: reqN,
    requiredTotalN: totalN,
    adjustedNPerGroup,
    adjustedTotalN,
    achievedPower,
    powerAt80N: n80,
    powerAt90N: n90,
    powerAt95N: n95,
    curve,
    justificationText,
  };
}

function invalidPower(
  config: PowerConfig,
  designLabel: string,
  message: string
): PowerAnalysisResult {
  return {
    success: false,
    message,
    design: config.design,
    designLabel,
    requiredNPerGroup: 0,
    requiredTotalN: 0,
    adjustedNPerGroup: 0,
    adjustedTotalN: 0,
    achievedPower: 0,
    powerAt80N: 0,
    powerAt90N: 0,
    powerAt95N: 0,
    curve: [],
    justificationText: '',
  };
}
