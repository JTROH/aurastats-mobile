import { describe, expect, it } from 'vitest';
import { ciPct, oneWayAnova, safeAlpha, tostEquivalence } from '../src/core/hypothesis';
import { runAnalysis } from '../src/core/pipeline';
import { methodsAndResults } from '../src/core/report';
import { generatePythonCode, generateRCode } from '../src/core/codegen';
import type { ExperimentProject, GroupTestChoice } from '../src/core/types';
import { parityCases } from './reference/parityCases';

const base = (name: string) => parityCases().find((c) => c.name === name)!.p;
function at(name: string, alpha: number, test?: GroupTestChoice): ExperimentProject {
  const p = base(name);
  return {
    ...p,
    testChoice: test ?? p.testChoice,
    groupOptions: { design: 'independent', comparison: 'all_pairs', transform: 'none', techReps: 1, ...(p.groupOptions ?? {}), alpha },
  };
}

describe('α sets the CI level in Compare Groups', () => {
  // Reference values: SciPy 1.16 (ttest_ind / ttest_rel / tukey_hsd .confidence_interval(0.99)),
  // and the exact Dunnett critical value by numerical integration (3.38745 for k = 2, df = 12).
  it("Welch's t: 99% CI matches SciPy", () => {
    const r = runAnalysis(at('two_welch', 0.01)).group!.result!;
    expect(r.ciLevel).toBeCloseTo(0.99, 10);
    expect(r.ci95Lower).toBeCloseTo(-1.18829, 4);
    expect(r.ci95Upper).toBeCloseTo(-0.671714, 4);
  });

  it('paired t: 99% CI matches SciPy', () => {
    const r = runAnalysis(at('pair_paired', 0.01)).group!.result!;
    expect(r.ci95Lower).toBeCloseTo(-1.30938, 4);
    expect(r.ci95Upper).toBeCloseTo(-0.550616, 4);
  });

  it('Tukey: simultaneous 99% CIs match SciPy', () => {
    const post = runAnalysis(at('grp_anova', 0.01)).group!.result!.postHoc!;
    const ca = post.find((x) => x.groupA === 'Control' && x.groupB === 'Compound A')!;
    expect(ca.ciLower).toBeCloseTo(-1.26088407, 5);
    expect(ca.ciUpper).toBeCloseTo(-0.59911593, 5);
  });

  it("Dunnett: 99% CI uses the exact critical value", () => {
    const post = runAnalysis(at('grp_dunnett', 0.01)).group!.result!.postHoc!;
    const a = post.find((x) => x.groupA === 'Compound A')!;
    const half = (a.ciUpper as number) - a.diff;
    const se = Math.sqrt(((0.065192 ** 2 + 0.13784 ** 2 + 0.203101 ** 2) / 3) * (2 / 5));
    expect(half / se).toBeCloseTo(3.38745, 3);
  });

  it('α = 0.05 keeps the old 95% results', () => {
    const r05 = runAnalysis(at('two_welch', 0.05)).group!.result!;
    const rDefault = runAnalysis(base('two_welch')).group!.result!;
    expect(r05.ciLevel).toBeCloseTo(0.95, 10);
    expect(r05.ci95Lower).toBe(rDefault.ci95Lower);
  });
});

describe('α sets the "significant" verdict', () => {
  // Three groups whose Tukey p for A vs C is between 0.01 and 0.05
  const groups = [
    [10.1, 11.4, 9.8, 10.9, 11.2],
    [11.0, 12.1, 10.6, 11.8, 11.5],
    [11.6, 12.4, 11.1, 12.9, 12.2],
  ];
  it('a pair with 0.01 < p < 0.05 is significant at 0.05 and not at 0.01', () => {
    const at05 = oneWayAnova(groups, ['A', 'B', 'C'], 0.05)!.postHoc!.find((x) => x.groupA === 'A' && x.groupB === 'C')!;
    const at01 = oneWayAnova(groups, ['A', 'B', 'C'], 0.01)!.postHoc!.find((x) => x.groupA === 'A' && x.groupB === 'C')!;
    expect(at05.adjustedPValue).toBeGreaterThan(0.01);
    expect(at05.adjustedPValue).toBeLessThan(0.05);
    expect(at05.significant).toBe(true);
    expect(at01.significant).toBe(false);
    expect(at01.adjustedPValue).toBe(at05.adjustedPValue);
  });

  it('TOST: (1 − 2α) CI and the equivalence decision follow α', () => {
    const g1 = [10.0, 10.4, 9.7, 10.2, 9.9, 10.1];
    const g2 = [10.3, 10.6, 10.0, 10.5, 10.2, 10.4];
    const r05 = tostEquivalence(g1, g2, 0.55, false, 0.05)!;
    const r01 = tostEquivalence(g1, g2, 0.55, false, 0.01)!;
    expect(r05.ciLevel).toBeCloseTo(0.9, 10);
    expect(r01.ciLevel).toBeCloseTo(0.98, 10);
    expect(r05.pValue).toBe(r01.pValue);
    expect(r05.pValue).toBeGreaterThan(0.01);
    expect(r05.pValue).toBeLessThan(0.05);
    expect(r05.equivalence!.equivalent).toBe(true);
    expect(r01.equivalence!.equivalent).toBe(false);
    expect(r01.message).toContain('98% CI');
  });
});

describe('α in the report and the scripts', () => {
  it('Methods say α = 0.01 and the Results show 99% CIs', () => {
    const p = at('grp_anova', 0.01);
    const mr = methodsAndResults(p, runAnalysis(p))!;
    expect(mr.methods).toContain('α = 0.01');
    expect(mr.results).toContain('99% CI');
    expect(mr.results).not.toContain('95% CI');
  });

  it('Python and R scripts use the same α and CI level', () => {
    const p = at('two_welch', 0.01);
    const b = runAnalysis(p);
    const py = generatePythonCode(p, b);
    const r = generateRCode(p, b);
    expect(py).toContain('alpha = 0.01');
    expect(py).toContain('confidence_interval(0.99)');
    expect(r).toContain('alpha <- 0.01');
    expect(r).toContain('conf.level = 0.99');
  });

  it('Tukey and Dunnett scripts pass the CI level', () => {
    const pa = at('grp_anova', 0.01);
    expect(generatePythonCode(pa, runAnalysis(pa))).toContain('tk.confidence_interval(0.99)');
    expect(generateRCode(pa, runAnalysis(pa))).toContain('TukeyHSD(fit, conf.level = 0.99)');
    const pd = at('grp_dunnett', 0.01);
    expect(generateRCode(pd, runAnalysis(pd))).toContain('confint(dn, level = 0.99)');
  });
});

describe('α helpers', () => {
  it('a bad stored α falls back to 0.05', () => {
    expect(safeAlpha(0.01)).toBe(0.01);
    expect(safeAlpha(0)).toBe(0.05);
    expect(safeAlpha(0.7)).toBe(0.05);
    expect(safeAlpha(undefined)).toBe(0.05);
    expect(safeAlpha('0.01')).toBe(0.05);
  });
  it('CI labels', () => {
    expect(ciPct(0.95)).toBe('95');
    expect(ciPct(1 - 0.001)).toBe('99.9');
    expect(ciPct(1 - 2 * 0.05)).toBe('90');
  });
});
