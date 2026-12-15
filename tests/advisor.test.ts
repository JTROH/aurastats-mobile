// Method Advisor interview (docs/method-advisor-plan.md, sections 4.2-4.3): the root tree, the walk that
// asks only questions on the live path, "I'm not sure", the settings, the recommendation and the project it makes.
import { describe, expect, it } from 'vitest';
import cases from './reference/advisor_cases.json';
import {
  ADVISOR_FACT_DOMAINS,
  ADVISOR_HANDOFF_IDS,
  ADVISOR_TREE,
  advisorCounterfactuals,
  averageWellsFirst,
  advisorLayout,
  advisorProgress,
  advisorSetup,
  COMPARE_TREE,
  compareFacts,
  evaluate,
  HANDOFF_TEXT,
  INTERVIEW_DOMAINS,
  INTERVIEW_TEXT,
  minAttainableP,
  MODE_LEAF_TEXT,
  plannedNHints,
  relevantAnswers,
  SETTING_TEXT,
  TEST_ASSUMES,
  UNSURE,
  UNSURE_DEFAULTS,
  UNSURE_TEXT,
  walkAdvisor,
  type AdvisorOutcome,
  type Answers,
  type InterviewFact,
} from '../src/core/decision';
import { runAnalysis } from '../src/core/pipeline';
import { describeEvent } from '../src/core/stepLogView';
import type { DataColumn, ExperimentProject } from '../src/core/types';
import { createAdvisorProject } from '../src/storage/projectStore';

const FACTS = Object.keys(INTERVIEW_DOMAINS) as InterviewFact[];
const nodes = Object.values(ADVISOR_TREE.nodes);

/** Every combination of answers to every fact (the route uses only some of them) */
function allAnswerCombos(): Answers[] {
  let out: Answers[] = [{}];
  for (const f of FACTS) out = out.flatMap((a) => INTERVIEW_DOMAINS[f].map((v) => ({ ...a, [f]: v })));
  return out;
}

/** Run the interview: answer each question from `source`, settings with '' (skipped) or a usual value */
function interview(source: Answers): { answers: Answers; asked: string[] } {
  const answers: Answers = {};
  const asked: string[] = [];
  for (let i = 0; i < 40; i++) {
    const w = walkAdvisor(answers);
    if (!w.next) return { answers, asked };
    asked.push(w.next);
    const fromSource = source[w.next];
    answers[w.next] = fromSource ?? (w.next === 'wells' ? '3' : w.next === 'scale' ? 'none' : w.next === 'comparisons' ? 'all_pairs' : '');
  }
  throw new Error('interview did not end');
}

const key = (o: AdvisorOutcome) => (o.kind === 'mode' ? `mode:${o.mode}` : o.kind === 'test' ? `test:${o.test}` : `handoff:${o.id}`);

describe('advisor tree structure', () => {
  it('every ask node has exactly one branch per answer, and every branch target exists', () => {
    for (const n of nodes) {
      if (n.kind !== 'ask') continue;
      expect(n.branches.map((b) => b.value).sort(), n.id).toEqual([...INTERVIEW_DOMAINS[n.fact]].sort());
      for (const b of n.branches) expect(ADVISOR_TREE.nodes[b.next], `${n.id} → ${b.next}`).toBeDefined();
    }
  });

  it('every node is reachable from the root', () => {
    const seen = new Set<string>();
    const visit = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      const n = ADVISOR_TREE.nodes[id];
      if (n.kind === 'ask') n.branches.forEach((b) => visit(b.next));
    };
    visit(ADVISOR_TREE.root);
    expect([...seen].sort()).toEqual(Object.keys(ADVISOR_TREE.nodes).sort());
  });

  it('every mode leaf and every hand-off has text; ADVISOR_HANDOFF_IDS lists exactly the hand-offs the Compare tree lacks', () => {
    for (const n of nodes) {
      if (n.kind === 'mode') expect(MODE_LEAF_TEXT[n.id]?.mode, n.id).toBe(n.mode);
      if (n.kind === 'handoff') expect(HANDOFF_TEXT[n.id]?.where.length, n.id).toBeGreaterThan(0);
    }
    const compareHandoffs = new Set(Object.values(COMPARE_TREE.nodes).filter((n) => n.kind === 'handoff').map((n) => n.id));
    const advisorOnly = nodes.filter((n) => n.kind === 'handoff' && !compareHandoffs.has(n.id)).map((n) => n.id);
    expect(advisorOnly.sort()).toEqual([...ADVISOR_HANDOFF_IDS].sort());
    expect(Object.keys(MODE_LEAF_TEXT).sort()).toEqual(nodes.filter((n) => n.kind === 'mode').map((n) => n.id).sort());
  });

  it('every question and every answer has interview text; every fact has an "I\'m not sure" text and a valid assumed value', () => {
    for (const f of FACTS) {
      const t = INTERVIEW_TEXT[f];
      expect(t?.question, f).toBeTruthy();
      expect(t.whyWeAsk, f).toBeTruthy();
      expect(t.learnMore, f).toBeTruthy();
      for (const v of INTERVIEW_DOMAINS[f]) {
        expect(t.answers[v]?.label, `${f}=${v}`).toBeTruthy();
        expect(t.answers[v]?.short, `${f}=${v}`).toBeTruthy();
        expect(t.answers[v]?.ifText, `${f}=${v}`).toBeTruthy();
      }
      expect(Object.keys(t.answers).sort(), f).toEqual([...INTERVIEW_DOMAINS[f]].sort());
      expect(UNSURE_TEXT[f], f).toBeTruthy();
      expect(INTERVIEW_DOMAINS[f]).toContain(UNSURE_DEFAULTS[f]);
    }
    for (const s of Object.values(SETTING_TEXT)) expect(s.question && s.whyWeAsk && s.learnMore).toBeTruthy();
  });

  it('every test the Compare tree can recommend has an assumptions list', () => {
    for (const n of Object.values(COMPARE_TREE.nodes)) if (n.kind === 'leaf') expect(TEST_ASSUMES[n.test]?.length, n.test).toBeGreaterThan(0);
  });
});

describe('the interview over every combination of answers', () => {
  const combos = allAnswerCombos();

  it(`ends for all ${combos.length} combinations, asks only questions on the path, and one factor gives the Compare tree's answer`, () => {
    const askedFacts = new Set<string>();
    for (const c of combos) {
      const { answers, asked } = interview(c);
      const w = walkAdvisor(answers);
      expect(w.next).toBeUndefined();
      const pathFacts = w.path.map((s) => s.fact as string);
      // Every fact asked is on the path, except settings and comparisons asked as a setting
      for (const a of asked) if (!pathFacts.includes(a)) expect(['wells', 'scale', 'margin', 'plannedN', 'comparisons']).toContain(a);
      // and every fact on the path was asked, once
      for (const f of pathFacts) expect(asked.filter((a) => a === f)).toHaveLength(1);
      asked.forEach((a) => askedFacts.add(a));
      if (c.goal === 'compare' && c.nFactors === '1') {
        const compare = evaluate(compareFacts(answers)).outcome;
        const want = compare.kind === 'leaf' ? `test:${compare.test}` : `handoff:${compare.id}`;
        expect(key(w.outcome!)).toBe(want);
      }
    }
    // Every question can be reached
    for (const f of FACTS) expect(askedFacts.has(f), f).toBe(true);
    for (const s of Object.keys(SETTING_TEXT)) expect(askedFacts.has(s), s).toBe(true);
  }, 60_000); // about 1 s alone; slower when every test file runs at once

  it('"I\'m not sure" gives the same route as the assumed value, and is marked on the path', () => {
    for (const c of combos.filter((_, i) => i % 7 === 0)) {
      const { answers } = interview(c);
      const w = walkAdvisor(answers);
      for (const step of w.path) {
        if (step.value !== UNSURE_DEFAULTS[step.fact]) continue;
        const u = walkAdvisor({ ...answers, [step.fact]: UNSURE });
        expect(key(u.outcome!)).toBe(key(w.outcome!));
        expect(u.path.find((s) => s.fact === step.fact)?.unsure).toBe(true);
      }
    }
  });

  it('progress never goes backwards past the total, and ends at 100%', () => {
    for (const c of combos.filter((_, i) => i % 97 === 0)) {
      const { answers, asked } = interview(c);
      const partial: Answers = {};
      for (const k of asked) {
        const p = advisorProgress(partial);
        expect(p.done).toBeLessThanOrEqual(p.total);
        partial[k as keyof Answers] = answers[k as keyof Answers];
      }
      const end = advisorProgress(answers);
      expect(end.done).toBe(end.total);
    }
  });
});

describe('settings asked by the interview', () => {
  const base: Answers = { goal: 'compare', nFactors: '1', response: 'continuous', unitMatch: 'same', structure: 'independent', k: '2', question: 'difference' };

  it('wells are asked right after "the same number of wells", before the next fact', () => {
    expect(walkAdvisor({ goal: 'compare', nFactors: '1', response: 'continuous', unitMatch: 'subsampled_equal' }).next).toBe('wells');
    expect(walkAdvisor({ goal: 'compare', nFactors: '1', response: 'continuous', unitMatch: 'subsampled_equal', wells: '3' }).next).toBe('structure');
  });

  it('two factors: the unit question is asked, the number of wells is not, and the screen says to average equal wells first', () => {
    const tw: Answers = { goal: 'compare', nFactors: '2', response: 'continuous' };
    expect(walkAdvisor(tw).next).toBe('unitMatch');
    const equal = walkAdvisor({ ...tw, unitMatch: 'subsampled_equal', structure: 'independent' });
    expect(equal.next).toBeUndefined();
    expect(equal.settings).toEqual([]);
    expect(averageWellsFirst(equal)).toBe(true);
    for (const unitMatch of ['same', UNSURE]) expect(averageWellsFirst(walkAdvisor({ ...tw, unitMatch, structure: 'independent' }))).toBe(false);
    // Compare Groups averages the wells itself
    expect(averageWellsFirst(walkAdvisor({ ...base, unitMatch: 'subsampled_equal', wells: '3', scale: 'none', plannedN: '' }))).toBe(false);
    for (const unitMatch of ['subsampled_unequal', 'nested']) expect(walkAdvisor({ ...tw, unitMatch }).outcome).toMatchObject({ kind: 'handoff', id: 'h_twoway_unit' });
  });

  it('comparisons are asked as a setting only when they change the follow-up tests, not the test', () => {
    expect(walkAdvisor({ ...base, structure: 'complete_block', k: '3+' }).next).toBe('comparisons'); // RCBD: Tukey or Dunnett
    expect(walkAdvisor({ ...base, response: 'ordinal', k: '3+' }).next).toBe('comparisons'); // Kruskal: Dunn's all pairs or vs control
    const ind = walkAdvisor({ ...base, k: '3+' }); // independent, measured values: comparisons is on the route
    expect(ind.next).toBe('comparisons');
    expect(ind.askComparisons).toBe(false);
    expect(walkAdvisor({ ...base }).askComparisons).toBe(false);
  });

  it('scale only for measured values, margin only for TOST, n only when a test runs', () => {
    expect(walkAdvisor(base).settings).toEqual(['scale', 'plannedN']);
    expect(walkAdvisor({ ...base, question: 'equivalence' }).settings).toEqual(['scale', 'margin', 'plannedN']);
    expect(walkAdvisor({ ...base, response: 'ordinal' }).settings).toEqual(['plannedN']);
    expect(walkAdvisor({ goal: 'potency' }).settings).toEqual([]);
    expect(walkAdvisor({ goal: 'compare', nFactors: '1', response: 'binary' }).settings).toEqual([]);
  });
});

describe('the recommendation', () => {
  const rcbd: Answers = {
    goal: 'compare', nFactors: '1', response: 'continuous', unitMatch: 'subsampled_equal', wells: '3',
    structure: 'complete_block', k: '3+', question: 'difference', comparisons: 'vs_control', scale: 'none', plannedN: '4',
  };

  it('"what would change it" lines all lead to another analysis, and never assume a root answer', () => {
    const lines = advisorCounterfactuals(rcbd);
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(key(l.outcome)).not.toBe('test:rcbd');
      expect(l.fact).not.toBe('goal');
    }
    // 3+ factors would need the levels question, which was never asked
    expect(lines.some((l) => l.fact === 'nFactors' && l.ifValue === '3+')).toBe(false);
    expect(lines.find((l) => l.fact === 'structure' && l.ifValue === 'repeated')?.text).toBe(
      'If each subject were measured under every condition, you would get Repeated-measures ANOVA.'
    );
    expect(lines.every((l) => !/point you to A /.test(l.text))).toBe(true);
  });

  it('the layout names the columns and how to enter rows and wells', () => {
    const l = advisorLayout(rcbd)!;
    expect(l.columns).toEqual(['Control', 'Treatment A', 'Treatment B']);
    expect(l.note).toContain('Each plate or day block takes 3 rows next to each other, one row per well');
    expect(l.note).toContain('control in the first column');
    expect(advisorLayout({ goal: 'relative_expression' })!.columns).toEqual(['Group', 'Bio rep', 'Target Ct', 'Reference Ct']);
  });

  it('planned n: the smallest p of rank tests is the bound the analysis uses, and too few samples are flagged before the run', () => {
    expect(minAttainableP('mann_whitney', 3)).toBeCloseTo(0.1, 12);
    expect(minAttainableP('wilcoxon', 5)).toBeCloseTo(0.0625, 12);
    expect(minAttainableP('welch', 5)).toBeUndefined();
    const mw: AdvisorOutcome = { kind: 'test', id: 'mann_whitney', test: 'mann_whitney', menu: [] };
    const wx: AdvisorOutcome = { kind: 'test', id: 'wilcoxon_rep', test: 'wilcoxon', menu: [] };
    const welch: AdvisorOutcome = { kind: 'test', id: 'welch_t', test: 'welch', menu: [] };
    expect(plannedNHints(mw, 3)[0]).toMatchObject({ level: 'warn' });
    expect(plannedNHints(mw, 3)[0].text).toContain('at least 4 per group');
    expect(plannedNHints(mw, 4)).toEqual([]);
    expect(plannedNHints(wx, 5, 0.05, true)[0].text).toContain('at least 6 rows');
    expect(plannedNHints(welch, 2)[0]).toMatchObject({ level: 'info' });
    expect(plannedNHints(welch, 6)).toEqual([]);
    expect(plannedNHints({ kind: 'mode', id: 'm_power', mode: 'power' }, 3)).toEqual([]);
  });

  it('relevantAnswers drops answers left behind when the route changed', () => {
    const changed = { ...rcbd, goal: 'potency' };
    expect(relevantAnswers(changed)).toEqual({ goal: 'potency' });
    expect(Object.keys(relevantAnswers(rcbd)).sort()).toEqual(Object.keys(rcbd).sort());
  });
});

describe('the project the advisor creates', () => {
  const rcbd: Answers = {
    goal: 'compare', nFactors: '1', response: 'continuous', unitMatch: 'subsampled_equal', wells: '2',
    structure: 'complete_block', k: '3+', question: 'difference', comparisons: 'vs_control', scale: 'none', plannedN: '',
  };

  it('holds only the declared settings; "not sure" answers stay defaults', () => {
    expect(advisorSetup(rcbd)!.groupOptions).toEqual({
      design: 'block', response: 'continuous', techReps: 2, question: 'difference', comparison: 'vs_control', transform: 'none',
    });
    const unsure = advisorSetup({ ...rcbd, structure: UNSURE, wells: UNSURE, scale: UNSURE, unitMatch: 'same' })!;
    expect(unsure.groupOptions!.design).toBeUndefined();
    expect(unsure.groupOptions!.techReps).toBeUndefined();
    expect(unsure.groupOptions!.transform).toBeUndefined();
  });

  it('no project for hand-offs outside Compare Groups or for incomplete blocks; a group project for the others', () => {
    expect(advisorSetup({ goal: 'optimize' })).toBeNull();
    expect(advisorSetup({ goal: 'compare', nFactors: '2', response: 'continuous', unitMatch: 'same', structure: 'repeated' })).toBeNull();
    expect(advisorSetup({ goal: 'compare', nFactors: '1', response: 'continuous', unitMatch: 'same', structure: 'incomplete_block' })).toBeNull();
    expect(advisorSetup({ goal: 'compare', nFactors: '1', response: 'binary' })).toMatchObject({ mode: 'group', groupOptions: { response: 'binary' } });
    expect(advisorSetup({ goal: 'compare', nFactors: '1', response: 'continuous', unitMatch: 'nested' })!.groupOptions).toEqual({ response: 'continuous', unitMatch: 'nested' });
    expect(advisorSetup({ goal: 'monitor' })).toMatchObject({ mode: 'spc' });
    expect(advisorSetup({ goal: 'compare', nFactors: '1' })).toBeNull(); // not finished
  });

  it('every golden advisor case that ends in a test or mode can create a project of that mode', () => {
    for (const c of cases.advisorCases) {
      const { answers } = interview(c.answers as Answers);
      const setup = advisorSetup(answers);
      const e = c.expect as { mode?: string; test?: string; handoff?: string };
      if (e.mode) expect(setup?.mode, c.id).toBe(e.mode);
      if (e.test) expect(setup?.mode, c.id).toBe('group');
    }
  });

  it('with data entered, the analysis runs the recommended test, and the Why card says the design was declared', () => {
    const proj = createAdvisorProject(advisorSetup(rcbd)!, rcbd);
    expect(proj.mode).toBe('group');
    expect(proj.columns.map((c) => c.header)).toEqual(['Control', 'Treatment A', 'Treatment B']);
    // 3 blocks × 2 wells per block
    const values = [
      [10, 10.2, 11, 11.4, 9.5, 9.7],
      [12, 12.2, 13.1, 13.3, 11.2, 11.0],
      [10.5, 10.7, 11.9, 11.7, 10.1, 10.3],
    ];
    const columns: DataColumn[] = proj.columns.map((c, i) => ({ ...c, cells: values[i].map((v) => ({ value: String(v) })) }));
    const g = runAnalysis({ ...proj, columns } as ExperimentProject).group!;
    expect(g.effectiveTest).toBe('rcbd');
    expect(g.nUsed).toEqual([3, 3, 3]);
    expect(g.decision!.steps.find((s) => s.fact === 'structure')).toMatchObject({ value: 'complete_block', provenance: 'declared' });
    expect(g.result!.postHocMethod).toContain('Dunnett');

    // "Not sure" about the structure: Welch ANOVA by default, labelled default
    const unsure = { ...rcbd, structure: UNSURE };
    const p2 = createAdvisorProject(advisorSetup(unsure)!, unsure);
    const g2 = runAnalysis({ ...p2, columns: p2.columns.map((c, i) => ({ ...c, cells: values[i].map((v) => ({ value: String(v) })) })) } as ExperimentProject).group!;
    expect(g2.decision!.steps.find((s) => s.fact === 'structure')).toMatchObject({ value: 'independent', provenance: 'default' });
  });

  it('the step log records that the advisor made it, what it recommended and the answers', () => {
    const proj = createAdvisorProject(advisorSetup(rcbd)!, { ...rcbd, calibShape: 'linear' });
    expect(proj.log).toHaveLength(1);
    expect(proj.log![0].detail).toMatchObject({ source: 'advisor', mode: 'group', recommended: 'Randomized-block ANOVA' });
    expect((proj.log![0].detail.answers as Answers).calibShape).toBeUndefined();
    const text = describeEvent(proj.log![0]);
    expect(text.title).toBe('Project created (with the Method Advisor)');
    expect(text.lines.join(' ')).toContain('Recommended: Randomized-block ANOVA');
    const modeProj = createAdvisorProject(advisorSetup({ goal: 'relative_expression' })!, { goal: 'relative_expression' });
    expect(modeProj).toMatchObject({ mode: 'ddct', title: 'Untitled qPCR Run' });
    expect(modeProj.groupOptions).toBeUndefined();
  });

  it('root fact domains are finite and small enough to check exhaustively', () => {
    const size = Object.values(ADVISOR_FACT_DOMAINS).reduce((a, d) => a * d.length, 1);
    expect(size).toBe(120);
  });
});
