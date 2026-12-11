/**
 * Offline-first local persistence for saved lab experiments and OCR settings.
 * Zero cloud lock-in; works identically on iOS/Android Capacitor WebView and browsers.
 */

import { makeCell, makeColumnId } from '../core/csv';
import { DEFAULT_POWER_CONFIG } from '../core/power';
import type { AnalysisMode, DataColumn, ExperimentProject } from '../core/types';
import { DEFAULT_OCR_SETTINGS, type OcrSettings } from '../ocr/types';

const PROJECTS_KEY = 'aurastats_bench_projects_v1';
const SETTINGS_KEY = 'aurastats_bench_ocr_settings_v1';

function buildColumns(headers: string[], valuesByCol: string[][], minRows = 8): DataColumn[] {
  const maxRows = Math.max(minRows, ...valuesByCol.map((v) => v.length));
  return headers.map((header, idx) => {
    const colVals = valuesByCol[idx] || [];
    const cells = Array.from({ length: maxRows }, (_, r) => makeCell(colVals[r] ?? ''));
    return { id: makeColumnId(), header, cells };
  });
}

export function createStarterPresets(): ExperimentProject[] {
  const now = Date.now();
  return [
    {
      id: 'preset_qpcr_anova',
      title: 'qPCR Fold-Change Screen (n=5)',
      notes: 'Small-n wet-lab multi-group comparison showing Shapiro-Wilk + One-Way ANOVA + Tukey HSD.',
      mode: 'group',
      testChoice: 'auto',
      columns: buildColumns(
        ['Control', 'Compound A', 'Compound B'],
        [
          ['1.02', '0.94', '1.11', '0.98', '1.05'],
          ['1.85', '2.12', '1.96', '2.04', '1.78'],
          ['3.42', '3.15', '3.68', '3.29', '3.51'],
        ],
        8
      ),
      createdAt: now - 3600_000,
      updatedAt: now - 3600_000,
    },
    {
      id: 'preset_ic50_4pl',
      title: 'Kinase Inhibitor IC50 (4PL)',
      notes: '8-point serial dilution in triplicate. Fit 4PL curve with 95% CI on IC50 and interpolate unknowns.',
      mode: 'curve',
      testChoice: 'auto',
      columns: buildColumns(
        ['Conc (nM)', 'Rep 1', 'Rep 2', 'Rep 3'],
        [
          ['0.1', '0.3', '1', '3', '10', '30', '100', '300'],
          ['98.4', '95.1', '89.2', '71.4', '34.8', '11.2', '5.4', '3.9'],
          ['101.2', '97.3', '86.5', '68.9', '31.5', '13.6', '6.1', '4.2'],
          ['96.8', '93.8', '91.0', '73.2', '36.1', '10.4', '4.9', '3.5'],
        ],
        10
      ),
      createdAt: now - 7200_000,
      updatedAt: now - 7200_000,
    },
    {
      id: 'preset_bca_linear',
      title: 'BCA Protein Standard Curve',
      notes: 'BSA standards (ug/mL) vs Absorbance (562 nm) for linear standard curve interpolation.',
      mode: 'linear',
      testChoice: 'auto',
      columns: buildColumns(
        ['BSA (ug/mL)', 'Abs 562nm (1)', 'Abs 562nm (2)'],
        [
          ['0', '125', '250', '500', '1000', '1500', '2000'],
          ['0.082', '0.214', '0.348', '0.612', '1.145', '1.652', '2.140'],
          ['0.079', '0.209', '0.355', '0.598', '1.128', '1.678', '2.115'],
        ],
        9
      ),
      createdAt: now - 10800_000,
      updatedAt: now - 10800_000,
    },
    {
      id: 'preset_spc_shaft',
      title: 'CNC Shaft Diameter SPC (X-bar/R)',
      notes: '15 production subgroups (n=3) with LSL=9.95 mm, USL=10.05 mm demonstrating Cp/Cpk/Pp/Ppk and tool-wear drift detection.',
      mode: 'spc',
      testChoice: 'auto',
      spcConfig: { lsl: 9.95, usl: 10.05, target: 10.0 },
      columns: buildColumns(
        ['Meas 1 (mm)', 'Meas 2 (mm)', 'Meas 3 (mm)'],
        [
          ['10.004', '9.998', '10.008', '9.995', '10.002', '9.999', '10.005', '9.996', '10.001', '10.003', '10.007', '10.011', '10.016', '10.021', '10.032'],
          ['9.997', '10.006', '9.999', '10.003', '9.996', '10.004', '9.998', '10.002', '10.006', '9.999', '10.009', '10.014', '10.018', '10.025', '10.035'],
          ['10.002', '10.001', '10.004', '9.998', '10.005', '10.001', '10.002', '10.000', '9.998', '10.005', '10.006', '10.012', '10.015', '10.023', '10.031'],
        ],
        15
      ),
      createdAt: now - 14400_000,
      updatedAt: now - 14400_000,
    },
    {
      id: 'preset_power_planner',
      title: 'Experimental Power & Sample Size',
      notes: 'A priori sample size planning with live power curve and protocol justification generator.',
      mode: 'power',
      testChoice: 'auto',
      powerConfig: { ...DEFAULT_POWER_CONFIG },
      columns: buildColumns(['Control', 'Treated'], [[], []], 6),
      createdAt: now - 18000_000,
      updatedAt: now - 18000_000,
    },
  ];
}

export function createBlankProject(mode: AnalysisMode = 'group'): ExperimentProject {
  const now = Date.now();
  const columns =
    mode === 'group'
      ? buildColumns(['Control', 'Treated'], [[], []], 8)
      : mode === 'curve'
        ? buildColumns(['Conc (X)', 'Rep 1', 'Rep 2', 'Rep 3'], [[], [], [], []], 10)
        : mode === 'spc'
          ? buildColumns(['Meas 1', 'Meas 2', 'Meas 3'], [[], [], []], 12)
          : buildColumns(['Standard (X)', 'Reading (Y1)', 'Reading (Y2)'], [[], [], []], 8);

  const titleMap: Record<AnalysisMode, string> = {
    group: 'Untitled Group Comparison',
    curve: 'Untitled Dose-Response Assay',
    linear: 'Untitled Standard Curve',
    spc: 'Untitled SPC Process Run',
    power: 'Untitled Sample Size Plan',
  };

  return {
    id: `proj_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: titleMap[mode],
    mode,
    testChoice: 'auto',
    columns,
    spcConfig: mode === 'spc' ? { lsl: undefined, usl: undefined, target: undefined } : undefined,
    powerConfig: mode === 'power' ? { ...DEFAULT_POWER_CONFIG } : undefined,
    createdAt: now,
    updatedAt: now,
  };
}

export function loadProjects(): ExperimentProject[] {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (!raw) {
      const starters = createStarterPresets();
      saveProjects(starters);
      return starters;
    }
    const parsed = JSON.parse(raw) as ExperimentProject[];
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const starters = createStarterPresets();
      saveProjects(starters);
      return starters;
    }
    // Non-destructively append newly introduced engineering presets if absent
    const hasSpc = parsed.some((p) => p.mode === 'spc');
    const hasPower = parsed.some((p) => p.mode === 'power');
    if (!hasSpc || !hasPower) {
      const starters = createStarterPresets();
      const additions = starters.filter(
        (s) => (s.mode === 'spc' && !hasSpc) || (s.mode === 'power' && !hasPower)
      );
      const merged = [...parsed, ...additions];
      saveProjects(merged);
      return merged;
    }
    return parsed;
  } catch {
    return createStarterPresets();
  }
}

export function saveProjects(projects: ExperimentProject[]): void {
  try {
    localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects));
  } catch {
    // Handle storage quota gracefully (strip large image thumbnails if needed)
    const stripped = projects.map((p) => ({ ...p, sourceImageDataUrl: undefined }));
    try {
      localStorage.setItem(PROJECTS_KEY, JSON.stringify(stripped));
    } catch {
      // Ignore if storage completely unavailable
    }
  }
}

export function loadOcrSettings(): OcrSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_OCR_SETTINGS };
    return { ...DEFAULT_OCR_SETTINGS, ...(JSON.parse(raw) as Partial<OcrSettings>) };
  } catch {
    return { ...DEFAULT_OCR_SETTINGS };
  }
}

export function saveOcrSettings(settings: OcrSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage error
  }
}
