import { describe, expect, it } from 'vitest';
import { makeCell } from '../src/core/csv';
import { runAnalysis } from '../src/core/pipeline';
import { makeEvent } from '../src/core/stepLog';
import { canStartFirstLook, describeEvent, firstLookDelay, firstLookDetail, FIRST_LOOK_MS, FIRST_LOOK_WIDE_MS, hasValidResult } from '../src/core/stepLogView';
import type { ExperimentProject } from '../src/core/types';

const col = (header: string, vals: string[]) => ({ id: header, header, cells: vals.map((v) => makeCell(v)) });

function project(patch: Partial<ExperimentProject>): ExperimentProject {
  return { id: 't', title: 'T', mode: 'group', testChoice: 'auto', columns: [], createdAt: 0, updatedAt: 0, ...patch };
}

describe('first look: what counts as a result on screen', () => {
  it('a group comparison with data is a valid result, and its test and p are kept', () => {
    const p = project({ columns: [col('Ctrl', ['1', '2', '3']), col('Trt', ['4', '5', '6'])] });
    const b = runAnalysis(p);
    expect(hasValidResult('group', b)).toBe(true);
    const d = firstLookDetail('group', b);
    expect(d.mode).toBe('group');
    expect(typeof d.test).toBe('string');
    expect(d.p).toBeCloseTo(b.group!.result!.pValue, 12);
  });

  it('an empty grid is not a result', () => {
    const p = project({ columns: [col('Ctrl', ['', '']), col('Trt', ['', ''])] });
    expect(hasValidResult('group', runAnalysis(p))).toBe(false);
  });

  it('an undefined statistic (zero variance) is not a result', () => {
    const p = project({ columns: [col('Ctrl', ['1', '1', '1']), col('Trt', ['1', '1', '1'])] });
    expect(hasValidResult('group', runAnalysis(p))).toBe(false);
  });

  it('the sample-size planner never counts as a look', () => {
    expect(hasValidResult('power', runAnalysis(project({ mode: 'power' })))).toBe(false);
  });
});

describe('first look: when the timer may run', () => {
  const ready = { resultValid: true, resultsVisible: true, gridFocused: false, modalOpen: false, pageHidden: false, alreadyLooked: false };

  it('runs when a valid result is visible and nothing blocks it', () => {
    expect(canStartFirstLook(ready)).toBe(true);
  });

  it('waits while the user types in the data grid (wide screens show results next to it)', () => {
    expect(canStartFirstLook({ ...ready, gridFocused: true })).toBe(false);
  });

  it('waits while a modal covers the results or the app is in the background', () => {
    expect(canStartFirstLook({ ...ready, modalOpen: true })).toBe(false);
    expect(canStartFirstLook({ ...ready, pageHidden: true })).toBe(false);
  });

  it('does not run without a visible valid result, or twice', () => {
    expect(canStartFirstLook({ ...ready, resultValid: false })).toBe(false);
    expect(canStartFirstLook({ ...ready, resultsVisible: false })).toBe(false);
    expect(canStartFirstLook({ ...ready, alreadyLooked: true })).toBe(false);
  });

  it('wide screens need a longer dwell than phones', () => {
    expect(firstLookDelay(false)).toBe(FIRST_LOOK_MS);
    expect(firstLookDelay(true)).toBe(FIRST_LOOK_WIDE_MS);
    expect(FIRST_LOOK_WIDE_MS).toBeGreaterThan(FIRST_LOOK_MS);
  });
});

describe('step log text', () => {
  it('names tests the same way as the test menu', () => {
    const t = describeEvent(makeEvent('test_changed', { from: 'auto', to: 'welch_anova' }, 0)).title;
    expect(t).not.toContain('welch_anova');
    expect(t).toMatch(/^Test: .+ → .*Welch/);
    expect(describeEvent(makeEvent('test_changed', { from: 'auto', to: 'no_such_test' }, 0)).title).toContain('no_such_test');
  });

  it('describes an exclusion with its reason', () => {
    const t = describeEvent(makeEvent('excluded', { col: 'Trt', row: 3, value: '60', reason: 'Bubble in well' }, 0));
    expect(t).toEqual({ title: 'Excluded Trt, row 3 (value 60)', lines: ['Reason: Bubble in well'] });
  });

  it('uses readable names for settings and modes', () => {
    expect(describeEvent(makeEvent('setting_changed', { path: 'groupOptions.transform', from: 'none', to: 'log10' }, 0)).title).toBe('Scale: none → log10');
    expect(describeEvent(makeEvent('setting_changed', { path: 'unknown.path', from: null, to: 2 }, 0)).title).toBe('unknown.path: (none) → 2');
    expect(describeEvent(makeEvent('mode_changed', { from: 'group', to: 'twoway' }, 0)).title).toBe('Analysis: Compare Groups → Two-Factor');
  });

  it('before the first look, cell edits are a count; after it, each value is listed (max 5)', () => {
    expect(describeEvent(makeEvent('cells_edited', { cells: ['a:1', 'a:2'] }, 0, false)).title).toBe('Data entered or edited (2 cells)');
    const edits = Array.from({ length: 7 }, (_, i) => ({ col: 'Trt', colId: 'Trt', row: i + 1, from: '1', to: '2' }));
    const t = describeEvent(makeEvent('cells_edited', { edits }, 0, true));
    expect(t.title).toBe('Changed 7 values');
    expect(t.lines).toHaveLength(6);
    expect(t.lines[0]).toBe('Trt, row 1: 1 → 2');
    expect(t.lines[5]).toBe('and 2 more');
  });

  it('shows the test and p-value seen at the first look', () => {
    const t = describeEvent(makeEvent('first_look', { mode: 'group', test: "Welch's t-test", p: 0.0312 }, 0));
    expect(t).toEqual({ title: 'First look at results', lines: ["Welch's t-test, p = 0.031"] });
  });

  it('a removed column says how many values went with it', () => {
    const t = describeEvent(makeEvent('columns_changed', { removed: [{ header: 'Compound B', nonEmpty: 5 }] }, 0));
    expect(t.lines).toEqual(['Removed column Compound B (5 values)']);
  });

  it('an import without a fingerprint says so', () => {
    const t = describeEvent(makeEvent('data_imported', { file: 'plate.csv', rows: 9, columns: 3, sha256: null }, 0));
    expect(t.lines[1]).toBe('File fingerprint not available on this connection');
  });
});
