import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Camera,
  Code2,
  Compass,
  Dna,
  Ellipsis,
  FileSpreadsheet,
  FlaskConical,
  FolderOpen,
  Gauge,
  Grid3x3,
  LineChart,
  Settings,
  Table2,
  Target,
  TrendingUp,
} from 'lucide-react';
import { Charts } from './components/Charts';
import { AdvisorFlow } from './components/AdvisorFlow';
import { CodeExportPanel } from './components/CodeExportPanel';
import { DataModeGate } from './components/DataModeGate';
import { DataGrid } from './components/DataGrid';
import { PowerPlannerPanel } from './components/PowerPlannerPanel';
import { MoreTools } from './components/MoreTools';
import { PlanLockCard } from './components/PlanLockCard';
import { planEventDetail, type LockedPlan } from './core/planLock';
import { ProjectsModal } from './components/ProjectsModal';
import { UndoBar } from './components/UndoBar';
import { ReceiptPanel } from './components/ReceiptPanel';
import { MethodsCard, ResultsPanel } from './components/ResultsPanel';
import { ScanModal } from './components/ScanModal';
import { SettingsModal } from './components/SettingsModal';
import { StepLogCard } from './components/StepLogCard';
import { matrixToColumns, parseSpreadsheetFile } from './core/csv';
import { dataMadeFor, modePatch } from './core/dataMode';
import { stripModes } from './core/modeMenu';
import { runAnalysis } from './core/pipeline';
import { DEFAULT_POWER_CONFIG } from './core/power';
import { applyPatchWithLog, hasFirstLook, makeEvent, markFirstLook, sha256Hex } from './core/stepLog';
import { canStartFirstLook, firstLookDelay, firstLookDetail, hasValidResult } from './core/stepLogView';
import type { AdvisorSetup, Answers } from './core/decision';
import type { AnalysisMode, DataColumn, ExperimentProject, PowerConfig, SpcConfig } from './core/types';
import type { OcrSettings } from './ocr/types';
import {
  createAdvisorProject,
  createBlankProject,
  loadOcrSecrets,
  loadOcrSettings,
  loadProjects,
  loadProjectsDurable,
  loadTheme,
  mergeNewPresets,
  saveOcrSettings,
  saveProjects,
  saveTheme,
  type ThemeName,
} from './storage/projectStore';

/** How long a deleted project can be brought back */
const UNDO_DELETE_MS = 10_000;

type MobileTab = 'data' | 'results' | 'code' | 'more';

/** Name and icon of every mode; core/modeMenu.ts says which are in the top row and which are under "More" */
const MODES: { mode: AnalysisMode; label: string; Icon: React.ComponentType<{ size?: number }> }[] = [
  { mode: 'group', label: 'Compare Groups', Icon: BarChart3 },
  { mode: 'twoway', label: 'Two-Factor (2-way ANOVA)', Icon: Grid3x3 },
  { mode: 'curve', label: 'Dose-Response (4PL/5PL)', Icon: TrendingUp },
  { mode: 'linear', label: 'Standard Curve', Icon: LineChart },
  { mode: 'ddct', label: 'qPCR ΔΔCt', Icon: Dna },
  { mode: 'doe', label: 'Factorial Screen (DoE)', Icon: FlaskConical },
  { mode: 'power', label: 'Sample Size', Icon: Target },
  { mode: 'spc', label: 'SPC & Cpk', Icon: Gauge },
];

/** Tablet / desktop layout (the same width as in styles.css) */
const isWide = () => typeof window !== 'undefined' && window.matchMedia?.('(min-width: 960px)').matches === true;

export const App: React.FC = () => {
  const initialProjects = useRef<ExperimentProject[] | null>(null);
  if (initialProjects.current === null) initialProjects.current = loadProjects();
  const [projects, setProjects] = useState<ExperimentProject[]>(initialProjects.current);
  const [activeId, setActiveId] = useState<string>(initialProjects.current[0]?.id ?? '');
  const [mobileTab, setMobileTab] = useState<MobileTab>('data');
  // Wide screens: the "More" section at the bottom is open
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const [theme, setTheme] = useState<ThemeName>(() => loadTheme());
  const [ocrSettings, setOcrSettings] = useState<OcrSettings>(() => loadOcrSettings());

  const [showScanModal, setShowScanModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [showAdvisor, setShowAdvisor] = useState(false);
  const [interpolatedPoint, setInterpolatedPoint] = useState<{ x: number; y: number } | null>(
    null
  );
  const [toast, setToast] = useState<string | null>(null);
  // The last deleted project can be brought back for a few seconds
  const [lastDeleted, setLastDeleted] = useState<{ project: ExperimentProject; index: number; wasActive: boolean } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (undoTimer.current) clearTimeout(undoTimer.current);
  }, []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const modeStripRef = useRef<HTMLElement | null>(null);

  const activeProject =
    projects.find((p) => p.id === activeId) || projects[0];

  useEffect(() => {
    const activeBtn = modeStripRef.current?.querySelector('.mode-pill.active');
    if (activeBtn && 'scrollIntoView' in activeBtn) {
      activeBtn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    }
  }, [activeProject?.mode, activeProject?.id]);

  // Native: the scanner key and proxy token live in the Keychain / Keystore, so they load after start-up
  useEffect(() => {
    let cancelled = false;
    loadOcrSecrets()
      .then((secrets) => {
        if (cancelled || !secrets) return;
        setOcrSettings((prev) => ({
          ...prev,
          geminiApiKey: prev.geminiApiKey || secrets.geminiApiKey,
          proxyToken: prev.proxyToken || secrets.proxyToken,
        }));
      })
      .catch(() => showToast('Could not read the scanner key from secure storage.'));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    saveTheme(theme);
  }, [theme]);

  // Native: recover from the durable file if it is newer than the WebView mirror
  useEffect(() => {
    let cancelled = false;
    loadProjectsDurable().then((durable) => {
      if (cancelled || !durable) return;
      const newest = (list: ExperimentProject[]) => Math.max(0, ...list.map((p) => p.updatedAt || 0));
      if (newest(durable) > newest(initialProjects.current ?? [])) {
        const merged = mergeNewPresets(durable);
        setProjects(merged);
        setActiveId(merged[0]?.id ?? '');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced save; storage problems are reported, never silent
  useEffect(() => {
    const t = setTimeout(() => {
      saveProjects(projects).then((res) => {
        if (res.error) showToast(res.error);
      });
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  /** Every edit goes through here so the step log records it (core/stepLog.ts) */
  const updateActiveProject = (patch: Partial<ExperimentProject>, logOpts?: Parameters<typeof applyPatchWithLog>[3]) => {
    if (!activeProject) return;
    const at = Date.now();
    setProjects((prev) =>
      prev.map((p) => (p.id === activeProject.id ? applyPatchWithLog(p, patch, at, logOpts) : p))
    );
  };

  // Every mode goes through one parser + analysis pipeline (see core/pipeline.ts)
  const bundle = useMemo(() => runAnalysis(activeProject), [activeProject]);

  // Set when the data was made for another mode: the choice card replaces the table and the results
  const madeFor = activeProject ? dataMadeFor(activeProject) : null;

  // First look: a valid result stays on screen with no change to the project for a dwell time
  // (longer on wide screens). The timer does not run while the user types in the data grid,
  // while a modal covers the screen, or while the app is in the background; any edit restarts it.
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const [resultsVisible, setResultsVisible] = useState(false);
  const [gridFocused, setGridFocused] = useState(false);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [pageHidden, setPageHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
  useEffect(() => {
    const el = resultsRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => setResultsVisible(entry.isIntersecting), { threshold: 0.1 });
    io.observe(el);
    return () => io.disconnect();
    // The choice card removes the results from the page, so watch them again when they come back
  }, [madeFor]);
  useEffect(() => {
    const onVis = () => setPageHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  const resultValid = !!activeProject && hasValidResult(activeProject.mode, bundle);
  // The plan lock form counts as a modal: filling it in is not looking at the results
  const [planFormOpen, setPlanFormOpen] = useState(false);
  // … but only while it is on screen: a form left open under "More" must not stop the timer
  const planFormShown = planFormOpen && (isWide() ? moreOpen : mobileTab === 'more');
  const modalOpen = showScanModal || showProjectsModal || showSettingsModal || showAdvisor || planFormShown;
  useEffect(() => {
    if (!activeProject) return;
    const ok = canStartFirstLook({
      resultValid,
      resultsVisible,
      // Only while the grid is still on screen and really holds focus (a phone tab switch can hide
      // a focused cell without a blur event)
      gridFocused:
        gridFocused &&
        !!gridRef.current &&
        gridRef.current.offsetParent !== null &&
        gridRef.current.contains(document.activeElement),
      modalOpen,
      pageHidden,
      alreadyLooked: hasFirstLook(activeProject),
    });
    if (!ok) return;
    const id = activeProject.id;
    const detail = firstLookDetail(activeProject.mode, bundle);
    const t = setTimeout(() => {
      setProjects((prev) => prev.map((p) => (p.id === id ? markFirstLook(p, Date.now(), detail) : p)));
    }, firstLookDelay(isWide()));
    return () => clearTimeout(t);
  }, [activeProject, bundle, resultValid, resultsVisible, gridFocused, modalOpen, pageHidden]);

  /** Lock the analysis plan once; the lock is recorded in the step log */
  const lockPlan = (plan: LockedPlan) => {
    if (!activeProject || activeProject.plan) return;
    updateActiveProject({ plan }, { extra: [{ kind: 'plan_locked', detail: planEventDetail(plan) }] });
  };

  /** Record an export (e.g. an analysis receipt) in the step log without changing the project */
  const logExport = (detail: Record<string, unknown>) => updateActiveProject({}, { extra: [{ kind: 'exported', detail }] });

  // Group-comparison experiments offered as pilot data in the sample-size planner
  const pilots = useMemo(
    () =>
      activeProject?.mode !== 'power'
        ? []
        : projects
            .filter((p) => p.mode === 'group')
            .map((p) => {
              const g = runAnalysis(p).group;
              return {
                id: p.id,
                title: p.title,
                groups: (g?.descriptives ?? []).map((d, i) => ({ name: g!.groupNames[i], mean: d.mean, sd: d.sd, n: d.n })).filter((x) => x.n >= 2),
              };
            })
            .filter((p) => p.groups.length >= 2),
    [projects, activeProject?.mode]
  );

  const activePowerConfig: PowerConfig = activeProject?.powerConfig ?? DEFAULT_POWER_CONFIG;

  const updateSpcSpec = (field: keyof SpcConfig, raw: string) => {
    const trimmed = raw.trim();
    const num = trimmed === '' ? undefined : Number(trimmed);
    updateActiveProject({
      spcConfig: {
        ...(activeProject?.spcConfig ?? {}),
        [field]: num !== undefined && Number.isFinite(num) ? num : undefined,
      },
    });
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const matrix = await parseSpreadsheetFile(file);
      if (matrix.length === 0) {
        showToast('No data rows found in file.');
        return;
      }
      const cols = matrixToColumns(matrix);
      const hash = await sha256Hex(await file.arrayBuffer());
      updateActiveProject(
        {
          title: file.name.replace(/\.[^.]+$/, ''),
          columns: cols,
          dataMode: undefined,
        },
        {
          // One event for the whole import, with a fingerprint of the source file
          replaceDiff: true,
          extra: [{ kind: 'data_imported', detail: { file: file.name, bytes: file.size, sha256: hash, columns: cols.length, rows: matrix.length } }],
        }
      );
      setInterpolatedPoint(null);
      showToast(`Imported ${cols.length} columns from ${file.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to parse file.');
    }
  };

  const handleApplyScan = (payload: {
    columns: DataColumn[];
    mode: AnalysisMode;
    suggestedMode: AnalysisMode;
    sourceImageDataUrl: string;
  }) => {
    const now = Date.now();
    const stamp = new Date(now).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const newProject: ExperimentProject = {
      id: `scan_${now.toString(36)}`,
      title: `Scanned Lab Table (${stamp})`,
      mode: payload.mode,
      testChoice: 'auto',
      columns: payload.columns,
      sourceImageDataUrl: payload.sourceImageDataUrl,
      log: [makeEvent('created', { source: 'scan', mode: payload.mode, suggestedMode: payload.suggestedMode, columns: payload.columns.length }, now)],
      createdAt: now,
      updatedAt: now,
    };
    setProjects((prev) => [newProject, ...prev]);
    setActiveId(newProject.id);
    setShowScanModal(false);
    setInterpolatedPoint(null);
    showToast(`Created "${newProject.title}" from scanned image!`);
  };

  const handleCreateProject = (mode: AnalysisMode) => {
    const proj = createBlankProject(mode);
    setProjects((prev) => [proj, ...prev]);
    setActiveId(proj.id);
    setShowProjectsModal(false);
    setMobileTab('data');
    setInterpolatedPoint(null);
  };

  /** The Method Advisor made a setup: create the project with it and open it */
  const handleAdvisorCreate = (setup: AdvisorSetup, answers: Answers) => {
    const proj = createAdvisorProject(setup, answers);
    setProjects((prev) => [proj, ...prev]);
    setActiveId(proj.id);
    setShowAdvisor(false);
    setMobileTab('data');
    setInterpolatedPoint(null);
    showToast(`Created "${proj.title}". Enter your data in the table.`);
  };

  const pickMode = (mode: AnalysisMode) => {
    if (mode === activeProject.mode) return;
    const patch = modePatch(activeProject, mode);
    updateActiveProject(
      mode === 'power' ? { ...patch, powerConfig: activeProject.powerConfig ?? { ...DEFAULT_POWER_CONFIG } } : patch
    );
    setInterpolatedPoint(null);
  };

  /** The scientist says that the data fits the mode on screen; the step log records it */
  const keepDataHere = () => {
    if (!madeFor) return;
    const { mode } = activeProject;
    updateActiveProject({ dataMode: mode }, { extra: [{ kind: 'setting_changed', detail: { path: 'dataMode', from: madeFor, to: mode } }] });
  };

  /** A new empty table for the mode on screen; this project goes back to the mode of its data */
  const startEmptyTable = () => {
    if (!madeFor) return;
    const { mode } = activeProject;
    pickMode(madeFor);
    handleCreateProject(mode);
  };

  /** "More": its own tab on phones, a section at the bottom on wide screens */
  const openMore = () => {
    setMobileTab('more');
    setMoreOpen(true);
    setTimeout(() => moreRef.current?.scrollIntoView({ block: 'start' }), 0);
  };

  const openAdvisor = () => {
    setShowProjectsModal(false);
    setShowAdvisor(true);
  };

  const handleDeleteProject = (id: string) => {
    const index = projects.findIndex((p) => p.id === id);
    if (index < 0) return;
    const project = projects[index];
    const remaining = projects.filter((p) => p.id !== id);
    const wasActive = id === activeProject?.id;
    setProjects(remaining);
    if (wasActive && remaining[0]) setActiveId(remaining[0].id);
    setLastDeleted({ project, index, wasActive });
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setLastDeleted(null), UNDO_DELETE_MS);
  };

  const handleUndoDelete = () => {
    if (!lastDeleted) return;
    const { project, index, wasActive } = lastDeleted;
    setProjects((prev) =>
      prev.some((p) => p.id === project.id) ? prev : [...prev.slice(0, index), project, ...prev.slice(index)]
    );
    if (wasActive) setActiveId(project.id);
    setLastDeleted(null);
    if (undoTimer.current) clearTimeout(undoTimer.current);
  };

  const handleSaveOcrSettings = (next: OcrSettings) => {
    setOcrSettings(next);
    saveOcrSettings(next)
      .then(() => showToast('Settings saved locally.'))
      .catch(() => showToast('Settings saved, but the scanner key could not be stored securely.'));
  };

  if (!activeProject) return null;

  return (
    <div className="app-shell">
      {/* Hidden native file input for CSV / TSV / XLSX */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.txt,.xlsx"
        style={{ display: 'none' }}
        onChange={handleFileImport}
      />

      {/* Top App Bar */}
      <header className="top-bar">
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true">
            Α
          </div>
          <input
            id="project-title"
            name="projectTitle"
            className="project-title-input"
            value={activeProject.title}
            aria-label="Experiment title"
            onChange={(e) => updateActiveProject({ title: e.target.value })}
          />
        </div>

        <div className="top-actions">
          <button
            className="btn btn-sm btn-scan"
            onClick={() => setShowScanModal(true)}
            title="Scan lab table image to CSV"
          >
            <Camera size={15} /> Scan Table
          </button>
          <button
            className="btn btn-icon"
            onClick={() => setShowProjectsModal(true)}
            title="Saved Local Projects"
            aria-label="Saved Local Projects"
          >
            <FolderOpen size={16} />
          </button>
          <button
            className="btn btn-icon"
            onClick={() => setShowSettingsModal(true)}
            title="Settings & Privacy"
            aria-label="Settings & Privacy"
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      {/* Analysis Mode Selector */}
      <nav ref={modeStripRef} className="mode-strip" aria-label="Analysis mode">
        <button className="mode-pill advisor-pill" onClick={openAdvisor} title="Not sure? Plan it: answer a few questions and get a recommended analysis">
          <Compass size={14} /> Not sure? Plan it
        </button>
        {MODES.filter(({ mode }) => stripModes(activeProject.mode).includes(mode)).map(({ mode, label, Icon }) => (
          <button
            key={mode}
            className={`mode-pill ${activeProject.mode === mode ? 'active' : ''}`}
            onClick={() => {
              pickMode(mode);
              if (mobileTab === 'more') setMobileTab('data');
            }}
          >
            <Icon size={14} /> {label}
          </button>
        ))}
        <button className="mode-pill" onClick={openMore} title="Factorial Screen, SPC & Cpk, plan lock, step log, receipt">
          <Ellipsis size={14} /> More
        </button>
      </nav>

      {/* Main Content: Single-tab on phones, adaptive split-view on tablets/desktops */}
      <main ref={mainRef} className="main-scroll">
        {lastDeleted && !showProjectsModal && (
          <UndoBar
            title={lastDeleted.project.title}
            onUndo={handleUndoDelete}
            style={{ position: 'sticky', top: 0, zIndex: 16, marginBottom: 12 }}
          />
        )}
        {toast && (
          <div
            className="guardrail-item pass"
            style={{ position: 'sticky', top: 0, zIndex: 15, marginBottom: 12 }}
          >
            <div className="guardrail-title">{toast}</div>
          </div>
        )}

        <div className="desktop-split">
          {madeFor && (
            <div className={`data-mode-gate-slot ${mobileTab === 'more' ? 'desktop-only-col' : ''}`}>
              <DataModeGate
                mode={activeProject.mode}
                madeFor={madeFor}
                onBack={() => pickMode(madeFor)}
                onUseHere={keepDataHere}
                onNewTable={startEmptyTable}
              />
            </div>
          )}

          {!madeFor && (
          <>
          {/* Left Pane (Phone 'data' tab OR always visible on Tablet/Desktop) */}
          <section className={mobileTab === 'data' ? '' : 'desktop-only-col'}>
            {/* A locked plan stays in sight; locking one is under "More" */}
            {activeProject.plan && <PlanLockCard project={activeProject} bundle={bundle} projects={projects} onLock={lockPlan} />}
            {activeProject.mode === 'power' ? (
              <PowerPlannerPanel
                pilots={pilots}
                config={activePowerConfig}
                onChange={(nextCfg) => updateActiveProject({ powerConfig: nextCfg })}
              />
            ) : (
              <div className="card">
                <div className="card-header">
                  <div className="card-title">
                    <Table2 size={16} color="var(--accent)" />
                    {activeProject.mode === 'spc'
                      ? 'SPC Subgroups & Spec Limits'
                      : 'Data Table (Scan · Import · Manual)'}
                  </div>
                </div>

                <div className="capture-bar">
                  <button
                    className="btn btn-sm btn-scan"
                    onClick={() => setShowScanModal(true)}
                  >
                    <Camera size={14} /> Photo → CSV
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => fileInputRef.current?.click()}
                    title="Import CSV, TSV, or Excel (.xlsx)"
                  >
                    <FileSpreadsheet size={14} /> CSV / Excel
                  </button>
                  <button
                    className="btn btn-sm"
                    onClick={() => setShowProjectsModal(true)}
                  >
                    <FolderOpen size={14} /> Presets
                  </button>
                </div>

                {activeProject.mode === 'spc' && (
                  <div
                    className="metrics-grid"
                    style={{
                      marginBottom: 12,
                      padding: 10,
                      borderRadius: 'var(--radius-md)',
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    <label>
                      <div className="metric-label">Lower Spec (LSL)</div>
                      <input
                        id="spc-lsl"
                        name="spcLsl"
                        className="text-input"
                        style={{ width: '100%', marginTop: 4 }}
                        inputMode="decimal"
                        placeholder="e.g. 9.95"
                        value={activeProject.spcConfig?.lsl ?? ''}
                        onChange={(e) => updateSpcSpec('lsl', e.target.value)}
                      />
                    </label>
                    <label>
                      <div className="metric-label">Target (Optional)</div>
                      <input
                        id="spc-target"
                        name="spcTarget"
                        className="text-input"
                        style={{ width: '100%', marginTop: 4 }}
                        inputMode="decimal"
                        placeholder="e.g. 10.00"
                        value={activeProject.spcConfig?.target ?? ''}
                        onChange={(e) => updateSpcSpec('target', e.target.value)}
                      />
                    </label>
                    <label>
                      <div className="metric-label">Upper Spec (USL)</div>
                      <input
                        id="spc-usl"
                        name="spcUsl"
                        className="text-input"
                        style={{ width: '100%', marginTop: 4 }}
                        inputMode="decimal"
                        placeholder="e.g. 10.05"
                        value={activeProject.spcConfig?.usl ?? ''}
                        onChange={(e) => updateSpcSpec('usl', e.target.value)}
                      />
                    </label>
                  </div>
                )}

                <div className="divider-row" style={{ marginBottom: 8, justifyContent: 'flex-end' }}>
                  <label className="helper-text" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    Decimal separator
                    <select
                      className="select-input"
                      style={{ fontSize: 12, padding: '3px 6px' }}
                      value={activeProject.numberFormat ?? 'auto'}
                      onChange={(e) => updateActiveProject({ numberFormat: e.target.value as ExperimentProject['numberFormat'] })}
                      aria-label="Decimal separator"
                    >
                      <option value="auto">Auto (flag 1,450)</option>
                      <option value="dot">1,234.5 (dot)</option>
                      <option value="comma">1.234,5 (comma)</option>
                    </select>
                  </label>
                </div>

                {/* Focus inside the grid means data entry: the first-look timer waits */}
                <div
                  ref={gridRef}
                  onFocus={() => setGridFocused(true)}
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGridFocused(false);
                  }}
                >
                  <DataGrid
                    numberFormat={activeProject.numberFormat ?? 'auto'}
                    mode={activeProject.mode}
                    columns={activeProject.columns}
                    onChange={(cols) => updateActiveProject({ columns: cols })}
                  />
                </div>
              </div>
            )}

            {/* Code panel shown below Data on wide screens, or in its own tab on phones */}
            <div className="desktop-only-code">
              <style>{`
                @media (max-width: 959px) {
                  .desktop-only-code { display: none; }
                }
              `}</style>
              <CodeExportPanel project={activeProject} bundle={bundle} />
            </div>
          </section>

          {/* Right Pane: Results & Plots (Phone 'results' tab OR always visible on Tablet/Desktop) */}
          <section className={mobileTab === 'results' ? '' : 'desktop-only-col'}>
            <Charts
              mode={activeProject.mode}
              theme={theme}
              projectTitle={activeProject.title}
              xLabel={activeProject.columns[0]?.header}
              bundle={bundle}
              powerConfig={activePowerConfig}
              interpolatedPoint={interpolatedPoint}
            />

            <div ref={resultsRef}>
              <ResultsPanel
                project={activeProject}
                bundle={bundle}
                onUpdate={updateActiveProject}
                onInterpolatedPoint={setInterpolatedPoint}
              />
            </div>

            {/* The sample-size planner has its own protocol text card; the same text goes into the receipt */}
            {activeProject.mode !== 'power' && <MethodsCard project={activeProject} bundle={bundle} />}
          </section>

          {/* Mobile-only Code/Export Tab */}
          {mobileTab === 'code' && (
            <section className="mobile-only">
              <CodeExportPanel project={activeProject} bundle={bundle} />
            </section>
          )}

          </>
          )}

          {/* Less-used parts: the "More" tab on phones, a folded section at the bottom on wide screens */}
          <section ref={moreRef} className={`more-section ${mobileTab === 'more' ? '' : 'desktop-only-col'}`} aria-label="More">
            <MoreTools
              open={moreOpen}
              onToggle={() => setMoreOpen((v) => !v)}
              activeMode={activeProject.mode}
              onPickMode={(m) => {
                pickMode(m);
                setMobileTab('data');
                mainRef.current?.scrollTo({ top: 0 });
              }}
              planLocked={!!activeProject.plan}
            >
              {!activeProject.plan && !madeFor && (
                <PlanLockCard project={activeProject} bundle={bundle} projects={projects} onLock={lockPlan} onFormOpenChange={setPlanFormOpen} />
              )}
              <StepLogCard project={activeProject} />
              {!madeFor && <ReceiptPanel project={activeProject} onExported={logExport} />}
            </MoreTools>
          </section>
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="bottom-nav mobile-only" aria-label="Primary navigation">
        <button
          className={`bottom-tab ${mobileTab === 'data' ? 'active' : ''}`}
          onClick={() => setMobileTab('data')}
        >
          <Table2 size={19} />
          <span>Data</span>
        </button>
        <button
          className={`bottom-tab ${mobileTab === 'results' ? 'active' : ''}`}
          onClick={() => setMobileTab('results')}
        >
          <BarChart3 size={19} />
          <span>Results</span>
        </button>
        <button
          className={`bottom-tab ${mobileTab === 'code' ? 'active' : ''}`}
          onClick={() => setMobileTab('code')}
        >
          <Code2 size={19} />
          <span>Code</span>
        </button>
        <button
          className="bottom-tab"
          onClick={() => setShowProjectsModal(true)}
        >
          <FolderOpen size={19} />
          <span>Projects</span>
        </button>
        <button
          className={`bottom-tab ${mobileTab === 'more' ? 'active' : ''}`}
          onClick={() => setMobileTab('more')}
        >
          <Ellipsis size={19} />
          <span>More</span>
        </button>
      </nav>

      {/* Modals */}
      {showScanModal && (
        <ScanModal
          ocrSettings={ocrSettings}
          onOpenSettings={() => setShowSettingsModal(true)}
          onClose={() => setShowScanModal(false)}
          onApplyTable={handleApplyScan}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          ocrSettings={ocrSettings}
          onSaveSettings={handleSaveOcrSettings}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      {showAdvisor && <AdvisorFlow onClose={() => setShowAdvisor(false)} onCreate={handleAdvisorCreate} />}

      {showProjectsModal && (
        <ProjectsModal
          projects={projects}
          activeId={activeProject.id}
          onSelect={(id) => {
            setActiveId(id);
            setInterpolatedPoint(null);
          }}
          onCreateNew={handleCreateProject}
          onPlan={openAdvisor}
          onDelete={handleDeleteProject}
          lastDeletedTitle={lastDeleted?.project.title ?? null}
          onUndoDelete={handleUndoDelete}
          onClose={() => setShowProjectsModal(false)}
        />
      )}
    </div>
  );
};

export default App;
