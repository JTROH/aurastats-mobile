/**
 * Plan lock: the scientist fixes the analysis plan before seeing results, and the app reports
 * every deviation from it.
 *
 * A locked plan is a copy of the settings that decide the result (mode, test, the options of
 * that mode, decimal format), plus what the scientist writes: the primary comparison, the
 * planned n per group and the exclusion rule. It carries the lock time, whether results had
 * already been seen, and a SHA-256 of its content. The plan cannot be changed after the lock.
 *
 * `planDeviations` compares the plan with the project now: changed settings, exclusions and
 * data replacements after the lock (read from the step log), and the n achieved vs planned.
 *
 * Limits: the device clock and storage are not tamper-proof (see core/receipt.ts).
 */

import type { AnalysisBundle } from './pipeline';
import { hasFirstLook, SETTING_DEFAULTS, sha256Hex, type LogEvent } from './stepLog';
import { describeEvent, MODE_LABELS, SETTING_LABELS, show, testName } from './stepLogView';
import type { AnalysisMode, ExperimentProject } from './types';

export interface PlanInput {
  /** e.g. "Treatment vs Control" (optional) */
  primaryComparison?: string;
  /** Planned biological replicates per group (optional) */
  plannedN?: number | null;
  /** Highest n per group that is still on plan (e.g. the enrollment target with expected dropout) */
  plannedNMax?: number | null;
  /** Where the planned n came from, e.g. a sample-size project */
  plannedNSource?: { projectId: string; title: string } | null;
  /** Written rule, e.g. "Exclude wells with Ct > 35 or a pipetting note" */
  exclusionRule?: string;
}

export interface LockedPlan {
  version: 1;
  lockedAt: number;
  /** True when results had already been seen at the lock */
  afterFirstLook: boolean;
  mode: AnalysisMode;
  /** Setting path → value at the lock (paths as in the step log, e.g. groupOptions.transform) */
  settings: Record<string, unknown>;
  primaryComparison: string | null;
  plannedN: number | null;
  /** Up to this n per group is still on plan (null = exactly plannedN) */
  plannedNMax: number | null;
  plannedNSource: { projectId: string; title: string } | null;
  exclusionRule: string | null;
  /** Values already excluded at the lock (they are part of the plan, not deviations) */
  excludedAtLock: number;
  /** Ids of the data columns (groups, factors) at the lock */
  columnIds: string[];
  /** SHA-256 of the plan content above (null where Web Crypto is unavailable) */
  sha256: string | null;
}

/** Modes whose settings a plan can fix; the sample-size planner is not an analysis of data */
export const canLockPlan = (mode: AnalysisMode) => mode !== 'power';

/** Which setting groups decide the result in each mode */
const MODE_SETTING_KEYS: Record<AnalysisMode, (keyof typeof SETTING_DEFAULTS)[]> = {
  group: ['groupOptions'],
  twoway: ['groupOptions'],
  curve: ['curveOptions'],
  linear: ['linearOptions'],
  ddct: ['ddctOptions'],
  spc: ['spcConfig'],
  doe: [],
  power: ['powerConfig'],
};

/** Only these group options matter in two-factor mode (see core/pipeline.ts) */
const TWOWAY_FIELDS = new Set(['transform', 'comparison']);

const norm = (v: unknown): unknown => (v === undefined || v === '' ? null : v);

/**
 * Group options added after plans could be locked. At their usual value they are left out, so a plan
 * locked before they existed shows no deviation when they are set to that value.
 */
const IMPLICIT_GROUP_DEFAULTS: Record<string, unknown> = { response: 'continuous', question: 'difference', unitMatch: null };

/** The settings that decide the result now, as flat paths with defaults filled in */
export function planSettings(p: ExperimentProject): Record<string, unknown> {
  const out: Record<string, unknown> = { mode: p.mode };
  if (p.mode === 'group') out.testChoice = p.testChoice;
  for (const key of MODE_SETTING_KEYS[p.mode]) {
    const merged = { ...SETTING_DEFAULTS[key], ...((p[key] as object | undefined) ?? {}) } as Record<string, unknown>;
    for (const f of Object.keys(merged).sort()) {
      if (p.mode === 'twoway' && !TWOWAY_FIELDS.has(f)) continue;
      if (key === 'groupOptions' && f in IMPLICIT_GROUP_DEFAULTS && norm(merged[f]) === IMPLICIT_GROUP_DEFAULTS[f]) continue;
      out[`${key}.${f}`] = norm(merged[f]);
    }
  }
  out.numberFormat = p.numberFormat ?? 'auto';
  return out;
}

const countExcluded = (p: ExperimentProject) => p.columns.reduce((s, c) => s + c.cells.filter((x) => x.excluded).length, 0);
const clean = (s: string | undefined) => {
  const t = (s ?? '').trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, 500) : null;
};

/** The plan content that the fingerprint covers, in a fixed key order */
function planContent(plan: Omit<LockedPlan, 'sha256'>): string {
  return JSON.stringify([
    plan.version,
    plan.lockedAt,
    plan.afterFirstLook,
    plan.mode,
    Object.keys(plan.settings)
      .sort()
      .map((k) => [k, plan.settings[k]]),
    plan.primaryComparison,
    plan.plannedN,
    plan.plannedNMax,
    plan.plannedNSource,
    plan.exclusionRule,
    plan.excludedAtLock,
    plan.columnIds,
  ]);
}

export async function buildPlan(p: ExperimentProject, input: PlanInput, at: number): Promise<LockedPlan> {
  const posInt = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.round(v) : null);
  const plannedN = posInt(input.plannedN);
  const max = posInt(input.plannedNMax);
  const base: Omit<LockedPlan, 'sha256'> = {
    version: 1,
    lockedAt: at,
    afterFirstLook: hasFirstLook(p),
    mode: p.mode,
    settings: planSettings(p),
    primaryComparison: clean(input.primaryComparison),
    plannedN,
    plannedNMax: plannedN !== null && max !== null && max > plannedN ? max : null,
    plannedNSource: input.plannedNSource ?? null,
    exclusionRule: clean(input.exclusionRule),
    excludedAtLock: countExcluded(p),
    columnIds: p.columns.map((c) => c.id),
  };
  return { ...base, sha256: await sha256Hex(new TextEncoder().encode(planContent(base))) };
}

/** True when the stored fingerprint still matches the plan content */
export async function planIntact(plan: LockedPlan): Promise<boolean | null> {
  const { sha256, ...rest } = plan;
  if (!sha256) return null;
  const now = await sha256Hex(new TextEncoder().encode(planContent(rest)));
  return now === null ? null : now === sha256;
}

/** The detail stored in the step log's plan_locked event */
export function planEventDetail(plan: LockedPlan): Record<string, unknown> {
  return {
    afterFirstLook: plan.afterFirstLook,
    plannedN: plan.plannedN,
    primaryComparison: plan.primaryComparison,
    exclusionRule: plan.exclusionRule,
    sha256: plan.sha256,
  };
}

export interface SettingDeviation {
  path: string;
  label: string;
  planned: unknown;
  actual: unknown;
}

export interface DeviationEvent {
  at: number;
  afterFirstLook: boolean;
  kind: LogEvent['kind'];
  text: string;
}

export interface NCheck {
  planned: number;
  /** Highest n that is still on plan */
  plannedMax: number;
  groups: { name: string; n: number }[];
  /** Groups with fewer replicates than planned */
  short: string[];
  /** Groups with more replicates than planned */
  over: string[];
}

export interface PlanDeviations {
  settings: SettingDeviation[];
  /** Exclusions, restorations, imports and removed columns after the lock */
  data: DeviationEvent[];
  /** Columns with data that were not there at the lock (new groups or factors) */
  addedColumns: string[];
  n: NCheck | null;
  /** True when nothing differs from the plan */
  none: boolean;
}

export const settingLabel = (path: string) => (path === 'mode' ? 'Analysis' : path === 'testChoice' ? 'Test' : SETTING_LABELS[path] ?? path);

/** Lower-case a label for use inside a sentence, but keep acronyms (LSL) and symbols (α) */
export function inSentence(label: string): string {
  const second = label.charAt(1);
  return second && second !== second.toUpperCase() ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}

export function settingValue(path: string, v: unknown): string {
  if (path === 'mode') return MODE_LABELS[v as AnalysisMode] ?? show(v);
  if (path === 'testChoice') return testName(v);
  return show(v);
}

/** Replicates achieved per group, where the mode has groups */
export function achievedN(mode: AnalysisMode, b: AnalysisBundle): { name: string; n: number }[] | null {
  if (mode === 'group' && b.group) return b.group.groupNames.map((name, i) => ({ name, n: b.group!.nUsed[i] ?? 0 }));
  if (mode === 'ddct' && b.ddct?.success) return b.ddct.groups.map((g) => ({ name: g.group, n: g.nBio }));
  return null;
}

const DATA_KINDS = new Set<LogEvent['kind']>(['excluded', 'restored', 'data_imported', 'columns_changed']);

export function planDeviations(plan: LockedPlan, p: ExperimentProject, b: AnalysisBundle): PlanDeviations {
  const now = planSettings(p);
  const paths = [...new Set([...Object.keys(plan.settings), ...Object.keys(now)])];
  // After a change of analysis, the old mode's options no longer apply: report the mode only
  const modeChanged = plan.mode !== p.mode;
  const settings: SettingDeviation[] = paths
    .filter((k) => !modeChanged || k === 'mode' || k === 'numberFormat')
    .filter((k) => JSON.stringify(norm(plan.settings[k])) !== JSON.stringify(norm(now[k])))
    .sort((a, b) => (a === 'mode' ? -1 : b === 'mode' ? 1 : 0))
    .map((k) => ({ path: k, label: settingLabel(k), planned: norm(plan.settings[k]), actual: norm(now[k]) }));

  // Events after the lock, by their place in the append-only log (the device clock can move back)
  const log = p.log ?? [];
  const lockIdx = log.map((e) => e.kind).lastIndexOf('plan_locked');
  const afterLock = lockIdx >= 0 ? log.slice(lockIdx + 1) : log.filter((e) => e.at > plan.lockedAt);
  const data: DeviationEvent[] = afterLock
    .filter((e) => DATA_KINDS.has(e.kind))
    // A column change counts only when a column with data was removed
    .filter((e) => e.kind !== 'columns_changed' || ((e.detail.removed as { nonEmpty?: number }[] | undefined) ?? []).some((c) => (c.nonEmpty ?? 0) > 0))
    .map((e) => {
      const t = describeEvent(e);
      return { at: e.at, afterFirstLook: e.afterFirstLook, kind: e.kind, text: t.lines.length ? `${t.title} (${t.lines.join('; ')})` : t.title };
    });

  // A column that holds data now and was not there at the lock adds a group (or factor)
  const atLock = new Set(plan.columnIds ?? p.columns.map((c) => c.id));
  const addedColumns = p.columns.filter((c) => !atLock.has(c.id) && c.cells.some((x) => x.value.trim() !== '')).map((c) => c.header);

  let n: NCheck | null = null;
  const groups = achievedN(p.mode, b);
  if (plan.plannedN && groups && groups.length) {
    const lo = plan.plannedN;
    const hi = plan.plannedNMax ?? lo;
    n = {
      planned: lo,
      plannedMax: hi,
      groups,
      short: groups.filter((g) => g.n < lo).map((g) => g.name),
      over: groups.filter((g) => g.n > hi).map((g) => g.name),
    };
  }
  const nOk = !n || (n.short.length === 0 && n.over.length === 0);
  return { settings, data, addedColumns, n, none: settings.length === 0 && data.length === 0 && addedColumns.length === 0 && nOk };
}

const pad = (x: number) => String(x).padStart(2, '0');
/** Local calendar date, YYYY-MM-DD */
export const isoDate = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** "26", or "26 to 29" when the plan allows for dropout */
export const nPlanText = (plan: LockedPlan) => (plan.plannedNMax ? `${plan.plannedN} to ${plan.plannedNMax}` : `${plan.plannedN}`);

const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const listText = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Plan and deviation sentences for the Methods text (empty when no plan was locked) */
export function planSentences(p: ExperimentProject, b: AnalysisBundle): string {
  const plan = p.plan;
  if (!plan) return '';
  const parts: string[] = [];
  const what = [
    'the test and settings',
    plan.primaryComparison ? `the primary comparison (${plan.primaryComparison})` : '',
    plan.plannedN ? `the planned n (${nPlanText(plan)} per group${plan.plannedNSource ? `, from the sample-size plan "${plan.plannedNSource.title}"` : ''})` : '',
    plan.exclusionRule ? `the exclusion rule ("${plan.exclusionRule}")` : '',
  ].filter(Boolean);
  parts.push(
    `The analysis plan was locked in AuraStats Bench on ${isoDate(plan.lockedAt)}, ${plan.afterFirstLook ? 'after the results had been viewed' : 'before the results were viewed'}. It fixed ${listText(what)}.`
  );

  const dev = planDeviations(plan, p, b);
  if (dev.none) {
    parts.push('There were no deviations from the locked plan.');
  } else {
    const items: string[] = [];
    dev.settings.forEach((s) => items.push(`${inSentence(s.label)} changed from ${settingValue(s.path, s.planned)} to ${settingValue(s.path, s.actual)}`));
    if (dev.addedColumns.length) {
      const k = dev.addedColumns.length;
      items.push(`${k === 1 ? 'a column' : `${k} columns`} (${listText(dev.addedColumns)}) ${k === 1 ? 'was' : 'were'} added after the lock`);
    }
    const ex = dev.data.filter((d) => d.kind === 'excluded').length;
    const re = dev.data.filter((d) => d.kind === 'restored').length;
    const im = dev.data.filter((d) => d.kind === 'data_imported').length;
    const col = dev.data.filter((d) => d.kind === 'columns_changed').length;
    if (ex) items.push(`${plural(ex, 'value was', 'values were')} excluded after the lock`);
    if (re) items.push(`${plural(re, 'excluded value was', 'excluded values were')} restored after the lock`);
    if (im) items.push(`the data were replaced by ${plural(im, 'import')} after the lock`);
    if (col) items.push(`${plural(col, 'column change')} removed data after the lock`);
    if (dev.n && (dev.n.short.length || dev.n.over.length)) {
      items.push(`the planned n was ${nPlanText(plan)} per group and the achieved n was ${dev.n.groups.map((g) => `${g.name} ${g.n}`).join(', ')}`);
    }
    parts.push(`Deviations from the plan: ${items.join('; ')}.`);
  }
  return parts.join(' ');
}

/** Kinds that change the analysis; the rest (first look, exports, the lock) only record it */
const CHANGE_LABELS: Partial<Record<LogEvent['kind'], [string, string]>> = {
  cells_edited: ['data edit', 'data edits'],
  cells_compacted: ['data edit', 'data edits'],
  columns_changed: ['column change', 'column changes'],
  data_imported: ['data import', 'data imports'],
  excluded: ['exclusion', 'exclusions'],
  restored: ['restored value', 'restored values'],
  setting_changed: ['setting change', 'setting changes'],
  test_changed: ['test change', 'test changes'],
  mode_changed: ['change of analysis', 'changes of analysis'],
};

/** "After the results were first viewed, …" (empty when results have not been viewed) */
export function afterLookSentence(p: ExperimentProject): string {
  const log = p.log ?? [];
  const look = log.find((e) => e.kind === 'first_look');
  if (!look) return '';
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const e of log) {
    if (!e.afterFirstLook || e.kind === 'first_look') continue;
    const label = CHANGE_LABELS[e.kind];
    if (!label) continue;
    const k = e.kind === 'cells_compacted' ? Number(e.detail.events) || 1 : 1;
    if (!counts.has(label[0])) order.push(label[0]);
    counts.set(label[0], (counts.get(label[0]) ?? 0) + k);
  }
  if (!order.length) return 'No changes were made after the results were first viewed.';
  const items = order.map((one) => {
    const k = counts.get(one)!;
    const many = Object.values(CHANGE_LABELS).find((l) => l![0] === one)![1];
    return `${k} ${k === 1 ? one : many}`;
  });
  const one = order.length === 1 && counts.get(order[0]) === 1;
  return `After the results were first viewed, there ${one ? 'was' : 'were'} ${listText(items)} (each is listed in the step log).`;
}
