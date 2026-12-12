/**
 * Analysis receipt: one JSON file that lets anyone re-run an analysis and check its numbers.
 *
 * A receipt holds the inputs (data with exclusions and reasons, mode, test, options), the step
 * log, the key results, the Methods text and the Python/R scripts, plus a SHA-256 of the tidy
 * data. `verifyReceipt` re-runs the same engine on the stored inputs and compares every number.
 *
 * Honest limits, also written into the receipt: it is a record from one device. The clock and
 * the file can be changed, and the data hash sits in the same file as the data, so a receipt
 * shows that the numbers follow from the inputs; it does not prove who made it or when.
 */

import { version as APP_VERSION } from '../../package.json';
import { generatePythonCode, generateRCode, tidyCSV } from './codegen';
import { runAnalysis, type AnalysisBundle } from './pipeline';
import { afterLookSentence, isoDate, planSentences } from './planLock';
import { methodsAndResults } from './report';
import { sha256Hex } from './stepLog';
import { describeEvent } from './stepLogView';
import type { AnalysisMode, ExperimentProject } from './types';

export const RECEIPT_FORMAT = 'aurastats-receipt/1';
/** Bump when a change to the statistics engine can change numbers */
export const ENGINE_VERSION = '1.0.0';
export { APP_VERSION };

/** Relative tolerance for "same number" (the engine is deterministic; this absorbs float printing) */
export const MATCH_REL_TOL = 1e-9;
/** Absolute floor only for values at or next to exact zero; tiny p-values (1e-15) still compare relatively */
export const MATCH_ABS_TOL = 1e-300;
/** Largest receipt file Verify will open */
export const MAX_RECEIPT_BYTES = 20 * 1024 * 1024;

export const RECEIPT_LIMITS =
  'This receipt is a record made on one device. It shows that the results follow from the stored data and settings when the analysis is re-run. It is not tamper-proof: the device clock and this file can be changed.';

export type ResultValue = number | string | null;

export interface Receipt {
  format: typeof RECEIPT_FORMAT;
  createdAt: string;
  app: { name: 'AuraStats Bench'; version: string; engine: string };
  /** SHA-256 of the tidy CSV export of the data (null where Web Crypto is unavailable) */
  dataSha256: string | null;
  /** Everything runAnalysis needs, plus the step log. The scanned source image is left out. */
  project: ExperimentProject;
  results: Record<string, ResultValue>;
  methods: { methods: string; results: string } | null;
  scripts: { python: string; r: string };
  limits: string;
}

const num = (v: unknown): ResultValue => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * The numbers a reader would quote, flattened to stable keys. Non-finite values become null
 * (JSON cannot hold NaN), so "undefined" round-trips as undefined.
 */
export function keyResults(mode: AnalysisMode, b: AnalysisBundle): Record<string, ResultValue> {
  const out: Record<string, ResultValue> = {};
  const put = (k: string, v: unknown) => {
    out[k] = typeof v === 'string' ? v : num(v);
  };
  switch (mode) {
    case 'group': {
      const g = b.group;
      const r = g?.result;
      if (!g || !r) break;
      put('test', r.testName);
      put('statistic', r.stat);
      put('df', r.df);
      put('dfBetween', r.dfBetween);
      put('dfWithin', r.dfWithin);
      put('p', r.pValue);
      put('ci.lower', r.ci95Lower);
      put('ci.upper', r.ci95Upper);
      put('ratio', r.ratio);
      put('ratioCI.lower', r.ratioCI?.[0]);
      put('ratioCI.upper', r.ratioCI?.[1]);
      put('effectSize', r.effectSize);
      put('sensitivityP', g.sensitivityP);
      g.groupNames.forEach((name, i) => {
        put(`group[${name}].n`, g.nUsed[i]);
        put(`group[${name}].mean`, g.descriptives[i]?.mean);
        put(`group[${name}].sd`, g.descriptives[i]?.sd);
      });
      (r.postHoc ?? []).forEach((x) => {
        const k = `pair[${x.groupA} vs ${x.groupB}]`;
        put(`${k}.diff`, x.diff);
        put(`${k}.ci.lower`, x.ciLower);
        put(`${k}.ci.upper`, x.ciUpper);
        put(`${k}.adjustedP`, x.adjustedPValue);
      });
      break;
    }
    case 'twoway': {
      const t = b.twoWay;
      if (!t?.success) break;
      t.table.forEach((row) => {
        put(`anova[${row.source}].df`, row.df);
        put(`anova[${row.source}].F`, row.f);
        put(`anova[${row.source}].p`, row.p);
      });
      t.simpleEffects.forEach((x) => {
        const k = `simple[${x.groupA} vs ${x.groupB}]`;
        put(`${k}.diff`, x.diff);
        put(`${k}.adjustedP`, x.adjustedPValue);
      });
      break;
    }
    case 'curve': {
      const c = b.curve;
      if (!c?.success) break;
      put('ec50', c.ec50);
      put('ec50CI.lower', c.ci95.ec50[0]);
      put('ec50CI.upper', c.ci95.ec50[1]);
      put('hillSlope', c.hillSlope);
      put('top', c.top);
      put('bottom', c.bottom);
      put('r2', c.r2);
      break;
    }
    case 'linear': {
      const l = b.linear;
      if (!l?.success) break;
      put('slope', l.slope);
      put('intercept', l.intercept);
      put('quadratic', l.quadCoef);
      put('r2', l.r2);
      break;
    }
    case 'ddct': {
      const d = b.ddct;
      if (!d?.success) break;
      d.groups.forEach((g) => {
        const k = `group[${g.group}]`;
        put(`${k}.foldChange`, g.fc);
        put(`${k}.ci.lower`, g.fcCI?.[0]);
        put(`${k}.ci.upper`, g.fcCI?.[1]);
        put(`${k}.p`, g.pValue);
        put(`${k}.adjustedP`, g.adjustedP);
      });
      break;
    }
    case 'doe': {
      const d = b.doe;
      if (!d?.success) break;
      d.effects.forEach((e) => {
        put(`effect[${e.term}]`, e.effect);
        put(`effect[${e.term}].p`, e.p);
      });
      put('curvature', d.curvature?.estimate);
      put('curvature.p', d.curvature?.p);
      put('pse', d.pse);
      break;
    }
    case 'spc': {
      const s = b.spc;
      if (!s?.success) break;
      put('chart', s.chartType);
      put('centerLine', s.centerLine);
      put('ucl', s.ucl);
      put('lcl', s.lcl);
      put('outOfControl', s.outOfControlCount);
      put('cpk', s.capability.cpk);
      put('cpkCI.lower', s.capability.cpkCI95?.[0]);
      put('cpkCI.upper', s.capability.cpkCI95?.[1]);
      put('sigmaWithin', s.capability.sigmaWithin);
      break;
    }
    case 'power': {
      const p = b.power;
      if (!p?.success) break;
      put('nPerGroup', p.requiredNPerGroup);
      put('totalN', p.requiredTotalN);
      put('adjustedTotalN', p.adjustedTotalN);
      put('achievedPower', p.achievedPower);
      break;
    }
  }
  return out;
}

export async function buildReceipt(project: ExperimentProject, now: Date = new Date()): Promise<Receipt> {
  const { sourceImageDataUrl: _image, ...inputs } = project;
  const snapshot = JSON.parse(JSON.stringify(inputs)) as ExperimentProject;
  const bundle = runAnalysis(snapshot);
  return {
    format: RECEIPT_FORMAT,
    createdAt: now.toISOString(),
    app: { name: 'AuraStats Bench', version: APP_VERSION, engine: ENGINE_VERSION },
    dataSha256: await sha256Hex(new TextEncoder().encode(tidyCSV(snapshot))),
    project: snapshot,
    results: keyResults(snapshot.mode, bundle),
    methods: methodsAndResults(snapshot, bundle),
    scripts: { python: generatePythonCode(snapshot, bundle), r: generateRCode(snapshot, bundle) },
    limits: RECEIPT_LIMITS,
  };
}

export interface VerifyRow {
  key: string;
  expected: ResultValue | undefined;
  actual: ResultValue | undefined;
  match: boolean;
}

export interface VerifyReport {
  ok: boolean;
  /** Set when the file is not a receipt this version can read */
  error?: string;
  /** null when the hash could not be computed here or the receipt has none */
  dataMatch: boolean | null;
  sameEngine: boolean;
  receiptEngine?: string;
  rows: VerifyRow[];
  mismatches: number;
}

export function sameValue(a: ResultValue | undefined, b: ResultValue | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  if (a === null || b === null) return a === b;
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= Math.max(MATCH_ABS_TOL, MATCH_REL_TOL * Math.max(Math.abs(a), Math.abs(b)));
  }
  return a === b;
}

/** Parse JSON text into a receipt, or say why it is not one */
export function parseReceipt(text: string): { receipt?: Receipt; error?: string } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'This file is not valid JSON.' };
  }
  const r = data as Partial<Receipt>;
  if (!r || typeof r !== 'object' || r.format !== RECEIPT_FORMAT) {
    return { error: `This file is not an AuraStats receipt (expected format "${RECEIPT_FORMAT}").` };
  }
  if (!r.project || !Array.isArray(r.project.columns) || typeof r.project.mode !== 'string' || !r.results || typeof r.results !== 'object') {
    return { error: 'This receipt is missing its data or its results.' };
  }
  const columnsOk = r.project.columns.every(
    (c) =>
      c &&
      typeof c === 'object' &&
      typeof c.header === 'string' &&
      Array.isArray(c.cells) &&
      c.cells.every((x) => x && typeof x === 'object' && typeof x.value === 'string')
  );
  if (!columnsOk) return { error: 'The data in this receipt is damaged (a column or cell has the wrong shape).' };
  return { receipt: r as Receipt };
}

/** Re-run the stored inputs and compare every stored number with the new one */
export async function verifyReceipt(r: Receipt): Promise<VerifyReport> {
  const project = r.project;
  const actual = keyResults(project.mode, runAnalysis(project));
  const keys = [...new Set([...Object.keys(r.results), ...Object.keys(actual)])];
  const rows: VerifyRow[] = keys.map((key) => {
    const expected = r.results[key];
    const now = actual[key];
    return { key, expected, actual: now, match: sameValue(expected, now) };
  });
  const hash = await sha256Hex(new TextEncoder().encode(tidyCSV(project)));
  const dataMatch = hash && r.dataSha256 ? hash === r.dataSha256 : null;
  const mismatches = rows.filter((x) => !x.match).length;
  return {
    ok: mismatches === 0 && dataMatch !== false,
    dataMatch,
    sameEngine: r.app?.engine === ENGINE_VERSION,
    receiptEngine: r.app?.engine,
    rows,
    mismatches,
  };
}

const fmt = (v: ResultValue | undefined) => (v === undefined ? '(missing)' : v === null ? 'NA' : typeof v === 'number' ? Number(v.toPrecision(6)).toString() : v);

/** A short human-readable summary of a receipt (Markdown) */
export function receiptMarkdown(r: Receipt): string {
  const p = r.project;
  const lines: string[] = [
    `# Analysis receipt: ${p.title}`,
    '',
    `- Created: ${r.createdAt}`,
    `- App: ${r.app.name} ${r.app.version} (engine ${r.app.engine})`,
    `- Analysis: ${p.mode}, test choice ${p.testChoice}`,
    `- Data SHA-256 (tidy CSV): ${r.dataSha256 ?? 'not available'}`,
    p.plan
      ? `- Analysis plan: locked ${isoDate(p.plan.lockedAt)} (device date; ${new Date(p.plan.lockedAt).toISOString()} UTC), ${p.plan.afterFirstLook ? 'after' : 'before'} the results were viewed (plan SHA-256 ${p.plan.sha256 ?? 'not available'})`
      : '- Analysis plan: not locked',
    '',
  ];
  if (r.methods) {
    lines.push('## Methods', '', r.methods.methods, '', '## Results', '', r.methods.results, '');
  } else if (p.plan) {
    // Modes without Methods text still report the plan and its deviations
    lines.push('## Analysis plan', '', [planSentences(p, runAnalysis(p)), afterLookSentence(p)].filter(Boolean).join(' '), '');
  }
  lines.push('## Key numbers', '', '| Key | Value |', '|---|---|');
  Object.entries(r.results).forEach(([k, v]) => lines.push(`| ${k.replace(/\|/g, '\\|')} | ${fmt(v)} |`));
  lines.push('', '## Step log', '');
  (p.log ?? []).forEach((e) => {
    const t = describeEvent(e);
    const mark = e.kind === 'first_look' ? '**' : '';
    lines.push(`- ${new Date(e.at).toISOString()} ${e.afterFirstLook ? '(after first look) ' : ''}${mark}${t.title}${mark}${t.lines.length ? `: ${t.lines.join('; ')}` : ''}`);
  });
  lines.push('', '## Limits', '', r.limits, '');
  return lines.join('\n');
}
