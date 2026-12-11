/**
 * Relative quantification for qPCR (ΔΔCt / Livak, generalised to unequal efficiencies / Pfaffl).
 *
 * Per biological replicate: y = Ct_target·log2(E_target) − Ct_ref·log2(E_ref), with E the
 * amplification factor (1 + efficiency). With 100% efficiency y is the ordinary ΔCt.
 * Statistics are done on y (log2 scale), where qPCR errors are approximately normal;
 * fold changes and their CIs are back-transformed at the end. Technical replicate wells
 * (same group + same biological replicate ID) are averaged first.
 */

import { mean, stdDev, variance } from './assumptions';
import { holmAdjust, formatStars } from './distributions';
import { tTestUnpaired, welchAnova } from './hypothesis';
import type { GuardrailItem } from './types';

export interface DdctRow {
  group: string;
  bio?: string;
  ctTarget: number;
  ctRef: number;
}

export interface DdctGroupResult {
  group: string;
  nBio: number;
  meanDct: number;
  sdDct: number;
  log2FC: number;
  fc: number;
  fcCI: [number, number] | null;
  pValue: number | null;
  adjustedP: number | null;
  stars: string;
}

export interface DdctResult {
  success: boolean;
  message?: string;
  control: string;
  groups: DdctGroupResult[];
  guardrails: GuardrailItem[];
  efficiencyTarget: number;
  efficiencyRef: number;
}

export function analyzeDdct(
  rowsIn: DdctRow[],
  opts: { efficiencyTarget?: number; efficiencyRef?: number; control?: string } = {}
): DdctResult {
  const effT = opts.efficiencyTarget ?? 100;
  const effR = opts.efficiencyRef ?? 100;
  const lT = Math.log2(1 + effT / 100);
  const lR = Math.log2(1 + effR / 100);
  const guardrails: GuardrailItem[] = [];
  const rows = rowsIn.filter((r) => r.group.trim() !== '' && Number.isFinite(r.ctTarget) && Number.isFinite(r.ctRef));
  const groupsOrder = [...new Set(rows.map((r) => r.group.trim()))];
  const control = opts.control && groupsOrder.includes(opts.control) ? opts.control : groupsOrder[0];
  const fail = (message: string): DdctResult => ({ success: false, message, control: control ?? '', groups: [], guardrails, efficiencyTarget: effT, efficiencyRef: effR });
  if (groupsOrder.length < 2) return fail('Enter at least two groups (column 1: group, column 2: biological replicate ID (optional), column 3: target Ct, column 4: reference Ct). The first group listed is the control.');

  // Average technical replicates within (group, bio)
  const hasBio = rows.some((r) => (r.bio ?? '').trim() !== '');
  const bioMap = new Map<string, { group: string; t: number[]; r: number[] }>();
  rows.forEach((r, i) => {
    const key = `${r.group.trim()}|${hasBio ? (r.bio ?? '').trim() || `row${i}` : `row${i}`}`;
    if (!bioMap.has(key)) bioMap.set(key, { group: r.group.trim(), t: [], r: [] });
    const e = bioMap.get(key)!;
    e.t.push(r.ctTarget);
    e.r.push(r.ctRef);
  });
  const bios = [...bioMap.values()];
  if (hasBio) {
    const within = bios.filter((b) => b.t.length > 1);
    if (within.length) {
      const df = within.reduce((s, b) => s + b.t.length - 1, 0);
      const ss = within.reduce((s, b) => s + variance(b.t, true) * (b.t.length - 1), 0);
      const techSD = Math.sqrt(ss / df);
      guardrails.push({
        level: techSD > 0.5 ? 'warn' : 'pass',
        title: `Technical replicate wells averaged (pooled SD ${techSD.toFixed(2)} cycles)`,
        detail: techSD > 0.5 ? 'Replicate wells differ by more than ~0.5 cycles; check pipetting and outlier wells.' : 'Technical reproducibility is good. Statistics use biological replicates only.',
      });
    }
  } else {
    guardrails.push({
      level: 'info',
      title: 'Each row treated as a biological replicate',
      detail: 'If some rows are replicate wells of the same sample, fill in the "Bio rep" column so they are averaged first; otherwise p-values will be too small (pseudoreplication).',
    });
  }
  const highCt = rows.filter((r) => r.ctTarget > 35 || r.ctRef > 35).length;
  if (highCt) guardrails.push({ level: 'warn', title: `${highCt} Ct value(s) above 35`, detail: 'Late Ct values are near the detection limit and stochastic; interpret with caution.' });

  const yBy = new Map<string, number[]>();
  const refBy = new Map<string, number[]>();
  bios.forEach((b) => {
    const y = mean(b.t) * lT - mean(b.r) * lR;
    if (!yBy.has(b.group)) {
      yBy.set(b.group, []);
      refBy.set(b.group, []);
    }
    yBy.get(b.group)!.push(y);
    refBy.get(b.group)!.push(mean(b.r));
  });
  const yc = yBy.get(control)!;
  if (yc.length < 2) return fail(`The control group "${control}" needs at least 2 biological replicates.`);

  // Reference gene stability across groups
  const refGroups = groupsOrder.map((g) => refBy.get(g) ?? []).filter((g) => g.length >= 2);
  if (refGroups.length >= 2) {
    const wr = welchAnova(refGroups);
    if (wr && Number.isFinite(wr.pValue) && wr.pValue < 0.05) {
      guardrails.push({
        level: 'warn',
        title: 'Reference gene Ct differs between groups',
        detail: `Welch ANOVA on reference Ct: p = ${wr.pValue.toFixed(4)}. If the treatment regulates the reference gene, fold changes are biased. Consider a second reference gene (geometric mean).`,
      });
    }
  }

  const out: DdctGroupResult[] = groupsOrder.map((g) => {
    const y = yBy.get(g) ?? [];
    const meanDct = mean(y);
    const sdDct = y.length > 1 ? stdDev(y, true) : NaN;
    const log2FC = -(meanDct - mean(yc));
    if (g === control) {
      return { group: g, nBio: y.length, meanDct, sdDct, log2FC: 0, fc: 1, fcCI: null, pValue: null, adjustedP: null, stars: 'ref' };
    }
    const t = y.length >= 2 ? tTestUnpaired(y, yc, false) : null;
    const fcCI: [number, number] | null =
      t && t.ci95Lower !== undefined && Number.isFinite(t.ci95Lower) ? [Math.pow(2, -(t.ci95Upper as number)), Math.pow(2, -t.ci95Lower)] : null;
    return {
      group: g,
      nBio: y.length,
      meanDct,
      sdDct,
      log2FC,
      fc: Math.pow(2, log2FC),
      fcCI,
      pValue: t && Number.isFinite(t.pValue) ? t.pValue : null,
      adjustedP: null,
      stars: '',
    };
  });
  const testIdx = out.map((o, i) => ({ o, i })).filter((x) => x.o.group !== control);
  const adj = holmAdjust(testIdx.map((x) => x.o.pValue ?? NaN));
  testIdx.forEach((x, k) => {
    x.o.adjustedP = Number.isFinite(adj[k]) ? adj[k] : null;
    x.o.stars = x.o.adjustedP === null ? '—' : formatStars(x.o.adjustedP);
  });
  if (effT !== 100 || effR !== 100) {
    guardrails.push({ level: 'info', title: 'Efficiency-corrected (Pfaffl)', detail: `Target efficiency ${effT}%, reference ${effR}%. Efficiencies should come from a standard curve run on the same assay (slope → E = 10^(−1/slope) − 1).` });
  }
  guardrails.push({
    level: 'info',
    title: `Statistics on ΔCt, Welch t vs ${control}, Holm-adjusted`,
    detail: 'Fold change = 2^−ΔΔCt. Testing is done on the log scale (ΔCt), never on linear fold changes, whose variance grows with the mean.',
  });
  return { success: true, control, groups: out, guardrails, efficiencyTarget: effT, efficiencyRef: effR };
}
