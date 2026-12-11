import { describe, expect, it } from 'vitest';
import { analyzePower, computePowerForN, DEFAULT_POWER_CONFIG } from '../src/core/power';
import { analyzeSpc } from '../src/core/spc';

describe('Engineering Modes — SPC & Statistical Power Validated against SciPy 1.17.0 / G*Power', () => {
  it('matches SciPy / AIAG X-bar / R control limits and Cp/Cpk/Pp/Ppk', () => {
    const subs = [
      [10.01, 10.0, 9.99],
      [10.02, 10.01, 10.0],
      [9.99, 10.0, 10.01],
      [10.0, 10.02, 9.98],
      [10.01, 9.99, 10.0],
    ];
    const res = analyzeSpc(subs, undefined, { lsl: 9.95, usl: 10.05 });
    expect(res.success).toBe(true);
    expect(res.chartType).toBe('Xbar-R');
    expect(res.subgroupSize).toBe(3);
    expect(res.centerLine).toBeCloseTo(10.002, 5);
    expect(res.rangeCL).toBeCloseTo(0.024, 5);
    expect(res.ucl).toBeCloseTo(10.026552, 5);
    expect(res.capability.sigmaWithin).toBeCloseTo(0.014176, 5);
    expect(res.capability.cp!).toBeCloseTo(1.17569, 4);
    expect(res.capability.cpk!).toBeCloseTo(1.12867, 4);
    expect(res.capability.pp!).toBeCloseTo(1.4538, 4);
    expect(res.outOfControlCount).toBe(0);
  });

  it('detects I-MR mode and triggers Western Electric Rule 1 & Rule 3 drift alerts', () => {
    // 10 steady points followed by a 6-point monotonic upward drift ending beyond 3-sigma
    const imrData = [
      [50.1], [49.9], [50.0], [50.2], [49.8], [50.1], [49.9], [50.0], [50.1], [49.9],
      [50.2], [50.4], [50.6], [50.9], [51.3], [52.5],
    ];
    const res = analyzeSpc(imrData, undefined, { lsl: 48.5, usl: 51.5 });
    expect(res.success).toBe(true);
    expect(res.chartType).toBe('I-MR');
    expect(res.outOfControlCount).toBeGreaterThanOrEqual(1);
    const rules = res.ruleBreakdown.map((r) => r.rule);
    expect(rules.some((r) => r.includes('Rule 1'))).toBe(true);
    expect(rules.some((r) => r.includes('Rule 3'))).toBe(true);
  });

  it('matches SciPy noncentral t power & G*Power sample size for Two-Sample t-test', () => {
    const cfg = { ...DEFAULT_POWER_CONFIG, design: 'two_sample_t' as const, effectSize: 0.8, alpha: 0.05, targetPower: 0.8, tails: 2 as const, dropoutPercent: 10 };
    expect(computePowerForN(cfg, 10)).toBeCloseTo(0.395069, 4);
    expect(computePowerForN(cfg, 25)).toBeCloseTo(0.791451, 4);
    expect(computePowerForN(cfg, 26)).toBeCloseTo(0.807487, 4);

    const res = analyzePower(cfg);
    expect(res.success).toBe(true);
    expect(res.requiredNPerGroup).toBe(26);
    expect(res.requiredTotalN).toBe(52);
    expect(res.adjustedNPerGroup).toBe(29); // ceil(26 / 0.9) = 29
    expect(res.justificationText).toContain('n = 26 per group');
  });

  it('matches SciPy noncentral t power & G*Power sample size for Paired t-test', () => {
    const cfg = { ...DEFAULT_POWER_CONFIG, design: 'paired_t' as const, effectSize: 0.5, alpha: 0.05, targetPower: 0.8, tails: 2 as const, dropoutPercent: 0 };
    expect(computePowerForN(cfg, 33)).toBeCloseTo(0.795366, 4);
    expect(computePowerForN(cfg, 34)).toBeCloseTo(0.807778, 4);

    const res = analyzePower(cfg);
    expect(res.requiredNPerGroup).toBe(34);
    expect(res.requiredTotalN).toBe(34);
  });

  it('matches SciPy noncentral F power & G*Power sample size for One-Way ANOVA', () => {
    const cfg = { ...DEFAULT_POWER_CONFIG, design: 'one_way_anova' as const, numGroups: 3, effectSize: 0.25, alpha: 0.05, targetPower: 0.8, tails: 2 as const, dropoutPercent: 0 };
    expect(computePowerForN(cfg, 52)).toBeCloseTo(0.796733, 4);
    expect(computePowerForN(cfg, 53)).toBeCloseTo(0.804887, 4);

    const res = analyzePower(cfg);
    expect(res.requiredNPerGroup).toBe(53);
    expect(res.requiredTotalN).toBe(159);
  });

  it('computes Two Proportions and Pearson Correlation sample sizes accurately', () => {
    const propRes = analyzePower({
      ...DEFAULT_POWER_CONFIG,
      design: 'two_proportions',
      p1: 0.2,
      p2: 0.45,
      alpha: 0.05,
      targetPower: 0.8,
      tails: 2,
      dropoutPercent: 0,
    });
    expect(propRes.success).toBe(true);
    expect(propRes.requiredNPerGroup).toBeGreaterThanOrEqual(52);
    expect(propRes.requiredNPerGroup).toBeLessThanOrEqual(56);

    const corrRes = analyzePower({
      ...DEFAULT_POWER_CONFIG,
      design: 'correlation',
      effectSize: 0.3,
      alpha: 0.05,
      targetPower: 0.8,
      tails: 2,
      dropoutPercent: 0,
    });
    expect(corrRes.success).toBe(true);
    expect(corrRes.requiredNPerGroup).toBeGreaterThanOrEqual(82);
    expect(corrRes.requiredNPerGroup).toBeLessThanOrEqual(86);
  });
});
