/**
 * Reference tests: every expected value comes from tests/reference/reference.json,
 * produced by tests/reference/generate_reference.py (SciPy / statsmodels / pingouin).
 */
import { describe, expect, it } from 'vitest';
import ref from './reference/reference.json';
import {
  analyzeGroups,
  dunnettTest,
  friedmanTest,
  kruskalWallis,
  mannWhitneyU,
  oneWayAnova,
  repeatedMeasuresAnova,
  tostEquivalence,
  tTestPaired,
  tTestUnpaired,
  welchAnova,
  wilcoxonSignedRank,
} from '../src/core/hypothesis';
import { generalizedESD, residualNormality } from '../src/core/assumptions';

const R = ref as Record<string, { inputs: any; expected: any }>;
const close = (a: number, b: number, rel = 1e-6, abs = 1e-9) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.max(abs, rel * Math.abs(b)));

describe('two-group tests vs SciPy', () => {
  for (const key of ['welch_ab', 'welch_ac', 'welch_g12']) {
    it(key, () => {
      const { x, y } = R[key].inputs;
      const e = R[key].expected;
      const w = tTestUnpaired(x, y, false)!;
      close(w.stat, e.t);
      close(w.pValue, e.p);
      close(w.df!, e.df);
      close(w.ci95Lower!, e.ci[0]);
      close(w.ci95Upper!, e.ci[1]);
      const s = tTestUnpaired(x, y, true)!;
      close(s.pValue, e.student_p);
      close(s.ci95Lower!, e.student_ci[0]);
    });
  }
  it('paired t', () => {
    const { x, y } = R.paired.inputs;
    const r = tTestPaired(x, y)!;
    close(r.stat, R.paired.expected.t);
    close(r.pValue, R.paired.expected.p);
    close(r.ci95Lower!, R.paired.expected.ci[0]);
  });
  for (const key of Object.keys(R).filter((k) => k.startsWith('mw_'))) {
    it(`Mann-Whitney ${key}`, () => {
      const { x, y } = R[key].inputs;
      const r = mannWhitneyU(x, y)!;
      close(r.stat, R[key].expected.U);
      close(r.pValue, R[key].expected.p, 1e-9);
      expect(r.pMethod).toBe(R[key].expected.method);
    });
  }
  for (const key of Object.keys(R).filter((k) => k.startsWith('wx_'))) {
    it(`Wilcoxon ${key}`, () => {
      const { x, y } = R[key].inputs;
      const r = wilcoxonSignedRank(x, y)!;
      close(r.stat, R[key].expected.W);
      close(r.pValue, R[key].expected.p, 1e-9);
    });
  }
  it('TOST independent (statsmodels ttost_ind, Welch)', () => {
    const { x, y, margin } = R.tost_ind.inputs;
    const r = tostEquivalence(x, y, margin, false)!;
    close(r.pValue, R.tost_ind.expected.p);
    close(r.equivalence!.pLower, R.tost_ind.expected.pLower);
    close(r.equivalence!.pUpper, R.tost_ind.expected.pUpper);
  });
  it('TOST paired (statsmodels ttost_paired)', () => {
    const { x, y, margin } = R.tost_paired.inputs;
    const r = tostEquivalence(x, y, margin, true)!;
    close(r.pValue, R.tost_paired.expected.p);
  });
});

describe('k-group tests vs SciPy / statsmodels / pingouin', () => {
  it("Welch's ANOVA + Games-Howell", () => {
    const { groups, names } = R.welch_anova_hetero.inputs;
    const e = R.welch_anova_hetero.expected;
    const r = welchAnova(groups, names)!;
    close(r.stat, e.F);
    close(r.pValue, e.p);
    close(r.dfWithin!, e.df2);
    for (const g of e.gh) {
      const pair = r.postHoc!.find((p) => p.groupA === g.a && p.groupB === g.b)!;
      close(pair.diff, g.diff);
      // pingouin rounds Games-Howell p-values to ~1e-8 precision through ptukey
      close(pair.adjustedPValue, g.p, 1e-4, 1e-7);
    }
  });
  it('Tukey-Kramer p-values and simultaneous CIs', () => {
    const { groups } = R.tukey_hetero.inputs;
    const e = R.tukey_hetero.expected;
    const r = oneWayAnova(groups, ['A', 'B', 'C'])!;
    close(r.stat, e.F);
    close(r.pValue, e.pF);
    for (const p of r.postHoc!) {
      close(p.adjustedPValue, e.p[p.idxA][p.idxB], 1e-6, 1e-8);
      close(p.ciLower!, e.ci_low[p.idxA][p.idxB], 1e-6);
      close(p.ciUpper!, e.ci_high[p.idxA][p.idxB], 1e-6);
    }
  });
  it("Dunnett's vs control (SciPy uses randomized QMC, so ~1e-4)", () => {
    const { groups } = R.dunnett.inputs;
    const e = R.dunnett.expected;
    const r = dunnettTest(groups, ['Ctrl', 'B', 'C', 'D'])!;
    r.postHoc!.forEach((p, i) => {
      close(p.adjustedPValue, e.p[i], 2e-3, 1e-5);
      close(p.ciLower!, e.ci_low[i], 1e-3);
      close(p.ciUpper!, e.ci_high[i], 1e-3);
    });
  });
  it('Kruskal-Wallis', () => {
    const r = kruskalWallis(R.kruskal.inputs.groups)!;
    close(r.stat, R.kruskal.expected.H);
    close(r.pValue, R.kruskal.expected.p);
  });
  it('Repeated-measures ANOVA with Greenhouse-Geisser (pingouin) and Friedman', () => {
    const M = R.rm_anova.inputs.matrix;
    const e = R.rm_anova.expected;
    const r = repeatedMeasuresAnova(M, ['T1', 'T2', 'T3'])!;
    close(r.stat, e.F);
    close(r.table![0].p!, e.p);
    close(r.table![0].epsilon!, e.eps, 1e-6);
    close(r.pValue, e.pGG, 1e-6);
    const fr = friedmanTest(M, ['T1', 'T2', 'T3'])!;
    close(fr.stat, e.friedman);
    close(fr.pValue, e.friedman_p);
  });
  it('generalized ESD catches the masked pair that iterated Grubbs misses', () => {
    const r = generalizedESD(R.esd_masking.inputs.x);
    expect(r.outliers.map((o) => o.value).sort()).toEqual([...R.esd_masking.expected.outliers].sort());
  });
  it('pooled-residual Shapiro-Wilk', () => {
    const groups: number[][] = R.resid_shapiro.inputs.groups;
    const resid = groups.flatMap((g) => g.map((v) => v - g.reduce((a, b) => a + b, 0) / g.length));
    const r = residualNormality(resid);
    close(r.stat, R.resid_shapiro.expected.W, 1e-5);
    close(r.pValue, R.resid_shapiro.expected.p, 1e-4);
  });
});

describe('design-driven selection and edge cases', () => {
  it('3+ heteroscedastic groups default to Welch ANOVA + Games-Howell', () => {
    const { groups, names } = R.welch_anova_hetero.inputs;
    const rep = analyzeGroups(groups, names);
    expect(rep.effectiveTest).toBe('welch_anova');
    expect(rep.result!.postHocMethod).toBe('Games-Howell');
    expect(rep.result!.pValue).toBeLessThan(0.01);
  });
  it('zero variance with different means is undefined, never "ns"', () => {
    const r = tTestUnpaired([1, 1, 1], [2, 2, 2], false)!;
    expect(Number.isNaN(r.pValue)).toBe(true);
    expect(r.undefinedReason).toBeTruthy();
    expect(r.meanDiff).toBe(-1);
    const a = oneWayAnova([[1, 1, 1], [5, 5, 5], [9, 9, 9]])!;
    expect(Number.isNaN(a.pValue)).toBe(true);
  });
  it('constant paired shift reports the true mean difference', () => {
    const r = tTestPaired([1, 2, 3, 4], [3, 4, 5, 6])!;
    expect(r.meanDiff).toBe(-2);
    expect(Number.isNaN(r.pValue)).toBe(true);
  });
  it('rank tests report the minimum attainable p', () => {
    const r = mannWhitneyU([1, 2, 3], [4, 5, 6])!;
    close(r.minAttainableP!, 0.1);
    const rep = analyzeGroups([[1, 2, 3], [4, 5, 6]], ['a', 'b'], 'mann_whitney');
    expect(rep.guardrails[0].title).toMatch(/cannot reach/);
  });
  it('log transform reports ratio of geometric means', () => {
    const rep = analyzeGroups([[1, 2, 4], [4, 8, 16]], ['a', 'b'], 'welch', { transform: 'log10' });
    close(rep.result!.ratio!, 0.25, 1e-12);
  });
  it('log transform refuses non-positive values', () => {
    const rep = analyzeGroups([[0, 2, 4], [4, 8, 16]], ['a', 'b'], 'welch', { transform: 'log10' });
    expect(rep.result).toBeNull();
  });
});
