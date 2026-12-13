import React, { useMemo, useState } from 'react';
import { Download, Image as ImageIcon } from 'lucide-react';
import { mean, stdDev } from '../core/assumptions';
import type { AnalysisBundle, XYData } from '../core/pipeline';
import { buildDdctSvg, buildDoeSvg, buildTwoWaySvg, type SvgTheme } from './designCharts';
import type {
  AnalysisMode,
  Curve4PLResult,
  GroupAnalysisReport,
  LinearRegressionResult,
  PowerAnalysisResult,
  PowerConfig,
  SpcAnalysisResult,
} from '../core/types';
import { exportSvgAsPng, exportTextFile } from '../storage/nativeBridge';

interface ChartsProps {
  mode: AnalysisMode;
  theme: 'dark' | 'light';
  projectTitle: string;
  xLabel?: string;
  bundle: AnalysisBundle;
  powerConfig?: PowerConfig;
  interpolatedPoint?: { x: number; y: number } | null;
}

/** Delft Dusk chart colors. On screen: chart-* on the navy plot well. Exported white figures: fig-*. */
const SCREEN_COLORS = {
  bg: 'transparent',
  axis: '#b8b2c2', // chart-axis
  grid: '#2a324a', // chart-grid
  text: '#f4efe9',
  subText: '#b8b2c2',
  outline: '#0d1934', // bg-sunken: 1px outline of each point
  palette: ['#65b4e9', '#fbb45e', '#c45e39', '#87e3c4', '#7174d1', '#e3769b'], // chart-1 … chart-6
  ok: '#4eccd3', // success: center line, target
  warn: '#ece36d', // warning: control limits
  error: '#f37952', // error: out-of-control points
  spec: '#9d9be7', // info: spec limits
  focus: '#fbb45e', // accent: EC50 / IC50 marker
};
const FIG_COLORS: typeof SCREEN_COLORS = {
  bg: '#ffffff', // fig-bg
  axis: '#4a5068', // fig-axis
  grid: '#e3e5ec', // fig-grid
  text: '#06122c', // fig-text
  subText: '#4a5068',
  outline: '#ffffff',
  palette: ['#4079a9', '#865325', '#da6c3a', '#4ca287', '#484ea9', '#b22971'], // fig-1 … fig-6
  ok: '#4ca287', // fig-4 teal
  warn: '#865325', // fig-2 umber
  error: '#b22971', // fig-6 magenta
  spec: '#484ea9', // fig-5 indigo
  focus: '#b36300', // fig-focus
};

const perPointLabel = (r: SpcAnalysisResult) =>
  r.points.some((p) => p.ucl !== undefined) ? 'variable n' : `n=${r.subgroupSize}`;

/** Generate clean publication-friendly round tick marks */
function generateNiceTicks(min: number, max: number, targetCount = 5): number[] {
  const span = max - min;
  if (!(span > 0) || !Number.isFinite(span)) return [min];
  const rawStep = span / Math.max(1, targetCount);
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceNorm = norm <= 1.2 ? 1 : norm <= 2.4 ? 2 : norm <= 5.5 ? 5 : 10;
  const step = niceNorm * mag;
  const start = Math.ceil(min / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 1e-6; v += step) {
    ticks.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(6)));
  }
  return ticks.length >= 2 ? ticks : [min, max];
}

/** Build publication-ready SVG string (supports both on-screen dark theme & white print export) */
export function buildChartSvgString(params: {
  mode: AnalysisMode;
  xLabel?: string;
  xy?: XYData | null;
  bundle?: AnalysisBundle;
  groupReport: GroupAnalysisReport | null;
  curveResult: Curve4PLResult | null;
  linearResult: LinearRegressionResult | null;
  spcResult?: SpcAnalysisResult | null;
  powerResult?: PowerAnalysisResult | null;
  powerConfig?: PowerConfig;
  errorBarType: 'sd' | 'sem' | 'ci95';
  publicationWhite: boolean;
  interpolatedPoint?: { x: number; y: number } | null;
}): string {
  const {
    mode,
    xLabel,
    xy,
    bundle,
    groupReport,
    curveResult,
    linearResult,
    spcResult,
    powerResult,
    powerConfig,
    errorBarType,
    publicationWhite,
    interpolatedPoint,
  } = params;

  const W = 720;
  const H = 450;
  const pad = { top: 68, right: 32, bottom: 58, left: 68 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const cc = publicationWhite ? FIG_COLORS : SCREEN_COLORS;
  const PALETTE = cc.palette;
  const primary = cc.palette[0];
  const secondary = cc.palette[4]; // range chart line, standard-curve points
  const bg = cc.bg;
  const axisCol = cc.axis;
  const gridCol = cc.grid;
  const textCol = cc.text;
  const subTextCol = cc.subText;

  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  const svgTheme: SvgTheme = { W, H, bg, axisCol, gridCol, textCol, subTextCol, publicationWhite, palette: PALETTE, outline: cc.outline, warn: cc.warn, error: cc.error, esc };
  if (mode === 'twoway') return buildTwoWaySvg(bundle?.twoWay ?? null, svgTheme);
  if (mode === 'ddct') return buildDdctSvg(bundle?.ddct ?? null, svgTheme);
  if (mode === 'doe') return buildDoeSvg(bundle?.doe ?? null, svgTheme);

  // --- MODE 4: SPC DUAL-PANE CONTROL CHART (I-MR or X-bar / R) ---
  if (mode === 'spc') {
    if (!spcResult?.success || spcResult.points.length < 4) {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${bg}"/><text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${subTextCol}" font-family="sans-serif" font-size="15">Enter at least 4 subgroups/measurements to render SPC chart</text></svg>`;
    }

    const pts = spcResult.points;
    const nPts = pts.length;
    const leftPad = 70;
    const rightPad = 78;
    const wPlot = W - leftPad - rightPad;

    // Upper chart box (X-bar or Individual)
    const uTop = 36;
    const uBot = 246;
    const uH = uBot - uTop;
    // Lower chart box (R or Moving Range)
    const lTop = 286;
    const lBot = 408;
    const lH = lBot - lTop;

    const xScale = (idx: number) =>
      leftPad + (nPts > 1 ? (idx / (nPts - 1)) * wPlot : wPlot / 2);

    const upperVals = [
      ...pts.map((p) => p.centerVal),
      spcResult.ucl,
      spcResult.lcl,
      ...pts.flatMap((p) => (p.ucl !== undefined && p.lcl !== undefined ? [p.ucl, p.lcl] : [])),
    ];
    if (spcResult.capability.lsl !== null) upperVals.push(spcResult.capability.lsl);
    if (spcResult.capability.usl !== null) upperVals.push(spcResult.capability.usl);
    const uMinRaw = Math.min(...upperVals);
    const uMaxRaw = Math.max(...upperVals);
    const uSpan = Math.max(1e-6, uMaxRaw - uMinRaw);
    const uMin = uMinRaw - uSpan * 0.1;
    const uMax = uMaxRaw + uSpan * 0.1;
    const yUpper = (v: number) => uTop + uH - ((v - uMin) / (uMax - uMin)) * uH;

    const rVals = pts
      .map((p) => p.rangeVal)
      .filter((v): v is number => v !== null);
    const rMaxRaw = Math.max(spcResult.rangeUCL, ...rVals, 1e-6);
    const rMax = rMaxRaw * 1.15;
    const yLower = (v: number) => lTop + lH - (v / rMax) * lH;

    const parts: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">`,
      `<rect width="${W}" height="${H}" fill="${bg}"/>`,
      `<text x="${leftPad}" y="22" fill="${textCol}" font-family="sans-serif" font-size="13" font-weight="700">${spcResult.chartType === 'I-MR' ? 'Individuals (I) Chart' : `Subgroup Mean (X̄) Chart (${perPointLabel(spcResult)})`}</text>`,
      `<text x="${W - rightPad}" y="22" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="11">${spcResult.outOfControlCount > 0 ? `⚠ ${spcResult.outOfControlCount} OOC Flagged` : '✓ In Control'}</text>`,
    ];

    // Upper Y grid & ticks
    for (const tv of generateNiceTicks(uMin, uMax, 4)) {
      const py = yUpper(tv);
      if (py < uTop - 2 || py > uBot + 2) continue;
      parts.push(`<line x1="${leftPad}" y1="${py}" x2="${W - rightPad}" y2="${py}" stroke="${gridCol}" stroke-width="1"/>`);
      parts.push(`<text x="${leftPad - 8}" y="${py + 4}" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="11">${Number(tv.toPrecision(4))}</text>`);
    }

    // Spec limits (USL/LSL) & Control limits (UCL/CL/LCL) with anti-collision right-side labels
    const rightLabels: { y: number; text: string; color: string }[] = [];

    if (spcResult.capability.usl !== null) {
      const py = yUpper(spcResult.capability.usl);
      parts.push(`<line x1="${leftPad}" y1="${py}" x2="${W - rightPad}" y2="${py}" stroke="${cc.spec}" stroke-width="1.3" stroke-dasharray="3 3"/>`);
      rightLabels.push({ y: py, text: `USL ${Number(spcResult.capability.usl.toPrecision(5))}`, color: cc.spec });
    }
    if (spcResult.capability.lsl !== null) {
      const py = yUpper(spcResult.capability.lsl);
      parts.push(`<line x1="${leftPad}" y1="${py}" x2="${W - rightPad}" y2="${py}" stroke="${cc.spec}" stroke-width="1.3" stroke-dasharray="3 3"/>`);
      rightLabels.push({ y: py, text: `LSL ${Number(spcResult.capability.lsl.toPrecision(5))}`, color: cc.spec });
    }

    const uclY = yUpper(spcResult.ucl);
    const clY = yUpper(spcResult.centerLine);
    const lclY = yUpper(spcResult.lcl);
    const perPoint = pts.some((p) => p.ucl !== undefined && p.lcl !== undefined);
    if (perPoint) {
      // Limits depend on each subgroup's size: draw them as steps
      const step = (key: 'ucl' | 'lcl') => {
        const half = nPts > 1 ? wPlot / (nPts - 1) / 2 : wPlot / 2;
        return pts
          .map((p, i) => {
            const v = p[key] ?? (key === 'ucl' ? spcResult.ucl : spcResult.lcl);
            const y = yUpper(v).toFixed(1);
            const x0 = Math.max(leftPad, xScale(i) - half).toFixed(1);
            const x1 = Math.min(W - rightPad, xScale(i) + half).toFixed(1);
            return `${i === 0 ? 'M' : 'L'} ${x0} ${y} L ${x1} ${y}`;
          })
          .join(' ');
      };
      parts.push(`<path d="${step('ucl')}" fill="none" stroke="${cc.warn}" stroke-width="1.6" stroke-dasharray="6 4"/>`);
      parts.push(`<path d="${step('lcl')}" fill="none" stroke="${cc.warn}" stroke-width="1.6" stroke-dasharray="6 4"/>`);
    } else {
      parts.push(`<line x1="${leftPad}" y1="${uclY}" x2="${W - rightPad}" y2="${uclY}" stroke="${cc.warn}" stroke-width="1.6" stroke-dasharray="6 4"/>`);
    }
    rightLabels.push({ y: uclY, text: `UCL ${Number(spcResult.ucl.toPrecision(5))}`, color: cc.warn });
    parts.push(`<line x1="${leftPad}" y1="${clY}" x2="${W - rightPad}" y2="${clY}" stroke="${cc.ok}" stroke-width="1.6"/>`);
    rightLabels.push({ y: clY, text: `CL ${Number(spcResult.centerLine.toPrecision(5))}`, color: cc.ok });
    if (!perPoint) parts.push(`<line x1="${leftPad}" y1="${lclY}" x2="${W - rightPad}" y2="${lclY}" stroke="${cc.warn}" stroke-width="1.6" stroke-dasharray="6 4"/>`);
    rightLabels.push({ y: lclY, text: `LCL ${Number(spcResult.lcl.toPrecision(5))}`, color: cc.warn });

    // Sort top-to-bottom and nudge apart any overlapping right-side limit labels (min 13px spacing)
    rightLabels.sort((a, b) => a.y - b.y);
    const minLabelGap = 13;
    for (let idx = 1; idx < rightLabels.length; idx++) {
      if (rightLabels[idx].y - rightLabels[idx - 1].y < minLabelGap) {
        rightLabels[idx].y = rightLabels[idx - 1].y + minLabelGap;
      }
    }
    for (const lbl of rightLabels) {
      parts.push(`<text x="${W - rightPad + 6}" y="${lbl.y + 4}" fill="${lbl.color}" font-family="sans-serif" font-size="10.2" font-weight="700">${lbl.text}</text>`);
    }

    // Upper axes & polyline
    parts.push(`<line x1="${leftPad}" y1="${uTop}" x2="${leftPad}" y2="${uBot}" stroke="${axisCol}" stroke-width="1.4"/>`);
    parts.push(`<line x1="${leftPad}" y1="${uBot}" x2="${W - rightPad}" y2="${uBot}" stroke="${axisCol}" stroke-width="1.4"/>`);
    const uPath = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xScale(i).toFixed(1)} ${yUpper(p.centerVal).toFixed(1)}`)
      .join(' ');
    parts.push(`<path d="${uPath}" fill="none" stroke="${primary}" stroke-width="2.1"/>`);

    pts.forEach((p, i) => {
      const cx = xScale(i);
      const cy = yUpper(p.centerVal);
      const ooc = p.violations.length > 0;
      if (ooc) {
        parts.push(`<circle cx="${cx}" cy="${cy}" r="7.5" fill="${cc.error}" fill-opacity="0.22"/>`);
      }
      parts.push(
        `<circle cx="${cx}" cy="${cy}" r="${ooc ? 4.8 : 3.8}" fill="${ooc ? cc.error : primary}" stroke="${cc.outline}" stroke-width="1.4"/>`
      );
    });

    // Lower Range / MR chart
    parts.push(`<text x="${leftPad}" y="${lTop - 10}" fill="${textCol}" font-family="sans-serif" font-size="12.5" font-weight="700">${spcResult.chartType === 'I-MR' ? 'Moving Range (MR) Chart' : spcResult.chartType === 'Xbar-S' ? 'Subgroup SD (S) Chart' : 'Subgroup Range (R) Chart'}</text>`);
    for (const tv of generateNiceTicks(0, rMax, 3)) {
      const py = yLower(tv);
      if (py < lTop - 2 || py > lBot + 2) continue;
      parts.push(`<line x1="${leftPad}" y1="${py}" x2="${W - rightPad}" y2="${py}" stroke="${gridCol}" stroke-width="1"/>`);
      parts.push(`<text x="${leftPad - 8}" y="${py + 4}" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="11">${Number(tv.toPrecision(3))}</text>`);
    }
    const rUclY = yLower(spcResult.rangeUCL);
    const rClY = yLower(spcResult.rangeCL);
    parts.push(`<line x1="${leftPad}" y1="${rUclY}" x2="${W - rightPad}" y2="${rUclY}" stroke="${cc.warn}" stroke-width="1.4" stroke-dasharray="5 4"/>`);
    parts.push(`<text x="${W - rightPad + 6}" y="${rUclY + 4}" fill="${cc.warn}" font-family="sans-serif" font-size="10.5" font-weight="700">UCL ${Number(spcResult.rangeUCL.toPrecision(3))}</text>`);
    parts.push(`<line x1="${leftPad}" y1="${rClY}" x2="${W - rightPad}" y2="${rClY}" stroke="${cc.ok}" stroke-width="1.4"/>`);
    parts.push(`<text x="${W - rightPad + 6}" y="${rClY + 4}" fill="${cc.ok}" font-family="sans-serif" font-size="10.5" font-weight="700">R̄ ${Number(spcResult.rangeCL.toPrecision(3))}</text>`);

    parts.push(`<line x1="${leftPad}" y1="${lTop}" x2="${leftPad}" y2="${lBot}" stroke="${axisCol}" stroke-width="1.4"/>`);
    parts.push(`<line x1="${leftPad}" y1="${lBot}" x2="${W - rightPad}" y2="${lBot}" stroke="${axisCol}" stroke-width="1.4"/>`);

    const rPathParts: string[] = [];
    let startedR = false;
    pts.forEach((p, i) => {
      if (p.rangeVal === null) return;
      rPathParts.push(`${!startedR ? 'M' : 'L'} ${xScale(i).toFixed(1)} ${yLower(p.rangeVal).toFixed(1)}`);
      startedR = true;
    });
    if (rPathParts.length > 0) {
      parts.push(`<path d="${rPathParts.join(' ')}" fill="none" stroke="${secondary}" stroke-width="2"/>`);
    }
    pts.forEach((p, i) => {
      const cx = xScale(i);
      if (p.rangeVal !== null) {
        const cy = yLower(p.rangeVal);
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="${p.rangeViolation ? 4.8 : 3.5}" fill="${p.rangeViolation ? cc.error : secondary}" stroke="${cc.outline}" stroke-width="1.3"/>`
        );
      }
      // Subgroup X labels (thin out if > 16 points)
      const stride = nPts > 16 ? Math.ceil(nPts / 12) : 1;
      if (i % stride === 0 || i === nPts - 1) {
        parts.push(`<text x="${cx}" y="${lBot + 18}" text-anchor="middle" fill="${subTextCol}" font-family="sans-serif" font-size="11">${esc(p.label)}</text>`);
      }
    });
    parts.push(`<text x="${leftPad + wPlot / 2}" y="${H - 8}" text-anchor="middle" fill="${textCol}" font-family="sans-serif" font-size="12" font-weight="600">Subgroup / Sample Order</text>`);
    parts.push('</svg>');
    return parts.join('');
  }

  // --- MODE 5: STATISTICAL POWER CURVE (Power vs. Sample Size n) ---
  if (mode === 'power') {
    if (!powerResult?.success || powerResult.curve.length < 2) {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${bg}"/><text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${subTextCol}" font-family="sans-serif" font-size="15">Adjust study parameters to compute power curve</text></svg>`;
    }

    const curve = powerResult.curve;
    const minN = curve[0].nPerGroup;
    const maxN = curve[curve.length - 1].nPerGroup;
    const targetPwr = powerConfig?.targetPower ?? 0.8;

    const xScale = (n: number) =>
      pad.left + ((n - minN) / Math.max(1, maxN - minN)) * plotW;
    const yScale = (p: number) => pad.top + plotH - p * plotH;

    const parts: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">`,
      `<rect width="${W}" height="${H}" fill="${bg}"/>`,
      `<text x="${pad.left}" y="24" fill="${textCol}" font-family="sans-serif" font-size="13.5" font-weight="700">Statistical Power Curve — ${esc(powerResult.designLabel)}</text>`,
      `<text x="${W - pad.right}" y="24" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="11.5">α = ${powerConfig?.alpha ?? 0.05}</text>`,
    ];

    // Y grid (0%..100%)
    for (const pTick of [0, 0.2, 0.4, 0.6, 0.8, 1.0]) {
      const py = yScale(pTick);
      parts.push(`<line x1="${pad.left}" y1="${py}" x2="${W - pad.right}" y2="${py}" stroke="${gridCol}" stroke-width="1"/>`);
      parts.push(`<text x="${pad.left - 10}" y="${py + 4}" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="12">${Math.round(pTick * 100)}%</text>`);
    }

    // X grid (round sample sizes)
    for (const nTick of generateNiceTicks(minN, maxN, 6)) {
      if (nTick < minN || nTick > maxN) continue;
      const px = xScale(nTick);
      parts.push(`<line x1="${px}" y1="${pad.top}" x2="${px}" y2="${H - pad.bottom}" stroke="${gridCol}" stroke-width="1"/>`);
      parts.push(`<text x="${px}" y="${H - pad.bottom + 20}" text-anchor="middle" fill="${subTextCol}" font-family="sans-serif" font-size="12">${Math.round(nTick)}</text>`);
    }

    // Axes
    parts.push(`<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="${axisCol}" stroke-width="1.5"/>`);
    parts.push(`<line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="${axisCol}" stroke-width="1.5"/>`);
    const xAxisTitle =
      powerResult.design === 'paired_t'
        ? 'Number of Pairs (N)'
        : powerResult.design === 'correlation'
          ? 'Total Sample Size (N)'
          : 'Sample Size per Group (n)';
    parts.push(`<text x="${pad.left + plotW / 2}" y="${H - 12}" text-anchor="middle" fill="${textCol}" font-family="sans-serif" font-size="13" font-weight="600">${xAxisTitle}</text>`);
    parts.push(`<text x="18" y="${pad.top + plotH / 2}" text-anchor="middle" transform="rotate(-90 18 ${pad.top + plotH / 2})" fill="${textCol}" font-family="sans-serif" font-size="13" font-weight="600">Power (1 − β)</text>`);

    // Shaded area + Power curve
    const linePts = curve
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xScale(pt.nPerGroup).toFixed(1)} ${yScale(pt.power).toFixed(1)}`)
      .join(' ');
    const areaPath = `${linePts} L ${xScale(maxN).toFixed(1)} ${yScale(0).toFixed(1)} L ${xScale(minN).toFixed(1)} ${yScale(0).toFixed(1)} Z`;
    parts.push(`<path d="${areaPath}" fill="${primary}" fill-opacity="0.14"/>`);
    parts.push(`<path d="${linePts}" fill="none" stroke="${primary}" stroke-width="2.8"/>`);

    // Target power horizontal + required n vertical crosshair
    const reqX = xScale(Math.min(maxN, powerResult.requiredNPerGroup));
    const tgtY = yScale(targetPwr);
    const achY = yScale(powerResult.achievedPower);
    parts.push(`<line x1="${pad.left}" y1="${tgtY}" x2="${W - pad.right}" y2="${tgtY}" stroke="${cc.ok}" stroke-width="1.5" stroke-dasharray="6 4"/>`);
    parts.push(`<line x1="${reqX}" y1="${achY}" x2="${reqX}" y2="${H - pad.bottom}" stroke="${cc.ok}" stroke-width="1.6" stroke-dasharray="5 4"/>`);
    parts.push(`<circle cx="${reqX}" cy="${achY}" r="6" fill="${cc.ok}" stroke="${cc.outline}" stroke-width="2"/>`);

    // Callout label positioned cleanly clear of the rising power curve
    const placeLeft = reqX > pad.left + plotW * 0.45;
    const labelAnchor = placeLeft ? 'end' : 'start';
    const labelDx = placeLeft ? -12 : 12;
    const labelY = placeLeft ? Math.max(pad.top + 16, achY - 12) : Math.min(H - pad.bottom - 10, achY + 20);
    parts.push(
      `<text x="${reqX + labelDx}" y="${labelY}" text-anchor="${labelAnchor}" fill="${cc.ok}" font-family="sans-serif" font-size="12.5" font-weight="700">n = ${powerResult.requiredNPerGroup} (${(powerResult.achievedPower * 100).toFixed(1)}%)</text>`
    );

    parts.push('</svg>');
    return parts.join('');
  }

  // --- MODE 1: GROUP COMPARISONS ---
  if (mode === 'group') {
    // Points = what was analysed (biological replicates after technical-replicate averaging),
    // shown on the original scale so the axis matches the descriptives
    const isLog = groupReport?.options.transform === 'log10';
    const activeGroups: { name: string; vals: number[] }[] = (groupReport?.groupNames ?? []).map((name, i) => ({
      name,
      vals: (groupReport?.analysedGroups[i] ?? []).map((v) => (isLog ? Math.pow(10, v) : v)),
    }));

    if (activeGroups.length === 0 || !groupReport) {
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${bg}"/><text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${subTextCol}" font-family="sans-serif" font-size="15">Enter or scan group measurements to render plot</text></svg>`;
    }

    const allVals = activeGroups.flatMap((g) => g.vals);
    const upperBounds = groupReport.descriptives.map((d) => {
      const err =
        errorBarType === 'sd' ? d.sd : errorBarType === 'sem' ? d.sem : d.ci95Upper - d.mean;
      return d.mean + (Number.isFinite(err) ? err : 0);
    });
    const rawMin = Math.min(0, ...allVals);
    const rawMax = Math.max(...allVals, ...upperBounds);
    const span = Math.max(1e-6, rawMax - rawMin);
    const yMin = rawMin < 0 ? rawMin - span * 0.1 : 0;
    const yMax = rawMax + span * 0.28; // Extra headroom for significance brackets

    const yScale = (v: number) => pad.top + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
    const k = activeGroups.length;
    const slotW = plotW / k;
    const barW = Math.min(72, slotW * 0.48);

    const parts: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">`,
      `<rect width="${W}" height="${H}" fill="${bg}"/>`,
    ];

    // Horizontal grid & nice round Y ticks
    const yTicks = generateNiceTicks(yMin, yMax, 5);
    for (const val of yTicks) {
      const y = yScale(val);
      parts.push(`<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="${gridCol}" stroke-width="1"/>`);
      parts.push(`<text x="${pad.left - 10}" y="${y + 4}" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="12">${Number(val.toPrecision(4))}</text>`);
    }

    // Axes
    parts.push(`<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="${axisCol}" stroke-width="1.5"/>`);
    parts.push(`<line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="${axisCol}" stroke-width="1.5"/>`);

    // Bars, error bars, and individual jittered replicate dots
    const groupTopY: number[] = [];
    activeGroups.forEach((g, i) => {
      const d = groupReport.descriptives[i];
      const cx = pad.left + slotW * (i + 0.5);
      const color = PALETTE[i % PALETTE.length];
      const barTop = yScale(Math.max(d.mean, yMin));
      const baseY = yScale(Math.max(0, yMin));
      const barH = Math.max(1, Math.abs(baseY - barTop));

      parts.push(
        `<rect x="${cx - barW / 2}" y="${Math.min(barTop, baseY)}" width="${barW}" height="${barH}" rx="4" fill="${color}" fill-opacity="0.26" stroke="${color}" stroke-width="2"/>`
      );

      // Error bar
      const err =
        errorBarType === 'sd' ? d.sd : errorBarType === 'sem' ? d.sem : d.ci95Upper - d.mean;
      const errHi = yScale(d.mean + (Number.isFinite(err) ? err : 0));
      const errLo = yScale(d.mean - (Number.isFinite(err) ? err : 0));
      if (Number.isFinite(err) && err > 0) {
        parts.push(`<line x1="${cx}" y1="${errHi}" x2="${cx}" y2="${errLo}" stroke="${textCol}" stroke-width="1.8"/>`);
        parts.push(`<line x1="${cx - 8}" y1="${errHi}" x2="${cx + 8}" y2="${errHi}" stroke="${textCol}" stroke-width="1.8"/>`);
        parts.push(`<line x1="${cx - 8}" y1="${errLo}" x2="${cx + 8}" y2="${errLo}" stroke="${textCol}" stroke-width="1.8"/>`);
      }

      // Deterministic jittered data points
      let highestPtY = errHi;
      g.vals.forEach((v, ptIdx) => {
        const offset = ((ptIdx % 5) - 2) * (barW * 0.12);
        const py = yScale(v);
        if (py < highestPtY) highestPtY = py;
        parts.push(
          `<circle cx="${cx + offset}" cy="${py}" r="4.3" fill="${color}" stroke="${cc.outline}" stroke-width="1.4"/>`
        );
      });
      groupTopY.push(highestPtY);

      // Group label
      parts.push(
        `<text x="${cx}" y="${H - pad.bottom + 22}" text-anchor="middle" fill="${textCol}" font-family="sans-serif" font-size="13" font-weight="600">${esc(g.name)}</text>`
      );
      parts.push(
        `<text x="${cx}" y="${H - pad.bottom + 38}" text-anchor="middle" fill="${subTextCol}" font-family="sans-serif" font-size="11">n=${d.n}</text>`
      );
    });

    // Significance brackets
    const brackets: { i: number; j: number; label: string }[] = [];
    if (groupReport.result?.undefinedReason) {
      // undefined statistic: draw no bracket rather than "ns"
    } else if (k === 2 && groupReport.result) {
      brackets.push({ i: 0, j: 1, label: groupReport.result.stars });
    } else if (groupReport.result?.postHoc) {
      groupReport.result.postHoc
        .filter((p) => p.significant)
        .slice(0, 4)
        .forEach((p) => brackets.push({ i: p.idxA, j: p.idxB, label: p.stars }));
    }

    let bracketY = Math.min(...groupTopY) - 18;
    brackets.forEach((b) => {
      const x1 = pad.left + slotW * (b.i + 0.5);
      const x2 = pad.left + slotW * (b.j + 0.5);
      const y = Math.max(24, bracketY);
      parts.push(
        `<path d="M ${x1} ${y + 8} L ${x1} ${y} L ${x2} ${y} L ${x2} ${y + 8}" fill="none" stroke="${textCol}" stroke-width="1.4"/>`
      );
      parts.push(
        `<text x="${(x1 + x2) / 2}" y="${y - 4}" text-anchor="middle" fill="${textCol}" font-family="sans-serif" font-size="13" font-weight="700">${esc(b.label)}</text>`
      );
      bracketY -= 24;
    });

    // Footer caption
    const errLabel = errorBarType === 'sd' ? 'Mean ± SD' : errorBarType === 'sem' ? 'Mean ± SEM' : 'Mean ± 95% CI';
    parts.push(
      `<text x="${W - pad.right}" y="20" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="11">${errLabel} · ${esc(groupReport.result?.testName || '')}</text>`
    );

    parts.push('</svg>');
    return parts.join('');
  }

  // --- MODE 2 & 3: 4PL DOSE-RESPONSE OR LINEAR STANDARD CURVE ---
  const groupedByX: { x: number; ys: number[] }[] = (xy?.byX ?? []).filter((g) => mode !== 'curve' || g.x > 0);

  if (groupedByX.length < 3) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${bg}"/><text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="${subTextCol}" font-family="sans-serif" font-size="15">Enter at least ${mode === 'curve' ? 5 : 3} X/Y data rows to fit curve</text></svg>`;
  }

  const isLogX = mode === 'curve';
  const tx = (x: number) => (isLogX ? Math.log10(x) : x);
  const allTX = groupedByX.map((g) => tx(g.x));
  const allY = groupedByX.flatMap((g) => g.ys);

  const txMin = Math.min(...allTX);
  const txMax = Math.max(...allTX);
  const txSpan = Math.max(1e-6, txMax - txMin);
  const xDomMin = txMin - txSpan * 0.08;
  const xDomMax = txMax + txSpan * 0.08;

  const yMinRaw = Math.min(...allY);
  const yMaxRaw = Math.max(...allY);
  const ySpan = Math.max(1e-6, yMaxRaw - yMinRaw);
  const yDomMin = yMinRaw - ySpan * 0.12;
  const yDomMax = yMaxRaw + ySpan * 0.14;

  const xScale = (t: number) => pad.left + ((t - xDomMin) / (xDomMax - xDomMin)) * plotW;
  const yScale = (y: number) => pad.top + plotH - ((y - yDomMin) / (yDomMax - yDomMin)) * plotH;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">`,
    `<rect width="${W}" height="${H}" fill="${bg}"/>`,
  ];

  // Grid & nice round ticks
  const yTicks = generateNiceTicks(yDomMin, yDomMax, 5);
  for (const yv of yTicks) {
    const py = yScale(yv);
    parts.push(`<line x1="${pad.left}" y1="${py}" x2="${W - pad.right}" y2="${py}" stroke="${gridCol}" stroke-width="1"/>`);
    parts.push(`<text x="${pad.left - 10}" y="${py + 4}" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="12">${Number(yv.toPrecision(4))}</text>`);
  }

  const xTicks = isLogX
    ? Array.from(
        { length: Math.max(2, Math.floor(xDomMax) - Math.ceil(xDomMin) + 1) },
        (_, i) => Math.ceil(xDomMin) + i
      )
    : generateNiceTicks(xDomMin, xDomMax, 5);
  for (const tv of xTicks) {
    if (tv < xDomMin - 1e-6 || tv > xDomMax + 1e-6) continue;
    const px = xScale(tv);
    const label = isLogX ? Number(Math.pow(10, tv).toPrecision(2)).toString() : Number(tv.toPrecision(4)).toString();
    parts.push(`<line x1="${px}" y1="${pad.top}" x2="${px}" y2="${H - pad.bottom}" stroke="${gridCol}" stroke-width="1"/>`);
    parts.push(`<text x="${px}" y="${H - pad.bottom + 20}" text-anchor="middle" fill="${subTextCol}" font-family="sans-serif" font-size="12">${label}</text>`);
  }

  // Axes & axis titles
  parts.push(`<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="${axisCol}" stroke-width="1.5"/>`);
  parts.push(`<line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="${axisCol}" stroke-width="1.5"/>`);
  parts.push(`<text x="${pad.left + plotW / 2}" y="${H - 12}" text-anchor="middle" fill="${textCol}" font-family="sans-serif" font-size="13" font-weight="600">${esc(xLabel || 'Concentration')}${isLogX ? ' (log₁₀ scale)' : ''}</text>`);
  parts.push(`<text x="18" y="${pad.top + plotH / 2}" text-anchor="middle" transform="rotate(-90 18 ${pad.top + plotH / 2})" fill="${textCol}" font-family="sans-serif" font-size="13" font-weight="600">Response</text>`);

  // 4PL EC50 CI band & reference line
  if (mode === 'curve' && curveResult?.success) {
    const [ciLo, ciHi] = curveResult.ci95.log10Ec50;
    if (Number.isFinite(ciLo) && Number.isFinite(ciHi)) {
      const bx1 = Math.max(pad.left, xScale(ciLo));
      const bx2 = Math.min(W - pad.right, xScale(ciHi));
      if (bx2 > bx1) {
        parts.push(`<rect x="${bx1}" y="${pad.top}" width="${bx2 - bx1}" height="${plotH}" fill="${cc.focus}" fill-opacity="0.14"/>`);
      }
    }
    const ecX = xScale(curveResult.log10Ec50);
    if (ecX >= pad.left && ecX <= W - pad.right) {
      parts.push(`<line x1="${ecX}" y1="${pad.top}" x2="${ecX}" y2="${H - pad.bottom}" stroke="${cc.focus}" stroke-width="1.5" stroke-dasharray="5 4"/>`);
      parts.push(`<text x="${ecX + 6}" y="${pad.top + 16}" fill="${cc.focus}" font-family="sans-serif" font-size="12" font-weight="700">${curveResult.hillSlope < 0 ? 'IC50' : 'EC50'} = ${curveResult.ec50.toPrecision(3)}</text>`);
    }

    // Smooth fitted 4PL / 5PL curve
    const curvePts: string[] = [];
    for (let s = 0; s <= 120; s++) {
      const t = xDomMin + ((xDomMax - xDomMin) * s) / 120;
      const yPred = curveResult.predict(Math.pow(10, t));
      if (Number.isFinite(yPred)) {
        curvePts.push(`${s === 0 ? 'M' : 'L'} ${xScale(t).toFixed(2)} ${yScale(yPred).toFixed(2)}`);
      }
    }
    parts.push(`<path d="${curvePts.join(' ')}" fill="none" stroke="${primary}" stroke-width="2.6"/>`);
    parts.push(`<text x="${W - pad.right}" y="22" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="12">${curveResult.model ?? '4PL'} Fit · R² = ${curveResult.r2.toFixed(4)} · Hill = ${curveResult.hillSlope.toFixed(2)}</text>`);
  }

  // Linear OLS line
  if (mode === 'linear' && linearResult?.success) {
    const y1 = linearResult.predict(xDomMin);
    const y2 = linearResult.predict(xDomMax);
    parts.push(`<line x1="${xScale(xDomMin)}" y1="${yScale(y1)}" x2="${xScale(xDomMax)}" y2="${yScale(y2)}" stroke="${primary}" stroke-width="2.5"/>`);
    parts.push(`<text x="${W - pad.right}" y="22" text-anchor="end" fill="${subTextCol}" font-family="sans-serif" font-size="12">y = ${linearResult.slope.toPrecision(4)}x + ${linearResult.intercept.toPrecision(3)} · R² = ${linearResult.r2.toFixed(4)}</text>`);
  }

  // Replicate means ± SD and points
  groupedByX.forEach((g) => {
    const px = xScale(tx(g.x));
    const m = mean(g.ys);
    const sd = g.ys.length > 1 ? stdDev(g.ys, true) : 0;
    const py = yScale(m);
    if (sd > 0) {
      parts.push(`<line x1="${px}" y1="${yScale(m + sd)}" x2="${px}" y2="${yScale(m - sd)}" stroke="${textCol}" stroke-width="1.5"/>`);
      parts.push(`<line x1="${px - 5}" y1="${yScale(m + sd)}" x2="${px + 5}" y2="${yScale(m + sd)}" stroke="${textCol}" stroke-width="1.5"/>`);
      parts.push(`<line x1="${px - 5}" y1="${yScale(m - sd)}" x2="${px + 5}" y2="${yScale(m - sd)}" stroke="${textCol}" stroke-width="1.5"/>`);
    }
    parts.push(`<circle cx="${px}" cy="${py}" r="4.8" fill="${secondary}" stroke="${cc.outline}" stroke-width="1.5"/>`);
  });

  // Interpolated unknown sample crosshair
  if (interpolatedPoint && Number.isFinite(interpolatedPoint.x) && (!isLogX || interpolatedPoint.x > 0)) {
    const ix = xScale(tx(interpolatedPoint.x));
    const iy = yScale(interpolatedPoint.y);
    parts.push(`<line x1="${pad.left}" y1="${iy}" x2="${ix}" y2="${iy}" stroke="${cc.ok}" stroke-width="1.5" stroke-dasharray="4 3"/>`);
    parts.push(`<line x1="${ix}" y1="${iy}" x2="${ix}" y2="${H - pad.bottom}" stroke="${cc.ok}" stroke-width="1.5" stroke-dasharray="4 3"/>`);
    parts.push(`<circle cx="${ix}" cy="${iy}" r="6" fill="${cc.ok}" stroke="${cc.outline}" stroke-width="1.8"/>`);
  }

  parts.push('</svg>');
  return parts.join('');
}

export const Charts: React.FC<ChartsProps> = ({ mode, theme, projectTitle, xLabel, bundle, powerConfig, interpolatedPoint }) => {
  const [errorBarType, setErrorBarType] = useState<'sd' | 'sem' | 'ci95'>('sd');

  const build = (publicationWhite: boolean) =>
    buildChartSvgString({
      mode,
      xLabel,
      xy: bundle.xy,
      bundle,
      groupReport: bundle.group,
      curveResult: bundle.curve,
      linearResult: bundle.linear,
      spcResult: bundle.spc,
      powerResult: bundle.power,
      powerConfig,
      errorBarType,
      publicationWhite,
      interpolatedPoint,
    });

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const displaySvg = useMemo(() => build(theme === 'light'), [mode, theme, xLabel, bundle, powerConfig, errorBarType, interpolatedPoint]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const publicationSvg = useMemo(() => build(true), [mode, xLabel, bundle, powerConfig, errorBarType, interpolatedPoint]);

  const safeSlug =
    projectTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'aurastats-plot';

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">Publication Visualization</div>
        <div className="divider-row">
          {mode === 'group' && (
            <select
              className="select-input"
              style={{ padding: '4px 8px', fontSize: 12 }}
              value={errorBarType}
              onChange={(e) => setErrorBarType(e.target.value as 'sd' | 'sem' | 'ci95')}
              aria-label="Error bar type"
            >
              <option value="sd">± SD</option>
              <option value="sem">± SEM</option>
              <option value="ci95">± 95% CI</option>
            </select>
          )}
          <button
            className="btn btn-sm"
            onClick={() =>
              exportTextFile(`${safeSlug}.svg`, publicationSvg, 'image/svg+xml;charset=utf-8')
            }
            title="Export clean white-background publication vector SVG"
          >
            <Download size={13} /> SVG
          </button>
          <button
            className="btn btn-sm"
            onClick={() => exportSvgAsPng(publicationSvg, `${safeSlug}-300dpi.png`)}
            title="Export high-resolution 3x DPI publication PNG"
          >
            <ImageIcon size={13} /> PNG
          </button>
        </div>
      </div>

      <div
        className="chart-box"
        dangerouslySetInnerHTML={{ __html: displaySvg }}
      />
    </div>
  );
};
