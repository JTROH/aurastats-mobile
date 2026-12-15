// Phase 1 of docs/method-advisor-plan.md: structural checks on the Compare Groups decision tree.
// tests/routing.test.ts locks WHAT the tree recommends; this file checks that the tree is complete,
// has no dead parts, only offers tests the engine can run, and always has text to explain itself.
import { describe, expect, it } from 'vitest';
import {
  allFactCombinations,
  buildTrace,
  COMPARE_TREE,
  counterfactuals,
  evaluate,
  FACT_DOMAINS,
  FACT_KEYS,
  FACT_TEXT,
  LEAF_TEXT,
  TEST_LABEL,
  type DesignFacts,
  type FactValue,
} from '../src/core/decision';
import { allowedTests, analyzeGroups, recommendTest } from '../src/core/hypothesis';
import { runAnalysis } from '../src/core/pipeline';
import { methodsAndResults } from '../src/core/report';
import type { ExperimentProject, GroupTestChoice } from '../src/core/types';
import { createStarterPresets } from '../src/storage/projectStore';

const combos = allFactCombinations();
const nodes = Object.values(COMPARE_TREE.nodes);
const leaves = nodes.filter((n) => n.kind === 'leaf');
const asks = nodes.filter((n) => n.kind === 'ask');

describe('Compare Groups decision tree: structure', () => {
  it('enumerates every combination of fact values', () => {
    const size = FACT_KEYS.reduce((n, k) => n * FACT_DOMAINS[k].length, 1);
    expect(combos).toHaveLength(size);
    expect(new Set(combos.map((c) => JSON.stringify(c))).size).toBe(size);
  });

  it('every combination reaches exactly one leaf (complete and deterministic)', () => {
    for (const f of combos) {
      const { leaf } = evaluate(f);
      expect(leaf.kind).toBe('leaf');
      expect(evaluate(f).leaf.id).toBe(leaf.id);
    }
  });

  it('every ask node has exactly one branch per value of its fact, and each branch points to a real node', () => {
    for (const n of asks) {
      if (n.kind !== 'ask') continue;
      const values = n.branches.map((b) => b.value);
      expect([...values].sort()).toEqual([...FACT_DOMAINS[n.fact]].sort());
      for (const b of n.branches) expect(COMPARE_TREE.nodes[b.next]).toBeDefined();
    }
  });

  it('a fact is asked at most once on any path', () => {
    for (const f of combos) {
      const facts = evaluate(f).path.map((s) => s.fact);
      expect(new Set(facts).size).toBe(facts.length);
    }
  });

  it('every node is reachable, so no leaf is dead', () => {
    const reached = new Set<string>();
    for (const f of combos) {
      const { leaf, path } = evaluate(f);
      path.forEach((s) => reached.add(s.nodeId));
      reached.add(leaf.id);
    }
    expect([...reached].sort()).toEqual(Object.keys(COMPARE_TREE.nodes).sort());
  });

  it('node ids match their keys, and the tree is plain data (survives a JSON round trip)', () => {
    for (const [key, n] of Object.entries(COMPARE_TREE.nodes)) expect(n.id).toBe(key);
    expect(JSON.parse(JSON.stringify(COMPARE_TREE))).toEqual(COMPARE_TREE);
  });

  it("each leaf's test is in its own menu, and every menu item is a known test", () => {
    for (const n of leaves) {
      if (n.kind !== 'leaf') continue;
      expect(n.menu).toContain(n.test);
      expect(new Set(n.menu).size).toBe(n.menu.length);
      for (const t of n.menu) {
        expect(t).not.toBe('auto');
        expect(TEST_LABEL[t]).toBeTruthy();
      }
    }
  });

  it('the manual menu does not depend on the comparison (allowedTests has no comparison input)', () => {
    for (const f of combos) {
      const other: DesignFacts = { ...f, comparisons: f.comparisons === 'all_pairs' ? 'vs_control' : 'all_pairs' };
      expect(evaluate(other).leaf.menu).toEqual(evaluate(f).leaf.menu);
    }
  });
});

describe('Compare Groups decision tree: every offered test runs', () => {
  const two = [
    [4.1, 5.2, 3.9, 4.8, 5.0],
    [6.3, 7.1, 5.9, 6.8, 7.4],
  ];
  const many = [...two, [5.1, 5.6, 4.9, 5.3, 6.0]];
  for (const f of combos) {
    const { leaf } = evaluate(f);
    const design = f.structure === 'repeated' ? 'paired' : 'independent';
    const groups = f.k === '2' ? two : many;
    for (const t of leaf.menu) {
      it(`${leaf.id} (${f.structure}, k ${f.k}, ${f.comparisons}): ${t}`, () => {
        const r = analyzeGroups(groups, groups.map((_, i) => `G${i + 1}`), t, { design, comparison: f.comparisons, tostMargin: 2 });
        expect(r.effectiveTest).toBe(t);
        expect(r.result).not.toBeNull();
      });
    }
  }
});

describe('Compare Groups decision tree: text', () => {
  it('every fact has a question, a why-we-ask, and text for every answer', () => {
    for (const key of FACT_KEYS) {
      const t = FACT_TEXT[key];
      expect(t.question.length).toBeGreaterThan(0);
      expect(t.whyWeAsk.length).toBeGreaterThan(0);
      for (const v of FACT_DOMAINS[key]) {
        expect(t.answers[v]?.short, `${key}=${v}`).toBeTruthy();
        expect(t.answers[v]?.consequence, `${key}=${v}`).toBeTruthy();
        expect(t.answers[v]?.ifText, `${key}=${v}`).toBeTruthy();
      }
    }
  });

  it('every leaf has a reason and a Methods justification', () => {
    for (const n of leaves) {
      expect(LEAF_TEXT[n.id]?.reason, n.id).toBeTruthy();
      expect(LEAF_TEXT[n.id]?.justification, n.id).toBeTruthy();
    }
  });

  it('the wrappers return what the tree says', () => {
    for (const f of combos) {
      const { leaf } = evaluate(f);
      const design = f.structure === 'repeated' ? 'paired' : 'independent';
      const k = f.k === '2' ? 2 : 4;
      expect(recommendTest(design, f.comparisons, k)).toEqual({ test: leaf.test, reason: LEAF_TEXT[leaf.id].reason });
      expect(allowedTests(design, k)).toEqual(['auto', ...leaf.menu]);
    }
  });
});

describe('Compare Groups decision tree: what would change it', () => {
  it('lists an answer exactly when that answer changes the test', () => {
    for (const f of combos) {
      const { leaf, path } = evaluate(f);
      const cfs = counterfactuals(f);
      const expected = path.flatMap((s) =>
        (FACT_DOMAINS[s.fact] as readonly FactValue[])
          .filter((v) => v !== s.value)
          .map((v) => ({ fact: s.fact, ifValue: v, test: evaluate({ ...f, [s.fact]: v } as DesignFacts).leaf.test }))
          .filter((x) => x.test !== leaf.test)
      );
      expect(cfs.map(({ fact, ifValue, test }) => ({ fact, ifValue, test }))).toEqual(expected);
      for (const c of cfs) expect(c.text).toContain(TEST_LABEL[c.test]);
    }
  });

  it('independent, 2 groups: matched rows would give a paired t-test, 3+ groups Welch ANOVA', () => {
    const cfs = counterfactuals({ structure: 'independent', k: '2', comparisons: 'all_pairs' });
    expect(cfs.map((c) => c.text)).toEqual([
      'If the rows were matched (same donor / plate / day), you would get Paired t-test.',
      "With 3 or more groups, you would get Welch's ANOVA + Games-Howell.",
    ]);
  });
});

describe('Decision trace in the Compare Groups report', () => {
  const a = [4.1, 5.2, 3.9, 4.8, 5.0];
  const b = [6.3, 7.1, 5.9, 6.8, 7.4];
  const c = [5.1, 5.6, 4.9, 5.3, 6.0];

  it('auto: the trace leaf is the test that ran, with k detected and settings provenance', () => {
    const r = analyzeGroups([a, b, c], ['A', 'B', 'C'], 'auto', { comparison: 'vs_control' });
    const d = r.decision!;
    expect(d.outcome.test).toBe(r.effectiveTest);
    expect(d.outcome.test).toBe('dunnett');
    expect(d.steps.map((s) => [s.fact, s.value, s.provenance])).toEqual([
      ['structure', 'independent', 'default'],
      ['k', '3+', 'detected'],
      ['comparisons', 'vs_control', 'declared'],
    ]);
    expect(d.summary).toBe("ANOVA + Dunnett's vs control, because: independent · 3+ groups · vs control · linear scale");
    expect(d.overriddenBy).toBeUndefined();
    expect(d.treeVersion).toBe(COMPARE_TREE.version);
  });

  it('shows α and the CI level, the log scale and the averaged wells as settings', () => {
    const r = analyzeGroups([[...a, ...a], [...b, ...b]], ['A', 'B'], 'auto', { alpha: 0.01, transform: 'log10', techReps: 2 });
    const ids = r.decision!.modifiers.map((m) => m.id);
    expect(ids).toEqual(['scale', 'wells', 'alpha']);
    expect(r.decision!.modifiers.find((m) => m.id === 'alpha')!.text).toContain('CIs are 99%');
    expect(r.decision!.summary).toContain('log scale');
  });

  it('a manual test is recorded as an override, with the default named', () => {
    const r = analyzeGroups([a, b], ['A', 'B'], 'unpaired');
    expect(r.effectiveTest).toBe('unpaired');
    expect(r.decision!.overriddenBy).toBe('unpaired');
    expect(r.decision!.overrideText).toContain("For this design the recommendation is Welch's t-test");
    expect(r.decision!.justification).toBe("Student's t-test was chosen by the analyst; the design-based default was Welch's t-test.");
  });

  it('picking the recommended test by hand is not an override', () => {
    const r = analyzeGroups([a, b], ['A', 'B'], 'welch');
    expect(r.decision!.overriddenBy).toBeUndefined();
  });

  it('a test that does not fit falls back without an override', () => {
    const r = analyzeGroups([a, b], ['A', 'B'], 'friedman' as GroupTestChoice);
    expect(r.effectiveTest).toBe('welch');
    expect(r.decision!.overriddenBy).toBeUndefined();
  });

  it('matched rows with 3+ conditions: the comparisons do not change the test, only the follow-up pairs', () => {
    const vs = analyzeGroups([a, b, c], ['A', 'B', 'C'], 'auto', { design: 'paired', comparison: 'vs_control' });
    const all = analyzeGroups([a, b, c], ['A', 'B', 'C'], 'auto', { design: 'paired', comparison: 'all_pairs' });
    expect(vs.effectiveTest).toBe('rm_anova');
    expect(all.effectiveTest).toBe('rm_anova');
    expect(vs.result!.postHoc!.length).toBe(2); // B vs A, C vs A
    expect(all.result!.postHoc!.length).toBe(3);
    expect(vs.decision!.steps.map((s) => s.fact)).toEqual(['structure', 'k']);
    expect(vs.decision!.modifiers.find((m) => m.id === 'comparisons')!.text).toContain('each group vs the first column');
    expect(all.decision!.modifiers.find((m) => m.id === 'comparisons')!.text).toContain('All pairs are compared');
  });

  it('when the comparisons are on the path, they are not repeated as a setting', () => {
    const r = analyzeGroups([a, b, c], ['A', 'B', 'C'], 'auto', { comparison: 'vs_control' });
    expect(r.decision!.modifiers.map((m) => m.id)).not.toContain('comparisons');
    const two = analyzeGroups([a, b], ['A', 'B'], 'auto', { comparison: 'vs_control' });
    expect(two.decision!.modifiers.map((m) => m.id)).not.toContain('comparisons');
  });

  it('no trace when nothing ran', () => {
    expect(analyzeGroups([a], ['A']).decision).toBeNull();
  });

  it('every Compare Groups check has a topic', () => {
    const r = analyzeGroups([a, b, c], ['A', 'B', 'C'], 'anova', { comparison: 'all_pairs' });
    expect(r.guardrails.length).toBeGreaterThan(0);
    for (const g of r.guardrails) expect(g.topic, g.title).toBeDefined();
  });
});

describe('Methods text says why the test was used', () => {
  const preset = (id: string) => JSON.parse(JSON.stringify(createStarterPresets().find((p) => p.id === id)!)) as ExperimentProject;
  const groupPresets = createStarterPresets().filter((p) => p.mode === 'group');

  it('every Compare Groups example has the justification sentence', () => {
    expect(groupPresets.length).toBeGreaterThan(0);
    for (const p of groupPresets) {
      const b = runAnalysis(p);
      const t = methodsAndResults(p, b);
      expect(t, p.id).not.toBeNull();
      expect(t!.methods).toContain(b.group!.decision!.justification);
      expect(t!.methods).toMatch(/was chosen (from the design|by the analyst)/);
    }
  });

  it('pipeline: settings left at their default are marked as default, set ones as declared', () => {
    const p = preset(groupPresets[0].id);
    p.groupOptions = { design: 'independent' } as ExperimentProject['groupOptions'];
    const d = runAnalysis(p).group!.decision!;
    expect(d.steps.find((s) => s.fact === 'structure')!.provenance).toBe('declared');
    const cmp = d.steps.find((s) => s.fact === 'comparisons');
    if (cmp) expect(cmp.provenance).toBe('default');
  });
});
