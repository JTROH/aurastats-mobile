import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Camera,
  Code2,
  FileSpreadsheet,
  FolderOpen,
  Gauge,
  LineChart,
  Settings,
  Table2,
  Target,
  TrendingUp,
} from 'lucide-react';
import { Charts } from './components/Charts';
import { CodeExportPanel } from './components/CodeExportPanel';
import { DataGrid } from './components/DataGrid';
import { PowerPlannerPanel } from './components/PowerPlannerPanel';
import { ProjectsModal } from './components/ProjectsModal';
import { ResultsPanel } from './components/ResultsPanel';
import { ScanModal } from './components/ScanModal';
import { SettingsModal } from './components/SettingsModal';
import { matrixToColumns, parseSpreadsheetFile } from './core/csv';
import { analyzeGroups } from './core/hypothesis';
import { analyzePower, DEFAULT_POWER_CONFIG } from './core/power';
import { fit4PL, fitLinear } from './core/regression';
import { analyzeSpc } from './core/spc';
import type {
  AnalysisMode,
  DataColumn,
  ExperimentProject,
  GroupTestChoice,
  PowerConfig,
  SpcConfig,
} from './core/types';
import type { OcrSettings } from './ocr/types';
import {
  createBlankProject,
  loadOcrSettings,
  loadProjects,
  saveOcrSettings,
  saveProjects,
} from './storage/projectStore';

type MobileTab = 'data' | 'results' | 'code' | 'projects';

export const App: React.FC = () => {
  const [projects, setProjects] = useState<ExperimentProject[]>(() => loadProjects());
  const [activeId, setActiveId] = useState<string>(() => loadProjects()[0]?.id ?? '');
  const [mobileTab, setMobileTab] = useState<MobileTab>('data');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [ocrSettings, setOcrSettings] = useState<OcrSettings>(() => loadOcrSettings());

  const [showScanModal, setShowScanModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showProjectsModal, setShowProjectsModal] = useState(false);
  const [interpolatedPoint, setInterpolatedPoint] = useState<{ x: number; y: number } | null>(
    null
  );
  const [toast, setToast] = useState<string | null>(null);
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

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    saveProjects(projects);
  }, [projects]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const updateActiveProject = (patch: Partial<ExperimentProject>) => {
    if (!activeProject) return;
    setProjects((prev) =>
      prev.map((p) =>
        p.id === activeProject.id ? { ...p, ...patch, updatedAt: Date.now() } : p
      )
    );
  };

  // Extract numeric arrays cleanly for live reactive analysis
  const groupReport = useMemo(() => {
    if (!activeProject || activeProject.mode !== 'group') return null;
    const names = activeProject.columns.map((c) => c.header);
    const groups = activeProject.columns.map((c) =>
      c.cells
        .filter((cell) => !cell.excluded && cell.value.trim() !== '' && Number.isFinite(Number(cell.value)))
        .map((cell) => Number(cell.value))
    );
    return analyzeGroups(groups, names, activeProject.testChoice);
  }, [activeProject]);

  const xyPairs = useMemo(() => {
    if (!activeProject || activeProject.mode === 'group') return { xs: [] as number[], ys: [] as number[] };
    const xCol = activeProject.columns[0];
    const yCols = activeProject.columns.slice(1);
    const xs: number[] = [];
    const ys: number[] = [];
    if (xCol) {
      xCol.cells.forEach((xc, r) => {
        const xv = Number(xc.value);
        if (xc.excluded || xc.value.trim() === '' || !Number.isFinite(xv)) return;
        yCols.forEach((yc) => {
          const ycCell = yc.cells[r];
          if (!ycCell || ycCell.excluded) return;
          const yv = Number(ycCell.value);
          if (ycCell.value.trim() !== '' && Number.isFinite(yv)) {
            xs.push(xv);
            ys.push(yv);
          }
        });
      });
    }
    return { xs, ys };
  }, [activeProject]);

  const curveResult = useMemo(() => {
    if (!activeProject || activeProject.mode !== 'curve') return null;
    return fit4PL(xyPairs.xs, xyPairs.ys);
  }, [activeProject, xyPairs]);

  const linearResult = useMemo(() => {
    if (!activeProject || activeProject.mode !== 'linear') return null;
    return fitLinear(xyPairs.xs, xyPairs.ys);
  }, [activeProject, xyPairs]);

  const spcResult = useMemo(() => {
    if (!activeProject || activeProject.mode !== 'spc') return null;
    const numRows =
      activeProject.columns.length > 0
        ? Math.max(...activeProject.columns.map((c) => c.cells.length))
        : 0;
    const subgroups: number[][] = [];
    const labels: string[] = [];
    for (let r = 0; r < numRows; r++) {
      const vals: number[] = [];
      activeProject.columns.forEach((col) => {
        const cell = col.cells[r];
        if (!cell || cell.excluded) return;
        const v = Number(cell.value);
        if (cell.value.trim() !== '' && Number.isFinite(v)) vals.push(v);
      });
      if (vals.length > 0) {
        subgroups.push(vals);
        labels.push(`${r + 1}`);
      }
    }
    return analyzeSpc(subgroups, labels, activeProject.spcConfig);
  }, [activeProject]);

  const activePowerConfig: PowerConfig = activeProject?.powerConfig ?? DEFAULT_POWER_CONFIG;

  const powerResult = useMemo(() => {
    if (!activeProject || activeProject.mode !== 'power') return null;
    return analyzePower(activePowerConfig);
  }, [activeProject, activePowerConfig]);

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
      updateActiveProject({
        title: file.name.replace(/\.[^.]+$/, ''),
        columns: cols,
      });
      setInterpolatedPoint(null);
      showToast(`Imported ${cols.length} columns from ${file.name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to parse file.');
    }
  };

  const handleApplyScan = (payload: {
    columns: DataColumn[];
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
      mode: payload.suggestedMode,
      testChoice: 'auto',
      columns: payload.columns,
      sourceImageDataUrl: payload.sourceImageDataUrl,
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

  const handleDeleteProject = (id: string) => {
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (id === activeId && next[0]) setActiveId(next[0].id);
      return next;
    });
  };

  const handleSaveOcrSettings = (next: OcrSettings) => {
    setOcrSettings(next);
    saveOcrSettings(next);
    showToast('Settings saved locally.');
  };

  if (!activeProject) return null;

  return (
    <div className="app-shell">
      {/* Hidden native file input for CSV / TSV / XLSX */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.tsv,.txt,.xlsx,.xls"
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
        <button
          className={`mode-pill ${activeProject.mode === 'group' ? 'active' : ''}`}
          onClick={() => {
            updateActiveProject({ mode: 'group' });
            setInterpolatedPoint(null);
          }}
        >
          <BarChart3 size={14} /> Group Compare (t / ANOVA)
        </button>
        <button
          className={`mode-pill ${activeProject.mode === 'curve' ? 'active' : ''}`}
          onClick={() => {
            updateActiveProject({ mode: 'curve' });
            setInterpolatedPoint(null);
          }}
        >
          <TrendingUp size={14} /> Dose-Response (4PL / IC50)
        </button>
        <button
          className={`mode-pill ${activeProject.mode === 'linear' ? 'active' : ''}`}
          onClick={() => {
            updateActiveProject({ mode: 'linear' });
            setInterpolatedPoint(null);
          }}
        >
          <LineChart size={14} /> Standard Curve (Linear)
        </button>
        <button
          className={`mode-pill ${activeProject.mode === 'spc' ? 'active' : ''}`}
          onClick={() => {
            updateActiveProject({ mode: 'spc' });
            setInterpolatedPoint(null);
          }}
        >
          <Gauge size={14} /> SPC &amp; Cpk
        </button>
        <button
          className={`mode-pill ${activeProject.mode === 'power' ? 'active' : ''}`}
          onClick={() => {
            updateActiveProject({
              mode: 'power',
              powerConfig: activeProject.powerConfig ?? { ...DEFAULT_POWER_CONFIG },
            });
            setInterpolatedPoint(null);
          }}
        >
          <Target size={14} /> Power / Sample Size
        </button>
      </nav>

      {/* Main Content: Single-tab on phones, adaptive split-view on tablets/desktops */}
      <main className="main-scroll">
        {toast && (
          <div
            className="guardrail-item pass"
            style={{ position: 'sticky', top: 0, zIndex: 15, marginBottom: 12 }}
          >
            <div className="guardrail-title">{toast}</div>
          </div>
        )}

        <div className="desktop-split">
          {/* Left Pane (Phone 'data' tab OR always visible on Tablet/Desktop) */}
          <section className={mobileTab === 'data' ? '' : 'desktop-only-col'}>
            <style>{`
              @media (max-width: 959px) {
                .desktop-only-col { display: none; }
              }
            `}</style>
            {activeProject.mode === 'power' ? (
              <PowerPlannerPanel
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

                <DataGrid
                  mode={activeProject.mode}
                  columns={activeProject.columns}
                  onChange={(cols) => updateActiveProject({ columns: cols })}
                />
              </div>
            )}

            {/* Code panel shown below Data on wide screens, or in its own tab on phones */}
            <div className="desktop-only-code">
              <style>{`
                @media (max-width: 959px) {
                  .desktop-only-code { display: none; }
                }
              `}</style>
              <CodeExportPanel
                projectTitle={activeProject.title}
                mode={activeProject.mode}
                columns={activeProject.columns}
                testChoice={activeProject.testChoice}
                groupReport={groupReport}
                spcConfig={activeProject.spcConfig}
                powerConfig={activePowerConfig}
              />
            </div>
          </section>

          {/* Right Pane: Results & Plots (Phone 'results' tab OR always visible on Tablet/Desktop) */}
          <section className={mobileTab === 'results' ? '' : 'desktop-only-col'}>
            <Charts
              mode={activeProject.mode}
              theme={theme}
              projectTitle={activeProject.title}
              columns={activeProject.columns}
              groupReport={groupReport}
              curveResult={curveResult}
              linearResult={linearResult}
              spcResult={spcResult}
              powerResult={powerResult}
              powerConfig={activePowerConfig}
              interpolatedPoint={interpolatedPoint}
            />

            <ResultsPanel
              mode={activeProject.mode}
              testChoice={activeProject.testChoice}
              onChangeTestChoice={(choice: GroupTestChoice) =>
                updateActiveProject({ testChoice: choice })
              }
              groupReport={groupReport}
              curveResult={curveResult}
              linearResult={linearResult}
              spcResult={spcResult}
              powerResult={powerResult}
              onInterpolatedPoint={setInterpolatedPoint}
            />
          </section>

          {/* Mobile-only Code/Export Tab */}
          {mobileTab === 'code' && (
            <section className="mobile-only">
              <CodeExportPanel
                projectTitle={activeProject.title}
                mode={activeProject.mode}
                columns={activeProject.columns}
                testChoice={activeProject.testChoice}
                groupReport={groupReport}
                spcConfig={activeProject.spcConfig}
                powerConfig={activePowerConfig}
              />
            </section>
          )}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="bottom-nav mobile-only" aria-label="Primary navigation">
        <button
          className={`bottom-tab ${mobileTab === 'data' ? 'active' : ''}`}
          onClick={() => setMobileTab('data')}
        >
          <Table2 size={19} />
          <span>Data &amp; Scan</span>
        </button>
        <button
          className={`bottom-tab ${mobileTab === 'results' ? 'active' : ''}`}
          onClick={() => setMobileTab('results')}
        >
          <BarChart3 size={19} />
          <span>Results &amp; Plot</span>
        </button>
        <button
          className={`bottom-tab ${mobileTab === 'code' ? 'active' : ''}`}
          onClick={() => setMobileTab('code')}
        >
          <Code2 size={19} />
          <span>Code &amp; CSV</span>
        </button>
        <button
          className="bottom-tab"
          onClick={() => setShowProjectsModal(true)}
        >
          <FolderOpen size={19} />
          <span>Projects</span>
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

      {showProjectsModal && (
        <ProjectsModal
          projects={projects}
          activeId={activeProject.id}
          onSelect={(id) => {
            setActiveId(id);
            setInterpolatedPoint(null);
          }}
          onCreateNew={handleCreateProject}
          onDelete={handleDeleteProject}
          onClose={() => setShowProjectsModal(false)}
        />
      )}
    </div>
  );
};

export default App;
