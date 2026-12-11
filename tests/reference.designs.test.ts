import { describe, expect, it } from 'vitest';
import ref from './reference/reference.json';
import { analyzeTwoWay } from '../src/core/twoWay';
import { analyzeDdct } from '../src/core/qpcr';
import { analyzeFactorial } from '../src/core/doe';

const R = ref as Record<string, { inputs: any; expected: any }>;
const close = (a: number, b: number, rel = 1e-7, abs = 1e-10) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.max(abs, rel * Math.abs(b)));

describe('two-way ANOVA vs statsmodels anova_lm(typ=3), unbalanced', () => {
  it('Type III table', () => {
    const { a, b, y } = R.twoway.inputs;
    const e = R.twoway.expected;
    const r = analyzeTwoWay(a, b, y, { factorA: 'Drug', factorB: 'Time' });
    expect(r.success).toBe(true);
    const row = (s: string) => r.table.find((t) => t.source === s)!;
    close(row('Drug').ss, e.A[0]);
    close(row('Drug').f!, e.A[1]);
    close(row('Drug').p!, e.A[2]);
    close(row('Time').p!, e.B[2]);
    close(row('Drug × Time').ss, e.AB[0]);
    close(row('Drug × Time').p!, e.AB[2]);
    close(row('Residual').ss, e.resid[0]);
    expect(row('Residual').df).toBe(e.resid[1]);
  });
});

describe('qPCR ΔΔCt vs SciPy Welch t on ΔCt', () => {
  const rows = (R.ddct.inputs.rows as [string, string, number, number][]).map(([group, bio, ctTarget, ctRef]) => ({ group, bio, ctTarget, ctRef }));
  it('Livak (100% efficiency)', () => {
    const r = analyzeDdct(rows);
    for (const g of ['KO', 'OE']) {
      const o = r.groups.find((x) => x.group === g)!;
      close(o.log2FC, R.ddct.expected[g].log2fc);
      close(o.pValue!, R.ddct.expected[g].p);
      close(o.fcCI![0], R.ddct.expected[g].fc_ci[0], 1e-6);
      close(o.fcCI![1], R.ddct.expected[g].fc_ci[1], 1e-6);
      expect(o.nBio).toBe(3);
    }
  });
  it('Pfaffl efficiency correction', () => {
    const r = analyzeDdct(rows, { efficiencyTarget: 95, efficiencyRef: 105 });
    const o = r.groups.find((x) => x.group === 'KO')!;
    close(o.log2FC, R.ddct_eff.expected.log2fc);
    close(o.pValue!, R.ddct_eff.expected.p);
  });
});

describe('2^k screening', () => {
  it('2^3 + center points vs statsmodels OLS (effects, p, curvature)', () => {
    const runs: number[][] = R.doe_center.inputs.runs;
    const r = analyzeFactorial(
      [
        { name: 'T', values: runs.map((x) => x[0]) },
        { name: 'pH', values: runs.map((x) => x[1]) },
        { name: 'F', values: runs.map((x) => x[2]) },
      ],
      runs.map((x) => x[3])
    );
    expect(r.success).toBe(true);
    const map: Record<string, string> = { a: 'T', b: 'pH', c: 'F', 'a:b': 'T×pH', 'a:c': 'T×F', 'b:c': 'pH×F', 'a:b:c': 'T×pH×F' };
    for (const [k, v] of Object.entries(R.doe_center.expected.effects) as [string, any][]) {
      const e = r.effects.find((x) => x.term === map[k])!;
      close(e.effect, v.effect, 1e-8);
      close(e.p!, v.p, 1e-6);
    }
    close(r.curvature!.estimate, R.doe_center.expected.curv, 1e-8);
    close(r.curvature!.p!, R.doe_center.expected.curv_p, 1e-6);
  });
  it("unreplicated 2^4 uses Lenth's PSE", () => {
    const runs: number[][] = R.doe_lenth.inputs.runs;
    const r = analyzeFactorial(
      ['A', 'B', 'C', 'D'].map((name, j) => ({ name, values: runs.map((x) => x[j]) })),
      runs.map((x) => x[4])
    );
    expect(r.method).toBe('lenth');
    close(r.pse!, R.doe_lenth.expected.pse, 1e-8);
    close(r.me!, R.doe_lenth.expected.me, 1e-8);
    close(r.sme!, R.doe_lenth.expected.sme, 1e-8);
    for (const [k, v] of Object.entries(R.doe_lenth.expected.effects) as [string, number][]) {
      close(r.effects.find((x) => x.term === k)!.effect, v, 1e-8);
    }
    expect(r.effects.slice(0, 3).map((e) => e.term).sort()).toEqual(['A', 'A×C', 'C']);
  });
});
