/**
 * Step log: an append-only record of every change that can alter an analysis.
 *
 * The log answers "what was done to this data, and when relative to the first look at the
 * results?". Edits made after results were on screen are the ones a reviewer cares about
 * (that is where p-hacking happens), so every event carries `afterFirstLook`.
 *
 * Rules:
 * - Append-only. Nothing here edits or deletes a past event; the cap only folds the oldest
 *   cell-edit events into one summary. Exclusions, settings and plan events are never folded.
 * - Before the first look, cell edits are kept as one running summary (which cells changed),
 *   not value by value: typing in raw data is not interesting and would bloat storage.
 * - After the first look, each cell edit keeps its old and new value.
 * - Projects saved before the log existed start with `log_started` (history unknown). The log
 *   never invents history.
 *
 * Everything here is pure (no React, no storage, no clock unless passed in), so it is easy to test.
 */

import {
  DEFAULT_GROUP_OPTIONS,
  type DataColumn,
  type ExperimentProject,
} from './types';
import { DEFAULT_POWER_CONFIG } from './power';

export type LogEventKind =
  | 'log_started'
  | 'created'
  | 'data_imported'
  | 'cells_edited'
  | 'cells_compacted'
  | 'columns_changed'
  | 'excluded'
  | 'restored'
  | 'setting_changed'
  | 'test_changed'
  | 'mode_changed'
  | 'first_look'
  | 'exported'
  | 'plan_locked';

export interface CellEdit {
  col: string; // column header at the time of the edit
  colId: string;
  row: number; // 1-based, as shown in the grid
  from: string;
  to: string;
}

export interface LogEvent {
  id: string;
  /** Epoch ms from the device clock */
  at: number;
  /** True when results had already been shown for this project */
  afterFirstLook: boolean;
  kind: LogEventKind;
  detail: Record<string, unknown>;
}

export const MAX_LOG_EVENTS = 2000;
/** Cell edits closer together than this become one event (after the first look) */
export const EDIT_MERGE_MS = 5000;

let seq = 0;
function eventId(at: number): string {
  seq = (seq + 1) % 1_000_000;
  return `ev_${at.toString(36)}_${seq.toString(36)}`;
}

export function makeEvent(kind: LogEventKind, detail: Record<string, unknown>, at: number, afterFirstLook = false): LogEvent {
  return { id: eventId(at), at, afterFirstLook, kind, detail };
}

export function hasFirstLook(p: Pick<ExperimentProject, 'log'>): boolean {
  return (p.log ?? []).some((e) => e.kind === 'first_look');
}

/** Give a project saved before the step log existed an honest starting point */
export function ensureLog(p: ExperimentProject, at: number = Date.now()): ExperimentProject {
  if (p.log && p.log.length) return p;
  return { ...p, log: [makeEvent('log_started', { historyKnown: false }, at)] };
}

/** Record the first time a valid result is on screen. No-op if already recorded. */
export function markFirstLook(p: ExperimentProject, at: number, detail: Record<string, unknown> = {}): ExperimentProject {
  if (hasFirstLook(p)) return p;
  return { ...p, log: appendEvents(p.log ?? [], [makeEvent('first_look', detail, at, false)]) };
}

// ---------------------------------------------------------------------------------------
// Diffing
// ---------------------------------------------------------------------------------------

type SettingKey = 'groupOptions' | 'curveOptions' | 'linearOptions' | 'ddctOptions' | 'spcConfig' | 'powerConfig';

/** Defaults the app applies when an options object is missing, so "missing → default" is not logged as a change */
export const SETTING_DEFAULTS: Record<SettingKey, Record<string, unknown>> = {
  groupOptions: { ...DEFAULT_GROUP_OPTIONS },
  curveOptions: { model: '4PL', weighting: 'none' },
  linearOptions: { model: 'linear', weighting: 'none' },
  ddctOptions: { efficiencyTarget: 100, efficiencyRef: 100 },
  spcConfig: {},
  powerConfig: { ...DEFAULT_POWER_CONFIG },
};

const norm = (v: unknown): unknown => (v === undefined || v === '' ? null : v);
const same = (a: unknown, b: unknown) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

function diffSettings(prev: ExperimentProject, next: ExperimentProject, push: (kind: LogEventKind, d: Record<string, unknown>) => void) {
  (Object.keys(SETTING_DEFAULTS) as SettingKey[]).forEach((key) => {
    const a = { ...SETTING_DEFAULTS[key], ...((prev[key] as object | undefined) ?? {}) } as Record<string, unknown>;
    const b = { ...SETTING_DEFAULTS[key], ...((next[key] as object | undefined) ?? {}) } as Record<string, unknown>;
    const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    fields.forEach((f) => {
      if (!same(a[f], b[f])) push('setting_changed', { path: `${key}.${f}`, from: norm(a[f]), to: norm(b[f]) });
    });
  });
  const nfA = prev.numberFormat ?? 'auto';
  const nfB = next.numberFormat ?? 'auto';
  if (nfA !== nfB) push('setting_changed', { path: 'numberFormat', from: nfA, to: nfB });
}

function diffColumns(prev: DataColumn[], next: DataColumn[], push: (kind: LogEventKind, d: Record<string, unknown>) => void, afterFirstLook: boolean) {
  const prevById = new Map(prev.map((c) => [c.id, c]));
  const nextIds = new Set(next.map((c) => c.id));

  const added = next.filter((c) => !prevById.has(c.id)).map((c) => c.header);
  // A removed column takes its data with it: record how much (and, after the first look, which values)
  const removed = prev
    .filter((c) => !nextIds.has(c.id))
    .map((c) => {
      const values = c.cells.map((x) => x.value).filter((v) => v.trim() !== '');
      return afterFirstLook ? { header: c.header, nonEmpty: values.length, values } : { header: c.header, nonEmpty: values.length };
    });
  const renamed = next
    .filter((c) => prevById.has(c.id) && prevById.get(c.id)!.header !== c.header)
    .map((c) => ({ from: prevById.get(c.id)!.header, to: c.header }));
  if (added.length || removed.length || renamed.length) {
    push('columns_changed', { ...(added.length ? { added } : {}), ...(removed.length ? { removed } : {}), ...(renamed.length ? { renamed } : {}) });
  }

  const edits: CellEdit[] = [];
  next.forEach((col) => {
    const old = prevById.get(col.id);
    if (!old) return;
    const rows = Math.max(old.cells.length, col.cells.length);
    for (let r = 0; r < rows; r++) {
      const a = old.cells[r];
      const b = col.cells[r];
      const va = a?.value ?? '';
      const vb = b?.value ?? '';
      if (va !== vb) edits.push({ col: col.header, colId: col.id, row: r + 1, from: va, to: vb });
      const exA = !!a?.excluded;
      const exB = !!b?.excluded;
      if (!exA && exB) {
        push('excluded', { col: col.header, colId: col.id, row: r + 1, value: vb, reason: b?.excludedReason ?? null });
      } else if (exA && !exB) {
        push('restored', { col: col.header, colId: col.id, row: r + 1, value: vb, reason: a?.excludedReason ?? null });
      } else if (exA && exB && (a?.excludedReason ?? null) !== (b?.excludedReason ?? null)) {
        // Reason edited: log as restore + exclude so the history stays readable
        push('restored', { col: col.header, colId: col.id, row: r + 1, value: va, reason: a?.excludedReason ?? null });
        push('excluded', { col: col.header, colId: col.id, row: r + 1, value: vb, reason: b?.excludedReason ?? null });
      }
    }
  });
  if (edits.length) {
    push(
      'cells_edited',
      afterFirstLook ? { edits } : { cells: [...new Set(edits.map((e) => `${e.colId}:${e.row}`))] }
    );
  }
}

/**
 * Events that describe the change from `prev` to `next`. Title, notes, timestamps, the
 * scanned image and the log itself are not analysis inputs and are ignored.
 */
export function diffToEvents(
  prev: ExperimentProject,
  next: ExperimentProject,
  ctx: { at: number; afterFirstLook: boolean }
): LogEvent[] {
  const out: LogEvent[] = [];
  const push = (kind: LogEventKind, d: Record<string, unknown>) => out.push(makeEvent(kind, d, ctx.at, ctx.afterFirstLook));

  if (prev.mode !== next.mode) push('mode_changed', { from: prev.mode, to: next.mode });
  if (prev.testChoice !== next.testChoice) push('test_changed', { from: prev.testChoice, to: next.testChoice });
  diffSettings(prev, next, push);
  if (prev.columns !== next.columns) diffColumns(prev.columns, next.columns, push, ctx.afterFirstLook);
  return out;
}

// ---------------------------------------------------------------------------------------
// Appending (merge typing bursts, enforce the cap)
// ---------------------------------------------------------------------------------------

function mergeCellEvents(last: LogEvent, ev: LogEvent): LogEvent {
  if (!ev.afterFirstLook) {
    const cells = new Set([...((last.detail.cells as string[]) ?? []), ...((ev.detail.cells as string[]) ?? [])]);
    return { ...last, detail: { cells: [...cells] } };
  }
  // Keep the first "from" and the latest "to" per cell; drop cells typed back to their original value
  const byCell = new Map<string, CellEdit>();
  [...((last.detail.edits as CellEdit[]) ?? []), ...((ev.detail.edits as CellEdit[]) ?? [])].forEach((e) => {
    const k = `${e.colId}:${e.row}`;
    const prev = byCell.get(k);
    byCell.set(k, prev ? { ...e, from: prev.from } : e);
  });
  const edits = [...byCell.values()].filter((e) => e.from !== e.to);
  return { ...last, at: ev.at, detail: { edits } };
}

/** A slider drag or typing in a number field is one change: keep the first "from" and the latest "to" */
function canMergeSetting(last: LogEvent | undefined, ev: LogEvent): last is LogEvent {
  return (
    !!last &&
    last.kind === 'setting_changed' &&
    ev.kind === 'setting_changed' &&
    last.detail.path === ev.detail.path &&
    last.afterFirstLook === ev.afterFirstLook &&
    ev.at - last.at <= EDIT_MERGE_MS
  );
}

function canMerge(last: LogEvent | undefined, ev: LogEvent): last is LogEvent {
  if (!last || last.kind !== 'cells_edited' || ev.kind !== 'cells_edited') return false;
  if (last.afterFirstLook !== ev.afterFirstLook) return false;
  // Before the first look all data entry is one running summary; after it, merge only bursts
  return !ev.afterFirstLook || ev.at - last.at <= EDIT_MERGE_MS;
}

/** Fold the oldest cell-edit events into one summary until the log fits the cap */
function compact(log: LogEvent[], max: number): LogEvent[] {
  if (log.length <= max) return log;
  // Folding k events into one summary removes k - 1 events
  const need = log.length - max + 1;
  // Fold edits from before the first look first: edits made after it keep their values longest
  const foldable = log
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.kind === 'cells_edited' || e.kind === 'cells_compacted');
  const victims = [...foldable.filter(({ e }) => !e.afterFirstLook), ...foldable.filter(({ e }) => e.afterFirstLook)]
    .slice(0, need)
    .map(({ i }) => i)
    .sort((a, b) => a - b);
  if (victims.length < 2) return log; // nothing foldable: keep everything (never drop exclusions/settings)
  const folded = victims.map((i) => log[i]);
  const count = folded.reduce((s, e) => s + (e.kind === 'cells_compacted' ? Number(e.detail.events) || 0 : 1), 0);
  const summary: LogEvent = {
    ...folded[0],
    kind: 'cells_compacted',
    detail: { events: count, from: folded[0].at, to: folded[folded.length - 1].at, anyAfterFirstLook: folded.some((e) => e.afterFirstLook || e.detail.anyAfterFirstLook === true) },
    afterFirstLook: folded.some((e) => e.afterFirstLook),
  };
  const drop = new Set(victims);
  const out: LogEvent[] = [];
  log.forEach((e, i) => {
    if (i === victims[0]) out.push(summary);
    else if (!drop.has(i)) out.push(e);
  });
  return compact(out, max);
}

export function appendEvents(log: LogEvent[], events: LogEvent[], max: number = MAX_LOG_EVENTS): LogEvent[] {
  if (!events.length) return log;
  const out = [...log];
  events.forEach((ev) => {
    const last = out[out.length - 1];
    if (canMergeSetting(last, ev)) {
      if (same(last.detail.from, ev.detail.to)) out.pop(); // moved back to where it started
      else out[out.length - 1] = { ...last, at: ev.at, detail: { ...last.detail, to: ev.detail.to } };
    } else if (canMerge(last, ev)) {
      const merged = mergeCellEvents(last, ev);
      const empty = ev.afterFirstLook ? !(merged.detail.edits as CellEdit[]).length : !(merged.detail.cells as string[]).length;
      if (empty) out.pop();
      else out[out.length - 1] = merged;
    } else {
      out.push(ev);
    }
  });
  return compact(out, max);
}

/**
 * Apply a patch to a project and record what it changed. This is the one path the app
 * should use for edits. `extra` events (e.g. a file import) replace the automatic cell
 * diff when `replaceDiff` is set, so a 500-cell import is one event, not 500 edits.
 * An empty patch only adds the extra events (e.g. an export) and keeps `updatedAt`.
 */
export function applyPatchWithLog(
  prev: ExperimentProject,
  patch: Partial<ExperimentProject>,
  at: number,
  opts: { extra?: Array<{ kind: LogEventKind; detail: Record<string, unknown> }>; replaceDiff?: boolean } = {}
): ExperimentProject {
  const base = ensureLog(prev, at);
  const logOnly = Object.keys(patch).length === 0;
  const next: ExperimentProject = { ...base, ...patch, log: base.log, updatedAt: logOnly ? base.updatedAt : at };
  const afterFirstLook = hasFirstLook(base);
  const auto = diffToEvents(base, next, { at, afterFirstLook });
  const extra = (opts.extra ?? []).map((e) => makeEvent(e.kind, e.detail, at, afterFirstLook));
  const kept = opts.replaceDiff ? auto.filter((e) => e.kind !== 'cells_edited' && e.kind !== 'columns_changed' && e.kind !== 'excluded' && e.kind !== 'restored') : auto;
  return { ...next, log: appendEvents(base.log ?? [], [...extra, ...kept]) };
}

/** SHA-256 hex of bytes, or null where Web Crypto is unavailable (e.g. plain-http LAN preview) */
export async function sha256Hex(data: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const buf = await subtle.digest('SHA-256', data);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}
