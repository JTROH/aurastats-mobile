import { describe, expect, it } from 'vitest';
import {
  afterLookSentence,
  inSentence,
  buildPlan,
  canLockPlan,
  planDeviations,
  planEventDetail,
  planIntact,
  planSentences,
  planSettings,
  type LockedPlan,
} from '../src/core/planLock';
import { runAnalysis } from '../src/core/pipeline';
import { buildReceipt, receiptMarkdown } from '../src/core/receipt';
import { methodsAndResults } from '../src/core/report';
import { applyPatchWithLog, ensureLog, markFirstLook } from '../src/core/stepLog';
import { describeEvent } from '../src/core/stepLogView';
import type { ExperimentProject } from '../src/core/types';
import { parityCases } from './reference/parityCases';

const T0 = new Date(2026, 11, 12, 10, 0, 0).getTime();
const base = () => ensureLog(JSON.parse(JSON.stringify(parityCases().find((c) => c.name === 'preset_qpcr_anova')!.p)) as ExperimentProject, T0);

/** Lock a plan the way the app does: the plan plus a plan_locked event */
async function locked(p: ExperimentProject, input = {}, at = T0 + 1000): Promise<ExperimentProject> {
  const plan = await buildPlan(p, input, at);
  return applyPatchWithLog(p, { plan }, at, { extra: [{ kind: 'plan_locked', detail: planEventDetail(plan) }] });
}

const dev = (p: ExperimentProject) => planDeviations(p.plan!, p, runAnalysis(p));

const exclude = (p: ExperimentProject, col: number, row: number, reason: string, at: number) =>
  applyPatchWithLog(
    p,
    {
      columns: p.columns.map((c, ci) =>
        ci !== col ? c : { ...c, cells: c.cells.map((x, ri) => (ri === row ? { ...x, excluded: true, excludedReason: reason, excludedAt: at } : x)) }
      ),
    },
    at
  );

describe('plan lock: what the plan holds', () => {
  it('copies the settings that decide the result, with defaults filled in', () => {
    const s = planSettings(base());
    expect(s.mode).toBe('group');
    expect(s.testChoice).toBe(base().testChoice);
    expect(s['groupOptions.alpha']).toBe(0.05);
    expect(s['groupOptions.transform']).toBe('none');
    expect(s.numberFormat).toBe('auto');
    expect(Object.keys(s).some((k) => k.startsWith('curveOptions'))).toBe(false);
  });

  it('holds the written parts, the lock time and a fingerprint', async () => {
    const p = await locked(base(), { primaryComparison: ' Compound A  vs Control ', plannedN: 6, exclusionRule: 'Pipetting error only' });
    const plan = p.plan!;
    expect(plan.lockedAt).toBe(T0 + 1000);
    expect(plan.afterFirstLook).toBe(false);
    expect(plan.primaryComparison).toBe('Compound A vs Control');
    expect(plan.plannedN).toBe(6);
    expect(plan.exclusionRule).toBe('Pipetting error only');
    expect(plan.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await planIntact(plan)).toBe(true);
  });

  it('records the lock in the step log', async () => {
    const p = await locked(base(), { plannedN: 6 });
    const e = p.log!.at(-1)!;
    expect(e.kind).toBe('plan_locked');
    expect(describeEvent(e).title).toBe('Analysis plan locked');
    expect(describeEvent(e).lines).toContain('Planned n: 6 per group');
  });

  it('is marked when locked after results were seen', async () => {
    const seen = markFirstLook(base(), T0 + 500, { mode: 'group' });
    const p = await locked(seen);
    expect(p.plan!.afterFirstLook).toBe(true);
    expect(describeEvent(p.log!.at(-1)!).title).toContain('after results were seen');
    expect(planSentences(p, runAnalysis(p))).toContain('after the results had been viewed');
  });

  it('a changed stored plan no longer matches its fingerprint', async () => {
    const plan = (await locked(base(), { plannedN: 6 })).plan!;
    const edited: LockedPlan = { ...plan, plannedN: 4 };
    expect(await planIntact(edited)).toBe(false);
  });

  it('ignores a planned n that is not a positive number', async () => {
    expect((await buildPlan(base(), { plannedN: 0 }, T0)).plannedN).toBeNull();
    expect((await buildPlan(base(), { plannedN: Number.NaN }, T0)).plannedN).toBeNull();
    expect((await buildPlan(base(), { plannedN: 5.6 }, T0)).plannedN).toBe(6);
  });

  it('the sample-size planner cannot be locked', () => {
    expect(canLockPlan('power')).toBe(false);
    expect(canLockPlan('group')).toBe(true);
  });
});

describe('planDeviations', () => {
  it('no deviation: nothing changed since the lock', async () => {
    const p = await locked(base(), { plannedN: 5 });
    const d = dev(p);
    expect(d.none).toBe(true);
    expect(d.settings).toEqual([]);
    expect(d.data).toEqual([]);
    expect(d.n?.short).toEqual([]);
    expect(planSentences(p, runAnalysis(p))).toContain('There were no deviations from the locked plan.');
  });

  it('a changed setting is listed with the planned and actual value', async () => {
    let p = await locked(base());
    p = applyPatchWithLog(p, { groupOptions: { ...p.groupOptions!, transform: 'log10' } }, T0 + 5000);
    p = applyPatchWithLog(p, { testChoice: 'kruskal' }, T0 + 6000);
    const d = dev(p);
    expect(d.none).toBe(false);
    expect(d.settings.map((s) => [s.path, s.planned, s.actual])).toEqual(
      expect.arrayContaining([
        ['groupOptions.transform', 'none', 'log10'],
        ['testChoice', base().testChoice, 'kruskal'],
      ])
    );
    const s = planSentences(p, runAnalysis(p));
    expect(s).toContain('scale changed from none to log10');
    expect(s).toContain('test changed from');
    expect(s).toContain('Kruskal');
  });

  it('a late exclusion is listed with its reason; one made before the lock is not', async () => {
    let p = exclude(base(), 0, 0, 'Bubble in well', T0 + 100);
    p = await locked(p);
    expect(p.plan!.excludedAtLock).toBe(1);
    expect(dev(p).none).toBe(true);

    p = exclude(p, 1, 2, 'Pipetting error', T0 + 9000);
    const d = dev(p);
    expect(d.data).toHaveLength(1);
    expect(d.data[0].kind).toBe('excluded');
    expect(d.data[0].text).toContain('Pipetting error');
    expect(planSentences(p, runAnalysis(p))).toContain('1 value was excluded after the lock');
  });

  it('an n shortfall names the groups and the achieved n', async () => {
    const p = await locked(base(), { plannedN: 8 });
    const d = dev(p);
    expect(d.n?.planned).toBe(8);
    expect(d.n?.short).toHaveLength(3);
    expect(d.none).toBe(false);
    expect(planSentences(p, runAnalysis(p))).toMatch(/the planned n was 8 per group and the achieved n was .+ 5/);
  });

  it('more replicates than planned is also a deviation', async () => {
    const p = await locked(base(), { plannedN: 3 });
    expect(dev(p).n?.over).toHaveLength(3);
    expect(dev(p).none).toBe(false);
  });

  it('a change of analysis reports the mode only, not the old mode options', async () => {
    let p = await locked(base());
    p = applyPatchWithLog(p, { mode: 'curve' }, T0 + 5000);
    const d = dev(p);
    expect(d.settings.map((s) => s.path)).toEqual(['mode']);
  });

  it('a data import after the lock is a deviation', async () => {
    let p = await locked(base());
    p = applyPatchWithLog(p, {}, T0 + 7000, { extra: [{ kind: 'data_imported', detail: { file: 'new.csv', rows: 5, columns: 3, sha256: null } }] });
    const d = dev(p);
    expect(d.data.map((x) => x.kind)).toEqual(['data_imported']);
    expect(planSentences(p, runAnalysis(p))).toContain('the data were replaced by 1 import after the lock');
  });

  it('typing data after the lock is not a deviation', async () => {
    let p = await locked(base());
    p = applyPatchWithLog(
      p,
      { columns: p.columns.map((c, i) => (i ? c : { ...c, cells: c.cells.map((x, r) => (r === 0 ? { ...x, value: '1.03' } : x)) })) },
      T0 + 8000
    );
    expect(dev(p).none).toBe(true);
  });
});

describe('Methods text', () => {
  it('without a plan or a first look, the Methods text is unchanged', () => {
    const p = base();
    const m = methodsAndResults(p, runAnalysis(p))!.methods;
    expect(m).not.toContain('plan');
    expect(m).not.toContain('first viewed');
  });

  it('with a plan, the Methods text says when it was locked and what it holds', async () => {
    const p = await locked(base(), { primaryComparison: 'Compound A vs Control', plannedN: 5, exclusionRule: 'Pipetting error only' });
    const m = methodsAndResults(p, runAnalysis(p))!.methods;
    expect(m).toContain('was locked in AuraStats Bench on 2026-12-12, before the results were viewed.');
    expect(m).toContain('the primary comparison (Compound A vs Control)');
    expect(m).toContain('the planned n (5 per group)');
    expect(m).toContain('the exclusion rule ("Pipetting error only")');
    expect(m).toContain('There were no deviations from the locked plan.');
  });

  it('after the first look, the Methods text counts the changes made', async () => {
    let p = markFirstLook(base(), T0 + 500, { mode: 'group' });
    expect(afterLookSentence(p)).toBe('No changes were made after the results were first viewed.');
    p = exclude(p, 0, 1, 'Outlier', T0 + 2000);
    p = applyPatchWithLog(p, { testChoice: 'kruskal' }, T0 + 3000);
    const s = afterLookSentence(p);
    expect(s).toBe('After the results were first viewed, there were 1 exclusion and 1 test change (each is listed in the step log).');
    expect(methodsAndResults(p, runAnalysis(p))!.methods).toContain(s);
  });

  it('one change after the first look: "there was"', () => {
    let p = markFirstLook(base(), T0 + 500, { mode: 'group' });
    p = applyPatchWithLog(p, { testChoice: 'kruskal' }, T0 + 3000);
    expect(afterLookSentence(p)).toBe('After the results were first viewed, there was 1 test change (each is listed in the step log).');
  });

  it('no first look, no sentence', () => {
    expect(afterLookSentence(base())).toBe('');
  });

  it('the receipt carries the plan, and its summary names it', async () => {
    const p = await locked(base(), { plannedN: 5 });
    const r = await buildReceipt(p, new Date(T0 + 2000));
    expect(r.project.plan?.sha256).toBe(p.plan!.sha256);
    expect(r.methods?.methods).toContain('There were no deviations from the locked plan.');
    expect(receiptMarkdown(r)).toContain(`before the results were viewed (plan SHA-256 ${p.plan!.sha256})`);
    expect(receiptMarkdown(await buildReceipt(base()))).toContain('- Analysis plan: not locked');
  });
});

describe('review fixes', () => {
  it('a column with data added after the lock is a deviation; an empty one is not', async () => {
    let p = await locked(base());
    const fresh = (header: string, values: string[]) => ({ id: `new-${header}`, header, cells: values.map((value) => ({ value })) });
    p = applyPatchWithLog(p, { columns: [...p.columns, fresh('Empty', ['', ''])] }, T0 + 4000);
    expect(dev(p).none).toBe(true);
    p = applyPatchWithLog(p, { columns: [...p.columns, fresh('Compound C', ['1.1', '1.2', '1.3'])] }, T0 + 5000);
    const d = dev(p);
    expect(d.addedColumns).toEqual(['Compound C']);
    expect(d.none).toBe(false);
    expect(planSentences(p, runAnalysis(p))).toContain('a column (Compound C) was added after the lock');
  });

  it('the dropout allowance: n up to the enrollment target is on plan', async () => {
    const p = await locked(base(), { plannedN: 4, plannedNMax: 5 });
    expect(p.plan!.plannedNMax).toBe(5);
    expect(dev(p).none).toBe(true);
    expect(planSentences(p, runAnalysis(p))).toContain('the planned n (4 to 5 per group)');
    const q = await locked(base(), { plannedN: 3, plannedNMax: 4 });
    expect(dev(q).n?.over).toHaveLength(3);
    expect(planSentences(q, runAnalysis(q))).toContain('the planned n was 3 to 4 per group');
    expect((await buildPlan(base(), { plannedN: 6, plannedNMax: 6 }, T0)).plannedNMax).toBeNull();
    expect((await buildPlan(base(), { plannedNMax: 6 }, T0)).plannedNMax).toBeNull();
  });

  it('events after the lock are found by log order, not by the device clock', async () => {
    let p = await locked(base(), {}, T0 + 10_000);
    // The clock moved back: this exclusion has an earlier time than the lock
    p = exclude(p, 0, 0, 'Pipetting error', T0 + 5_000);
    expect(dev(p).data.map((d) => d.kind)).toEqual(['excluded']);
  });

  it('setting labels keep acronyms and symbols in sentences', () => {
    expect(inSentence('Scale')).toBe('scale');
    expect(inSentence('LSL')).toBe('LSL');
    expect(inSentence('α')).toBe('α');
    expect(inSentence('Target efficiency (%)')).toBe('target efficiency (%)');
  });

  it('SPC Methods text reports the plan deviations, with LSL in capitals', async () => {
    const spc = parityCases().find((c) => c.p.mode === 'spc')!.p as ExperimentProject;
    let p = await locked(ensureLog(JSON.parse(JSON.stringify(spc)), T0));
    p = applyPatchWithLog(p, { spcConfig: { ...(p.spcConfig ?? {}), lsl: 1 } }, T0 + 5000);
    expect(methodsAndResults(p, runAnalysis(p))!.methods).toMatch(/Deviations from the plan: LSL changed from 9\.95 to 1\./);
  });

  it('when the analysis fails, the receipt summary still reports the plan', async () => {
    const lin = parityCases().find((c) => c.p.mode === 'linear')!.p as ExperimentProject;
    let p = await locked(ensureLog(JSON.parse(JSON.stringify(lin)), T0));
    p = applyPatchWithLog(p, { columns: p.columns.map((c) => ({ ...c, cells: c.cells.slice(0, 1) })) }, T0 + 5000);
    const r = await buildReceipt(p, new Date(T0 + 6000));
    expect(r.methods).toBeNull();
    const md = receiptMarkdown(r);
    expect(md).toContain('## Analysis plan');
    expect(md).toContain('The analysis plan was locked in AuraStats Bench on 2026-12-12');
    expect(md).toContain('(device date; ');
  });
});
