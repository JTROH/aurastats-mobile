import React from 'react';
import { Dna, FlaskConical, Grid3x3, SlidersHorizontal } from 'lucide-react';
import type { AnalysisBundle } from '../core/pipeline';
import { DEFAULT_GROUP_OPTIONS, type DdctOptions, type ExperimentProject, type GroupOptions } from '../core/types';
import { Field, fmtNum, fmtP, GuardrailList } from './ResultsPanel';
import { WhyCard } from './WhyCard';

interface Props {
  project: ExperimentProject;
  bundle: AnalysisBundle;
  onUpdate: (patch: Partial<ExperimentProject>) => void;
}

const selectStyle: React.CSSProperties = { width: '100%', fontSize: 12.5, padding: '6px 8px' };
const ci = (lo?: number | null, hi?: number | null, sig = 3) => `[${fmtNum(lo, sig)}, ${fmtNum(hi, sig)}]`;

/** Two-way ANOVA, qPCR ΔΔCt and two-level factorial screening results */
export const DesignResults: React.FC<Props> = ({ project, bundle, onUpdate }) => {
  if (project.mode === 'twoway') {
    const r = bundle.twoWay;
    const opts: GroupOptions = { ...DEFAULT_GROUP_OPTIONS, ...(project.groupOptions ?? {}) };
    const setOpts = (patch: Partial<GroupOptions>) => onUpdate({ groupOptions: { ...opts, ...patch } });
    const isLog = r?.transform === 'log10';
    return (
      <>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <SlidersHorizontal size={16} color="var(--accent)" />
              Two-way layout
            </div>
          </div>
          <div className="metrics-grid">
            <Field label="Analysis scale">
              <select className="select-input" style={selectStyle} value={opts.transform} onChange={(e) => setOpts({ transform: e.target.value as GroupOptions['transform'] })}>
                <option value="none">Linear (differences)</option>
                <option value="log10">Log (ratios)</option>
              </select>
            </Field>
            <Field label={`Compare levels of ${r?.factorA ?? 'Factor A'}`}>
              <select className="select-input" style={selectStyle} value={opts.comparison} onChange={(e) => setOpts({ comparison: e.target.value as GroupOptions['comparison'] })}>
                <option value="all_pairs">All pairs, within each {r?.factorB ?? 'Factor B'}</option>
                <option value="vs_control">Each vs first level, within each {r?.factorB ?? 'Factor B'}</option>
              </select>
            </Field>
          </div>
          <div className="helper-text" style={{ marginTop: 6 }}>
            One row per biological replicate: Factor A | Factor B | Response. Extra columns to the right are read as more replicates of the same cell.
          </div>
        </div>

        {bundle.modeWhy && <WhyCard view={bundle.modeWhy} guardrails={r?.guardrails ?? []} />}

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Grid3x3 size={16} color="var(--accent)" />
              Two-way ANOVA (Type III{r?.additiveOnly ? ', additive model' : ''})
            </div>
          </div>
          {r?.success ? (
            <>
              <div style={{ overflowX: 'auto' }}>
                <table className="summary-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>SS</th>
                      <th>df</th>
                      <th>MS</th>
                      <th>F</th>
                      <th>p</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.table.map((row, i) => (
                      <tr key={i}>
                        <td style={{ fontFamily: 'var(--font-sans)' }}>{row.source}</td>
                        <td>{fmtNum(row.ss, 4)}</td>
                        <td>{row.df}</td>
                        <td>{fmtNum(row.ms, 4)}</td>
                        <td>{fmtNum(row.f, 4)}</td>
                        <td>{fmtP(row.p)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {r.simpleEffects.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
                    {r.factorA} within each {r.factorB} (model MSE, Holm-adjusted)
                  </div>
                  <div style={{ overflowX: 'auto' }}>
                    <table className="summary-table">
                      <thead>
                        <tr>
                          <th>Comparison</th>
                          <th>{isLog ? 'Ratio (95% CI)' : 'Difference (95% CI)'}</th>
                          <th>Adj. p</th>
                          <th>Sig.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.simpleEffects.map((p, i) => (
                          <tr key={i}>
                            <td style={{ fontFamily: 'var(--font-sans)', whiteSpace: 'normal' }}>
                              {p.groupA} vs {p.groupB}
                            </td>
                            <td>
                              {isLog
                                ? `${fmtNum(Math.pow(10, p.diff), 3)}× ${ci(p.ciLower !== undefined ? Math.pow(10, p.ciLower) : null, p.ciUpper !== undefined ? Math.pow(10, p.ciUpper) : null)}`
                                : `${fmtNum(p.diff, 4)} ${ci(p.ciLower, p.ciUpper)}`}
                            </td>
                            <td>{fmtP(p.adjustedPValue)}</td>
                            <td style={{ fontWeight: 700, color: p.significant ? 'var(--success)' : 'var(--text-muted)' }}>{p.stars}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              <div style={{ marginTop: 12, overflowX: 'auto' }}>
                <table className="summary-table">
                  <thead>
                    <tr>
                      <th>{r.factorA}</th>
                      <th>{r.factorB}</th>
                      <th>n</th>
                      <th>Mean ± SD{isLog ? ' (log₁₀)' : ''}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.cellMeans.map((c, i) => (
                      <tr key={i}>
                        <td style={{ fontFamily: 'var(--font-sans)' }}>{c.a}</td>
                        <td style={{ fontFamily: 'var(--font-sans)' }}>{c.b}</td>
                        <td>{c.n}</td>
                        <td>
                          {fmtNum(c.mean, 4)} ± {fmtNum(c.sd, 3)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="guardrail-item info">
              <div className="guardrail-title">Ready for a two-factor experiment</div>
              <div className="guardrail-detail">{r?.message || 'Column 1: factor A level, column 2: factor B level, column 3: response.'}</div>
            </div>
          )}
        </div>
        {r && <GuardrailList items={r.guardrails} />}
      </>
    );
  }

  if (project.mode === 'ddct') {
    const r = bundle.ddct;
    const o: DdctOptions = { efficiencyTarget: 100, efficiencyRef: 100, ...(project.ddctOptions ?? {}) };
    const setO = (patch: Partial<DdctOptions>) => onUpdate({ ddctOptions: { ...o, ...patch } });
    const numIn = (v: number, on: (n: number) => void) => (
      <input
        className="text-input"
        style={{ width: '100%' }}
        inputMode="decimal"
        key={`${project.id}-${v}`}
        defaultValue={String(v)}
        onBlur={(e) => {
          const n = Number(e.target.value.replace(',', '.'));
          if (Number.isFinite(n) && n > 0 && n <= 150) on(n);
        }}
      />
    );
    return (
      <>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <SlidersHorizontal size={16} color="var(--accent)" />
              Primer efficiencies
            </div>
          </div>
          <div className="metrics-grid">
            <Field label="Target efficiency (%)" hint="From the standard-curve slope: E = 10^(−1/slope) − 1">
              {numIn(o.efficiencyTarget, (n) => setO({ efficiencyTarget: n }))}
            </Field>
            <Field label="Reference efficiency (%)" hint="100% = classic 2^−ΔΔCt (Livak)">
              {numIn(o.efficiencyRef, (n) => setO({ efficiencyRef: n }))}
            </Field>
          </div>
          <div className="helper-text" style={{ marginTop: 6 }}>
            One row per well: Group | Biological replicate ID | Target Ct | Reference Ct. Wells sharing a group and biological ID are averaged as technical
            replicates. The first group listed is the calibrator (control).
          </div>
        </div>
        {bundle.modeWhy && <WhyCard view={bundle.modeWhy} guardrails={r?.guardrails ?? []} />}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Dna size={16} color="var(--accent)" />
              Relative expression ({o.efficiencyTarget === 100 && o.efficiencyRef === 100 ? '2^−ΔΔCt' : 'Pfaffl, efficiency-corrected'})
            </div>
          </div>
          {r?.success ? (
            <div style={{ overflowX: 'auto' }}>
              <table className="summary-table">
                <thead>
                  <tr>
                    <th>Group</th>
                    <th>n bio</th>
                    <th>Fold change (95% CI)</th>
                    <th>log₂FC</th>
                    <th>Adj. p</th>
                    <th>Sig.</th>
                  </tr>
                </thead>
                <tbody>
                  {r.groups.map((g, i) => (
                    <tr key={i}>
                      <td style={{ fontFamily: 'var(--font-sans)', fontWeight: 600 }}>
                        {g.group}
                        {g.group === r.control ? ' (control)' : ''}
                      </td>
                      <td>{g.nBio}</td>
                      <td>
                        {fmtNum(g.fc, 3)}× {g.fcCI ? ci(g.fcCI[0], g.fcCI[1]) : ''}
                      </td>
                      <td>{fmtNum(g.log2FC, 3)}</td>
                      <td>{g.group === r.control ? '—' : fmtP(g.adjustedP)}</td>
                      <td style={{ fontWeight: 700, color: g.adjustedP !== null && g.adjustedP < 0.05 ? 'var(--success)' : 'var(--text-muted)' }}>
                        {g.group === r.control ? '' : g.stars}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="helper-text" style={{ marginTop: 6 }}>
                Statistics are Welch t-tests on ΔCt per biological replicate vs the control, Holm-adjusted. Fold-change CIs are back-transformed and therefore
                asymmetric.
              </div>
            </div>
          ) : (
            <div className="guardrail-item info">
              <div className="guardrail-title">Ready for qPCR Ct values</div>
              <div className="guardrail-detail">{r?.message || 'Enter Group, Bio rep, Target Ct and Reference Ct.'}</div>
            </div>
          )}
        </div>
        {r && <GuardrailList items={r.guardrails} />}
      </>
    );
  }

  // Two-level factorial screening
  const r = bundle.doe;
  return (
    <>
      {bundle.modeWhy && <WhyCard view={bundle.modeWhy} guardrails={r?.guardrails ?? []} />}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <FlaskConical size={16} color="var(--accent)" />
            Factorial screening{r?.success ? ` (${r.method === 'lenth' ? "Lenth's method, unreplicated" : `residual error, ${r.dfResidual} df`})` : ''}
          </div>
        </div>
        {r?.success ? (
          <>
            <div className="metrics-grid" style={{ marginBottom: 10 }}>
              {r.factors.map((f) => (
                <div className="metric-box" key={f.name}>
                  <div className="metric-label">{f.name}</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    −1 = {fmtNum(f.low, 4)} · +1 = {fmtNum(f.high, 4)}
                  </div>
                </div>
              ))}
              {r.method === 'lenth' && (
                <div className="metric-box">
                  <div className="metric-label">PSE / ME / SME</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {fmtNum(r.pse, 3)} / {fmtNum(r.me, 3)} / {fmtNum(r.sme, 3)}
                  </div>
                </div>
              )}
              {r.curvature && (
                <div className="metric-box">
                  <div className="metric-label">Curvature (center pts)</div>
                  <div className="metric-value" style={{ fontSize: 12.5, color: r.curvature.p !== null && r.curvature.p < 0.05 ? 'var(--danger)' : undefined }}>
                    {fmtNum(r.curvature.estimate, 3)} (p {fmtP(r.curvature.p)})
                  </div>
                </div>
              )}
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="summary-table">
                <thead>
                  <tr>
                    <th>Term</th>
                    <th>Effect</th>
                    <th>{r.method === 'lenth' ? '|Effect| vs ME' : 'p'}</th>
                    <th>Sig.</th>
                  </tr>
                </thead>
                <tbody>
                  {r.effects.map((e, i) => (
                    <tr key={i}>
                      <td style={{ fontFamily: 'var(--font-sans)', whiteSpace: 'normal' }}>
                        {e.term}
                        {e.aliasedWith ? <span className="helper-text"> (= {e.aliasedWith})</span> : null}
                      </td>
                      <td>{fmtNum(e.effect, 4)}</td>
                      <td>
                        {r.method === 'lenth'
                          ? Math.abs(e.effect) > (r.sme ?? Infinity)
                            ? '> SME'
                            : Math.abs(e.effect) > (r.me ?? Infinity)
                              ? '> ME'
                              : '< ME'
                          : fmtP(e.p)}
                      </td>
                      <td style={{ fontWeight: 700, color: e.significant ? 'var(--success)' : 'var(--text-muted)' }}>{e.stars}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="helper-text" style={{ marginTop: 6 }}>
              Effect = mean at +1 minus mean at −1. Screening ranks factors for the next experiment; confirm the important ones with replicated runs.
            </div>
          </>
        ) : (
          <div className="guardrail-item info">
            <div className="guardrail-title">Ready for a two-level factorial</div>
            <div className="guardrail-detail">{r?.message || 'Factor columns (low/high settings) first, response in the last column.'}</div>
          </div>
        )}
      </div>
      {r?.aliases && r.aliases.length > 0 && (
        <GuardrailList title="Alias structure" items={[{ level: 'info', title: 'Confounded terms', detail: r.aliases.join(' · ') }]} />
      )}
      {r && <GuardrailList items={r.guardrails} />}
    </>
  );
};
