import React, { useState } from 'react';
import { Calculator, Sliders } from 'lucide-react';
import { chiSquareSF, solveMonotone } from '../core/distributions';
import type { PowerConfig, PowerDesign } from '../core/types';

/** Group summaries from a saved experiment, used as pilot data */
export interface PilotSource {
  id: string;
  title: string;
  groups: { name: string; mean: number; sd: number; n: number }[];
}

interface PowerPlannerPanelProps {
  config: PowerConfig;
  onChange: (next: PowerConfig) => void;
  pilots?: PilotSource[];
}

/**
 * Upper one-sided confidence limit of an SD (chi-square). A pilot SD from a handful of
 * replicates is usually an underestimate; planning with its 80% upper bound protects power.
 */
export function sdUpperLimit(sd: number, df: number, level = 0.8): number {
  // P(chi2_df < q) = 1 - level  ->  SD_upper = sd * sqrt(df / q)
  const q = solveMonotone((x) => 1 - chiSquareSF(x, df) - (1 - level), 1e-8, df * 20 + 50);
  return sd * Math.sqrt(df / q);
}

export const PowerPlannerPanel: React.FC<PowerPlannerPanelProps> = ({
  config,
  onChange,
  pilots = [],
}) => {
  const [pilotNote, setPilotNote] = useState('');
  const [pilotDf, setPilotDf] = useState(0);
  const [inflate, setInflate] = useState(true);
  const [showDHelper, setShowDHelper] = useState(false);
  const [mean1, setMean1] = useState('10');
  const [mean2, setMean2] = useState('12');
  const [pooledSd, setPooledSd] = useState('2.5');

  const patch = (partial: Partial<PowerConfig>) =>
    onChange({ ...config, ...partial });

  const loadPilot = (id: string) => {
    const src = pilots.find((p) => p.id === id);
    if (!src || src.groups.length < 2) return;
    const [a, b] = src.groups;
    const df = src.groups.reduce((s, g) => s + g.n - 1, 0);
    const pooled = Math.sqrt(src.groups.reduce((s, g) => s + (g.n - 1) * g.sd * g.sd, 0) / df);
    setMean1(String(Number(a.mean.toPrecision(4))));
    setMean2(String(Number(b.mean.toPrecision(4))));
    setPooledSd(String(Number(pooled.toPrecision(4))));
    setPilotDf(df);
    setPilotNote(
      `From "${src.title}": ${a.name} vs ${b.name}, pooled SD ${pooled.toPrecision(3)} on ${df} df. Replace Mean 2 with the smallest difference that would matter scientifically, not the pilot's observed difference.`
    );
  };

  const applyMeansToD = () => {
    const m1 = Number(mean1);
    const m2 = Number(mean2);
    const sdRaw = Number(pooledSd);
    const sd = inflate && pilotDf >= 2 && sdRaw > 0 ? sdUpperLimit(sdRaw, pilotDf) : sdRaw;
    if (Number.isFinite(m1) && Number.isFinite(m2) && Number.isFinite(sd) && sd > 0) {
      const d = Math.max(0.05, Math.min(10, Math.abs(m2 - m1) / sd));
      patch({ effectSize: Number(d.toFixed(2)) });
      setShowDHelper(false);
    }
  };

  const effectPresets =
    config.design === 'one_way_anova'
      ? [
          { label: 'Small (0.10)', val: 0.1 },
          { label: 'Medium (0.25)', val: 0.25 },
          { label: 'Large (0.40)', val: 0.4 },
        ]
      : config.design === 'correlation'
        ? [
            { label: 'Small (0.10)', val: 0.1 },
            { label: 'Medium (0.30)', val: 0.3 },
            { label: 'Large (0.50)', val: 0.5 },
          ]
        : [
            { label: 'Small (0.20)', val: 0.2 },
            { label: 'Medium (0.50)', val: 0.5 },
            { label: 'Large (0.80)', val: 0.8 },
          ];

  const effectLabel =
    config.design === 'two_sample_t'
      ? "Effect Size (Cohen's d)"
      : config.design === 'paired_t'
        ? "Paired Effect Size (Cohen's dz)"
        : config.design === 'one_way_anova'
          ? "Effect Size (Cohen's f)"
          : 'Expected Correlation (|r|)';

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Sliders size={16} color="var(--accent)" />
          Study Design &amp; Power Parameters
        </div>
      </div>

      {/* Study Design Selector */}
      <div style={{ display: 'grid', gap: 12 }}>
        <label>
          <div className="metric-label" style={{ marginBottom: 4 }}>
            Statistical Test / Study Design
          </div>
          <select
            id="power-design-select"
            name="powerDesign"
            className="select-input"
            style={{ width: '100%' }}
            value={config.design}
            onChange={(e) => {
              const nextDesign = e.target.value as PowerDesign;
              const defaultEffect =
                nextDesign === 'one_way_anova'
                  ? 0.25
                  : nextDesign === 'correlation'
                    ? 0.3
                    : 0.8;
              patch({ design: nextDesign, effectSize: defaultEffect });
            }}
          >
            <option value="two_sample_t">Two-Sample t-test (Independent Means)</option>
            <option value="paired_t">Paired t-test (Before / After)</option>
            <option value="one_way_anova">One-Way ANOVA (k Groups)</option>
            <option value="two_proportions">Two Proportions (Pass/Fail · Defect Rate)</option>
            <option value="correlation">Pearson Correlation (r)</option>
          </select>
        </label>

        {/* Effect Size OR Proportions Controls */}
        {config.design === 'two_proportions' ? (
          <div className="metrics-grid">
            <label>
              <div className="metric-label">Baseline Rate p₁ ({(config.p1 * 100).toFixed(1)}%)</div>
              <input
                id="power-p1"
                name="powerP1"
                type="number"
                step="0.01"
                min="0.01"
                max="0.99"
                className="text-input"
                style={{ width: '100%', marginTop: 4 }}
                value={config.p1}
                onChange={(e) => patch({ p1: Number(e.target.value) })}
              />
            </label>
            <label>
              <div className="metric-label">Target Rate p₂ ({(config.p2 * 100).toFixed(1)}%)</div>
              <input
                id="power-p2"
                name="powerP2"
                type="number"
                step="0.01"
                min="0.01"
                max="0.99"
                className="text-input"
                style={{ width: '100%', marginTop: 4 }}
                value={config.p2}
                onChange={(e) => patch({ p2: Number(e.target.value) })}
              />
            </label>
          </div>
        ) : (
          <div>
            <div className="divider-row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
              <label htmlFor="power-effect-slider" className="metric-label">
                {effectLabel}: <strong style={{ color: 'var(--text-primary)' }}>{config.effectSize.toFixed(2)}</strong>
              </label>
              {(config.design === 'two_sample_t' || config.design === 'paired_t') && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ padding: '3px 7px', fontSize: 11 }}
                  onClick={() => setShowDHelper((s) => !s)}
                >
                  <Calculator size={12} /> From Means &amp; SD
                </button>
              )}
            </div>

            <input
              id="power-effect-slider"
              name="powerEffect"
              type="range"
              min={config.design === 'correlation' ? 0.05 : 0.1}
              max={config.design === 'correlation' ? 0.9 : config.design === 'one_way_anova' ? 2.0 : 5.0}
              step="0.05"
              style={{ width: '100%', accentColor: 'var(--accent)' }}
              value={config.effectSize}
              onChange={(e) => patch({ effectSize: Number(e.target.value) })}
            />

            <div className="divider-row" style={{ marginTop: 6 }}>
              {effectPresets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={`btn btn-sm ${Math.abs(config.effectSize - p.val) < 0.01 ? 'btn-primary' : ''}`}
                  style={{ fontSize: 11.5, padding: '4px 8px' }}
                  onClick={() => patch({ effectSize: p.val })}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {showDHelper && (
              <div
                className="card"
                style={{ background: 'var(--bg-elevated)', padding: 10, marginTop: 8, marginBottom: 0 }}
              >
                {pilots.length > 0 && (
                  <label style={{ display: 'block', marginBottom: 8 }}>
                    <div className="metric-label">Pilot data from a saved experiment</div>
                    <select className="select-input" style={{ width: '100%', marginTop: 3 }} defaultValue="" onChange={(e) => loadPilot(e.target.value)}>
                      <option value="" disabled>
                        Choose a group comparison…
                      </option>
                      {pilots.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {pilotNote && <div className="helper-text" style={{ marginBottom: 8 }}>{pilotNote}</div>}
                <div className="metrics-grid">
                  <label>
                    <div className="metric-label">Mean 1</div>
                    <input
                      id="d-mean1"
                      name="dMean1"
                      className="text-input"
                      style={{ width: '100%', marginTop: 3 }}
                      inputMode="decimal"
                      value={mean1}
                      onChange={(e) => setMean1(e.target.value)}
                    />
                  </label>
                  <label>
                    <div className="metric-label">Mean 2</div>
                    <input
                      id="d-mean2"
                      name="dMean2"
                      className="text-input"
                      style={{ width: '100%', marginTop: 3 }}
                      inputMode="decimal"
                      value={mean2}
                      onChange={(e) => setMean2(e.target.value)}
                    />
                  </label>
                  <label>
                    <div className="metric-label">Pooled SD</div>
                    <input
                      id="d-sd"
                      name="dSd"
                      className="text-input"
                      style={{ width: '100%', marginTop: 3 }}
                      inputMode="decimal"
                      value={pooledSd}
                      onChange={(e) => setPooledSd(e.target.value)}
                    />
                  </label>
                </div>
                {pilotDf >= 2 && (
                  <label className="helper-text" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '6px 0' }}>
                    <input type="checkbox" checked={inflate} onChange={(e) => setInflate(e.target.checked)} />
                    Plan with the 80% upper confidence limit of the pilot SD (
                    {Number(pooledSd) > 0 ? sdUpperLimit(Number(pooledSd), pilotDf).toPrecision(3) : '—'}); small pilots underestimate SD
                  </label>
                )}
                <button type="button" className="btn btn-sm btn-primary" onClick={applyMeansToD}>
                  Calculate &amp; Apply d
                </button>
              </div>
            )}
          </div>
        )}

        {/* Number of Groups for ANOVA */}
        {config.design === 'one_way_anova' && (
          <label>
            <div className="metric-label" style={{ marginBottom: 4 }}>
              Number of Groups (k): <strong style={{ color: 'var(--text-primary)' }}>{config.numGroups}</strong>
            </div>
            <input
              id="power-k-groups"
              name="powerGroups"
              type="range"
              min="2"
              max="10"
              step="1"
              style={{ width: '100%', accentColor: 'var(--accent)' }}
              value={config.numGroups}
              onChange={(e) => patch({ numGroups: Number(e.target.value) })}
            />
          </label>
        )}

        {/* Target Power Slider */}
        <div>
          <div className="divider-row" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
            <label htmlFor="power-target-slider" className="metric-label">
              Target Power (1 − β):{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {Math.round(config.targetPower * 100)}%
              </strong>
            </label>
            <div className="divider-row">
              {[0.8, 0.9, 0.95].map((pw) => (
                <button
                  key={pw}
                  type="button"
                  className={`btn btn-sm ${Math.abs(config.targetPower - pw) < 0.005 ? 'btn-primary' : ''}`}
                  style={{ fontSize: 11, padding: '3px 7px' }}
                  onClick={() => patch({ targetPower: pw })}
                >
                  {Math.round(pw * 100)}%
                </button>
              ))}
            </div>
          </div>
          <input
            id="power-target-slider"
            name="powerTarget"
            type="range"
            min="0.5"
            max="0.99"
            step="0.01"
            style={{ width: '100%', accentColor: 'var(--success)' }}
            value={config.targetPower}
            onChange={(e) => patch({ targetPower: Number(e.target.value) })}
          />
        </div>

        {/* Alpha, Tails, and Dropout Buffer */}
        <div className="metrics-grid">
          <label>
            <div className="metric-label">Significance (α)</div>
            <select
              id="power-alpha"
              name="powerAlpha"
              className="select-input"
              style={{ width: '100%', marginTop: 4 }}
              value={config.alpha}
              onChange={(e) => patch({ alpha: Number(e.target.value) })}
            >
              <option value={0.05}>0.05 (Standard)</option>
              <option value={0.01}>0.01 (Strict)</option>
              <option value={0.001}>0.001 (Very strict)</option>
              <option value={0.1}>0.10 (Exploratory)</option>
            </select>
          </label>

          {config.design !== 'one_way_anova' && (
            <label>
              <div className="metric-label">Tails</div>
              <select
                id="power-tails"
                name="powerTails"
                className="select-input"
                style={{ width: '100%', marginTop: 4 }}
                value={config.tails}
                onChange={(e) => patch({ tails: Number(e.target.value) as 1 | 2 })}
              >
                <option value={2}>Two-sided</option>
                <option value={1}>One-sided</option>
              </select>
            </label>
          )}

          <label>
            <div className="metric-label">Attrition Buffer (%)</div>
            <input
              id="power-dropout"
              name="powerDropout"
              type="number"
              min="0"
              max="50"
              step="5"
              className="text-input"
              style={{ width: '100%', marginTop: 4 }}
              value={config.dropoutPercent}
              onChange={(e) => patch({ dropoutPercent: Math.max(0, Math.min(50, Number(e.target.value) || 0)) })}
            />
          </label>
        </div>
      </div>
    </div>
  );
};
