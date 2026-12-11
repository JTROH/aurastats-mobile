import { describe as suite, expect, it } from 'vitest';
import {
  describe,
  grubbsOutliers,
  leveneTest,
  shapiroWilk,
} from '../src/core/assumptions';
import { tCriticalValue } from '../src/core/distributions';
import {
  analyzeGroups,
  kruskalWallis,
  mannWhitneyU,
  oneWayAnova,
  tTestPaired,
  tTestUnpaired,
  wilcoxonSignedRank,
} from '../src/core/hypothesis';
import { fit4PL, fitLinear } from '../src/core/regression';
import {
  columnsToCSV,
  generateSerialDilution,
  matrixToColumns,
  parseDelimitedText,
  transposeMatrix,
} from '../src/core/csv';

const g1 = [2.0, 4.0, 4.0, 5.0, 4.0, 5.0, 7.0, 8.0];
const g2 = [1.0, 2.0, 2.0, 4.0, 3.0, 2.0, 5.0, 4.0];
const g3 = [5.0, 6.0, 7.0, 8.0, 6.0, 7.0, 9.0, 10.0];

suite('AuraStats Core Engine — legacy golden values', () => {
  it('computes exact small-df t critical values', () => {
    expect(tCriticalValue(1, 0.05)).toBeCloseTo(12.70620474, 5);
    expect(tCriticalValue(2, 0.05)).toBeCloseTo(4.30265273, 5);
    expect(tCriticalValue(3, 0.05)).toBeCloseTo(3.18244631, 5);
    expect(tCriticalValue(5, 0.05)).toBeCloseTo(2.57058184, 5);
    expect(tCriticalValue(10, 0.05)).toBeCloseTo(2.22813885, 5);
  });

  it('computes descriptive stats including CV% and exact 95% CI', () => {
    const d = describe(g1)!;
    expect(d.mean).toBeCloseTo(4.875, 5);
    expect(d.sd).toBeCloseTo(1.88509, 4);
    expect(d.sem).toBeCloseTo(0.66648, 4);
    expect(d.cvPercent).toBeCloseTo((d.sd / d.mean) * 100, 4);
  });

  it('matches SciPy Shapiro-Wilk normality down to n = 3', () => {
    const n3 = shapiroWilk([1.2, 2.0, 2.1]);
    expect(n3.stat).toBeCloseTo(0.832192, 4);
    expect(n3.pValue).toBeCloseTo(0.193918, 3);
    expect(n3.isNormal).toBe(true);

    const n5 = shapiroWilk([4.2, 4.5, 4.9, 5.1, 5.4]);
    expect(n5.stat).toBeCloseTo(0.978068, 4);
    expect(n5.pValue).toBeCloseTo(0.92403, 3);
    expect(n5.isNormal).toBe(true);

    const n8 = shapiroWilk(g1);
    expect(n8.stat).toBeCloseTo(0.93043, 4);
    expect(n8.pValue).toBeCloseTo(0.519998, 3);
    expect(n8.isNormal).toBe(true);

    const skewed = shapiroWilk([1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 12.0, 25.0]);
    expect(skewed.stat).toBeCloseTo(0.612003, 3);
    expect(skewed.pValue).toBeLessThan(0.001);
    expect(skewed.isNormal).toBe(false);
  });

  it('matches SciPy Brown-Forsythe / Levene variance test', () => {
    const lev = leveneTest([g1, g2, g3], 'median')!;
    expect(lev.stat).toBeCloseTo(0.117978, 4);
    expect(lev.pValue).toBeCloseTo(0.889301, 4);
    expect(lev.equalVariance).toBe(true);
  });

  it('flags obvious wet-lab outliers with Grubbs test', () => {
    const flags = grubbsOutliers([10.1, 10.3, 9.8, 10.2, 10.0, 45.0], 0.05);
    expect(flags.length).toBe(1);
    expect(flags[0].index).toBe(5);
    expect(flags[0].value).toBe(45.0);
  });

  it('matches SciPy Student, Welch, Paired t-test, Mann-Whitney, and Wilcoxon', () => {
    const ts = tTestUnpaired(g1, g2, true)!;
    expect(ts.stat).toBeCloseTo(2.43593, 4);
    expect(ts.pValue).toBeCloseTo(0.02881, 4);

    const tw = tTestUnpaired(g1, g2, false)!;
    expect(tw.stat).toBeCloseTo(2.43593, 4);
    expect(tw.pValue).toBeCloseTo(0.03037, 4);
    expect(tw.df).toBeCloseTo(12.71516, 4);

    const tp = tTestPaired(g1, g2)!;
    expect(tp.stat).toBeCloseTo(5.2915, 4);
    expect(tp.pValue).toBeCloseTo(0.00113, 4);

    const mw = mannWhitneyU(g1, g2)!;
    expect(mw.stat).toBeCloseTo(51.5, 4); // SciPy convention: U of the first sample
    expect(mw.pValue).toBeCloseTo(0.04063, 4);

    const wx = wilcoxonSignedRank(g1, g2)!;
    expect(wx.stat).toBeCloseTo(0, 4);
    expect(wx.pValue).toBeCloseTo(0.013328, 3);
  });

  it('matches SciPy One-Way ANOVA + exact Tukey HSD post-hoc p-values', () => {
    const anova = oneWayAnova([g1, g2, g3], ['Ctrl', 'Low', 'High'])!;
    expect(anova.stat).toBeCloseTo(14.07642, 4);
    expect(anova.pValue).toBeCloseTo(0.000132, 5);
    expect(anova.postHoc).toBeDefined();
    expect(anova.postHoc!.length).toBe(3);

    // Pair (0, 1): Ctrl vs Low -> SciPy 0.06102
    expect(anova.postHoc![0].adjustedPValue).toBeCloseTo(0.06102, 3);
    // Pair (0, 2): Ctrl vs High -> SciPy 0.02352
    expect(anova.postHoc![1].adjustedPValue).toBeCloseTo(0.02352, 3);
    // Pair (1, 2): Low vs High -> SciPy 8.48e-5
    expect(anova.postHoc![2].adjustedPValue).toBeCloseTo(0.0000848, 4);
  });

  it('matches SciPy Kruskal-Wallis and runs Dunn post-hoc', () => {
    const kw = kruskalWallis([g1, g2, g3], ['Ctrl', 'Low', 'High'])!;
    expect(kw.stat).toBeCloseTo(13.81122, 4);
    expect(kw.pValue).toBeCloseTo(0.001002, 4);
    expect(kw.postHoc!.length).toBe(3);
    expect(kw.postHoc![2].significant).toBe(true);
  });

  it('runs automated group recommendation pipeline', () => {
    const report = analyzeGroups([g1, g2, g3], ['Ctrl', 'Low', 'High'], 'auto');
    expect(report.recommendedTest).toBe('welch_anova');
    expect(report.result?.testName).toBe("Welch's ANOVA");
    expect(report.guardrails.length).toBeGreaterThan(0);
  });

  it('matches SciPy Linear Regression, Spearman, and interpolates unknown X', () => {
    const lx = [0, 10, 25, 50, 100, 200];
    const ly = [0.05, 0.16, 0.31, 0.56, 1.04, 2.03];
    const reg = fitLinear(lx, ly);
    expect(reg.success).toBe(true);
    expect(reg.slope).toBeCloseTo(0.009854, 5);
    expect(reg.intercept).toBeCloseTo(0.059337, 5);
    expect(reg.r2).toBeCloseTo(0.999929, 5);
    expect(reg.slopeSE).toBeCloseTo(0.000041, 5);
    expect(reg.spearmanRho).toBeCloseTo(1.0, 5);
    const interpX = reg.interpolateX(1.045)!;
    expect(interpX).toBeCloseTo(100.0, 0);
  });

  it('matches SciPy Levenberg-Marquardt 4PL curve fit, 95% CIs, and unknown interpolation', () => {
    const dx = [0.1, 0.3, 1.0, 3.0, 10.0, 30.0, 100.0, 300.0];
    const dy = [5.2, 7.8, 12.1, 28.5, 68.2, 92.1, 98.5, 101.2];
    const fit = fit4PL(dx, dy);

    expect(fit.success).toBe(true);
    expect(fit.bottom).toBeCloseTo(6.0055, 2);
    expect(fit.top).toBeCloseTo(100.9431, 2);
    expect(fit.log10Ec50).toBeCloseTo(0.81386, 3);
    expect(fit.ec50).toBeCloseTo(6.5141, 2);
    expect(fit.hillSlope).toBeCloseTo(1.4774, 2);
    expect(fit.r2).toBeCloseTo(0.999758, 5);

    // 95% CI should bracket EC50 tightly (SciPy se(log10EC50) ~ 0.0118, df=4 -> t=2.776 -> half ~ 0.0328)
    expect(fit.ci95.log10Ec50[0]).toBeCloseTo(0.81386 - 2.77645 * 0.01182, 2);
    expect(fit.ci95.log10Ec50[1]).toBeCloseTo(0.81386 + 2.77645 * 0.01182, 2);

    // Interpolate unknown concentration at midpoint Y -> should return EC50!
    const midY = (fit.bottom + fit.top) / 2;
    expect(fit.interpolateX(midY)!).toBeCloseTo(fit.ec50, 2);
  });

  it('handles CSV parsing, transposing, serialization, and serial dilutions', () => {
    const matrix = parseDelimitedText('Control,Treated\n1.2,2.4\n1.4,2.8');
    expect(matrix).toEqual([
      ['Control', 'Treated'],
      ['1.2', '2.4'],
      ['1.4', '2.8'],
    ]);
    const transposed = transposeMatrix(matrix);
    expect(transposed.length).toBe(2);

    const cols = matrixToColumns(matrix, true, 4);
    expect(cols[0].header).toBe('Control');
    expect(columnsToCSV(cols)).toContain('Control,Treated\n1.2,2.4\n1.4,2.8');

    const dilutions = generateSerialDilution(100, 10, 4, true);
    expect(dilutions).toEqual(['0.1', '1', '10', '100']);
  });
});
