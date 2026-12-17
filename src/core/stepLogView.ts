/**
 * Plain-language view of the step log (core/stepLog.ts) and the rule for the "first look".
 * Pure functions: the timeline card and the tests use the same wording.
 */

import { testLabel } from './hypothesis';
import type { AnalysisBundle } from './pipeline';
import type { CellEdit, LogEvent } from './stepLog';
import type { AnalysisMode, GroupTestChoice } from './types';

/** Results must stay on screen this long, with no change to the project, to count as a look */
export const FIRST_LOOK_MS = 2000;
/**
 * Wide screens (tablet, desktop) show the results column next to the data grid, so a short
 * pause in typing must not count. They need a longer dwell, and focus must be out of the grid.
 */
export const FIRST_LOOK_WIDE_MS = 5000;

export interface FirstLookState {
  /** A valid result for the active project (hasValidResult) */
  resultValid: boolean;
  /** The results panel is in the viewport */
  resultsVisible: boolean;
  /** Keyboard focus is inside the data grid (the user is entering data) */
  gridFocused: boolean;
  /** A modal (scan, projects, settings) covers the screen */
  modalOpen: boolean;
  /** The page or app is in the background */
  pageHidden: boolean;
  /** The project already has a first_look event */
  alreadyLooked: boolean;
}

/** Whether the first-look timer may run now */
export function canStartFirstLook(s: FirstLookState): boolean {
  return s.resultValid && s.resultsVisible && !s.gridFocused && !s.modalOpen && !s.pageHidden && !s.alreadyLooked;
}

export function firstLookDelay(wideScreen: boolean): number {
  return wideScreen ? FIRST_LOOK_WIDE_MS : FIRST_LOOK_MS;
}

export const MODE_LABELS: Record<AnalysisMode, string> = {
  group: 'Compare Groups',
  twoway: 'Two-Factor',
  curve: 'Dose-Response',
  linear: 'Standard Curve',
  ddct: 'qPCR ΔΔCt',
  doe: 'Factorial Screen',
  power: 'Sample Size',
  spc: 'SPC & Cpk',
};

export const SETTING_LABELS: Record<string, string> = {
  'groupOptions.design': 'Design',
  'groupOptions.comparison': 'Comparisons',
  'groupOptions.transform': 'Scale',
  'groupOptions.techReps': 'Wells per biological sample',
  'groupOptions.tostMargin': 'Equivalence margin',
  'groupOptions.alpha': 'α',
  'groupOptions.response': 'Response type',
  'groupOptions.question': 'Question',
  'groupOptions.unitMatch': 'Wells per sample (unequal / nested)',
  'curveOptions.model': 'Curve model',
  'curveOptions.weighting': 'Curve weighting',
  'curveOptions.fixBottom': 'Fixed bottom',
  'curveOptions.fixTop': 'Fixed top',
  'linearOptions.model': 'Fit',
  'linearOptions.weighting': 'Fit weighting',
  'ddctOptions.efficiencyTarget': 'Target efficiency (%)',
  'ddctOptions.efficiencyRef': 'Reference efficiency (%)',
  'spcConfig.lsl': 'LSL',
  'spcConfig.usl': 'USL',
  'spcConfig.target': 'Target',
  'powerConfig.effectSize': 'Effect size',
  'powerConfig.alpha': 'α',
  'powerConfig.targetPower': 'Target power',
  numberFormat: 'Decimal format',
  dataMode: 'Data used for',
};

/**
 * True when the screen shows a real analysis result (not an error or an empty grid).
 * The sample-size planner is not an analysis of data, so it never counts as a look.
 */
export function hasValidResult(mode: AnalysisMode, b: AnalysisBundle): boolean {
  switch (mode) {
    case 'group':
      return !!b.group?.result && !b.group.result.undefinedReason && Number.isFinite(b.group.result.pValue);
    case 'twoway':
      return !!b.twoWay?.success;
    case 'curve':
      return !!b.curve?.success;
    case 'linear':
      return !!b.linear?.success;
    case 'ddct':
      return !!b.ddct?.success;
    case 'doe':
      return !!b.doe?.success;
    case 'spc':
      return !!b.spc?.success;
    default:
      return false;
  }
}

/** What was on screen at the first look, kept with the event */
export function firstLookDetail(mode: AnalysisMode, b: AnalysisBundle): Record<string, unknown> {
  const r = mode === 'group' ? b.group?.result : null;
  return r ? { mode, test: r.testName, p: r.pValue } : { mode };
}

export const show = (v: unknown) => (v === null || v === undefined || v === '' ? '(none)' : String(v));
const pTxt = (p: number) => (p < 0.0001 ? 'p < 0.0001' : `p = ${p.toFixed(p < 0.001 ? 4 : 3)}`);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const MAX_EDIT_LINES = 5;
/** Readable test name, the same wording as the test menu */
export const testName = (v: unknown) => {
  try {
    return testLabel(v as GroupTestChoice) ?? show(v);
  } catch {
    return show(v);
  }
};

export interface EventText {
  title: string;
  lines: string[];
}

export function describeEvent(e: LogEvent): EventText {
  const d = e.detail;
  switch (e.kind) {
    case 'log_started':
      return { title: 'Log started', lines: ['This project is older than the step log. Earlier history is not known.'] };
    case 'created': {
      const mode = MODE_LABELS[d.mode as AnalysisMode] ?? show(d.mode);
      const from = d.source === 'preset' ? 'from an example' : d.source === 'scan' ? 'from a scanned table' : d.source === 'advisor' ? 'with the Method Advisor' : 'blank';
      const lines = [`Analysis: ${mode}`];
      if (d.source === 'advisor') {
        if (d.recommended) lines.push(`Recommended: ${show(d.recommended)}`);
        const answers = d.answers && typeof d.answers === 'object' ? Object.entries(d.answers as Record<string, unknown>) : [];
        if (answers.length) lines.push(`Answers: ${answers.map(([k, v]) => `${k} = ${v === '?' ? 'not sure' : show(v)}`).join(', ')}`);
      }
      if (d.source === 'scan' && d.suggestedMode && d.suggestedMode !== d.mode) {
        lines.push(`The scan suggested ${MODE_LABELS[d.suggestedMode as AnalysisMode] ?? show(d.suggestedMode)}; you chose ${mode}.`);
      }
      return { title: `Project created (${from})`, lines };
    }
    case 'data_imported':
      return {
        title: `Imported ${show(d.file)}`,
        lines: [
          `${show(d.rows)} rows, ${show(d.columns)} columns`,
          d.sha256 ? `SHA-256 ${String(d.sha256).slice(0, 16)}…` : 'File fingerprint not available on this connection',
        ],
      };
    case 'cells_edited': {
      if (!e.afterFirstLook) return { title: `Data entered or edited (${plural(((d.cells as string[]) ?? []).length, 'cell')})`, lines: [] };
      const edits = (d.edits as CellEdit[]) ?? [];
      const lines = edits.slice(0, MAX_EDIT_LINES).map((x) => `${x.col}, row ${x.row}: ${show(x.from)} → ${show(x.to)}`);
      if (edits.length > MAX_EDIT_LINES) lines.push(`and ${edits.length - MAX_EDIT_LINES} more`);
      return { title: `Changed ${plural(edits.length, 'value')}`, lines };
    }
    case 'cells_compacted':
      return { title: `${plural(Number(d.events) || 0, 'older edit')} summarized`, lines: ['The log was full, so the oldest edits were combined.'] };
    case 'columns_changed': {
      const lines: string[] = [];
      ((d.added as string[]) ?? []).forEach((h) => lines.push(`Added column ${h}`));
      ((d.removed as Array<{ header: string; nonEmpty: number }>) ?? []).forEach((c) =>
        lines.push(`Removed column ${c.header} (${plural(c.nonEmpty, 'value')})`)
      );
      ((d.renamed as Array<{ from: string; to: string }>) ?? []).forEach((r) => lines.push(`Renamed ${r.from} → ${r.to}`));
      return { title: 'Columns changed', lines };
    }
    case 'excluded':
      return { title: `Excluded ${show(d.col)}, row ${show(d.row)} (value ${show(d.value)})`, lines: [`Reason: ${show(d.reason)}`] };
    case 'restored':
      return { title: `Restored ${show(d.col)}, row ${show(d.row)} (value ${show(d.value)})`, lines: [] };
    case 'setting_changed': {
      const path = String(d.path);
      if (path === 'dataMode') {
        return { title: `Data made for ${MODE_LABELS[d.from as AnalysisMode] ?? show(d.from)} is now used for ${MODE_LABELS[d.to as AnalysisMode] ?? show(d.to)}`, lines: [] };
      }
      return { title: `${SETTING_LABELS[path] ?? path}: ${show(d.from)} → ${show(d.to)}`, lines: [] };
    }
    case 'test_changed':
      return { title: `Test: ${testName(d.from)} → ${testName(d.to)}`, lines: [] };
    case 'mode_changed':
      return {
        title: `Analysis: ${MODE_LABELS[d.from as AnalysisMode] ?? show(d.from)} → ${MODE_LABELS[d.to as AnalysisMode] ?? show(d.to)}`,
        lines: [],
      };
    case 'first_look': {
      const lines: string[] = [];
      if (d.test) lines.push(`${String(d.test)}${typeof d.p === 'number' && Number.isFinite(d.p) ? `, ${pTxt(d.p)}` : ''}`);
      return { title: 'First look at results', lines };
    }
    case 'plan_locked':
      return {
        title: d.afterFirstLook ? 'Analysis plan locked (after results were seen)' : 'Analysis plan locked',
        lines: [
          ...(d.plannedN ? [`Planned n: ${show(d.plannedN)} per group`] : []),
          ...(d.exclusionRule ? [`Exclusion rule: ${show(d.exclusionRule)}`] : []),
          d.sha256 ? `Plan SHA-256 ${String(d.sha256).slice(0, 16)}…` : 'Plan fingerprint not available on this connection',
        ],
      };
    case 'exported':
      return {
        title: `Exported ${d.what === 'receipt' ? 'analysis receipt' : show(d.what)}`,
        lines: d.dataSha256 ? [`Data SHA-256 ${String(d.dataSha256).slice(0, 16)}…`] : [],
      };
    default:
      return { title: String(e.kind), lines: [] };
  }
}
