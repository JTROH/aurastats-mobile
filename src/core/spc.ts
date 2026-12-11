/**
 * Statistical Process Control (SPC) & Process Capability Engine.
 * Supports:
 * - I-MR (Individuals & Moving Range, subgroup size n = 1)
 * - X-bar / R (Subgroup Mean & Range, subgroup size n = 2..10)
 * - Exact AIAG 4th Edition constants (d2, A2, D3, D4)
 * - Western Electric / Nelson Out-of-Control Rules (Rules 1, 2, 3, 4)
 * - Process Capability: Cp, Cpk (within-subgroup sigma) & Pp, Ppk (overall sigma),
 *   Sigma Level, Estimated PPM defective, and Shapiro-Wilk normality check.
 */

import { checkNormality, mean, stdDev } from './assumptions';
import { normalCDF } from './distributions';
import type {
  GuardrailItem,
  SpcAnalysisResult,
  SpcCapability,
  SpcConfig,
  SpcSubgroupPoint,
} from './types';

/** Exact AIAG / ASTM E2587 SPC constants indexed by subgroup size n = 2..10 */
const SPC_CONSTANTS: Record<
  number,
  { d2: number; A2: number; D3: number; D4: number }
> = {
  2: { d2: 1.128, A2: 1.88, D3: 0, D4: 3.267 },
  3: { d2: 1.693, A2: 1.023, D3: 0, D4: 2.574 },
  4: { d2: 2.059, A2: 0.729, D3: 0, D4: 2.282 },
  5: { d2: 2.326, A2: 0.577, D3: 0, D4: 2.114 },
  6: { d2: 2.534, A2: 0.483, D3: 0, D4: 2.004 },
  7: { d2: 2.704, A2: 0.419, D3: 0.076, D4: 1.924 },
  8: { d2: 2.847, A2: 0.373, D3: 0.136, D4: 1.864 },
  9: { d2: 2.97, A2: 0.337, D3: 0.184, D4: 1.816 },
  10: { d2: 3.078, A2: 0.308, D3: 0.223, D4: 1.777 },
};

/**
 * Run SPC Control Chart & Process Capability analysis.
 * @param subgroups Array of measurement arrays (each row = 1 subgroup/sample).
 *                  If median subgroup length === 1 -> I-MR chart; if >= 2 -> X-bar / R chart.
 * @param labels    Optional subgroup labels (e.g. "Lot 1", "08:00", or "1..k")
 * @param config    Optional specification limits (LSL, USL, Target)
 */
export function analyzeSpc(
  subgroups: number[][],
  labels?: string[],
  config?: SpcConfig
): SpcAnalysisResult {
  const validRows = subgroups
    .map((vals, i) => ({
      vals: vals.filter((v) => Number.isFinite(v)),
      label: labels?.[i] || `${i + 1}`,
    }))
    .filter((row) => row.vals.length > 0);

  const emptyCapability: SpcCapability = {
    lsl: config?.lsl ?? null,
    usl: config?.usl ?? null,
    target: config?.target ?? null,
    sigmaWithin: NaN,
    sigmaOverall: NaN,
    cp: null,
    cpk: null,
    pp: null,
    ppk: null,
    sigmaLevel: null,
    ppmWithin: null,
    ppmOverall: null,
    verdict: 'Add Spec Limits',
  };

  if (validRows.length < 4) {
    return {
      success: false,
      message: 'Need at least 4 subgroups/observations to compute SPC control limits.',
      chartType: 'I-MR',
      subgroupSize: 1,
      numSubgroups: validRows.length,
      totalPoints: validRows.reduce((s, r) => s + r.vals.length, 0),
      centerLine: NaN,
      ucl: NaN,
      lcl: NaN,
      sigmaChart: NaN,
      rangeCL: NaN,
      rangeUCL: NaN,
      rangeLCL: NaN,
      points: [],
      outOfControlCount: 0,
      ruleBreakdown: [],
      capability: emptyCapability,
      normality: checkNormality([]),
      guardrails: [],
    };
  }

  // Determine modal subgroup size (capped at 10 for X-bar/R constants)
  const sizeCounts: Record<number, number> = {};
  for (const r of validRows) {
    const sz = Math.min(10, r.vals.length);
    sizeCounts[sz] = (sizeCounts[sz] || 0) + 1;
  }
  const subgroupSize = Number(
    Object.entries(sizeCounts).sort((a, b) => b[1] - a[1])[0][0]
  );

  const chartType: 'I-MR' | 'Xbar-R' = subgroupSize === 1 ? 'I-MR' : 'Xbar-R';
  const allValues = validRows.flatMap((r) => r.vals);
  const overallMean = mean(allValues);
  const sigmaOverall = stdDev(allValues, true);
  const normality = checkNormality(allValues);

  let centerLine: number;
  let ucl: number;
  let lcl: number;
  let sigmaChart: number;
  let rangeCL: number;
  let rangeUCL: number;
  let rangeLCL: number;
  let sigmaWithin: number;

  const points: SpcSubgroupPoint[] = [];

  if (chartType === 'I-MR') {
    const xs = validRows.map((r) => r.vals[0]);
    const mrs: number[] = [];
    for (let i = 1; i < xs.length; i++) {
      mrs.push(Math.abs(xs[i] - xs[i - 1]));
    }
    const d2 = 1.128; // span-2 moving range constant
    centerLine = mean(xs);
    rangeCL = mean(mrs);
    sigmaWithin = rangeCL / d2;
    sigmaChart = sigmaWithin;
    ucl = centerLine + 3 * sigmaWithin;
    lcl = centerLine - 3 * sigmaWithin;
    rangeUCL = 3.267 * rangeCL;
    rangeLCL = 0;

    xs.forEach((v, i) => {
      const mr = i === 0 ? null : mrs[i - 1];
      points.push({
        index: i,
        label: validRows[i].label,
        values: [v],
        centerVal: v,
        rangeVal: mr,
        violations: [],
        rangeViolation: mr !== null && mr > rangeUCL,
      });
    });
  } else {
    const consts = SPC_CONSTANTS[subgroupSize] || SPC_CONSTANTS[5];
    const xbars = validRows.map((r) => mean(r.vals));
    const ranges = validRows.map((r) => Math.max(...r.vals) - Math.min(...r.vals));

    centerLine = mean(xbars);
    rangeCL = mean(ranges);
    sigmaWithin = rangeCL / consts.d2;
    sigmaChart = sigmaWithin / Math.sqrt(subgroupSize);
    ucl = centerLine + consts.A2 * rangeCL;
    lcl = centerLine - consts.A2 * rangeCL;
    rangeUCL = consts.D4 * rangeCL;
    rangeLCL = consts.D3 * rangeCL;

    validRows.forEach((row, i) => {
      const rVal = ranges[i];
      points.push({
        index: i,
        label: row.label,
        values: row.vals,
        centerVal: xbars[i],
        rangeVal: rVal,
        violations: [],
        rangeViolation: rVal > rangeUCL || rVal < rangeLCL,
      });
    });
  }

  // --- Western Electric / Nelson Out-of-Control Rules ---
  const rule1Idx: number[] = [];
  const rule2Idx: number[] = [];
  const rule3Idx: number[] = [];
  const rule4Idx: number[] = [];

  for (let i = 0; i < points.length; i++) {
    const val = points[i].centerVal;

    // Rule 1: Single point beyond 3-sigma (outside UCL/LCL)
    if (val > ucl || val < lcl) {
      points[i].violations.push('Rule 1: Beyond 3σ control limit');
      rule1Idx.push(i);
    }

    // Rule 2: 9 consecutive points on the same side of CL (shift in mean)
    if (i >= 8) {
      const slice = points.slice(i - 8, i + 1);
      const allAbove = slice.every((p) => p.centerVal > centerLine);
      const allBelow = slice.every((p) => p.centerVal < centerLine);
      if (allAbove || allBelow) {
        points[i].violations.push('Rule 2: 9 points on one side of CL');
        rule2Idx.push(i);
      }
    }

    // Rule 3: 6 consecutive points steadily increasing or decreasing (drift / tool wear)
    if (i >= 5) {
      const slice = points.slice(i - 5, i + 1);
      let inc = true;
      let dec = true;
      for (let j = 1; j < slice.length; j++) {
        if (slice[j].centerVal <= slice[j - 1].centerVal) inc = false;
        if (slice[j].centerVal >= slice[j - 1].centerVal) dec = false;
      }
      if (inc || dec) {
        points[i].violations.push('Rule 3: 6-point monotonic trend (drift)');
        rule3Idx.push(i);
      }
    }

    // Rule 4: 2 of 3 consecutive points beyond 2-sigma on the same side
    if (i >= 2 && sigmaChart > 0) {
      const slice = points.slice(i - 2, i + 1);
      const upper2 = centerLine + 2 * sigmaChart;
      const lower2 = centerLine - 2 * sigmaChart;
      const above2 = slice.filter((p) => p.centerVal > upper2).length;
      const below2 = slice.filter((p) => p.centerVal < lower2).length;
      if ((above2 >= 2 && val > upper2) || (below2 >= 2 && val < lower2)) {
        points[i].violations.push('Rule 4: 2 of 3 points beyond 2σ');
        rule4Idx.push(i);
      }
    }
  }

  const ruleBreakdown = [
    { rule: 'Rule 1 (Beyond 3σ)', count: rule1Idx.length, indices: rule1Idx },
    { rule: 'Rule 2 (9-pt shift)', count: rule2Idx.length, indices: rule2Idx },
    { rule: 'Rule 3 (6-pt trend)', count: rule3Idx.length, indices: rule3Idx },
    { rule: 'Rule 4 (2 of 3 > 2σ)', count: rule4Idx.length, indices: rule4Idx },
  ].filter((r) => r.count > 0);

  const outOfControlCount = points.filter(
    (p) => p.violations.length > 0 || p.rangeViolation
  ).length;

  // --- Process Capability (Cp, Cpk, Pp, Ppk, PPM) ---
  const lsl = config?.lsl !== undefined && Number.isFinite(config.lsl) ? config.lsl : null;
  const usl = config?.usl !== undefined && Number.isFinite(config.usl) ? config.usl : null;
  const target =
    config?.target !== undefined && Number.isFinite(config.target)
      ? config.target
      : lsl !== null && usl !== null
        ? 0.5 * (lsl + usl)
        : null;

  const calcOneSided = (mu: number, sigma: number) => {
    if (!(sigma > 0)) return { p: null, pk: null, ppm: null };
    const cp =
      lsl !== null && usl !== null && usl > lsl
        ? (usl - lsl) / (6 * sigma)
        : null;
    const cpu = usl !== null ? (usl - mu) / (3 * sigma) : null;
    const cpl = lsl !== null ? (mu - lsl) / (3 * sigma) : null;
    const pk =
      cpu !== null && cpl !== null
        ? Math.min(cpu, cpl)
        : cpu !== null
          ? cpu
          : cpl;
    let pDefect = 0;
    if (usl !== null) pDefect += 1 - normalCDF((usl - mu) / sigma);
    if (lsl !== null) pDefect += normalCDF((lsl - mu) / sigma);
    const ppm = lsl !== null || usl !== null ? pDefect * 1e6 : null;
    return { p: cp, pk, ppm };
  };

  const withinCap = calcOneSided(overallMean, sigmaWithin);
  const overallCap = calcOneSided(overallMean, sigmaOverall);

  let verdict: SpcCapability['verdict'] = 'Add Spec Limits';
  if (withinCap.pk !== null) {
    if (withinCap.pk >= 1.33) verdict = 'Capable (Cpk ≥ 1.33)';
    else if (withinCap.pk >= 1.0) verdict = 'Marginal (1.00 ≤ Cpk < 1.33)';
    else verdict = 'Not Capable (Cpk < 1.00)';
  }

  const capability: SpcCapability = {
    lsl,
    usl,
    target,
    sigmaWithin,
    sigmaOverall,
    cp: withinCap.p,
    cpk: withinCap.pk,
    pp: overallCap.p,
    ppk: overallCap.pk,
    sigmaLevel: withinCap.pk !== null ? 3 * withinCap.pk : null,
    ppmWithin: withinCap.ppm,
    ppmOverall: overallCap.ppm,
    verdict,
  };

  // --- Guardrails ---
  const guardrails: GuardrailItem[] = [];
  if (outOfControlCount > 0) {
    guardrails.push({
      level: 'warn',
      title: `Process out of statistical control (${outOfControlCount} flagged subgroup${outOfControlCount > 1 ? 's' : ''})`,
      detail:
        ruleBreakdown.map((r) => `${r.rule}: ${r.count}`).join(' · ') +
        '. Investigate assignable causes before relying on Cp/Cpk.',
    });
  } else {
    guardrails.push({
      level: 'pass',
      title: `Process in statistical control (${chartType})`,
      detail: 'No Western Electric / Nelson rule violations or out-of-control ranges detected.',
    });
  }

  if (normality.isNormal === false) {
    guardrails.push({
      level: 'warn',
      title: 'Non-normal distribution (Shapiro-Wilk)',
      detail: `${normality.message}. Standard Cp/Cpk assumes normality; consider Box-Cox or non-normal capability in Minitab/R.`,
    });
  } else if (normality.isNormal === true) {
    guardrails.push({
      level: 'pass',
      title: 'Normality supported for capability indices',
      detail: normality.message,
    });
  }

  if (capability.cp !== null && capability.cpk !== null && capability.cp - capability.cpk > 0.25) {
    guardrails.push({
      level: 'warn',
      title: 'Process off-center relative to spec limits',
      detail: `Cp (${capability.cp.toFixed(2)}) substantially exceeds Cpk (${capability.cpk.toFixed(2)}). Re-centering mean (${overallMean.toPrecision(4)}) toward target (${target?.toPrecision(4)}) can improve yield without reducing variance.`,
    });
  }

  return {
    success: true,
    chartType,
    subgroupSize,
    numSubgroups: validRows.length,
    totalPoints: allValues.length,
    centerLine,
    ucl,
    lcl,
    sigmaChart,
    rangeCL,
    rangeUCL,
    rangeLCL,
    points,
    outOfControlCount,
    ruleBreakdown,
    capability,
    normality,
    guardrails,
  };
}
