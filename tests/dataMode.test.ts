import { describe, expect, it } from 'vitest';
import { dataMadeFor, modePatch } from '../src/core/dataMode';
import { runAnalysis } from '../src/core/pipeline';
import { applyPatchWithLog } from '../src/core/stepLog';
import { describeEvent, hasValidResult } from '../src/core/stepLogView';
import type { AnalysisMode, ExperimentProject } from '../src/core/types';
import { createBlankProject } from '../src/storage/projectStore';

const filled = (): ExperimentProject => {
  const p = createBlankProject('group');
  const values = [
    ['4.1', '3.9', '4.4', '4.0', '4.2', '4.3'],
    ['7.8', '8.1', '7.6', '8.4', '7.9', '8.0'],
  ];
  return { ...p, columns: p.columns.map((c, i) => ({ ...c, cells: c.cells.map((cell, r) => ({ ...cell, value: values[i][r] ?? '' })) })) };
};
const go = (p: ExperimentProject, mode: AnalysisMode) => ({ ...p, ...modePatch(p, mode) });
const OTHERS: AnalysisMode[] = ['twoway', 'curve', 'linear', 'ddct', 'doe', 'spc'];

describe('Data gives results only in the mode it was made for', () => {
  it('shows the result in its own mode', () => {
    expect(dataMadeFor(filled())).toBeNull();
    expect(hasValidResult('group', runAnalysis(filled()))).toBe(true);
  });

  it.each(OTHERS)('shows no result in %s, and the data comes back unchanged', (mode) => {
    const p = filled();
    const other = go(p, mode);
    expect(dataMadeFor(other)).toBe('group');
    expect(Object.values(runAnalysis(other)).every((v) => v === null)).toBe(true);
    expect(other.columns).toBe(p.columns);
    const back = go(other, 'group');
    expect(dataMadeFor(back)).toBeNull();
    expect(runAnalysis(back)).toEqual(runAnalysis(p));
  });

  it('remembers the first mode through more than one change, also through the planner', () => {
    expect(dataMadeFor(go(go(filled(), 'linear'), 'spc'))).toBe('group');
    const planner = go(filled(), 'power');
    expect(dataMadeFor(planner)).toBeNull();
    expect(dataMadeFor(go(planner, 'curve'))).toBe('group');
  });

  it('gives results again when the scientist says that the data fits, and logs it', () => {
    const p = go(filled(), 'linear');
    const used = applyPatchWithLog(p, { dataMode: 'linear' }, 1, { extra: [{ kind: 'setting_changed', detail: { path: 'dataMode', from: 'group', to: 'linear' } }] });
    expect(dataMadeFor(used)).toBeNull();
    expect(runAnalysis(used).linear?.success).toBe(true);
    expect(describeEvent(used.log!.at(-1)!).title).toBe('Data made for Compare Groups is now used for Standard Curve');
  });

  it('an empty table moves freely, and data typed later belongs to the new mode', () => {
    const p = go(createBlankProject('group'), 'linear');
    expect(p.dataMode).toBeUndefined();
    expect(dataMadeFor({ ...p, columns: filled().columns })).toBeNull();
  });

  it('a project saved before this rule keeps its result', () => {
    const { dataMode: _none, ...old } = filled();
    expect(hasValidResult('group', runAnalysis(old))).toBe(true);
  });
});
