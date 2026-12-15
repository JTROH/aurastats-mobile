/**
 * Offline-first local persistence for saved lab experiments and OCR settings.
 *
 * - Native (iOS/Android): projects are written to the app's private data directory via
 *   @capacitor/filesystem, which the OS does not evict the way it can evict WebView
 *   localStorage. localStorage is kept as a fast synchronous mirror for start-up.
 * - Web: localStorage only. If the quota is exceeded the caller is told, rather than
 *   scanned images being dropped silently.
 * - Scanner secrets (Gemini key, proxy token): on native they live in the Keychain /
 *   Android Keystore (see secureStore.ts), never in localStorage. On the web they stay
 *   in localStorage, because a browser has no secure store.
 */

import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { makeCell, makeColumnId } from '../core/csv';
import { ADVISOR_VERSION, relevantAnswers, type AdvisorSetup, type Answers } from '../core/decision/advisor';
import { TREE_VERSION } from '../core/decision/tree';
import { DEFAULT_POWER_CONFIG } from '../core/power';
import { ensureLog, makeEvent } from '../core/stepLog';
import type { AnalysisMode, DataColumn, ExperimentProject, GroupOptions } from '../core/types';
import { DEFAULT_OCR_SETTINGS, type OcrSettings } from '../ocr/types';
import { defaultSecretBackend, type SecretBackend } from './secureStore';

const PROJECTS_KEY = 'aurastats_bench_projects_v1';
const SETTINGS_KEY = 'aurastats_bench_ocr_settings_v1';
const PRESETS_SEEN_KEY = 'aurastats_presets_seen_v1';
const THEME_KEY = 'aurastats_theme_v1';
const NATIVE_FILE = 'aurastats/projects.json';

function buildColumns(headers: string[], valuesByCol: string[][], minRows = 8): DataColumn[] {
  const maxRows = Math.max(minRows, ...valuesByCol.map((v) => v.length));
  return headers.map((header, idx) => {
    const colVals = valuesByCol[idx] || [];
    const cells = Array.from({ length: maxRows }, (_, r) => makeCell(colVals[r] ?? ''));
    return { id: makeColumnId(), header, cells };
  });
}

/** Example projects, each with a step log that says it came from a preset */
export function createStarterPresets(): ExperimentProject[] {
  return starterPresetsRaw().map((p) => ({
    ...p,
    log: [makeEvent('created', { source: 'preset', preset: p.id, mode: p.mode }, p.createdAt)],
  }));
}

function starterPresetsRaw(): ExperimentProject[] {
  const now = Date.now();
  return [
    {
      id: 'preset_qpcr_anova',
      title: 'Compound Screen, 3 Groups (n=5)',
      notes:
        'Independent groups, all pairs: Welch ANOVA + Games-Howell by default. Relative readouts like these are multiplicative, so try the log scale (ratios with CIs). For qPCR Ct values use the qPCR ΔΔCt mode instead.',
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
      notes:
        'BSA standards (ug/mL) vs absorbance at 562 nm. BCA response bends at high protein, so this preset uses a quadratic fit; switch to linear and watch the curvature warning and %recovery.',
      mode: 'linear',
      testChoice: 'auto',
      linearOptions: { model: 'quadratic', weighting: 'none' },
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
      id: 'preset_twoway_viability',
      title: 'Drug × Genotype Viability (Two-Way)',
      notes: 'Does the drug effect depend on genotype? Look at the interaction term first, then the drug effect within each genotype.',
      mode: 'twoway',
      testChoice: 'auto',
      columns: buildColumns(
        ['Genotype', 'Treatment', 'Viability (%)'],
        [
          ['WT', 'WT', 'WT', 'WT', 'WT', 'WT', 'WT', 'WT', 'KO', 'KO', 'KO', 'KO', 'KO', 'KO', 'KO', 'KO'],
          ['Vehicle', 'Vehicle', 'Vehicle', 'Vehicle', 'Drug', 'Drug', 'Drug', 'Drug', 'Vehicle', 'Vehicle', 'Vehicle', 'Vehicle', 'Drug', 'Drug', 'Drug', 'Drug'],
          ['100', '96', '103', '98', '62', '58', '66', '60', '97', '101', '95', '99', '88', '84', '91', '86'],
        ],
        16
      ),
      createdAt: now - 5400_000,
      updatedAt: now - 5400_000,
    },
    {
      id: 'preset_ddct_il6',
      title: 'IL6 after LPS (qPCR ΔΔCt)',
      notes: 'Three biological replicates per group, two technical wells each. Wells are averaged per biological replicate before testing, so n = 3, not 6.',
      mode: 'ddct',
      testChoice: 'auto',
      ddctOptions: { efficiencyTarget: 100, efficiencyRef: 100 },
      columns: buildColumns(
        ['Group', 'Bio rep', 'IL6 Ct', 'GAPDH Ct'],
        [
          ['Control', 'Control', 'Control', 'Control', 'Control', 'Control', 'LPS', 'LPS', 'LPS', 'LPS', 'LPS', 'LPS', 'LPS+Inh', 'LPS+Inh', 'LPS+Inh', 'LPS+Inh', 'LPS+Inh', 'LPS+Inh'],
          ['1', '1', '2', '2', '3', '3', '1', '1', '2', '2', '3', '3', '1', '1', '2', '2', '3', '3'],
          ['26.1', '26.3', '25.8', '25.9', '26.4', '26.2', '22.9', '23.1', '23.4', '23.2', '22.7', '22.8', '24.8', '24.9', '25.1', '25.0', '24.6', '24.7'],
          ['18.2', '18.3', '18.0', '18.1', '18.4', '18.3', '18.3', '18.2', '18.1', '18.2', '18.4', '18.3', '18.2', '18.3', '18.0', '18.1', '18.3', '18.4'],
        ],
        18
      ),
      createdAt: now - 6000_000,
      updatedAt: now - 6000_000,
    },
    {
      id: 'preset_doe_transfection',
      title: 'Transfection Screen 2³ + Center Points',
      notes: 'Three factors at two levels, eight runs plus three center points (pure error and a curvature check).',
      mode: 'doe',
      testChoice: 'auto',
      columns: buildColumns(
        ['DNA (ug)', 'Reagent ratio', 'Cell density (M/mL)', 'GFP+ (%)'],
        [
          ['1', '3', '1', '3', '1', '3', '1', '3', '2', '2', '2'],
          ['2', '2', '4', '4', '2', '2', '4', '4', '3', '3', '3'],
          ['0.5', '0.5', '0.5', '0.5', '1.0', '1.0', '1.0', '1.0', '0.75', '0.75', '0.75'],
          ['31.4', '40.6', '35.3', '56.5', '29.2', '39.5', '32.6', '55.4', '42.1', '41.6', '42.5'],
        ],
        11
      ),
      createdAt: now - 6600_000,
      updatedAt: now - 6600_000,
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
  const templates: Record<AnalysisMode, [string[], number]> = {
    group: [['Control', 'Treated'], 8],
    twoway: [['Factor A', 'Factor B', 'Response'], 16],
    curve: [['Conc (X)', 'Rep 1', 'Rep 2', 'Rep 3'], 10],
    linear: [['Standard (X)', 'Reading (Y1)', 'Reading (Y2)'], 8],
    ddct: [['Group', 'Bio rep', 'Target Ct', 'Reference Ct'], 12],
    doe: [['Factor 1', 'Factor 2', 'Factor 3', 'Response'], 11],
    spc: [['Meas 1', 'Meas 2', 'Meas 3'], 12],
    power: [['Control', 'Treated'], 6],
  };
  const [headers, rows] = templates[mode];
  const columns = buildColumns(headers, headers.map(() => []), rows);

  const titleMap: Record<AnalysisMode, string> = {
    group: 'Untitled Group Comparison',
    twoway: 'Untitled Two-Factor Experiment',
    curve: 'Untitled Dose-Response Assay',
    linear: 'Untitled Standard Curve',
    ddct: 'Untitled qPCR Run',
    doe: 'Untitled Factorial Screen',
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
    ddctOptions: mode === 'ddct' ? { efficiencyTarget: 100, efficiencyRef: 100 } : undefined,
    log: [makeEvent('created', { source: 'blank', mode }, now)],
    treeVersion: TREE_VERSION,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * A project set up by the Method Advisor: the mode, the column headers and only the settings the
 * scientist declared ("I'm not sure" answers stay defaults, so the Why card labels them "default").
 * The step log records the answers and the recommendation.
 */
export function createAdvisorProject(setup: AdvisorSetup, answers: Answers): ExperimentProject {
  const base = createBlankProject(setup.mode);
  const now = base.createdAt;
  const wells = setup.groupOptions?.techReps ?? 1;
  return {
    ...base,
    title: setup.title ?? base.title,
    ...(setup.headers ? { columns: buildColumns(setup.headers, setup.headers.map(() => []), Math.max(8, 3 * wells)) } : {}),
    // Stored as declared; every reader merges DEFAULT_GROUP_OPTIONS underneath
    ...(setup.groupOptions && Object.keys(setup.groupOptions).length ? { groupOptions: setup.groupOptions as GroupOptions } : {}),
    log: [
      makeEvent(
        'created',
        { source: 'advisor', mode: setup.mode, recommended: setup.recommended, advisorVersion: ADVISOR_VERSION, treeVersion: TREE_VERSION, answers: relevantAnswers(answers) },
        now
      ),
    ],
  };
}

function readSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(PRESETS_SEEN_KEY) || '[]') as string[]);
  } catch {
    return new Set();
  }
}

function writeSeen(ids: Iterable<string>): void {
  try {
    localStorage.setItem(PRESETS_SEEN_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore
  }
}

/**
 * Add example presets the user has never seen (new in this version). A preset the user
 * deleted is not brought back, because its id stays in the "seen" list.
 */
export function mergeNewPresets(existing: ExperimentProject[]): ExperimentProject[] {
  const seen = readSeen();
  existing.forEach((p) => seen.add(p.id));
  const starters = createStarterPresets();
  const additions = starters.filter((s) => !seen.has(s.id));
  starters.forEach((s) => seen.add(s.id));
  writeSeen(seen);
  return additions.length ? [...existing, ...additions] : existing;
}

/** Synchronous start-up load from the localStorage mirror */
export function loadProjects(): ExperimentProject[] {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    const parsed = raw ? (JSON.parse(raw) as ExperimentProject[]) : null;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      const starters = createStarterPresets();
      writeSeen(starters.map((s) => s.id));
      return starters;
    }
    return mergeNewPresets(parsed.map((p) => ensureLog(p)));
  } catch {
    return createStarterPresets();
  }
}

/**
 * Native only: read the durable copy. Returns null on web or when no file exists yet.
 * Used once after start-up to recover projects if the WebView storage was cleared.
 */
export async function loadProjectsDurable(): Promise<ExperimentProject[] | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await Filesystem.readFile({ path: NATIVE_FILE, directory: Directory.Data, encoding: Encoding.UTF8 });
    const parsed = JSON.parse(typeof res.data === 'string' ? res.data : await (res.data as Blob).text()) as ExperimentProject[];
    return Array.isArray(parsed) && parsed.length ? parsed.map((p) => ensureLog(p)) : null;
  } catch {
    return null;
  }
}

export interface SaveOutcome {
  ok: boolean;
  /** Web only: images had to be left out of the browser copy to fit the quota */
  imagesOmitted: boolean;
  error?: string;
}

/** Write projects durably (native file + localStorage mirror). Never drops data without saying so. */
export async function saveProjects(projects: ExperimentProject[]): Promise<SaveOutcome> {
  const json = JSON.stringify(projects);
  let nativeOk = false;
  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.writeFile({ path: NATIVE_FILE, data: json, directory: Directory.Data, encoding: Encoding.UTF8, recursive: true });
      nativeOk = true;
    } catch (err) {
      nativeOk = false;
      console.warn('Durable save failed', err);
    }
  }
  try {
    localStorage.setItem(PROJECTS_KEY, json);
    return { ok: true, imagesOmitted: false };
  } catch {
    // Quota exceeded. On native the full copy is in the file, so the mirror may drop images.
    try {
      const slim = JSON.stringify(projects.map((p) => ({ ...p, sourceImageDataUrl: undefined })));
      localStorage.setItem(PROJECTS_KEY, slim);
      return nativeOk
        ? { ok: true, imagesOmitted: false }
        : { ok: true, imagesOmitted: true, error: 'Browser storage is full: scanned source images were not saved. Delete old scans or export them.' };
    } catch {
      return nativeOk
        ? { ok: true, imagesOmitted: false }
        : { ok: false, imagesOmitted: true, error: 'Browser storage is full: latest changes were NOT saved. Export your data now.' };
    }
  }
}

/** Settings fields that are secrets: kept in the secure store on native */
export const SECRET_FIELDS = ['geminiApiKey', 'proxyToken'] as const;
type SecretField = (typeof SECRET_FIELDS)[number];
export type OcrSecrets = Pick<OcrSettings, SecretField>;
const secretKey = (field: SecretField) => `aurastats_ocr_${field}`;

function readStoredSettings(): Partial<OcrSettings> {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? (JSON.parse(raw) as Partial<OcrSettings>) : {};
  } catch {
    return {};
  }
}

function writeStoredSettings(settings: Partial<OcrSettings>): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage error
  }
}

/**
 * Synchronous start-up load. On native the secret fields come back empty here:
 * call loadOcrSecrets() to fill them from the secure store.
 */
export function loadOcrSettings(backend: SecretBackend | null = defaultSecretBackend()): OcrSettings {
  const merged = { ...DEFAULT_OCR_SETTINGS, ...readStoredSettings() };
  if (backend) for (const f of SECRET_FIELDS) merged[f] = '';
  return merged;
}

/**
 * Native only: read the secrets from the secure store. A secret that an older version
 * left in localStorage is moved into the secure store and removed from localStorage.
 * Returns null on the web (the secrets are already in loadOcrSettings()).
 */
export async function loadOcrSecrets(
  backend: SecretBackend | null = defaultSecretBackend()
): Promise<OcrSecrets | null> {
  if (!backend) return null;
  const stored = readStoredSettings();
  const out: OcrSecrets = { geminiApiKey: '', proxyToken: '' };
  let moved = false;
  for (const f of SECRET_FIELDS) {
    const legacy = typeof stored[f] === 'string' ? (stored[f] as string) : '';
    if (legacy) {
      await backend.set({ key: secretKey(f), value: legacy });
      out[f] = legacy;
      moved = true;
    } else {
      out[f] = (await backend.get({ key: secretKey(f) })).value ?? '';
    }
  }
  if (moved) {
    const clean = { ...stored };
    for (const f of SECRET_FIELDS) delete clean[f];
    writeStoredSettings(clean);
  }
  return out;
}

/** Save settings. On native the secrets go to the secure store and never to localStorage. */
export async function saveOcrSettings(
  settings: OcrSettings,
  backend: SecretBackend | null = defaultSecretBackend()
): Promise<void> {
  if (!backend) {
    writeStoredSettings(settings);
    return;
  }
  const plain: Partial<OcrSettings> = { ...settings };
  for (const f of SECRET_FIELDS) delete plain[f];
  writeStoredSettings(plain);
  for (const f of SECRET_FIELDS) {
    const value = settings[f].trim();
    if (value) await backend.set({ key: secretKey(f), value });
    else await backend.remove({ key: secretKey(f) });
  }
}

export type ThemeName = 'dark' | 'light';

/** The light/dark choice. Dark when nothing is saved yet or storage cannot be read. */
export function loadTheme(): ThemeName {
  try {
    return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveTheme(theme: ThemeName): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage error: the theme then lasts for this session only
  }
}
