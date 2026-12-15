// Method Advisor (docs/method-advisor-plan.md): structural checks on the Compare Groups decision tree.
// tests/routing.test.ts locks what the tree recommends for the phase 0 designs; this file checks that
// the tree is complete, has no dead parts, only offers tests the engine can run, and can explain itself.
import { describe, expect, it } from 'vitest';
import {
  allFactCombinations,
  COMPARE_TREE,
  counterfactuals,
  evaluate,
  FACT_DEFAULTS,
  FACT_DOMAINS,
  FACT_KEYS,
  FACT_TEXT,
  ADVISOR_HANDOFF_IDS,
  HANDOFF_TEXT,
  LEAF_TEXT,
  TEST_LABEL,
  type DesignFacts,
  type FactValue,
  type OutcomeNode,
} from '../src/core/decision';
import { allowedTests, analyzeGroups, randomizedBlockAnova, recommendTest } from '../src/core/hypothesis';
import { runAnalysis } from '../src/core/pipeline';
import { methodsAndResults } from '../src/core/report';
import type { ExperimentProject, GroupOptions, GroupTestChoice } from '../src/core/types';
import { createStarterPresets } from '../src/storage/projectStore';

const combos = allFactCombinations();
const nodes = Object.values(COMPARE_TREE.nodes);
const leaves = nodes.flatMap((n) => (n.kind === 'leaf' ? [n] : []));
const handoffs = nodes.filter((n) => n.kind === 'handoff');
const asks = nodes.flatMap((n) => (n.kind === 'ask' ? [n] : []));
const DESIGN: Record<string, GroupOptions['design']> = { independent: 'independent', repeated: 'paired', complete_block: 'block' };
const outcomeKey = (o: OutcomeNode) => (o.kind === 'leaf' ? `test:${o.test}` : `handoff:${o.id}`);

describe('Compare Groups decision tree: structure', () => {
  it('enumerates every combination of fact values', () => {
    const size = FACT_KEYS.reduce((n, k) => n * FACT_DOMAINS[k].length, 1);
    expect(combos).toHaveLength(size);
    expect(new Set(combos.map((c) => JSON.stringify(c))).size).toBe(size);
  });

  it('every combination reaches exactly one leaf or hand-off (complete and deterministic)', () => {
    for (const f of combos) {
      const { outcome } = evaluate(f);
      expect(['leaf', 'handoff']).toContain(outcome.kind);
      expect(evaluate(f).outcome.id).toBe(outcome.id);
    }
  });

  it('every ask node has exactly one branch per value of its fact, and each branch points to a real node', () => {
    for (const n of asks) {
      expect([...n.branches.map((b) => b.value)].sort()).toEqual([...FACT_DOMAINS[n.fact]].sort());
      for (const b of n.branches) expect(COMPARE_TREE.nodes[b.next], `${n.id} → ${b.next}`).toBeDefined();
    }
  });

  it('a fact is asked at most once on any path', () => {
    for (const f of combos) {
      const facts = evaluate(f).path.map((s) => s.fact);
      expect(new Set(facts).size).toBe(facts.length);
    }
  });

  it('every node is reachable, so no leaf or hand-off is dead', () => {
    const reached = new Set<string>();
    for (const f of combos) {
      const { outcome, path } = evaluate(f);
      path.forEach((s) => reached.add(s.nodeId));
      reached.add(outcome.id);
    }
    expect([...reached].sort()).toEqual(Object.keys(COMPARE_TREE.nodes).sort());
  });

  it('node ids match their keys, and the tree is plain data (survives a JSON round trip)', () => {
    for (const [key, n] of Object.entries(COMPARE_TREE.nodes)) expect(n.id).toBe(key);
    expect(JSON.parse(JSON.stringify(COMPARE_TREE))).toEqual(COMPARE_TREE);
  });

  it("each leaf's test is in its own menu, and every menu item is a known test", () => {
    for (const n of leaves) {
      expect(n.menu).toContain(n.test);
      expect(new Set(n.menu).size).toBe(n.menu.length);
      for (const t of n.menu) {
        expect(t).not.toBe('auto');
        expect(TEST_LABEL[t]).toBeTruthy();
      }
    }
  });

  it('the manual menu depends only on the structure and k (allowedTests has no other input)', () => {
    const menus = new Map<string, string>();
    for (const f of combos) {
      const { outcome } = evaluate(f);
      if (outcome.kind !== 'leaf') continue;
      const key = `${f.structure}|${f.k}`;
      const m = JSON.stringify(outcome.menu);
      if (menus.has(key)) expect(m, key).toBe(menus.get(key));
      else menus.set(key, m);
    }
    expect(menus.size).toBe(6); // 3 analysable structures × 2 bands of k
  });

  it('the usual answers (measured value, one value per sample, difference) never hand off', () => {
    for (const f of combos) {
      if (f.response !== 'continuous' || f.unitMatch !== 'same' || f.question !== 'difference' || f.structure === 'incomplete_block') continue;
      expect(evaluate(f).outcome.kind).toBe('leaf');
    }
  });
});

describe('Compare Groups decision tree: every offered test runs', () => {
  const two = [
    [4.1, 5.2, 3.9, 4.8, 5.0],
    [6.3, 7.1, 5.9, 6.8, 7.4],
  ];
  const many = [...two, [5.1, 5.6, 4.9, 5.3, 6.0]];
  const seen = new Set<string>();
  for (const f of combos) {
    const { outcome } = evaluate(f);
    if (outcome.kind !== 'leaf') continue;
    for (const t of outcome.menu) {
      const key = `${f.structure}|${f.k}|${f.comparisons}|${t}`;
      if (seen.has(key)) continue;
      seen.add(key);
      it(`${f.structure}, k ${f.k}, ${f.comparisons}: ${t}`, () => {
        const groups = f.k === '2' ? two : many;
        const r = analyzeGroups(groups, groups.map((_, i) => `G${i + 1}`), t, { design: DESIGN[f.structure], comparison: f.comparisons, tostMargin: 2 });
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

  it('every leaf has a reason and a Methods justification; leaves reached at 3+ groups without the comparisons question explain the follow-up', () => {
    for (const n of leaves) {
      expect(LEAF_TEXT[n.id]?.reason, n.id).toBeTruthy();
      expect(LEAF_TEXT[n.id]?.justification, n.id).toBeTruthy();
    }
    for (const f of combos) {
      const { outcome, path } = evaluate(f);
      if (outcome.kind === 'leaf' && f.k === '3+' && !path.some((s) => s.fact === 'comparisons')) {
        expect(LEAF_TEXT[outcome.id].followUp, outcome.id).toBeDefined();
      }
    }
  });

  it('every hand-off names a method, why, where to run it, and what to export', () => {
    for (const n of handoffs) {
      const h = HANDOFF_TEXT[n.id];
      expect(h?.method, n.id).toBeTruthy();
      expect(h?.why, n.id).toBeTruthy();
      expect(h?.where.length, n.id).toBeGreaterThan(0);
      expect(h?.exportHint, n.id).toBeTruthy();
    }
    // HANDOFF_TEXT also holds the hand-offs only the Method Advisor reaches (tests/advisor.test.ts)
    expect(Object.keys(HANDOFF_TEXT).sort()).toEqual([...handoffs.map((n) => n.id), ...ADVISOR_HANDOFF_IDS].sort());
    expect(Object.keys(LEAF_TEXT).sort()).toEqual(leaves.map((n) => n.id).sort());
  });

  it('the wrappers return what the tree says for the usual answers', () => {
    for (const f of combos) {
      if (f.response !== 'continuous' || f.unitMatch !== 'same' || f.question !== 'difference' || f.structure === 'incomplete_block') continue;
      const { outcome } = evaluate(f);
      if (outcome.kind !== 'leaf') throw new Error('unreachable');
      const k = f.k === '2' ? 2 : 4;
      expect(recommendTest(DESIGN[f.structure], f.comparisons, k)).toEqual({ test: outcome.test, reason: LEAF_TEXT[outcome.id].reason });
      expect(allowedTests(DESIGN[f.structure], k)).toEqual(['auto', ...outcome.menu]);
    }
  });
});

describe('Compare Groups decision tree: what would change it', () => {
  it('lists an answer exactly when that answer changes the outcome', () => {
    for (const f of combos) {
      const { outcome, path } = evaluate(f);
      const expected = path.flatMap((s) =>
        (FACT_DOMAINS[s.fact] as readonly FactValue[])
          .filter((v) => v !== s.value)
          .map((v) => ({ fact: s.fact, ifValue: v, other: evaluate({ ...f, [s.fact]: v } as DesignFacts).outcome }))
          .filter((x) => outcomeKey(x.other) !== outcomeKey(outcome))
          .map((x) => ({ fact: x.fact, ifValue: x.ifValue, outcomeId: x.other.id }))
      );
      const cfs = counterfactuals(f);
      expect(cfs.map(({ fact, ifValue, outcomeId }) => ({ fact, ifValue, outcomeId }))).toEqual(expected);
      for (const c of cfs) if (c.test) expect(c.text).toContain(TEST_LABEL[c.test]);
    }
  });

  it('independent, 2 groups, measured values: the answers that change the test', () => {
    const texts = counterfactuals({ ...FACT_DEFAULTS }).map((c) => c.text);
    expect(texts).toContain('If the response were a score or rank, you would get Mann-Whitney U.');
    expect(texts).toContain("If the response were yes/no, the app would point you to Fisher's exact test (2 groups) or a chi-square test; logistic regression for more factors.");
    expect(texts).toContain('If each row were one subject measured repeatedly, you would get Paired t-test.');
    expect(texts).toContain("With 3 or more groups, you would get Welch's ANOVA + Games-Howell.");
    expect(texts).toContain('If you wanted to show equivalence, you would get Equivalence (TOST).');
    // Averaging equal wells does not change the test, so it is not listed
    expect(counterfactuals({ ...FACT_DEFAULTS }).some((c) => c.ifValue === 'subsampled_equal')).toBe(false);
  });
});

describe('New routes (phase 2a)', () => {
  const a = [4.1, 5.2, 3.9, 4.8, 5.0];
  const b = [6.3, 7.1, 5.9, 6.8, 7.4];
  const c = [5.1, 5.6, 4.9, 5.3, 6.0];
  const run = (groups: number[][], opts: Partial<GroupOptions>, t: GroupTestChoice = 'auto') => analyzeGroups(groups, groups.map((_, i) => 'ABCDEF'[i]), t, opts);

  it.each([
    [{ response: 'ordinal' }, 2, 'mann_whitney'],
    [{ response: 'ordinal' }, 3, 'kruskal'],
    [{ response: 'ordinal', design: 'paired' }, 2, 'wilcoxon'],
    [{ response: 'ordinal', design: 'paired' }, 3, 'friedman'],
    [{ response: 'ordinal', design: 'block' }, 2, 'wilcoxon'],
    [{ response: 'ordinal', design: 'block' }, 3, 'friedman'],
    [{ design: 'block' }, 2, 'paired'],
    [{ design: 'block' }, 3, 'rcbd'],
    [{ question: 'equivalence', tostMargin: 2 }, 2, 'tost'],
    [{ question: 'equivalence', tostMargin: 2, design: 'paired' }, 2, 'tost'],
  ] as [Partial<GroupOptions>, number, GroupTestChoice][])('%o with %i groups → %s', (opts, k, test) => {
    const r = run([a, b, c].slice(0, k), opts);
    expect(r.effectiveTest).toBe(test);
    expect(r.decision!.outcome).toMatchObject({ kind: 'leaf', test });
    expect(r.result).not.toBeNull();
  });

  it.each([
    [{ response: 'binary' }, 'h_binary'],
    [{ response: 'count_small' }, 'h_counts'],
    [{ response: 'time_to_event' }, 'h_survival'],
    [{ unitMatch: 'subsampled_unequal' }, 'h_mixed_unit'],
    [{ unitMatch: 'nested' }, 'h_mixed_unit'],
    [{ response: 'ordinal', unitMatch: 'subsampled_unequal' }, 'h_ord_mixed_unit'],
    [{ response: 'ordinal', unitMatch: 'nested' }, 'h_ord_mixed_unit'],
    [{ question: 'equivalence' }, 'h_equiv_many', 3],
    [{ question: 'equivalence', response: 'ordinal' }, 'h_equiv_rank'],
  ] as [Partial<GroupOptions>, string, number?][])('%o → hand-off %s, no test run', (opts, id, k = 2) => {
    const r = run([a, b, c].slice(0, k), opts);
    expect(r.decision!.outcome).toMatchObject({ kind: 'handoff', handoffId: id });
    expect(r.effectiveTest).toBe('auto');
    expect(r.result).toBeNull();
    expect(r.guardrails[0].title).toBe('Not analysed here: this design needs another method');
    expect(r.decision!.summary.startsWith('Not analysed here: use ')).toBe(true);
  });

  it('scores never go to a linear mixed model, and matched yes/no data get a matched test', () => {
    for (const id of ['h_ord_mixed_unit', 'h_ord_incomplete_block']) {
      expect(HANDOFF_TEXT[id].method).toContain('ordinal mixed model');
      expect(HANDOFF_TEXT[id].where.join(' ')).toContain('ordinal::clmm');
      expect(HANDOFF_TEXT[id].where.join(' ')).not.toContain('lmer');
    }
    expect(HANDOFF_TEXT.h_binary.why).toContain("McNemar's test, or Cochran's Q");
  });

  it('a hand-off with a test picked by hand runs it, warns, and records the override', () => {
    const r = run([a, b], { response: 'binary' }, 'welch');
    expect(r.effectiveTest).toBe('welch');
    expect(r.result).not.toBeNull();
    expect(r.guardrails[0].level).toBe('warn');
    expect(r.decision!.overriddenBy).toBe('welch');
    expect(r.decision!.justification).toContain('chosen by the analyst although the design called for');
  });

  it('TOST picked automatically still asks for the margin when it is missing', () => {
    const r = run([a, b], { question: 'equivalence' });
    expect(r.effectiveTest).toBe('tost');
    expect(r.guardrails.some((g) => g.title === 'Set an equivalence margin')).toBe(true);
  });

  it('the block design follows "Comparisons of interest" in the follow-up only', () => {
    const all = run([a, b, c], { design: 'block' });
    const vs = run([a, b, c], { design: 'block', comparison: 'vs_control' });
    expect(all.result!.postHocMethod).toBe('Tukey HSD (block-adjusted error)');
    expect(vs.result!.postHocMethod).toBe('Dunnett vs A (block-adjusted error)');
    expect(all.result!.postHoc).toHaveLength(3);
    expect(vs.result!.postHoc).toHaveLength(2);
    expect(vs.decision!.modifiers.find((m) => m.id === 'comparisons')!.text).toContain("Dunnett's test on the block-adjusted error");
  });

  it('a summary leaves out the usual answers but keeps the others', () => {
    expect(run([a, b], {}).decision!.summary).toBe("Welch's t-test, because: independent · 2 groups · linear scale");
    expect(run([a, b], { response: 'ordinal' }).decision!.summary).toBe('Mann-Whitney U, because: score / rank · independent · 2 groups · linear scale');
    expect(run([[...a, ...a], [...b, ...b]], { techReps: 2 }).decision!.summary).toBe("Welch's t-test, because: wells averaged · independent · 2 groups · linear scale");
  });
});

describe('Randomized-block ANOVA vs R (aov(y ~ group + block), TukeyHSD) and exact Dunnett', () => {
  // Columns A, B, C; rows are 5 complete blocks
  const A = [12.1, 14.3, 11.8, 15.2, 13.0];
  const B = [13.4, 15.9, 12.6, 16.8, 14.1];
  const C = [12.9, 14.0, 12.5, 15.9, 13.8];
  const M = A.map((_, i) => [A[i], B[i], C[i]]);
  const close = (x: number, y: number, tol = 1e-6) => expect(Math.abs(x - y)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(y)));

  it('F test and Tukey HSD match R', () => {
    const r = randomizedBlockAnova(M, ['A', 'B', 'C'])!;
    close(r.stat, 14.608490566);
    close(r.pValue, 0.002134987707);
    expect(r.dfWithin).toBe(8);
    close(r.table!.find((t) => t.source === 'Residual')!.ms, 0.1413333333);
    const byPair = Object.fromEntries(r.postHoc!.map((p) => [`${p.groupA}-${p.groupB}`, p]));
    // R reports B−A; the app reports A−B (sign flips, CI mirrors)
    close(-byPair['A-B'].diff, 1.28);
    close(byPair['A-B'].adjustedPValue, 0.001680098804, 1e-4);
    close(-byPair['A-B'].ciUpper!, 0.600592919006, 1e-5);
    close(-byPair['A-B'].ciLower!, 1.959407080994, 1e-5);
    close(byPair['A-C'].adjustedPValue, 0.118170949098, 1e-4);
    close(byPair['B-C'].adjustedPValue, 0.034428464802, 1e-4);
  });

  it('Dunnett vs control on the block-adjusted error matches exact integration', () => {
    const r = randomizedBlockAnova(M, ['A', 'B', 'C'], true)!;
    const [bA, cA] = r.postHoc!;
    close(bA.diff, 1.28);
    close(bA.stat, 5.383412679, 1e-6);
    close(bA.adjustedPValue, 0.0012182533, 1e-3);
    close(bA.ciLower!, 0.6444925578, 1e-4);
    close(bA.ciUpper!, 1.9155074422, 1e-4);
    close(cA.adjustedPValue, 0.0918845286, 1e-3);
  });

  it('with 2 conditions it equals the paired t-test (F = t²) and reports the paired difference', () => {
    const r = randomizedBlockAnova(A.map((_, i) => [A[i], B[i]]), ['A', 'B'])!;
    const t = analyzeGroups([A, B], ['A', 'B'], 'paired', { design: 'paired' }).result!;
    close(r.stat, t.stat * t.stat);
    close(r.pValue, t.pValue);
    close(r.meanDiff!, t.meanDiff!);
    expect(r.postHoc).toBeUndefined();
  });
});

describe('Decision trace in the Compare Groups report', () => {
  const a = [4.1, 5.2, 3.9, 4.8, 5.0];
  const b = [6.3, 7.1, 5.9, 6.8, 7.4];
  const c = [5.1, 5.6, 4.9, 5.3, 6.0];

  it('auto: the trace leaf is the test that ran, with k detected and settings provenance', () => {
    const r = analyzeGroups([a, b, c], ['A', 'B', 'C'], 'auto', { comparison: 'vs_control' });
    const d = r.decision!;
    expect(d.outcome).toMatchObject({ kind: 'leaf', test: r.effectiveTest });
    expect(r.effectiveTest).toBe('dunnett');
    expect(d.steps.map((s) => [s.fact, s.value, s.provenance])).toEqual([
      ['response', 'continuous', 'default'],
      ['unitMatch', 'same', 'default'],
      ['structure', 'independent', 'default'],
      ['k', '3+', 'detected'],
      ['question', 'difference', 'default'],
      ['comparisons', 'vs_control', 'declared'],
    ]);
    expect(d.summary).toBe("ANOVA + Dunnett's vs control, because: independent · 3+ groups · vs control · linear scale");
    expect(d.overriddenBy).toBeUndefined();
    expect(d.treeVersion).toBe(COMPARE_TREE.version);
  });

  it('shows α and the CI level, the log scale and the averaged wells as settings', () => {
    const r = analyzeGroups([[...a, ...a], [...b, ...b]], ['A', 'B'], 'auto', { alpha: 0.01, transform: 'log10', techReps: 2 });
    expect(r.decision!.modifiers.map((m) => m.id)).toEqual(['scale', 'wells', 'alpha']);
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
    expect(analyzeGroups([a, b], ['A', 'B'], 'welch').decision!.overriddenBy).toBeUndefined();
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
    expect(vs.result!.postHoc!.length).toBe(2);
    expect(all.result!.postHoc!.length).toBe(3);
    expect(vs.decision!.steps.map((s) => s.fact)).not.toContain('comparisons');
    expect(vs.decision!.modifiers.find((m) => m.id === 'comparisons')!.text).toContain('each condition vs the first column');
    expect(all.decision!.modifiers.find((m) => m.id === 'comparisons')!.text).toContain('All pairs are compared');
  });

  it('when the comparisons are on the path, they are not repeated as a setting', () => {
    expect(analyzeGroups([a, b, c], ['A', 'B', 'C'], 'auto', { comparison: 'vs_control' }).decision!.modifiers.map((m) => m.id)).not.toContain('comparisons');
    expect(analyzeGroups([a, b], ['A', 'B'], 'auto', { comparison: 'vs_control' }).decision!.modifiers.map((m) => m.id)).not.toContain('comparisons');
  });

  it('no trace when nothing ran', () => {
    expect(analyzeGroups([a], ['A']).decision).toBeNull();
  });

  it('every Compare Groups check has a topic', () => {
    for (const opts of [{}, { response: 'binary' as const }, { design: 'block' as const }]) {
      const r = analyzeGroups([a, b, c], ['A', 'B', 'C'], 'anova', opts);
      expect(r.guardrails.length).toBeGreaterThan(0);
      for (const g of r.guardrails) expect(g.topic, g.title).toBeDefined();
    }
  });
});

describe('Methods text says why the test was used', () => {
  const groupPresets = createStarterPresets().filter((p) => p.mode === 'group');

  it('every Compare Groups example has the justification sentence', () => {
    expect(groupPresets.length).toBeGreaterThan(0);
    for (const p of groupPresets) {
      const b = runAnalysis(p);
      const t = methodsAndResults(p, b);
      expect(t, p.id).not.toBeNull();
      expect(t!.methods).toContain(b.group!.decision!.justification);
      expect(t!.methods).toMatch(/was chosen (from the design|by the analyst)|Equivalence was tested/);
    }
  });

  it('pipeline: settings left at their default are marked as default, set ones as declared', () => {
    const p = JSON.parse(JSON.stringify(groupPresets[0])) as ExperimentProject;
    p.groupOptions = { design: 'independent' } as ExperimentProject['groupOptions'];
    const d = runAnalysis(p).group!.decision!;
    expect(d.steps.find((s) => s.fact === 'structure')!.provenance).toBe('declared');
    expect(d.steps.find((s) => s.fact === 'response')!.provenance).toBe('default');
  });

  it('a hand-off has no Methods text (nothing was analysed)', () => {
    const p = JSON.parse(JSON.stringify(groupPresets[0])) as ExperimentProject;
    p.groupOptions = { ...(p.groupOptions as GroupOptions), response: 'binary' };
    p.testChoice = 'auto';
    expect(methodsAndResults(p, runAnalysis(p))).toBeNull();
  });
});

describe('saved values outside the tree', () => {
  it('a bad saved setting is read as the default, and nothing throws', () => {
    const a = [4.1, 5.2, 3.9, 4.8, 5.0];
    const b = [6.3, 7.1, 5.9, 6.8, 7.4];
    const bad = { response: 'percent', unitMatch: 'lots', question: 'maybe', comparison: 'some', design: 'crossover' } as unknown as Partial<GroupOptions>;
    const r = analyzeGroups([a, b], ['A', 'B'], 'auto', bad);
    expect(r.effectiveTest).toBe('welch');
    expect(r.decision!.outcome).toMatchObject({ kind: 'leaf', test: 'welch' });
  });
});
