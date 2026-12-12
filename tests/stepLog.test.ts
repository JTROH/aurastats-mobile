import { describe, expect, it } from 'vitest';
import { makeCell } from '../src/core/csv';
import {
  appendEvents,
  applyPatchWithLog,
  diffToEvents,
  ensureLog,
  hasFirstLook,
  makeEvent,
  markFirstLook,
  sha256Hex,
  type CellEdit,
  type LogEvent,
} from '../src/core/stepLog';
import type { DataColumn, ExperimentProject } from '../src/core/types';

const col = (id: string, vals: string[]): DataColumn => ({ id, header: id, cells: vals.map((v) => makeCell(v)) });

function project(patch: Partial<ExperimentProject> = {}): ExperimentProject {
  return {
    id: 't',
    title: 'T',
    mode: 'group',
    testChoice: 'auto',
    columns: [col('Ctrl', ['1', '2', '3']), col('Trt', ['4', '5', '6'])],
    log: [makeEvent('created', { source: 'blank' }, 0)],
    createdAt: 0,
    updatedAt: 0,
    ...patch,
  };
}

const kinds = (log: LogEvent[] | undefined) => (log ?? []).map((e) => e.kind);

function editCell(p: ExperimentProject, c: number, r: number, value: string): DataColumn[] {
  return p.columns.map((column, ci) =>
    ci !== c ? column : { ...column, cells: column.cells.map((cell, ri) => (ri === r ? { ...cell, value } : cell)) }
  );
}

function setExcluded(p: ExperimentProject, c: number, r: number, reason: string | null): DataColumn[] {
  return p.columns.map((column, ci) =>
    ci !== c
      ? column
      : {
          ...column,
          cells: column.cells.map((cell, ri) =>
            ri !== r ? cell : reason ? { ...cell, excluded: true, excludedReason: reason, excludedAt: 1 } : { ...cell, excluded: false, excludedReason: undefined, excludedAt: undefined }
          ),
        }
  );
}

describe('step log: diffToEvents', () => {
  const ctx = { at: 1000, afterFirstLook: false };

  it('logs mode and test changes', () => {
    const p = project();
    const ev = diffToEvents(p, { ...p, mode: 'twoway', testChoice: 'welch' }, ctx);
    expect(ev.map((e) => [e.kind, e.detail])).toEqual([
      ['mode_changed', { from: 'group', to: 'twoway' }],
      ['test_changed', { from: 'auto', to: 'welch' }],
    ]);
  });

  it('logs a setting change by path, and does not log "missing → default" as a change', () => {
    const p = project();
    const withDefaults = diffToEvents(p, { ...p, groupOptions: { design: 'independent', comparison: 'all_pairs', transform: 'none', techReps: 1, alpha: 0.05 } }, ctx);
    expect(withDefaults).toEqual([]);
    const ev = diffToEvents(p, { ...p, groupOptions: { design: 'independent', comparison: 'all_pairs', transform: 'log10', techReps: 1, alpha: 0.05 } }, ctx);
    expect(ev.map((e) => e.detail)).toEqual([{ path: 'groupOptions.transform', from: 'none', to: 'log10' }]);
  });

  it('logs the decimal convention as a setting', () => {
    const p = project();
    const ev = diffToEvents(p, { ...p, numberFormat: 'comma' }, ctx);
    expect(ev[0].detail).toEqual({ path: 'numberFormat', from: 'auto', to: 'comma' });
  });

  it('ignores title, notes and timestamps', () => {
    const p = project();
    expect(diffToEvents(p, { ...p, title: 'New', notes: 'x', updatedAt: 99 }, ctx)).toEqual([]);
  });

  it('logs an exclusion with its reason, and a restore', () => {
    const p = project();
    const ex = { ...p, columns: setExcluded(p, 1, 2, 'Bubble in well') };
    const ev = diffToEvents(p, ex, ctx);
    expect(ev.map((e) => [e.kind, e.detail])).toEqual([['excluded', { col: 'Trt', colId: 'Trt', row: 3, value: '6', reason: 'Bubble in well' }]]);
    const back = diffToEvents(ex, { ...ex, columns: setExcluded(ex, 1, 2, null) }, ctx);
    expect(back.map((e) => [e.kind, e.detail.reason])).toEqual([['restored', 'Bubble in well']]);
  });

  it('before the first look, cell edits are a summary of which cells changed (no values)', () => {
    const p = project();
    const ev = diffToEvents(p, { ...p, columns: editCell(p, 0, 1, '2.5') }, ctx);
    expect(ev.map((e) => [e.kind, e.detail])).toEqual([['cells_edited', { cells: ['Ctrl:2'] }]]);
  });

  it('after the first look, cell edits keep the old and new value', () => {
    const p = project();
    const ev = diffToEvents(p, { ...p, columns: editCell(p, 0, 1, '2.5') }, { at: 1000, afterFirstLook: true });
    expect(ev[0].afterFirstLook).toBe(true);
    expect(ev[0].detail).toEqual({ edits: [{ col: 'Ctrl', colId: 'Ctrl', row: 2, from: '2', to: '2.5' }] });
  });

  it('logs added, removed and renamed columns', () => {
    const p = project();
    const next = { ...p, columns: [{ ...p.columns[0], header: 'Vehicle' }, col('New', ['7'])] };
    const ev = diffToEvents(p, next, ctx);
    expect(ev.find((e) => e.kind === 'columns_changed')?.detail).toEqual({
      added: ['New'],
      removed: [{ header: 'Trt', nonEmpty: 3 }],
      renamed: [{ from: 'Ctrl', to: 'Vehicle' }],
    });
  });

  it('after the first look, a removed column records the values it took with it', () => {
    const p = project();
    const ev = diffToEvents(p, { ...p, columns: [p.columns[0]] }, { at: 1, afterFirstLook: true });
    expect(ev[0].detail).toEqual({ removed: [{ header: 'Trt', nonEmpty: 3, values: ['4', '5', '6'] }] });
  });
});

describe('step log: appendEvents', () => {
  const edit = (at: number, after: boolean, row: number, from: string, to: string) =>
    makeEvent('cells_edited', after ? { edits: [{ col: 'A', colId: 'A', row, from, to }] } : { cells: [`A:${row}`] }, at, after);

  it('before the first look, all data entry stays one running summary', () => {
    let log: LogEvent[] = [];
    log = appendEvents(log, [edit(0, false, 1, '', '1')]);
    log = appendEvents(log, [edit(60_000, false, 2, '', '2')]);
    log = appendEvents(log, [edit(120_000, false, 1, '1', '1.5')]);
    expect(log).toHaveLength(1);
    expect(log[0].detail.cells).toEqual(['A:1', 'A:2']);
  });

  it('after the first look, a typing burst becomes one event keeping the first "from"', () => {
    let log: LogEvent[] = [];
    log = appendEvents(log, [edit(0, true, 1, '5', '6')]);
    log = appendEvents(log, [edit(2000, true, 1, '6', '60')]);
    expect(log).toHaveLength(1);
    expect(log[0].detail.edits).toEqual([{ col: 'A', colId: 'A', row: 1, from: '5', to: '60' }]);
  });

  it('after the first look, edits more than 5 s apart are separate events', () => {
    let log: LogEvent[] = [];
    log = appendEvents(log, [edit(0, true, 1, '5', '6')]);
    log = appendEvents(log, [edit(10_000, true, 1, '6', '7')]);
    expect(log).toHaveLength(2);
  });

  it('a value typed back to its original is not an edit', () => {
    let log: LogEvent[] = [];
    log = appendEvents(log, [edit(0, true, 1, '5', '6')]);
    log = appendEvents(log, [edit(1000, true, 1, '6', '5')]);
    expect(log).toEqual([]);
  });

  it('never merges across an exclusion', () => {
    let log: LogEvent[] = [];
    log = appendEvents(log, [edit(0, true, 1, '5', '6')]);
    log = appendEvents(log, [makeEvent('excluded', { reason: 'x' }, 500, true)]);
    log = appendEvents(log, [edit(1000, true, 2, '5', '6')]);
    expect(kinds(log)).toEqual(['cells_edited', 'excluded', 'cells_edited']);
  });

  it('the cap folds only the oldest cell edits; exclusions and settings survive', () => {
    let log: LogEvent[] = [makeEvent('excluded', { reason: 'keep me' }, 0, true)];
    for (let i = 0; i < 20; i++) {
      log = appendEvents(log, [edit(10_000 * (i + 1), true, i + 1, '1', '2')], 10);
      if (i === 5) log = appendEvents(log, [makeEvent('setting_changed', { path: 'x' }, 10_000 * (i + 1) + 1, true)], 10);
    }
    expect(log.length).toBeLessThanOrEqual(10);
    expect(log.filter((e) => e.kind === 'excluded')).toHaveLength(1);
    expect(log.filter((e) => e.kind === 'setting_changed')).toHaveLength(1);
    const summary = log.find((e) => e.kind === 'cells_compacted');
    const remaining = log.filter((e) => e.kind === 'cells_edited').length;
    expect(Number(summary?.detail.events) + remaining).toBe(20);
  });

  const setting = (at: number, path: string, from: unknown, to: unknown) => makeEvent('setting_changed', { path, from, to }, at, true);

  it('a slider drag on one setting becomes one event keeping the first "from"', () => {
    let log: LogEvent[] = [];
    [0.5, 0.55, 0.6, 0.65].forEach((v, i) => {
      log = appendEvents(log, [setting(i * 50, 'powerConfig.effectSize', i === 0 ? 0.45 : [0.5, 0.55, 0.6][i - 1], v)]);
    });
    expect(log).toHaveLength(1);
    expect(log[0].detail).toEqual({ path: 'powerConfig.effectSize', from: 0.45, to: 0.65 });
  });

  it('a setting moved back to where it started is not a change', () => {
    let log: LogEvent[] = [];
    log = appendEvents(log, [setting(0, 'spcConfig.lsl', 9.95, 9.9)]);
    log = appendEvents(log, [setting(100, 'spcConfig.lsl', 9.9, 9.95)]);
    expect(log).toEqual([]);
  });

  it('different settings, or the same one more than 5 s apart, stay separate', () => {
    let log: LogEvent[] = [];
    log = appendEvents(log, [setting(0, 'groupOptions.alpha', 0.05, 0.01)]);
    log = appendEvents(log, [setting(100, 'groupOptions.transform', 'none', 'log10')]);
    log = appendEvents(log, [setting(10_000, 'groupOptions.transform', 'log10', 'none')]);
    expect(log).toHaveLength(3);
  });

  it('the cap folds edits from before the first look before edits made after it', () => {
    let log: LogEvent[] = [
      edit(0, true, 1, '60', '6'), // after the first look: should survive
      makeEvent('excluded', { reason: 'x' }, 1, false),
      edit(2, false, 2, '', '1'),
      makeEvent('excluded', { reason: 'y' }, 3, false),
      edit(4, false, 3, '', '1'),
    ];
    log = appendEvents(log, [makeEvent('excluded', { reason: 'z' }, 5, false)], 5);
    expect(log.length).toBeLessThanOrEqual(5);
    expect(log[0].detail.edits).toEqual([{ col: 'A', colId: 'A', row: 1, from: '60', to: '6' }]);
    expect(log.some((e) => e.kind === 'cells_compacted')).toBe(true);
  });

  it('the cap keeps everything when there is nothing to fold', () => {
    const log = Array.from({ length: 5 }, (_, i) => makeEvent('excluded', { i }, i, true));
    expect(appendEvents(log, [makeEvent('excluded', { i: 5 }, 5, true)], 3)).toHaveLength(6);
  });
});

describe('step log: project helpers', () => {
  it('old projects get an honest start: history unknown', () => {
    const old = project({ log: undefined });
    const p = ensureLog(old, 5);
    expect(p.log).toHaveLength(1);
    expect(p.log?.[0]).toMatchObject({ kind: 'log_started', at: 5, detail: { historyKnown: false } });
    expect(p.updatedAt).toBe(old.updatedAt);
    expect(ensureLog(p, 9)).toBe(p);
  });

  it('first look is recorded once and flags later events', () => {
    let p = project();
    expect(hasFirstLook(p)).toBe(false);
    p = markFirstLook(p, 10);
    expect(markFirstLook(p, 20)).toBe(p);
    p = applyPatchWithLog(p, { columns: editCell(p, 0, 0, '9') }, 30);
    const last = p.log![p.log!.length - 1];
    expect(last.kind).toBe('cells_edited');
    expect(last.afterFirstLook).toBe(true);
    expect((last.detail.edits as CellEdit[])[0]).toMatchObject({ from: '1', to: '9' });
  });

  it('applyPatchWithLog updates the project, stamps updatedAt and appends events', () => {
    const p = applyPatchWithLog(project(), { testChoice: 'welch', title: 'X' }, 42);
    expect(p.title).toBe('X');
    expect(p.updatedAt).toBe(42);
    expect(kinds(p.log)).toEqual(['created', 'test_changed']);
  });

  it('a patch cannot overwrite the log', () => {
    const p = applyPatchWithLog(project(), { log: [] }, 42);
    expect(kinds(p.log)).toEqual(['created']);
  });

  it('an import is one event, not one per cell', () => {
    const p = applyPatchWithLog(project(), { columns: [col('X', ['1', '2']), col('Y', ['3', '4'])] }, 42, {
      replaceDiff: true,
      extra: [{ kind: 'data_imported', detail: { file: 'plate.csv', sha256: 'abc' } }],
    });
    expect(kinds(p.log)).toEqual(['created', 'data_imported']);
  });

  it('sha256Hex matches a known digest', async () => {
    const h = await sha256Hex(new TextEncoder().encode('abc'));
    expect(h).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('applyPatchWithLog: log-only update', () => {
  it('an empty patch adds the extra event and keeps updatedAt', () => {
    const p = project({ updatedAt: 1000 });
    const next = applyPatchWithLog(p, {}, 5000, { extra: [{ kind: 'exported', detail: { what: 'receipt' } }] });
    expect(next.updatedAt).toBe(1000);
    expect(kinds(next.log)).toEqual(['created', 'exported']);
  });

  it('a real patch still sets updatedAt', () => {
    expect(applyPatchWithLog(project({ updatedAt: 1000 }), { title: 'U' }, 5000).updatedAt).toBe(5000);
  });
});
