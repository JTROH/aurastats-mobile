/**
 * SVG builders for the design-aware modes: two-way interaction plot, qPCR fold-change
 * chart (log2 axis with back-transformed CIs) and factorial Pareto of effects.
 * Same string-SVG approach as Charts.tsx so PNG/SVG export works unchanged.
 */

import type { DoeResult } from '../core/doe';
import type { DdctResult } from '../core/qpcr';
import type { TwoWayResult } from '../core/twoWay';

export interface SvgTheme {
  W: number;
  H: number;
  bg: string;
  axisCol: string;
  gridCol: string;
  textCol: string;
  subTextCol: string;
  publicationWhite: boolean;
  palette: string[];
  outline: string; // 1px ring around each point
  warn: string;
  error: string;
  esc: (s: string) => string;
}

function niceTicks(min: number, max: number, count = 5): number[] {
  const span = max - min;
  if (!(span > 0) || !Number.isFinite(span)) return [min];
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1.2 ? 1 : norm <= 2.4 ? 2 : norm <= 5.5 ? 5 : 10) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(Number(v.toPrecision(6)));
  return out;
}

function placeholder(t: SvgTheme, msg: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t.W} ${t.H}"><rect width="${t.W}" height="${t.H}" fill="${t.bg}"/><text x="${t.W / 2}" y="${t.H / 2}" text-anchor="middle" fill="${t.subTextCol}" font-family="sans-serif" font-size="15">${t.esc(msg)}</text></svg>`;
}

function frame(
  t: SvgTheme,
  yMin: number,
  yMax: number,
  pad: { top: number; right: number; bottom: number; left: number },
  yLabel: string,
  ticks?: { values: number[]; label: (v: number) => string }
) {
  const plotH = t.H - pad.top - pad.bottom;
  const yScale = (v: number) => pad.top + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t.W} ${t.H}">`, `<rect width="${t.W}" height="${t.H}" fill="${t.bg}"/>`];
  for (const v of ticks?.values ?? niceTicks(yMin, yMax, 5)) {
    const y = yScale(v);
    const lab = ticks ? ticks.label(v) : String(Number(v.toPrecision(4)));
    parts.push(`<line x1="${pad.left}" y1="${y}" x2="${t.W - pad.right}" y2="${y}" stroke="${t.gridCol}" stroke-width="1"/>`);
    parts.push(`<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="${t.subTextCol}" font-family="sans-serif" font-size="12">${lab}</text>`);
  }
  parts.push(`<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${t.H - pad.bottom}" stroke="${t.axisCol}" stroke-width="1.5"/>`);
  parts.push(`<line x1="${pad.left}" y1="${t.H - pad.bottom}" x2="${t.W - pad.right}" y2="${t.H - pad.bottom}" stroke="${t.axisCol}" stroke-width="1.5"/>`);
  parts.push(
    `<text x="18" y="${pad.top + plotH / 2}" text-anchor="middle" transform="rotate(-90 18 ${pad.top + plotH / 2})" fill="${t.textCol}" font-family="sans-serif" font-size="13" font-weight="600">${t.esc(yLabel)}</text>`
  );
  return { parts, yScale, plotW: t.W - pad.left - pad.right };
}

/** Interaction plot: x = levels of factor B, one line per level of factor A, cell mean ± SD */
export function buildTwoWaySvg(r: TwoWayResult | null, t: SvgTheme): string {
  if (!r?.success || r.cellMeans.length === 0) return placeholder(t, 'Enter Factor A | Factor B | Response to draw the interaction plot');
  const pad = { top: 56, right: 140, bottom: 58, left: 70 };
  const vals = r.cellMeans.flatMap((c) => [c.mean - (Number.isFinite(c.sd) ? c.sd : 0), c.mean + (Number.isFinite(c.sd) ? c.sd : 0)]);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = Math.max(1e-9, hi - lo);
  const { parts, yScale, plotW } = frame(t, lo - span * 0.1, hi + span * 0.12, pad, r.transform === 'log10' ? 'Response (log₁₀)' : 'Response');
  const nB = r.levelsB.length;
  const xAt = (j: number) => pad.left + (nB > 1 ? (j / (nB - 1)) * plotW * 0.9 + plotW * 0.05 : plotW / 2);
  r.levelsB.forEach((b, j) => {
    parts.push(`<text x="${xAt(j)}" y="${t.H - pad.bottom + 22}" text-anchor="middle" fill="${t.textCol}" font-family="sans-serif" font-size="12.5" font-weight="600">${t.esc(b)}</text>`);
  });
  parts.push(`<text x="${pad.left + plotW / 2}" y="${t.H - 12}" text-anchor="middle" fill="${t.textCol}" font-family="sans-serif" font-size="13" font-weight="600">${t.esc(r.factorB)}</text>`);
  r.levelsA.forEach((a, i) => {
    const color = t.palette[i % t.palette.length];
    const dodge = (i - (r.levelsA.length - 1) / 2) * 6;
    const pts = r.levelsB
      .map((b, j) => ({ j, c: r.cellMeans.find((m) => m.a === a && m.b === b) }))
      .filter((p) => p.c && Number.isFinite(p.c.mean));
    const d = pts.map((p, k) => `${k === 0 ? 'M' : 'L'} ${(xAt(p.j) + dodge).toFixed(1)} ${yScale(p.c!.mean).toFixed(1)}`).join(' ');
    parts.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="2.2"/>`);
    pts.forEach((p) => {
      const x = xAt(p.j) + dodge;
      const c = p.c!;
      if (Number.isFinite(c.sd) && c.sd > 0) {
        parts.push(`<line x1="${x}" y1="${yScale(c.mean + c.sd)}" x2="${x}" y2="${yScale(c.mean - c.sd)}" stroke="${color}" stroke-width="1.5"/>`);
      }
      parts.push(`<circle cx="${x}" cy="${yScale(c.mean)}" r="4.6" fill="${color}" stroke="${t.outline}" stroke-width="1.3"/>`);
    });
    const ly = pad.top + 14 + i * 18;
    parts.push(`<line x1="${t.W - pad.right + 14}" y1="${ly - 4}" x2="${t.W - pad.right + 32}" y2="${ly - 4}" stroke="${color}" stroke-width="2.4"/>`);
    parts.push(`<text x="${t.W - pad.right + 38}" y="${ly}" fill="${t.textCol}" font-family="sans-serif" font-size="12">${t.esc(a)}</text>`);
  });
  parts.push(`<text x="${t.W - pad.right + 14}" y="${pad.top - 6}" fill="${t.subTextCol}" font-family="sans-serif" font-size="11.5" font-weight="700">${t.esc(r.factorA)}</text>`);
  const inter = r.table.find((row) => row.source.includes('×') || row.source.includes(':'));
  parts.push(
    `<text x="${pad.left}" y="24" fill="${t.subTextCol}" font-family="sans-serif" font-size="12">Mean ± SD · non-parallel lines = interaction${inter?.p !== undefined ? ` (p ${inter.p < 0.0001 ? '< 0.0001' : '= ' + inter.p.toFixed(4)})` : ''}</text>`
  );
  parts.push('</svg>');
  return parts.join('');
}

/** Fold change vs control on a log2 axis (so up- and down-regulation are symmetric) */
export function buildDdctSvg(r: DdctResult | null, t: SvgTheme): string {
  if (!r?.success || r.groups.length === 0) return placeholder(t, 'Enter Group | Bio rep | Target Ct | Reference Ct');
  const pad = { top: 56, right: 30, bottom: 58, left: 70 };
  const l2 = (v: number) => Math.log2(v);
  const vals = r.groups.flatMap((g) => [g.log2FC, ...(g.fcCI ? [l2(g.fcCI[0]), l2(g.fcCI[1])] : [])]).filter(Number.isFinite);
  const lo = Math.min(0, ...vals);
  const hi = Math.max(0, ...vals);
  const span = Math.max(0.5, hi - lo);
  const yLo = lo - span * 0.1;
  const yHi = hi + span * 0.18;
  // ticks at powers of two, labelled as fold change (…, 0.5×, 1×, 2×, 4×, …)
  const step = Math.max(1, Math.ceil((yHi - yLo) / 8));
  const tv: number[] = [];
  for (let v = Math.ceil(yLo / step) * step; v <= yHi; v += step) tv.push(v);
  const fold = (v: number) => (v >= 0 ? `${Math.pow(2, v)}×` : `1/${Math.pow(2, -v)}×`);
  const { parts, yScale, plotW } = frame(t, yLo, yHi, pad, 'Fold change (log₂ axis)', { values: tv, label: fold });
  const k = r.groups.length;
  const slot = plotW / k;
  const barW = Math.min(64, slot * 0.5);
  const y0 = yScale(0);
  r.groups.forEach((g, i) => {
    const cx = pad.left + slot * (i + 0.5);
    const color = g.group === r.control ? t.subTextCol : t.palette[i % t.palette.length];
    const yv = yScale(g.log2FC);
    parts.push(`<rect x="${cx - barW / 2}" y="${Math.min(yv, y0)}" width="${barW}" height="${Math.max(1, Math.abs(y0 - yv))}" rx="3" fill="${color}" fill-opacity="0.3" stroke="${color}" stroke-width="2"/>`);
    if (g.fcCI) {
      const a = yScale(l2(g.fcCI[0]));
      const b = yScale(l2(g.fcCI[1]));
      parts.push(`<line x1="${cx}" y1="${a}" x2="${cx}" y2="${b}" stroke="${t.textCol}" stroke-width="1.6"/>`);
      parts.push(`<line x1="${cx - 7}" y1="${a}" x2="${cx + 7}" y2="${a}" stroke="${t.textCol}" stroke-width="1.6"/>`);
      parts.push(`<line x1="${cx - 7}" y1="${b}" x2="${cx + 7}" y2="${b}" stroke="${t.textCol}" stroke-width="1.6"/>`);
    }
    const label = `${Number(g.fc.toPrecision(3))}×${g.group !== r.control && g.stars && g.stars !== 'ns' ? ' ' + g.stars : ''}`;
    const top = Math.min(yv, g.fcCI ? yScale(l2(g.fcCI[1])) : yv);
    parts.push(`<text x="${cx}" y="${top - 8}" text-anchor="middle" fill="${t.textCol}" font-family="sans-serif" font-size="12" font-weight="700">${t.esc(label)}</text>`);
    parts.push(`<text x="${cx}" y="${t.H - pad.bottom + 22}" text-anchor="middle" fill="${t.textCol}" font-family="sans-serif" font-size="12.5" font-weight="600">${t.esc(g.group)}</text>`);
    parts.push(`<text x="${cx}" y="${t.H - pad.bottom + 38}" text-anchor="middle" fill="${t.subTextCol}" font-family="sans-serif" font-size="11">n=${g.nBio}</text>`);
  });
  parts.push(`<line x1="${pad.left}" y1="${y0}" x2="${t.W - pad.right}" y2="${y0}" stroke="${t.axisCol}" stroke-width="1.2" stroke-dasharray="4 3"/>`);
  parts.push(`<text x="${t.W - pad.right}" y="24" text-anchor="end" fill="${t.subTextCol}" font-family="sans-serif" font-size="12">Fold change vs ${t.esc(r.control)} with 95% CI (biological replicates)</text>`);
  parts.push('</svg>');
  return parts.join('');
}

/** Pareto chart of |effect| with Lenth ME/SME reference lines (or significance colouring) */
export function buildDoeSvg(r: DoeResult | null, t: SvgTheme): string {
  if (!r?.success || r.effects.length === 0) return placeholder(t, 'Enter factor columns then the response (last column)');
  const pad = { top: 56, right: 40, bottom: 30, left: 110 };
  const eff = [...r.effects].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, 15);
  const maxAbs = Math.max(...eff.map((e) => Math.abs(e.effect)), r.sme ?? 0, 1e-9) * 1.1;
  const plotW = t.W - pad.left - pad.right;
  const plotH = t.H - pad.top - pad.bottom;
  const rowH = plotH / eff.length;
  const xScale = (v: number) => pad.left + (v / maxAbs) * plotW;
  const parts: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t.W} ${t.H}">`, `<rect width="${t.W}" height="${t.H}" fill="${t.bg}"/>`];
  for (const v of niceTicks(0, maxAbs, 5)) {
    const x = xScale(v);
    parts.push(`<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${t.H - pad.bottom}" stroke="${t.gridCol}" stroke-width="1"/>`);
    parts.push(`<text x="${x}" y="${pad.top - 8}" text-anchor="middle" fill="${t.subTextCol}" font-family="sans-serif" font-size="11">${Number(v.toPrecision(3))}</text>`);
  }
  eff.forEach((e, i) => {
    const y = pad.top + i * rowH + rowH * 0.15;
    const h = rowH * 0.7;
    const color = e.significant ? t.palette[0] : t.subTextCol;
    parts.push(`<rect x="${pad.left}" y="${y}" width="${Math.max(1, xScale(Math.abs(e.effect)) - pad.left)}" height="${h}" rx="2" fill="${color}" fill-opacity="${e.significant ? 0.75 : 0.35}"/>`);
    parts.push(`<text x="${pad.left - 8}" y="${y + h / 2 + 4}" text-anchor="end" fill="${t.textCol}" font-family="sans-serif" font-size="12" font-weight="${e.order === 1 ? 700 : 400}">${t.esc(e.term)}${e.effect < 0 ? ' (−)' : ''}</text>`);
  });
  const ref = (v: number | undefined, label: string, color: string) => {
    if (v === undefined || !Number.isFinite(v)) return;
    const x = xScale(v);
    parts.push(`<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${t.H - pad.bottom}" stroke="${color}" stroke-width="1.6" stroke-dasharray="5 4"/>`);
    parts.push(`<text x="${x + 4}" y="${t.H - pad.bottom - 6}" fill="${color}" font-family="sans-serif" font-size="11" font-weight="700">${label}</text>`);
  };
  if (r.method === 'lenth') {
    ref(r.me, 'ME', t.warn);
    ref(r.sme, 'SME', t.error);
  }
  parts.push(
    `<text x="${t.W - pad.right}" y="22" text-anchor="end" fill="${t.subTextCol}" font-family="sans-serif" font-size="12">|Effect| (high − low) · ${r.method === 'lenth' ? "Lenth's PSE" : `residual error, ${r.dfResidual} df`}</text>`
  );
  parts.push('</svg>');
  return parts.join('');
}
