import { describe, expect, it } from 'vitest';
import { makeCell } from '../src/core/csv';
import { advisorSetup, buildTrace, groupFacts, HANDOFF_TEXT, whyFromTrace } from '../src/core/decision';
import { advisorGroupsMismatch, wellsMismatch } from '../src/core/mismatch';
import { buildModeWhy, modeOrigin } from '../src/core/modeTrace';
import { extractRowAligned } from '../src/core/numeric';
import { runAnalysis } from '../src/core/pipeline';
import { makeEvent } from '../src/core/stepLog';
import { describeEvent } from '../src/core/stepLogView';
import { DEFAULT_GROUP_OPTIONS, type AnalysisMode, type ExperimentProject } from '../src/core/types';
import { annotateTableAnomalies } from '../src/ocr/tableCluster';
import { createAdvisorProject, createStarterPresets } from '../src/storage/projectStore';

const col = (header: string, vals: string[]) => ({ id: header, header, cells: vals.map((v) => makeCell(v)) });
const project = (patch: Partial<ExperimentProject>): ExperimentProject => ({
  id: 't',
  title: 'T',
  mode: 'group',
  testChoice: 'auto',
  columns: [],
  createdAt: 0,
  updatedAt: 0,
  ...patch,
});
const why = (p: ExperimentProject) => runAnalysis(p).modeWhy!;
const step = (p: ExperimentProject, key: string) => why(p).steps.find((s) => s.key === key);
const cfText = (p: ExperimentProject) => why(p).counterfactuals.map((c) => c.text).join(' | ');

describe('"Why this analysis?" for the modes outside Compare Groups', () => {
  it('every example project with data gets a full explanation', () => {
    const modes: AnalysisMode[] = ['twoway', 'ddct', 'doe', 'curve', 'linear'];
    for (const mode of modes) {
      const p = createStarterPresets().find((x) => x.mode === mode)!;
      const v = why(p);
      expect(v.heading).toBe('Why this analysis?');
      expect(v.steps[0].key).toBe('mode');
      // the example has data, so the data-based steps are there too
      expect(v.steps.some((s) => s.provenance === 'detected'), mode).toBe(true);
      expect(v.counterfactuals.length, mode).toBeGreaterThan(0);
      const all = [v.summary, v.reason, v.resultName, ...v.steps.flatMap((s) => [s.question, s.answer, s.consequence]), ...v.counterfactuals.map((c) => c.text)].join(' ');
      expect(all, mode).not.toMatch(/undefined|NaN|null/);
      expect(new Set(v.steps.map((s) => s.key)).size, mode).toBe(v.steps.length);
      expect(new Set(v.counterfactuals.map((c) => c.key)).size, mode).toBe(v.counterfactuals.length);
    }
  });

  it('Compare Groups, SPC and Sample Size get none (Compare Groups has its own trace)', () => {
    for (const mode of ['group', 'spc', 'power'] as AnalysisMode[]) expect(runAnalysis(project({ mode })).modeWhy).toBeNull();
  });

  it('explains a mode before data is entered, without the data steps', () => {
    for (const mode of ['twoway', 'ddct', 'doe', 'curve', 'linear'] as AnalysisMode[]) {
      const v = why(project({ mode, columns: [col('A', []), col('B', [])] }));
      expect(v.steps.length, mode).toBeGreaterThan(0);
      expect(v.summary, mode).not.toMatch(/undefined|NaN/);
    }
  });

  describe('Two-Factor', () => {
    const cells = (reps: number) => {
      const a: string[] = [];
      const b: string[] = [];
      const y: string[] = [];
      let v = 1;
      for (const fa of ['Ctrl', 'Drug']) for (const fb of ['WT', 'KO']) for (let i = 0; i < reps; i++) (a.push(fa), b.push(fb), y.push(String(v++ * 1.3)));
      return [col('Drug', a), col('Genotype', b), col('Viability', y)];
    };

    it('one value per cell: additive model, and more replicates would add the interaction test', () => {
      const p = project({ mode: 'twoway', columns: cells(1) });
      expect(step(p, 'replication')?.answer).toBe('one value per cell');
      expect(why(p).resultName).toContain('additive model');
      expect(cfText(p)).toContain('you would also get the interaction test');
    });

    it('replicates in every cell: full model; balance is read from the data', () => {
      const p = project({ mode: 'twoway', columns: cells(3) });
      expect(step(p, 'replication')?.answer).toBe('replicates in every cell');
      expect(step(p, 'balance')?.answer).toBe('yes (balanced)');
      expect(why(p).resultName).not.toContain('additive');
      const unbal = project({ mode: 'twoway', columns: cells(3).map((c) => ({ ...c, cells: c.cells.slice(0, 11) })) });
      expect(step(unbal, 'balance')?.answer).toBe('no (unbalanced)');
    });

    it('points to the hand-offs with their exact method text, in a sentence', () => {
      const t = cfText(project({ mode: 'twoway', columns: cells(2) }));
      expect(t).toContain(`point you to a linear mixed model`);
      expect(HANDOFF_TEXT.h_twoway_mixed.method.startsWith('A linear mixed model')).toBe(true);
      expect(t).toContain('aligned-rank-transform ANOVA');
    });

    it('scale and comparisons are "you set" only when set', () => {
      const p = project({ mode: 'twoway', columns: cells(2) });
      expect(step(p, 'scale')?.provenance).toBe('default');
      const set = project({ mode: 'twoway', columns: cells(2), groupOptions: { ...DEFAULT_GROUP_OPTIONS, transform: 'log10' } });
      expect(step(set, 'scale')).toMatchObject({ provenance: 'declared', answer: 'log scale' });
    });
  });

  describe('qPCR ΔΔCt', () => {
    const rows = (bio: boolean) => [
      col('Group', ['Ctrl', 'Ctrl', 'Ctrl', 'LPS', 'LPS', 'LPS']),
      col('Bio rep', bio ? ['1', '2', '3', '1', '2', '3'] : []),
      col('Target Ct', ['25.1', '25.3', '24.9', '22.0', '22.4', '21.9']),
      col('Ref Ct', ['18.0', '18.1', '17.9', '18.0', '18.2', '17.8']),
    ];
    it('100% efficiencies give Livak; other values give Pfaffl', () => {
      const p = project({ mode: 'ddct', columns: rows(true) });
      expect(step(p, 'efficiency')).toMatchObject({ answer: '100% for both', provenance: 'default' });
      expect(why(p).resultName).toContain('2^−ΔΔCt');
      const pf = project({ mode: 'ddct', columns: rows(true), ddctOptions: { efficiencyTarget: 92, efficiencyRef: 100 } });
      expect(step(pf, 'efficiency')).toMatchObject({ answer: 'target 92%, reference 100%', provenance: 'declared' });
      expect(why(pf).resultName).toContain('Pfaffl');
      expect(cfText(pf)).toContain('classic 2^−ΔΔCt');
    });
    it('reads Bio rep IDs and the control from the data', () => {
      expect(step(project({ mode: 'ddct', columns: rows(true) }), 'bio')?.answer).toBe('given');
      const none = project({ mode: 'ddct', columns: rows(false) });
      expect(step(none, 'bio')?.answer).toBe('none');
      expect(cfText(none)).toContain('Bio rep ID would average them');
      expect(step(none, 'control')?.answer).toBe('Ctrl');
    });
  });

  describe('Factorial Screen', () => {
    // 2^3 full factorial: A B C, response
    const design = (center: number, reps = 1) => {
      const A: string[] = [];
      const B: string[] = [];
      const C: string[] = [];
      const y: string[] = [];
      for (let r = 0; r < reps; r++)
        for (let i = 0; i < 8; i++) {
          const a = i & 1 ? 1 : -1;
          const b = i & 2 ? 1 : -1;
          const c = i & 4 ? 1 : -1;
          A.push(String(a));
          B.push(String(b));
          C.push(String(c));
          y.push(String(10 + 3 * a + 1.5 * b + 0.2 * c + 0.1 * ((i * 7 + r * 3) % 5)));
        }
      for (let i = 0; i < center; i++) (A.push('0'), B.push('0'), C.push('0'), y.push(String(10.4 + 0.1 * i)));
      return [col('Temp', A), col('pH', B), col('Conc', C), col('Yield', y)];
    };
    it("no replicates: Lenth's method, and replicates or center points would allow t-tests", () => {
      const p = project({ mode: 'doe', columns: design(0) });
      expect(step(p, 'error')?.answer).toBe('none');
      expect(step(p, 'fraction')?.answer).toBe('yes (full factorial)');
      expect(step(p, 'center')?.answer).toBe('no');
      expect(why(p).resultName).toContain('Lenth');
      expect(cfText(p)).toContain('t-tests against the residual error');
      expect(cfText(p)).toContain('curvature test');
    });
    it('center points: residual error and a curvature test', () => {
      const p = project({ mode: 'doe', columns: design(4) });
      expect(step(p, 'center')?.answer).toBe('yes');
      expect(step(p, 'error')?.answer).toMatch(/residual df/);
      expect(cfText(p)).not.toContain('curvature test');
      expect(cfText(p)).toContain('response-surface design');
    });
  });

  describe('curves', () => {
    const conc = ['0.01', '0.1', '1', '10', '100', '1000'];
    it('Dose-Response: reads IC50 vs EC50 from the slope; model and weighting are settings', () => {
      const falls = project({ mode: 'curve', columns: [col('Conc', conc), col('R1', ['100', '97', '80', '35', '8', '3']), col('R2', ['99', '95', '78', '33', '9', '2'])] });
      expect(step(falls, 'direction')?.answer).toBe('falls');
      expect(step(falls, 'model')).toMatchObject({ answer: '4PL', provenance: 'default' });
      expect(cfText(falls)).toContain('5PL');
      expect(cfText(falls)).toContain('Standard Curve');
      const rises = project({ ...falls, columns: [col('Conc', conc), col('R1', ['2', '5', '20', '65', '92', '98'])], curveOptions: { model: '4PL', weighting: '1/Y2' } });
      expect(step(rises, 'direction')?.answer).toBe('rises');
      expect(step(rises, 'weighting')).toMatchObject({ answer: 'weighted 1/Y²', provenance: 'declared' });
    });
    it('Standard Curve: the bend test shows as a step from the data', () => {
      const x = ['0', '125', '250', '500', '750', '1000', '1500', '2000'];
      const bent = project({ mode: 'linear', columns: [col('Std', x), col('A562', ['0.10', '0.25', '0.39', '0.64', '0.86', '1.05', '1.38', '1.62'])] });
      const c = step(bent, 'curvature');
      expect(c?.provenance).toBe('detected');
      expect(c?.answer).toMatch(/^yes \(p/);
      // BCA and Bradford: new dilutions, not a quadratic; other assays may use it
      expect(c?.consequence).toContain('BCA or Bradford: run the standards again with new dilutions in a narrower range');
      expect(c?.consequence).toContain('Other assays: try the quadratic model');
      expect(cfText(bent)).toContain('quadratic model');
      const quad = project({ ...bent, linearOptions: { model: 'quadratic', weighting: 'none' } });
      expect(step(quad, 'curvature')).toBeUndefined();
      expect(why(quad).resultName).toBe('Quadratic fit');
    });
  });

  describe('where the mode came from', () => {
    const created = (detail: Record<string, unknown>) => [makeEvent('created', detail, 0)];
    it('the advisor and a kept scan suggestion; a mode changed later is yours', () => {
      expect(modeOrigin(project({ mode: 'curve', log: created({ source: 'advisor', mode: 'curve' }) }))).toMatchObject({ provenance: 'declared', text: expect.stringContaining('Method Advisor') });
      expect(modeOrigin(project({ mode: 'curve', log: created({ source: 'scan', mode: 'curve', suggestedMode: 'curve' }) })).provenance).toBe('detected');
      expect(modeOrigin(project({ mode: 'curve', log: created({ source: 'scan', mode: 'curve' }) })).provenance).toBe('detected');
      expect(modeOrigin(project({ mode: 'linear', log: created({ source: 'scan', mode: 'linear', suggestedMode: 'curve' }) }))).toMatchObject({ provenance: 'declared', text: expect.stringContaining('imported the scan') });
      expect(modeOrigin(project({ mode: 'twoway', log: created({ source: 'scan', mode: 'curve', suggestedMode: 'curve' }) })).text).toBe('You chose this mode.');
      expect(modeOrigin(project({ mode: 'twoway' })).text).toBe('You chose this mode.');
    });
  });
});

describe('the Compare Groups trace in the shared card shape', () => {
  it('keeps every field the card showed before', () => {
    const { facts, provenance } = groupFacts(DEFAULT_GROUP_OPTIONS, 3, {});
    const t = buildTrace(facts, { provenance, transform: 'none', techReps: 1, alpha: 0.05, ciPercent: '95', selectedTest: 'auto', effectiveTest: 'welch_anova' });
    const v = whyFromTrace(t);
    expect(v).toMatchObject({ heading: 'Why this test?', summary: t.summary, reason: t.reason, resultName: t.testName, resultLabel: 'Result', modifiers: t.modifiers, notes: t.notes });
    expect(v.steps.map((s) => s.key)).toEqual(t.steps.map((s) => s.nodeId));
    expect(v.counterfactuals.map((c) => c.text)).toEqual(t.counterfactuals.map((c) => c.text));
    expect(v.version).toBe(`Decision tree ${t.treeVersion}`);
    expect(v.handoff).toBeUndefined();
  });
});

describe('declared-vs-detected checks (Compare Groups)', () => {
  it('flags samples with fewer wells than declared, and nothing when the wells line up', () => {
    const ok = extractRowAligned([col('A', ['1', '1.1', '1.2', '2', '2.1', '2.2']), col('B', ['3', '3.1', '3.2', '4', '4.1', '4.2'])], 'auto');
    expect(wellsMismatch(ok, 3)).toBeNull();
    expect(wellsMismatch(ok, 1)).toBeNull();
    const short = extractRowAligned([col('A', ['1', '1.1', '1.2', '2', '2.1']), col('B', ['3', '3.1', '3.2', '4', '4.1', '4.2'])], 'auto');
    const g = wellsMismatch(short, 3)!;
    expect(g).toMatchObject({ level: 'warn', topic: 'design', title: '1 sample with fewer than 3 wells' });
    expect(g.detail).toContain('A: sample 2 (rows 4–6) has 2');
  });

  it('flags a group count that differs from the advisor answer', () => {
    const answersOf = (k: string) => ({ goal: 'compare', nFactors: '1', response: 'continuous', unitMatch: 'same', structure: 'independent', k, question: 'difference', comparisons: 'all_pairs', scale: 'none', plannedN: '' });
    const made = (k: string) => createAdvisorProject(advisorSetup(answersOf(k))!, answersOf(k));
    expect(advisorGroupsMismatch(made('2'), 3)?.title).toBe('The plan said 2 groups; the data has 3');
    expect(advisorGroupsMismatch(made('2'), 2)).toBeNull();
    expect(advisorGroupsMismatch(made('3+'), 2)?.title).toBe('The plan said 3 or more groups; the data has 2');
    expect(advisorGroupsMismatch(made('3+'), 4)).toBeNull();
    // not sure, too little data, or not from the advisor: nothing to compare
    expect(advisorGroupsMismatch(made('?'), 3)).toBeNull();
    expect(advisorGroupsMismatch(made('2'), 1)).toBeNull();
    expect(advisorGroupsMismatch(project({}), 3)).toBeNull();
  });

  it('the pipeline adds the checks to the report, and the test does not change', () => {
    const cols = [col('A', ['1', '1.1', '1.2', '2', '2.1']), col('B', ['3', '3.1', '3.2', '4', '4.1', '4.2'])];
    const opts = { ...DEFAULT_GROUP_OPTIONS, techReps: 3 };
    const p = project({ groupOptions: opts, columns: cols });
    const b = runAnalysis(p);
    expect(b.group?.guardrails.some((g) => g.title === '1 sample with fewer than 3 wells')).toBe(true);
    expect(b.group?.effectiveTest).toBe('welch');
  });
});

describe('the scan suggests a mode and says why', () => {
  const cell = (value: string) => ({ value, confidence: 0.99 });
  it('gives the reason for each kind of suggestion', () => {
    const header = annotateTableAnomalies([[cell('Conc (nM)'), cell('Rep 1')], [cell('1'), cell('5')], [cell('10'), cell('40')]]);
    expect(header).toMatchObject({ suggestedMode: 'curve' });
    expect(header.modeReason).toContain('"Conc (nM)"');
    const range = annotateTableAnomalies([[cell('X'), cell('Y')], ...['0.1', '1', '10', '100', '1000'].map((v) => [cell(v), cell('3')])]);
    expect(range.suggestedMode).toBe('curve');
    expect(range.modeReason).toContain('10,000-fold');
    const std = annotateTableAnomalies([[cell('Standard'), cell('A562')], [cell('0'), cell('0.1')], [cell('250'), cell('0.4')]]);
    expect(std.suggestedMode).toBe('linear');
    const grp = annotateTableAnomalies([[cell('Ctrl'), cell('Drug')], [cell('1'), cell('2')], [cell('1.2'), cell('2.2')]]);
    expect(grp).toMatchObject({ suggestedMode: 'group', modeReason: expect.stringContaining('read as a group') });
  });

  it('the step log says when the scientist changed the suggestion', () => {
    const changed = describeEvent(makeEvent('created', { source: 'scan', mode: 'linear', suggestedMode: 'curve', columns: 2 }, 0));
    expect(changed.lines).toContain('The scan suggested Dose-Response; you chose Standard Curve.');
    const kept = describeEvent(makeEvent('created', { source: 'scan', mode: 'curve', suggestedMode: 'curve', columns: 2 }, 0));
    expect(kept.lines.join(' ')).not.toContain('you chose');
  });
});
