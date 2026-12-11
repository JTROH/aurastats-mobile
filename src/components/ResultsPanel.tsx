import React, { useState } from 'react';
import {
  Activity,
  Calculator,
  Check,
  CheckCircle2,
  Copy,
  Gauge,
  ShieldAlert,
  Target,
} from 'lucide-react';
import type {
  AnalysisMode,
  Curve4PLResult,
  GroupAnalysisReport,
  GroupTestChoice,
  LinearRegressionResult,
  PowerAnalysisResult,
  SpcAnalysisResult,
} from '../core/types';

interface ResultsPanelProps {
  mode: AnalysisMode;
  testChoice: GroupTestChoice;
  onChangeTestChoice: (choice: GroupTestChoice) => void;
  groupReport: GroupAnalysisReport | null;
  curveResult: Curve4PLResult | null;
  linearResult: LinearRegressionResult | null;
  spcResult?: SpcAnalysisResult | null;
  powerResult?: PowerAnalysisResult | null;
  onInterpolatedPoint: (pt: { x: number; y: number } | null) => void;
}

const fmtP = (p: number) =>
  !Number.isFinite(p) ? '—' : p < 0.0001 ? '< 0.0001' : p.toFixed(4);

const fmtPLabel = (p: number) =>
  !Number.isFinite(p) ? 'p = —' : p < 0.0001 ? 'p < 0.0001' : `p = ${p.toFixed(4)}`;

const fmtNum = (n: number | undefined, sig = 4) =>
  n === undefined || !Number.isFinite(n) ? '—' : Number(n.toPrecision(sig)).toString();

export const ResultsPanel: React.FC<ResultsPanelProps> = ({
  mode,
  testChoice,
  onChangeTestChoice,
  groupReport,
  curveResult,
  linearResult,
  spcResult,
  powerResult,
  onInterpolatedPoint,
}) => {
  const [unknownY, setUnknownY] = useState('');
  const [copiedJustif, setCopiedJustif] = useState(false);

  const handleUnknownChange = (val: string) => {
    setUnknownY(val);
    const yNum = Number(val);
    if (val.trim() === '' || !Number.isFinite(yNum)) {
      onInterpolatedPoint(null);
      return;
    }
    const xVal =
      mode === 'curve'
        ? curveResult?.success
          ? curveResult.interpolateX(yNum)
          : null
        : linearResult?.success
          ? linearResult.interpolateX(yNum)
          : null;
    if (xVal !== null && Number.isFinite(xVal)) {
      onInterpolatedPoint({ x: xVal, y: yNum });
    } else {
      onInterpolatedPoint(null);
    }
  };

  if (mode === 'group') {
    const res = groupReport?.result;
    return (
      <>
        {/* Primary Result & Test Picker */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Activity size={16} color="var(--accent)" />
              Hypothesis Test Results
            </div>
            <select
              className="select-input"
              style={{ fontSize: 12, padding: '5px 8px' }}
              value={testChoice}
              onChange={(e) => onChangeTestChoice(e.target.value as GroupTestChoice)}
              aria-label="Statistical test selection"
            >
              <option value="auto">Auto-Select (Recommended)</option>
              <option value="welch">Welch&apos;s t-test (2 groups)</option>
              <option value="unpaired">Student&apos;s t-test (2 groups)</option>
              <option value="paired">Paired t-test (2 groups)</option>
              <option value="mann_whitney">Mann-Whitney U (2 groups)</option>
              <option value="wilcoxon">Wilcoxon Signed-Rank (2 groups)</option>
              <option value="anova">One-Way ANOVA + Tukey HSD</option>
              <option value="kruskal">Kruskal-Wallis + Dunn&apos;s</option>
            </select>
          </div>

          {res ? (
            <>
              <div className="stat-hero">
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {res.testName}
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 800, marginTop: 2 }}>
                    {fmtPLabel(res.pValue)}
                  </div>
                  <div className="helper-text" style={{ fontFamily: 'var(--font-mono)' }}>
                    {res.message}
                  </div>
                </div>
                <span className={`stars-badge ${res.pValue < 0.05 ? 'sig' : ''}`}>
                  {res.stars}
                </span>
              </div>

              <div className="metrics-grid">
                <div className="metric-box">
                  <div className="metric-label">{res.statName} Statistic</div>
                  <div className="metric-value">{fmtNum(res.stat, 4)}</div>
                </div>
                {res.meanDiff !== undefined && (
                  <div className="metric-box">
                    <div className="metric-label">Mean Diff (95% CI)</div>
                    <div className="metric-value" style={{ fontSize: 12.5 }}>
                      {fmtNum(res.meanDiff, 3)} [{fmtNum(res.ci95Lower, 3)}, {fmtNum(res.ci95Upper, 3)}]
                    </div>
                  </div>
                )}
                {res.effectSize !== undefined && (
                  <div className="metric-box">
                    <div className="metric-label">{res.effectSizeName}</div>
                    <div className="metric-value">{fmtNum(res.effectSize, 3)}</div>
                  </div>
                )}
              </div>

              {/* Post-Hoc Pairwise Comparisons */}
              {res.postHoc && res.postHoc.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
                    Post-Hoc Multiple Comparisons ({res.postHocMethod})
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="summary-table">
                      <thead>
                        <tr>
                          <th>Comparison</th>
                          <th>{res.postHoc[0].statName}</th>
                          <th>Adj. p</th>
                          <th>Sig.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {res.postHoc.map((pair, idx) => (
                          <tr key={idx}>
                            <td style={{ fontFamily: 'var(--font-sans)', whiteSpace: 'normal' }}>
                              {pair.groupA} vs {pair.groupB}
                            </td>
                            <td>{pair.stat.toFixed(2)}</td>
                            <td>{fmtP(pair.adjustedPValue)}</td>
                            <td
                              style={{
                                fontWeight: 700,
                                color: pair.significant ? 'var(--success)' : 'var(--text-muted)',
                              }}
                            >
                              {pair.stars}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="helper-text" style={{ padding: '12px 0' }}>
              Enter or scan numeric values in at least 2 groups to run hypothesis testing.
            </div>
          )}
        </div>

        {/* Auto-Stats Guardrails Card */}
        {groupReport && groupReport.guardrails.length > 0 && (
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                <ShieldAlert size={16} color="var(--warn)" />
                Statistical Guardrails & Assumptions
              </div>
            </div>
            {groupReport.guardrails.map((g, i) => (
              <div key={i} className={`guardrail-item ${g.level}`}>
                <div className="guardrail-title">{g.title}</div>
                <div className="guardrail-detail">{g.detail}</div>
              </div>
            ))}
          </div>
        )}

        {/* Group Descriptives */}
        {groupReport && groupReport.descriptives.length > 0 && (
          <div className="card">
            <div className="card-header">
              <div className="card-title">Group Descriptives</div>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="summary-table">
                <thead>
                  <tr>
                    <th>Group</th>
                    <th>n</th>
                    <th>Mean ± SD</th>
                    <th>CV%</th>
                    <th>95% CI</th>
                  </tr>
                </thead>
                <tbody>
                  {groupReport.descriptives.map((d, i) => (
                    <tr key={i}>
                      <td style={{ fontFamily: 'var(--font-sans)', fontWeight: 600 }}>
                        {groupReport.groupNames[i]}
                      </td>
                      <td>{d.n}</td>
                      <td>
                        {fmtNum(d.mean, 4)} ± {fmtNum(d.sd, 3)}
                      </td>
                      <td>{Number.isFinite(d.cvPercent) ? `${d.cvPercent.toFixed(1)}%` : '—'}</td>
                      <td>
                        [{fmtNum(d.ci95Lower, 3)}, {fmtNum(d.ci95Upper, 3)}]
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </>
    );
  }

  // --- MODE 2: 4PL DOSE-RESPONSE / ELISA ---
  if (mode === 'curve') {
    const interpolatedX =
      curveResult?.success && unknownY.trim() !== '' && Number.isFinite(Number(unknownY))
        ? curveResult.interpolateX(Number(unknownY))
        : null;

    return (
      <>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <CheckCircle2 size={16} color="var(--accent)" />
              4PL Nonlinear Regression (Levenberg-Marquardt)
            </div>
          </div>

          {curveResult?.success ? (
            <>
              <div className="stat-hero">
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {curveResult.hillSlope < 0 ? 'IC50' : 'EC50'} (with 95% CI)
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                    {fmtNum(curveResult.ec50, 4)}
                  </div>
                  <div className="helper-text" style={{ fontFamily: 'var(--font-mono)' }}>
                    95% CI: [{fmtNum(curveResult.ci95.ec50[0], 4)}, {fmtNum(curveResult.ci95.ec50[1], 4)}]
                  </div>
                </div>
                <span className="stars-badge sig">R² = {curveResult.r2.toFixed(4)}</span>
              </div>

              <div className="metrics-grid">
                <div className="metric-box">
                  <div className="metric-label">Hill Slope</div>
                  <div className="metric-value">{curveResult.hillSlope.toFixed(3)}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Bottom</div>
                  <div className="metric-value">{fmtNum(curveResult.bottom, 4)}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Top</div>
                  <div className="metric-value">{fmtNum(curveResult.top, 4)}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">log₁₀(EC50)</div>
                  <div className="metric-value">{curveResult.log10Ec50.toFixed(3)}</div>
                </div>
              </div>
            </>
          ) : (
            <div className="guardrail-item info">
              <div className="guardrail-title">Ready for Dose-Response Data</div>
              <div className="guardrail-detail">
                {curveResult?.message || 'Enter positive concentrations in column 1 and responses in columns 2+.'}
              </div>
            </div>
          )}
        </div>

        {/* ELISA / Unknown Sample Interpolator */}
        {curveResult?.success && (
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                <Calculator size={16} color="var(--success)" />
                Interpolate Unknown Sample (ELISA / Assay)
              </div>
            </div>
            <div className="divider-row">
              <input
                className="text-input"
                style={{ flex: 1 }}
                inputMode="decimal"
                placeholder="Enter measured Y / OD reading…"
                value={unknownY}
                onChange={(e) => handleUnknownChange(e.target.value)}
              />
              <div className="metric-box" style={{ minWidth: 140 }}>
                <div className="metric-label">Calculated Conc (X)</div>
                <div className="metric-value" style={{ color: 'var(--success)' }}>
                  {interpolatedX !== null
                    ? fmtNum(interpolatedX, 4)
                    : unknownY.trim()
                      ? 'Out of curve range'
                      : '—'}
                </div>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // --- MODE 4: SPC & PROCESS CAPABILITY ---
  if (mode === 'spc') {
    const cap = spcResult?.capability;
    const oocPoints = spcResult?.points.filter(
      (p) => p.violations.length > 0 || p.rangeViolation
    ) ?? [];

    return (
      <>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Gauge size={16} color="var(--accent)" />
              Process Capability &amp; Control Limits ({spcResult?.chartType ?? 'SPC'})
            </div>
          </div>

          {spcResult?.success && cap ? (
            <>
              <div className="stat-hero">
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Capability Verdict ({spcResult.numSubgroups} subgroups · n={spcResult.subgroupSize})
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 800, marginTop: 2 }}>
                    {cap.cpk !== null ? `Cpk = ${cap.cpk.toFixed(3)}` : 'Enter LSL / USL'}
                  </div>
                  <div className="helper-text" style={{ fontFamily: 'var(--font-mono)' }}>
                    CL = {fmtNum(spcResult.centerLine, 5)} · UCL = {fmtNum(spcResult.ucl, 5)} · LCL = {fmtNum(spcResult.lcl, 5)}
                  </div>
                </div>
                <span
                  className={`stars-badge ${cap.cpk !== null && cap.cpk >= 1.33 ? 'sig' : ''}`}
                  style={
                    cap.cpk !== null && cap.cpk < 1.0
                      ? { background: 'var(--danger-soft)', color: 'var(--danger)' }
                      : cap.cpk !== null && cap.cpk < 1.33
                        ? { background: 'var(--warn-soft)', color: 'var(--warn)' }
                        : undefined
                  }
                >
                  {cap.verdict}
                </span>
              </div>

              <div className="metrics-grid">
                <div className="metric-box">
                  <div className="metric-label">Cp (Potential)</div>
                  <div className="metric-value">{cap.cp !== null ? cap.cp.toFixed(3) : '—'}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Cpk (Within)</div>
                  <div className="metric-value">{cap.cpk !== null ? cap.cpk.toFixed(3) : '—'}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Pp (Overall)</div>
                  <div className="metric-value">{cap.pp !== null ? cap.pp.toFixed(3) : '—'}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Ppk (Overall)</div>
                  <div className="metric-value">{cap.ppk !== null ? cap.ppk.toFixed(3) : '—'}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">σ within / overall</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {fmtNum(cap.sigmaWithin, 3)} / {fmtNum(cap.sigmaOverall, 3)}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Est. Defect PPM</div>
                  <div className="metric-value" style={{ fontSize: 13 }}>
                    {cap.ppmWithin !== null
                      ? cap.ppmWithin < 1
                        ? '< 1'
                        : Math.round(cap.ppmWithin).toLocaleString()
                      : '—'}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="guardrail-item info">
              <div className="guardrail-title">Ready for Process Measurements</div>
              <div className="guardrail-detail">
                {spcResult?.message || 'Enter or scan at least 4 subgroups/measurements.'}
              </div>
            </div>
          )}
        </div>

        {spcResult?.success && spcResult.guardrails.length > 0 && (
          <div className="card">
            <div className="card-header">
              <div className="card-title">
                <ShieldAlert size={16} color="var(--warn)" />
                Western Electric Rules &amp; Process Guardrails
              </div>
            </div>
            {spcResult.guardrails.map((g, i) => (
              <div key={i} className={`guardrail-item ${g.level}`}>
                <div className="guardrail-title">{g.title}</div>
                <div className="guardrail-detail">{g.detail}</div>
              </div>
            ))}

            {oocPoints.length > 0 && (
              <div style={{ marginTop: 10, overflowX: 'auto' }}>
                <table className="summary-table">
                  <thead>
                    <tr>
                      <th>Subgroup</th>
                      <th>{spcResult.chartType === 'I-MR' ? 'Value' : 'Mean (X̄)'}</th>
                      <th>Triggered Rule(s)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {oocPoints.map((pt) => (
                      <tr key={pt.index}>
                        <td>#{pt.label}</td>
                        <td>{fmtNum(pt.centerVal, 5)}</td>
                        <td style={{ fontFamily: 'var(--font-sans)', whiteSpace: 'normal', color: 'var(--danger)' }}>
                          {[
                            ...pt.violations,
                            ...(pt.rangeViolation ? ['Range exceeds control limit'] : []),
                          ].join('; ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </>
    );
  }

  // --- MODE 5: STATISTICAL POWER & SAMPLE SIZE ---
  if (mode === 'power') {
    const isPerGroup =
      powerResult?.design === 'two_sample_t' ||
      powerResult?.design === 'one_way_anova' ||
      powerResult?.design === 'two_proportions';

    const copyJustification = async () => {
      if (!powerResult?.justificationText) return;
      try {
        await navigator.clipboard.writeText(powerResult.justificationText);
        setCopiedJustif(true);
        setTimeout(() => setCopiedJustif(false), 1800);
      } catch {
        // Ignore clipboard fallback
      }
    };

    return (
      <>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Target size={16} color="var(--accent)" />
              Required Sample Size
            </div>
          </div>

          {powerResult?.success ? (
            <>
              <div className="stat-hero">
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {isPerGroup ? 'Minimum per Group (Total N)' : 'Minimum Total Sample Size'}
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                    {isPerGroup
                      ? `n = ${powerResult.requiredNPerGroup} / group`
                      : `N = ${powerResult.requiredTotalN}`}
                  </div>
                  <div className="helper-text">
                    Total N = <strong>{powerResult.requiredTotalN}</strong> · Achieved power ={' '}
                    <strong>{(powerResult.achievedPower * 100).toFixed(1)}%</strong>
                  </div>
                </div>
                {powerResult.adjustedTotalN > powerResult.requiredTotalN && (
                  <span className="stars-badge sig" style={{ textAlign: 'center', fontSize: 12 }}>
                    With Buffer: {isPerGroup ? `n=${powerResult.adjustedNPerGroup}` : `N=${powerResult.adjustedTotalN}`}
                  </span>
                )}
              </div>

              <div className="metrics-grid">
                <div className="metric-box">
                  <div className="metric-label">For 80% Power</div>
                  <div className="metric-value">
                    {isPerGroup ? `n = ${powerResult.powerAt80N}` : `N = ${powerResult.powerAt80N}`}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">For 90% Power</div>
                  <div className="metric-value">
                    {isPerGroup ? `n = ${powerResult.powerAt90N}` : `N = ${powerResult.powerAt90N}`}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">For 95% Power</div>
                  <div className="metric-value">
                    {isPerGroup ? `n = ${powerResult.powerAt95N}` : `N = ${powerResult.powerAt95N}`}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Adjusted Total N</div>
                  <div className="metric-value" style={{ color: 'var(--success)' }}>
                    {powerResult.adjustedTotalN}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="guardrail-item warn">
              <div className="guardrail-title">Check Parameters</div>
              <div className="guardrail-detail">{powerResult?.message}</div>
            </div>
          )}
        </div>

        {powerResult?.success && (
          <div className="card">
            <div className="card-header">
              <div className="card-title">Protocol / Methods Justification</div>
              <button className="btn btn-sm" onClick={copyJustification}>
                {copiedJustif ? <Check size={13} color="var(--success)" /> : <Copy size={13} />}
                {copiedJustif ? 'Copied!' : 'Copy Text'}
              </button>
            </div>
            <div
              className="guardrail-item pass"
              style={{ marginBottom: 0, lineHeight: 1.55 }}
            >
              <div className="guardrail-detail" style={{ color: 'var(--text-primary)' }}>
                {powerResult.justificationText}
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // --- MODE 3: LINEAR STANDARD CURVE ---
  const interpolatedLinX =
    linearResult?.success && unknownY.trim() !== '' && Number.isFinite(Number(unknownY))
      ? linearResult.interpolateX(Number(unknownY))
      : null;

  return (
    <>
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Activity size={16} color="var(--accent)" />
            Linear Standard Curve & Correlation
          </div>
        </div>

        {linearResult?.success ? (
          <>
            <div className="stat-hero">
              <div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>OLS Equation</div>
                <div style={{ fontSize: 16, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                  y = {fmtNum(linearResult.slope, 4)}x + {fmtNum(linearResult.intercept, 4)}
                </div>
                <div className="helper-text">
                  Slope 95% CI: [{fmtNum(linearResult.slopeCI95[0], 4)}, {fmtNum(linearResult.slopeCI95[1], 4)}]
                </div>
              </div>
              <span className="stars-badge sig">R² = {linearResult.r2.toFixed(4)}</span>
            </div>

            <div className="metrics-grid">
              <div className="metric-box">
                <div className="metric-label">Pearson r (p)</div>
                <div className="metric-value" style={{ fontSize: 13 }}>
                  {linearResult.pearsonR.toFixed(4)} ({fmtP(linearResult.pearsonP)})
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Spearman ρ (p)</div>
                <div className="metric-value" style={{ fontSize: 13 }}>
                  {linearResult.spearmanRho.toFixed(4)} ({fmtP(linearResult.spearmanP)})
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">RMSE (n={linearResult.n})</div>
                <div className="metric-value">{fmtNum(linearResult.rmse, 4)}</div>
              </div>
            </div>
          </>
        ) : (
          <div className="guardrail-item info">
            <div className="guardrail-title">Ready for Standard Curve Data</div>
            <div className="guardrail-detail">
              {linearResult?.message || 'Enter X standards in column 1 and Y readings in columns 2+.'}
            </div>
          </div>
        )}
      </div>

      {linearResult?.success && (
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Calculator size={16} color="var(--success)" />
              Interpolate Unknown Concentration (Bradford / BCA)
            </div>
          </div>
          <div className="divider-row">
            <input
              className="text-input"
              style={{ flex: 1 }}
              inputMode="decimal"
              placeholder="Enter unknown sample Y / Absorbance…"
              value={unknownY}
              onChange={(e) => handleUnknownChange(e.target.value)}
            />
            <div className="metric-box" style={{ minWidth: 140 }}>
              <div className="metric-label">Interpolated X</div>
              <div className="metric-value" style={{ color: 'var(--success)' }}>
                {interpolatedLinX !== null ? fmtNum(interpolatedLinX, 4) : '—'}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
