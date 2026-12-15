// Golden scenarios for the Compare Groups decision tree (tests/reference/advisor_cases.json).
// The same table is walked independently in Python (tests/reference/advisor_walk.py) on the exported tree.
import { describe, expect, it } from 'vitest';
import cases from './reference/advisor_cases.json';
import exported from './reference/decision_tree.json';
import { ADVISOR_TREE, COMPARE_TREE, evaluate, exportedTrees, FACT_DEFAULTS, walkAdvisor, type Answers, type DesignFacts } from '../src/core/decision';
import { analyzeGroups } from '../src/core/hypothesis';
import type { GroupOptions } from '../src/core/types';

type Case = { id: string; vignette: string; facts: Partial<DesignFacts>; expect: { test?: string; handoff?: string } };
const CASES = cases.cases as Case[];

describe('golden scenarios', () => {
  it('the exported tree is up to date (run: npx vite-node scripts/export-decision-tree.ts)', () => {
    expect(exported).toEqual(JSON.parse(JSON.stringify(exportedTrees())));
  });

  it('ids are unique and every vignette is written out', () => {
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    for (const c of CASES) expect(c.vignette.length, c.id).toBeGreaterThan(20);
  });

  it.each(CASES.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const { outcome } = evaluate({ ...FACT_DEFAULTS, ...c.facts });
    expect(outcome.kind === 'leaf' ? { test: outcome.test } : { handoff: outcome.id }).toEqual(c.expect);
  });

  it('every leaf test and every hand-off of the tree appears in at least one scenario', () => {
    const covered = new Set(CASES.map((c) => c.expect.test ?? c.expect.handoff));
    for (const n of Object.values(COMPARE_TREE.nodes)) {
      if (n.kind === 'leaf') expect(covered.has(n.test), n.id).toBe(true);
      if (n.kind === 'handoff') expect(covered.has(n.id), n.id).toBe(true);
    }
  });
});

describe('advisor golden scenarios (the same table is walked in Python)', () => {
  type AdvisorCase = { id: string; vignette: string; answers: Answers; expect: { mode?: string; test?: string; handoff?: string } };
  const ADV = cases.advisorCases as AdvisorCase[];

  it('ids are unique and every vignette is written out', () => {
    expect(new Set(ADV.map((c) => c.id)).size).toBe(ADV.length);
    for (const c of ADV) expect(c.vignette.length, c.id).toBeGreaterThan(20);
  });

  it.each(ADV.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const w = walkAdvisor(c.answers);
    const o = w.outcome!;
    expect(o, c.id).toBeDefined();
    expect(o.kind === 'mode' ? { mode: o.mode } : o.kind === 'test' ? { test: o.test } : { handoff: o.id }).toEqual(c.expect);
  });

  it('every mode leaf and every advisor-only hand-off appears in at least one scenario', () => {
    const covered = new Set(ADV.map((c) => c.expect.mode ?? c.expect.handoff ?? c.expect.test));
    for (const n of Object.values(ADVISOR_TREE.nodes)) {
      if (n.kind === 'mode') expect(covered.has(n.mode), n.id).toBe(true);
      if (n.kind === 'handoff') expect(covered.has(n.id), n.id).toBe(true);
    }
  });
});

describe('golden scenarios with data: the pipeline runs the test the tree picks', () => {
  it('pseudoreplication: 3 mice × triplicate wells → wells averaged, n = 3 per group', () => {
    const ctrl = [10.1, 10.3, 9.9, 12.0, 12.4, 11.8, 9.0, 9.2, 8.9];
    const trt = [13.1, 13.4, 12.8, 14.9, 15.2, 15.0, 12.2, 12.0, 12.5];
    const r = analyzeGroups([ctrl, trt], ['Ctrl', 'Trt'], 'auto', { techReps: 3 });
    expect(r.effectiveTest).toBe('welch');
    expect(r.nUsed).toEqual([3, 3]);
    expect(r.decision!.steps.find((s) => s.fact === 'unitMatch')).toMatchObject({ value: 'subsampled_equal', provenance: 'declared' });
  });

  it('Mann-Whitney 3 vs 3: chosen up front, and the checks say p cannot go below 0.10', () => {
    const r = analyzeGroups([[1, 2, 2], [3, 4, 4]], ['Sham', 'Injury'], 'auto', { response: 'ordinal' });
    expect(r.effectiveTest).toBe('mann_whitney');
    expect(r.guardrails.some((g) => g.title.startsWith('This test cannot reach p < 0.05'))).toBe(true);
  });

  it('5 vs control with unequal SDs: Dunnett stays, a check points to Welch t vs control', () => {
    const base = [10, 11, 9, 10.5, 9.5];
    const groups = [base, base.map((x) => x * 1.1), base.map((x) => (x - 10) * 4 + 12), base.map((x) => x + 1), base.map((x) => (x - 10) * 4 + 13), base.map((x) => x + 2)];
    const r = analyzeGroups(groups, groups.map((_, i) => `G${i}`), 'auto', { comparison: 'vs_control' } as Partial<GroupOptions>);
    expect(r.effectiveTest).toBe('dunnett');
    expect(r.guardrails.some((g) => g.title.startsWith('Group SDs differ') && g.detail.includes('Welch t vs control (Holm)'))).toBe(true);
  });

  it('3 plates × 4 treatments → randomized-block ANOVA with Tukey on the block-adjusted error', () => {
    const r = analyzeGroups(
      [
        [5.1, 6.0, 4.8],
        [5.9, 6.7, 5.5],
        [6.4, 7.5, 6.0],
        [5.0, 6.2, 4.9],
      ],
      ['T1', 'T2', 'T3', 'T4'],
      'auto',
      { design: 'block' }
    );
    expect(r.effectiveTest).toBe('rcbd');
    expect(r.result!.postHocMethod).toBe('Tukey HSD (block-adjusted error)');
    expect(r.result!.dfWithin).toBe(6);
  });
});
