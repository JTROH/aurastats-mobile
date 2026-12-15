import React, { useMemo, useState } from 'react';
import {
  Activity,
  Calculator,
  Check,
  CheckCircle2,
  Copy,
  Gauge,
  ShieldAlert,
  SlidersHorizontal,
  Target,
} from 'lucide-react';
import { evaluate, groupFacts, HANDOFF_TEXT, LEAF_TEXT, whyFromTrace } from '../core/decision';
import { ALPHA_CHOICES, allowedTests, ciPct, safeAlpha, testLabel } from '../core/hypothesis';
import type { AnalysisBundle } from '../core/pipeline';
import { methodsAndResults } from '../core/report';
import {
  DEFAULT_GROUP_OPTIONS,
  isMatchedDesign,
  type BackCalcResult,
  type CurveOptions,
  type ExperimentProject,
  type GroupOptions,
  type GroupQuestion,
  type GroupResponse,
  type GroupTestChoice,
  type GuardrailItem,
  type LinearOptions,
  type RecoveryRow,
} from '../core/types';
import { DesignResults } from './DesignResults';
import { TOPIC_LABEL, WhyCard } from './WhyCard';

interface ResultsPanelProps {
  project: ExperimentProject;
  bundle: AnalysisBundle;
  onUpdate: (patch: Partial<ExperimentProject>) => void;
  onInterpolatedPoint: (pt: { x: number; y: number } | null) => void;
}

export const fmtP = (p: number | null | undefined) =>
  p === null || p === undefined || !Number.isFinite(p) ? '—' : p < 0.0001 ? '< 0.0001' : p.toFixed(4);

export const fmtPLabel = (p: number | null | undefined) =>
  p === null || p === undefined || !Number.isFinite(p) ? 'p undefined' : p < 0.0001 ? 'p < 0.0001' : `p = ${p.toFixed(4)}`;

export const fmtNum = (n: number | null | undefined, sig = 4) =>
  n === null || n === undefined || !Number.isFinite(n) ? '—' : Number(n.toPrecision(sig)).toString();

const fmtCI = (lo: number | null | undefined, hi: number | null | undefined, sig = 3) =>
  `[${fmtNum(lo, sig)}, ${fmtNum(hi, sig)}]`;

const GuardrailRow: React.FC<{ g: GuardrailItem }> = ({ g }) => (
  <div className={`guardrail-item ${g.level}`}>
    <div className="guardrail-title">{g.title}</div>
    <div className="guardrail-detail">{g.detail}</div>
  </div>
);

const TOPICS: NonNullable<GuardrailItem['topic']>[] = ['design', 'assumption', 'data'];

/** Guardrails as a flat list; when the items carry a topic, grouped under a heading per topic */
export const GuardrailList: React.FC<{ items: GuardrailItem[]; title?: string }> = ({ items, title }) => {
  if (items.length === 0) return null;
  const grouped = items.some((g) => g.topic);
  const groups = grouped
    ? [...TOPICS.map((t) => ({ key: t, label: TOPIC_LABEL[t], items: items.filter((g) => g.topic === t) })), { key: 'other', label: 'Other', items: items.filter((g) => !g.topic) }].filter((x) => x.items.length)
    : [];
  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <ShieldAlert size={16} color="var(--warn)" />
          {title ?? 'Guardrails & Assumptions'}
        </div>
      </div>
      {grouped
        ? groups.map((grp) => (
            <section key={grp.key} aria-label={grp.label}>
              <div className="metric-label guardrail-topic">{grp.label}</div>
              {grp.items.map((g, i) => (
                <GuardrailRow key={i} g={g} />
              ))}
            </section>
          ))
        : items.map((g, i) => <GuardrailRow key={i} g={g} />)}
    </div>
  );
};

/** Small labelled control used in the option rows */
export const Field: React.FC<{ label: string; children: React.ReactNode; hint?: string }> = ({ label, children, hint }) => (
  <label style={{ display: 'block', minWidth: 0 }}>
    <div className="metric-label">{label}</div>
    <div style={{ marginTop: 4 }}>{children}</div>
    {hint && <div className="helper-text" style={{ marginTop: 2 }}>{hint}</div>}
  </label>
);

const selectStyle: React.CSSProperties = { width: '100%', fontSize: 12.5, padding: '6px 8px' };

const parseOptNum = (raw: string): number | undefined => {
  const t = raw.trim().replace(',', '.');
  if (t === '') return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : undefined;
};

/* -------------------------------------------------------------------------- */
/* Back-calculation of unknowns (shared by 4PL and linear standard curves)      */
/* -------------------------------------------------------------------------- */

const STATUS_STYLE: Record<BackCalcResult['status'], { color: string; label: string }> = {
  ok: { color: 'var(--success)', label: 'Within standards' },
  extrapolated: { color: 'var(--warn)', label: 'Extrapolated' },
  'near-asymptote': { color: 'var(--warn)', label: 'Near asymptote' },
  'outside-asymptotes': { color: 'var(--danger)', label: 'Outside curve' },
  invalid: { color: 'var(--danger)', label: 'Not computable' },
};

const BackCalcCard: React.FC<{
  backCalc?: (y: number, replicates?: number) => BackCalcResult;
  xLabel: string;
  recovery?: RecoveryRow[];
  onInterpolatedPoint: (pt: { x: number; y: number } | null) => void;
}> = ({ backCalc, xLabel, recovery, onInterpolatedPoint }) => {
  const [unknownY, setUnknownY] = useState('');
  const [reps, setReps] = useState('1');
  const y = parseOptNum(unknownY);
  const m = Math.max(1, Math.round(parseOptNum(reps) ?? 1));
  const res = useMemo(() => (backCalc && y !== undefined ? backCalc(y, m) : null), [backCalc, y, m]);

  React.useEffect(() => {
    if (res && res.x !== null && Number.isFinite(res.x) && y !== undefined) onInterpolatedPoint({ x: res.x, y });
    else onInterpolatedPoint(null);
  }, [res, y, onInterpolatedPoint]);

  if (!backCalc) return null;
  const st = res ? STATUS_STYLE[res.status] : null;
  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Calculator size={16} color="var(--success)" />
          Back-calculate an unknown sample
        </div>
      </div>
      <div className="metrics-grid">
        <Field label="Measured signal (mean of wells)">
          <input
            className="text-input"
            style={{ width: '100%' }}
            inputMode="decimal"
            placeholder="e.g. 0.845"
            value={unknownY}
            onChange={(e) => setUnknownY(e.target.value)}
          />
        </Field>
        <Field label="Wells averaged (m)" hint="More wells → narrower CI">
          <input className="text-input" style={{ width: '100%' }} inputMode="numeric" value={reps} onChange={(e) => setReps(e.target.value)} />
        </Field>
        <div className="metric-box">
          <div className="metric-label">{xLabel} (95% CI)</div>
          <div className="metric-value" style={{ color: st?.color ?? 'var(--text-primary)', fontSize: 13.5 }}>
            {res && res.x !== null ? `${fmtNum(res.x, 4)} ${fmtCI(res.ciLower, res.ciUpper, 3)}` : '—'}
          </div>
          {st && <div className="helper-text" style={{ color: st.color, fontWeight: 700 }}>{st.label}</div>}
        </div>
      </div>
      {res && res.message && (
        <div className={`guardrail-item ${res.status === 'ok' ? 'pass' : 'warn'}`} style={{ marginTop: 8, marginBottom: 0 }}>
          <div className="guardrail-detail">{res.message}</div>
        </div>
      )}
      {recovery && recovery.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
            Standards back-fit (%recovery; 80–120% is the usual acceptance window)
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="summary-table">
              <thead>
                <tr>
                  <th>Nominal</th>
                  <th>Mean signal</th>
                  <th>Back-calc</th>
                  <th>%Recovery</th>
                </tr>
              </thead>
              <tbody>
                {recovery.map((r, i) => (
                  <tr key={i}>
                    <td>{fmtNum(r.x, 4)}</td>
                    <td>{fmtNum(r.meanY, 4)}</td>
                    <td>{fmtNum(r.backCalcX, 4)}</td>
                    <td style={{ fontWeight: 700, color: r.pass === null ? 'var(--text-muted)' : r.pass ? 'var(--success)' : 'var(--danger)' }}>
                      {r.recoveryPct === null ? '—' : `${r.recoveryPct.toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

const fitChecks = (warnings?: string[]): GuardrailItem[] => (warnings ?? []).map((w) => ({ level: 'warn' as const, title: w.split('. ')[0], detail: w }));

const WarningsCard: React.FC<{ warnings?: string[] }> = ({ warnings }) =>
  warnings && warnings.length ? <GuardrailList title="Fit warnings" items={fitChecks(warnings)} /> : null;

/* -------------------------------------------------------------------------- */
/* Group comparisons                                                            */
/* -------------------------------------------------------------------------- */

const GroupSection: React.FC<{ project: ExperimentProject; bundle: AnalysisBundle; onUpdate: ResultsPanelProps['onUpdate'] }> = ({
  project,
  bundle,
  onUpdate,
}) => {
  const report = bundle.group;
  const optsRaw: GroupOptions = { ...DEFAULT_GROUP_OPTIONS, ...(project.groupOptions ?? {}) };
  const opts: GroupOptions = { ...optsRaw, alpha: safeAlpha(optsRaw.alpha) };
  // Before any data is entered, the table's columns are the best guess for the number of groups
  const k = report?.groupNames.length || project.columns.length;
  const choices = allowedTests(opts.design, Math.max(2, k));
  // The Auto label follows every design answer (response, wells, question), not only design and k
  const autoOutcome = evaluate(groupFacts(opts, Math.max(2, k), project.groupOptions ?? {}).facts).outcome;
  const autoLabel = autoOutcome.kind === 'leaf' ? testLabel(autoOutcome.test) : 'no test (another method)';
  const autoReason = autoOutcome.kind === 'leaf' ? LEAF_TEXT[autoOutcome.id].reason : HANDOFF_TEXT[autoOutcome.id].why;
  const setOpts = (patch: Partial<GroupOptions>) => {
    const next = { ...opts, ...patch };
    // a test that no longer fits the design falls back to auto
    const nextAllowed = allowedTests(next.design, Math.max(2, k));
    onUpdate({ groupOptions: next, testChoice: nextAllowed.includes(project.testChoice) ? project.testChoice : 'auto' });
  };
  const res = report?.result ?? null;
  const isLog = opts.transform === 'log10';
  const unequalWells = opts.unitMatch === 'subsampled_unequal' || opts.unitMatch === 'nested';
  const handoff = report?.decision?.outcome.kind === 'handoff' ? report.decision.outcome : null;
  const names = report?.groupNames ?? [];
  const undefinedStat = Boolean(res?.undefinedReason);

  // Headline effect: ratio (log) or difference, with CI; p-value is secondary
  const effectLabel =
    k === 2 && names.length === 2
      ? isLog
        ? `Ratio ${names[0]} / ${names[1]} (geometric means)`
        : isMatchedDesign(opts.design)
          ? `Mean paired difference ${names[0]} − ${names[1]}`
          : `Difference ${names[0]} − ${names[1]}`
      : '';
  const ciPctMain = ciPct(res?.ciLevel ?? 1 - opts.alpha);
  const ciPctPost = ciPct(1 - opts.alpha);
  const headline =
    res && k === 2
      ? isLog && res.ratio !== undefined
        ? `${fmtNum(res.ratio, 3)}× ${res.ratioCI ? fmtCI(res.ratioCI[0], res.ratioCI[1]) : ''}`
        : res.meanDiff !== undefined
          ? `${fmtNum(res.meanDiff, 4)} ${fmtCI(res.ci95Lower, res.ci95Upper)}`
          : null
      : null;

  return (
    <>
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <SlidersHorizontal size={16} color="var(--accent)" />
            Experimental design
          </div>
        </div>
        <div className="metrics-grid">
          <Field label="Rows across columns are…">
            <select className="select-input" style={selectStyle} value={opts.design} onChange={(e) => setOpts({ design: e.target.value as GroupOptions['design'] })}>
              <option value="independent">Independent samples</option>
              <option value="paired">Same subject, measured repeatedly</option>
              <option value="block">Same plate / day block (order randomized)</option>
            </select>
          </Field>
          <Field label="What did you measure?">
            <select
              className="select-input"
              style={selectStyle}
              value={opts.response ?? 'continuous'}
              onChange={(e) => setOpts({ response: e.target.value as GroupResponse })}
              aria-label="Response type"
            >
              <option value="continuous">A measured value</option>
              <option value="ordinal">A score or rank</option>
              <option value="binary">Yes / no per sample</option>
              <option value="count_small">Small counts (0–20)</option>
              <option value="time_to_event">Time to an event</option>
            </select>
          </Field>
          <Field label="Question">
            <select
              className="select-input"
              style={selectStyle}
              value={opts.question ?? 'difference'}
              onChange={(e) => setOpts({ question: e.target.value as GroupQuestion })}
              aria-label="Question"
            >
              <option value="difference">Is there a difference?</option>
              <option value="equivalence">Are they equivalent?</option>
            </select>
          </Field>
          <Field label="Comparisons of interest">
            <select className="select-input" style={selectStyle} value={opts.comparison} onChange={(e) => setOpts({ comparison: e.target.value as GroupOptions['comparison'] })}>
              <option value="all_pairs">All pairs</option>
              <option value="vs_control">Each vs first column (control)</option>
            </select>
          </Field>
          <Field label="Analysis scale">
            <select className="select-input" style={selectStyle} value={opts.transform} onChange={(e) => setOpts({ transform: e.target.value as GroupOptions['transform'] })}>
              <option value="none">Linear (differences)</option>
              <option value="log10">Log (ratios / fold change)</option>
            </select>
          </Field>
          <Field label="Wells per biological sample" hint="Consecutive rows averaged first">
            <select
              className="select-input"
              style={selectStyle}
              value={unequalWells ? 'unequal' : opts.techReps}
              onChange={(e) =>
                setOpts(
                  e.target.value === 'unequal'
                    ? { techReps: 1, unitMatch: 'subsampled_unequal' }
                    : { techReps: Number(e.target.value), unitMatch: undefined }
                )
              }
            >
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? '1 (rows = biological reps)' : `${n} wells each`}
                </option>
              ))}
              <option value="unequal">Unequal or nested</option>
            </select>
          </Field>
          <Field label="Significance level (α)" hint={`CIs are ${ciPctPost}% (1 − α)`}>
            <select
              className="select-input"
              style={selectStyle}
              value={opts.alpha}
              onChange={(e) => setOpts({ alpha: Number(e.target.value) })}
              aria-label="Significance level alpha"
            >
              {ALPHA_CHOICES.map((a) => (
                <option key={a} value={a}>
                  {a === 0.05 ? '0.05 (standard)' : String(a)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Test">
            <select
              className="select-input"
              style={selectStyle}
              value={choices.includes(project.testChoice) ? project.testChoice : 'auto'}
              onChange={(e) => onUpdate({ testChoice: e.target.value as GroupTestChoice })}
              aria-label="Statistical test selection"
            >
              {choices.map((t) => (
                <option key={t} value={t}>
                  {t === 'auto' ? `Auto: ${autoLabel}` : testLabel(t)}
                </option>
              ))}
            </select>
          </Field>
          {(project.testChoice === 'tost' || (project.testChoice === 'auto' && report?.effectiveTest === 'tost')) && (
            <Field label={isLog ? 'Equivalence margin (ratio, e.g. 1.25)' : 'Equivalence margin (± units)'}>
              <input
                className="text-input"
                style={{ width: '100%' }}
                inputMode="decimal"
                placeholder={isLog ? '1.25' : 'e.g. 0.5'}
                value={opts.tostMargin ?? ''}
                onChange={(e) => setOpts({ tostMargin: parseOptNum(e.target.value) })}
              />
            </Field>
          )}
        </div>
        {!report?.decision && (
          <div className="helper-text" style={{ marginTop: 8 }}>
            {project.testChoice === 'auto' ? autoReason : `Recommended for this design: ${autoLabel}. ${autoReason}`}
          </div>
        )}
      </div>

      {report?.decision && <WhyCard view={whyFromTrace(report.decision)} guardrails={report.guardrails} />}

      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Activity size={16} color="var(--accent)" />
            Result
          </div>
        </div>

        {res ? (
          <>
            <div className="stat-hero">
              <div style={{ minWidth: 0 }}>
                {headline ? (
                  <>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {effectLabel} with {ciPctMain}% CI
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 800, fontFamily: 'var(--font-mono)', marginTop: 2 }}>{headline}</div>
                    <div className="helper-text" style={{ fontFamily: 'var(--font-mono)' }}>
                      {res.testName}: {undefinedStat ? 'statistic undefined' : res.message}
                    </div>
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{res.testName}</div>
                    <div style={{ fontSize: 17, fontWeight: 800, marginTop: 2 }}>{undefinedStat ? 'Statistic undefined' : fmtPLabel(res.pValue)}</div>
                    <div className="helper-text" style={{ fontFamily: 'var(--font-mono)' }}>
                      {undefinedStat ? res.undefinedReason : res.message}
                    </div>
                  </>
                )}
              </div>
              <span
                className={`stars-badge ${!undefinedStat && res.pValue < opts.alpha ? 'sig' : ''}`}
                title={undefinedStat ? 'Not computable: do not read as non-significant' : undefined}
              >
                {undefinedStat ? 'n/a' : res.equivalence ? (res.equivalence.equivalent ? 'Equivalent' : 'Not shown') : res.stars}
              </span>
            </div>

            <div className="metrics-grid">
              {!undefinedStat && (
                <div className="metric-box">
                  <div className="metric-label">{res.equivalence ? 'TOST p (max of two)' : 'p-value'}</div>
                  <div className="metric-value">
                    {fmtP(res.pValue)}
                    {res.pMethod ? <span className="helper-text"> ({res.pMethod})</span> : null}
                  </div>
                </div>
              )}
              {res.effectSize !== undefined && (
                <div className="metric-box">
                  <div className="metric-label">{res.effectSizeName}</div>
                  <div className="metric-value">{fmtNum(res.effectSize, 3)}</div>
                </div>
              )}
              {res.minAttainableP !== undefined && (
                <div className="metric-box">
                  <div className="metric-label">Smallest possible p</div>
                  <div className="metric-value" style={{ color: res.minAttainableP > opts.alpha ? 'var(--danger)' : undefined }}>
                    {fmtP(res.minAttainableP)}
                  </div>
                </div>
              )}
              {report && (
                <div className="metric-box">
                  <div className="metric-label">n used / entered</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {report.nUsed.join(' · ')} / {report.nEntered.join(' · ')}
                  </div>
                </div>
              )}
              {report?.sensitivityP !== null && report?.sensitivityP !== undefined && (
                <div className="metric-box">
                  <div className="metric-label">p with exclusions restored</div>
                  <div className="metric-value">{fmtP(report.sensitivityP)}</div>
                </div>
              )}
            </div>

            {res.equivalence && (
              <div className={`guardrail-item ${res.equivalence.equivalent ? 'pass' : 'warn'}`} style={{ marginTop: 10 }}>
                <div className="guardrail-title">
                  Equivalence margin {fmtCI(res.equivalence.lower, res.equivalence.upper, 4)}
                  {isLog ? ' (log₁₀ scale)' : ''}
                </div>
                <div className="guardrail-detail">
                  Lower test {fmtPLabel(res.equivalence.pLower)}, upper test {fmtPLabel(res.equivalence.pUpper)}. Equivalence is shown when the {ciPctMain}% CI lies
                  entirely inside the margin.
                </div>
              </div>
            )}

            {res.table && res.table.length > 0 && (
              <div style={{ marginTop: 12, overflowX: 'auto' }}>
                <table className="summary-table">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>SS</th>
                      <th>df</th>
                      <th>MS</th>
                      <th>F</th>
                      <th>p</th>
                      {res.table.some((r) => r.pGG !== undefined) && <th>p (GG)</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {res.table.map((r, i) => (
                      <tr key={i}>
                        <td style={{ fontFamily: 'var(--font-sans)' }}>{r.source}</td>
                        <td>{fmtNum(r.ss, 4)}</td>
                        <td>{fmtNum(r.df, 4)}</td>
                        <td>{fmtNum(r.ms, 4)}</td>
                        <td>{fmtNum(r.f, 4)}</td>
                        <td>{fmtP(r.p)}</td>
                        {res.table!.some((x) => x.pGG !== undefined) && (
                          <td>
                            {fmtP(r.pGG)}
                            {r.epsilon !== undefined ? ` (ε=${r.epsilon.toFixed(2)})` : ''}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {res.postHoc && res.postHoc.length > 0 && (
              <div style={{ marginTop: 12 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>{res.postHocMethod}</div>
                <div style={{ overflowX: 'auto' }}>
                  <table className="summary-table">
                    <thead>
                      <tr>
                        <th>Comparison</th>
                        <th>{isLog ? `Ratio (${ciPctPost}% CI)` : `Difference (${ciPctPost}% CI)`}</th>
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
                          <td>
                            {isLog && pair.ratio !== undefined
                              ? `${fmtNum(pair.ratio, 3)}× ${pair.ratioCI ? fmtCI(pair.ratioCI[0], pair.ratioCI[1]) : ''}`
                              : Number.isFinite(pair.diff)
                                ? `${fmtNum(pair.diff, 4)} ${pair.ciLower !== undefined ? fmtCI(pair.ciLower, pair.ciUpper) : ''}`
                                : '—'}
                          </td>
                          <td>{fmtP(pair.adjustedPValue)}</td>
                          <td style={{ fontWeight: 700, color: pair.significant ? 'var(--success)' : 'var(--text-muted)' }}>{pair.stars}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {res.postHoc.some((p) => p.ciLower === undefined) && (
                  <div className="helper-text" style={{ marginTop: 4 }}>
                    Rank-based comparisons have no CI on the mean difference; report medians and IQR alongside.
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="helper-text" style={{ padding: '12px 0' }}>
            {handoff
              ? `Not analysed here. This design needs ${handoff.method}. "Why this test?" says where to run it.`
              : 'Enter values in at least 2 columns (n ≥ 2 each after averaging technical replicates) to run the comparison.'}
          </div>
        )}
      </div>

      {report && <GuardrailList items={report.guardrails} title="Guardrails & Assumptions" />}

      {report && report.descriptives.length > 0 && (
        <div className="card">
          <div className="card-header">
            <div className="card-title">Group descriptives{opts.techReps > 1 ? ' (per biological replicate)' : ''}</div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="summary-table">
              <thead>
                <tr>
                  <th>Group</th>
                  <th>n</th>
                  <th>Mean ± SD</th>
                  <th>Median [IQR]</th>
                  <th>CV%</th>
                  <th>95% CI of mean</th>
                </tr>
              </thead>
              <tbody>
                {report.descriptives.map((d, i) => (
                  <tr key={i}>
                    <td style={{ fontFamily: 'var(--font-sans)', fontWeight: 600 }}>{report.groupNames[i]}</td>
                    <td>{d.n}</td>
                    <td>
                      {fmtNum(d.mean, 4)} ± {fmtNum(d.sd, 3)}
                    </td>
                    <td>
                      {fmtNum(d.median, 4)} [{fmtNum(d.q1, 3)}–{fmtNum(d.q3, 3)}]
                    </td>
                    <td>{Number.isFinite(d.cvPercent) ? `${d.cvPercent.toFixed(1)}%` : '—'}</td>
                    <td>{fmtCI(d.ci95Lower, d.ci95Upper)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.techRepSummary && (
            <div className="helper-text" style={{ marginTop: 8 }}>
              Variance components: technical SD {fmtNum(report.techRepSummary.techSD, 3)} (CV {fmtNum(report.techRepSummary.techCV, 3)}%) vs
              biological SD {fmtNum(report.techRepSummary.bioSD, 3)}. Biological n = {report.techRepSummary.nBio.join(' · ')}.
            </div>
          )}
        </div>
      )}
    </>
  );
};

/* -------------------------------------------------------------------------- */
/* Main panel                                                                   */
/* -------------------------------------------------------------------------- */

export const ResultsPanel: React.FC<ResultsPanelProps> = ({ project, bundle, onUpdate, onInterpolatedPoint }) => {
  const [copiedJustif, setCopiedJustif] = useState(false);
  const mode = project.mode;

  if (mode === 'group') return <GroupSection project={project} bundle={bundle} onUpdate={onUpdate} />;

  if (mode === 'twoway' || mode === 'ddct' || mode === 'doe') {
    return <DesignResults project={project} bundle={bundle} onUpdate={onUpdate} />;
  }

  // --- Dose-response (4PL / 5PL) ---
  if (mode === 'curve') {
    const cr = bundle.curve;
    const co: CurveOptions = { model: '4PL', weighting: 'none', ...(project.curveOptions ?? {}) };
    const setCo = (patch: Partial<CurveOptions>) => onUpdate({ curveOptions: { ...co, ...patch } });
    return (
      <>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <SlidersHorizontal size={16} color="var(--accent)" />
              Curve model
            </div>
          </div>
          <div className="metrics-grid">
            <Field label="Model">
              <select className="select-input" style={selectStyle} value={co.model} onChange={(e) => setCo({ model: e.target.value as CurveOptions['model'] })}>
                <option value="4PL">4PL (symmetric)</option>
                <option value="5PL">5PL (asymmetric)</option>
              </select>
            </Field>
            <Field label="Weighting" hint="1/Y² when SD grows with signal (typical ELISA)">
              <select className="select-input" style={selectStyle} value={co.weighting} onChange={(e) => setCo({ weighting: e.target.value as CurveOptions['weighting'] })}>
                <option value="none">None</option>
                <option value="1/Y">1/Y</option>
                <option value="1/Y2">1/Y²</option>
              </select>
            </Field>
            <Field label="Fix bottom (optional)">
              <input
                className="text-input"
                style={{ width: '100%' }}
                inputMode="decimal"
                placeholder="free"
                value={co.fixBottom ?? ''}
                onChange={(e) => setCo({ fixBottom: parseOptNum(e.target.value) ?? null })}
              />
            </Field>
            <Field label="Fix top (optional)">
              <input
                className="text-input"
                style={{ width: '100%' }}
                inputMode="decimal"
                placeholder="free"
                value={co.fixTop ?? ''}
                onChange={(e) => setCo({ fixTop: parseOptNum(e.target.value) ?? null })}
              />
            </Field>
          </div>
        </div>

        {bundle.modeWhy && <WhyCard view={bundle.modeWhy} guardrails={fitChecks(cr?.warnings)} checksWhere="Fit warnings below" />}

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <CheckCircle2 size={16} color="var(--accent)" />
              {cr?.model ?? co.model} fit{cr?.weighting && cr.weighting !== 'none' ? `, weighted ${cr.weighting}` : ''}
            </div>
          </div>
          {cr?.success ? (
            <>
              <div className="stat-hero">
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{cr.hillSlope < 0 ? 'IC50' : 'EC50'} with 95% CI</div>
                  <div style={{ fontSize: 18, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                    {fmtNum(cr.ec50, 4)} {fmtCI(cr.ci95.ec50[0], cr.ci95.ec50[1], 4)}
                  </div>
                  <div className="helper-text">CI is computed on log₁₀(EC50) and back-transformed, so it is asymmetric.</div>
                </div>
                <span className="stars-badge sig">R² = {cr.r2.toFixed(4)}</span>
              </div>
              <div className="metrics-grid">
                <div className="metric-box">
                  <div className="metric-label">Hill slope (95% CI)</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {cr.hillSlope.toFixed(3)} {fmtCI(cr.ci95.hillSlope[0], cr.ci95.hillSlope[1])}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Bottom (95% CI)</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {fmtNum(cr.bottom, 4)} {fmtCI(cr.ci95.bottom[0], cr.ci95.bottom[1])}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Top (95% CI)</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {fmtNum(cr.top, 4)} {fmtCI(cr.ci95.top[0], cr.ci95.top[1])}
                  </div>
                </div>
                {cr.model === '5PL' && (
                  <div className="metric-box">
                    <div className="metric-label">Asymmetry (s)</div>
                    <div className="metric-value">{fmtNum(cr.asymmetry, 3)}</div>
                  </div>
                )}
                <div className="metric-box">
                  <div className="metric-label">Standards range</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {cr.standardsRange ? `${fmtNum(cr.standardsRange[0], 3)} – ${fmtNum(cr.standardsRange[1], 3)}` : '—'}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="guardrail-item info">
              <div className="guardrail-title">Ready for dose-response data</div>
              <div className="guardrail-detail">{cr?.message || 'Enter positive concentrations in column 1 and responses in columns 2+.'}</div>
            </div>
          )}
        </div>
        <WarningsCard warnings={cr?.warnings} />
        {cr?.success && (
          <BackCalcCard backCalc={cr.backCalc} xLabel="Concentration" recovery={cr.recovery} onInterpolatedPoint={onInterpolatedPoint} />
        )}
      </>
    );
  }

  // --- SPC & process capability ---
  if (mode === 'spc') {
    const spcResult = bundle.spc;
    const cap = spcResult?.capability;
    const oocPoints = spcResult?.points.filter((p) => p.violations.length > 0 || p.rangeViolation) ?? [];
    return (
      <>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Gauge size={16} color="var(--accent)" />
              Process capability &amp; control limits ({spcResult?.chartType ?? 'SPC'})
            </div>
          </div>
          {spcResult?.success && cap ? (
            <>
              <div className="stat-hero">
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {spcResult.numSubgroups} subgroups · n={spcResult.subgroupSize}
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 800, marginTop: 2 }}>
                    {cap.cpk !== null ? `Cpk = ${cap.cpk.toFixed(3)} ${cap.cpkCI95 ? fmtCI(cap.cpkCI95[0], cap.cpkCI95[1]) : ''}` : 'Enter LSL / USL'}
                  </div>
                  <div className="helper-text" style={{ fontFamily: 'var(--font-mono)' }}>
                    CL = {fmtNum(spcResult.centerLine, 5)} · UCL = {fmtNum(spcResult.ucl, 5)} · LCL = {fmtNum(spcResult.lcl, 5)}
                    {spcResult.points.some((p) => p.ucl !== undefined) ? ' (limits vary with subgroup size)' : ''}
                  </div>
                </div>
                <span
                  className={`stars-badge ${cap.verdict.startsWith('Capable') ? 'sig' : ''}`}
                  style={
                    cap.verdict.startsWith('Not assessable') || (cap.cpk !== null && cap.cpk < 1.0)
                      ? { background: 'var(--danger-soft)', color: 'var(--danger)' }
                      : cap.cpkCI95 && cap.cpkCI95[0] < 1.33
                        ? { background: 'var(--warn-soft)', color: 'var(--warn)' }
                        : undefined
                  }
                >
                  {cap.verdict}
                </span>
              </div>
              <div className="metrics-grid">
                <div className="metric-box">
                  <div className="metric-label">Cp</div>
                  <div className="metric-value">{cap.cp !== null ? cap.cp.toFixed(3) : '—'}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Cpk (95% CI)</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {cap.cpk !== null ? cap.cpk.toFixed(3) : '—'} {cap.cpkCI95 ? fmtCI(cap.cpkCI95[0], cap.cpkCI95[1]) : ''}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Pp</div>
                  <div className="metric-value">{cap.pp !== null ? cap.pp.toFixed(3) : '—'}</div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Ppk (95% CI)</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {cap.ppk !== null ? cap.ppk.toFixed(3) : '—'} {cap.ppkCI95 ? fmtCI(cap.ppkCI95[0], cap.ppkCI95[1]) : ''}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">σ within / overall</div>
                  <div className="metric-value" style={{ fontSize: 12.5 }}>
                    {fmtNum(cap.sigmaWithin, 3)} / {fmtNum(cap.sigmaOverall, 3)}
                  </div>
                </div>
                <div className="metric-box">
                  <div className="metric-label">Expected PPM (within)</div>
                  <div className="metric-value" style={{ fontSize: 13 }}>
                    {cap.ppmWithin !== null ? (cap.ppmWithin < 1 ? '< 1' : Math.round(cap.ppmWithin).toLocaleString()) : '—'}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="guardrail-item info">
              <div className="guardrail-title">Ready for process measurements</div>
              <div className="guardrail-detail">{spcResult?.message || 'Enter or scan at least 4 subgroups/measurements.'}</div>
            </div>
          )}
        </div>
        {spcResult?.success && <GuardrailList items={spcResult.guardrails} title="Run rules & process guardrails" />}
        {spcResult?.success && oocPoints.length > 0 && (
          <div className="card">
            <div style={{ overflowX: 'auto' }}>
              <table className="summary-table">
                <thead>
                  <tr>
                    <th>Subgroup</th>
                    <th>{spcResult.chartType === 'I-MR' ? 'Value' : 'Mean (X̄)'}</th>
                    <th>Triggered rule(s)</th>
                  </tr>
                </thead>
                <tbody>
                  {oocPoints.map((pt) => (
                    <tr key={pt.index}>
                      <td>#{pt.label}</td>
                      <td>{fmtNum(pt.centerVal, 5)}</td>
                      <td style={{ fontFamily: 'var(--font-sans)', whiteSpace: 'normal', color: 'var(--danger)' }}>
                        {[...pt.violations, ...(pt.rangeViolation ? ['Dispersion chart out of limits'] : [])].join('; ')}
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

  // --- Power & sample size ---
  if (mode === 'power') {
    const powerResult = bundle.power;
    const isPerGroup =
      powerResult?.design === 'two_sample_t' || powerResult?.design === 'one_way_anova' || powerResult?.design === 'two_proportions';
    const copyJustification = async () => {
      if (!powerResult?.justificationText) return;
      try {
        await navigator.clipboard.writeText(powerResult.justificationText);
        setCopiedJustif(true);
        setTimeout(() => setCopiedJustif(false), 1800);
      } catch {
        // clipboard unavailable
      }
    };
    return (
      <>
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Target size={16} color="var(--accent)" />
              Required sample size
            </div>
          </div>
          {powerResult?.success ? (
            <>
              <div className="stat-hero">
                <div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {isPerGroup ? 'Biological replicates per group' : 'Total sample size'}
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                    {isPerGroup ? `n = ${powerResult.requiredNPerGroup} / group` : `N = ${powerResult.requiredTotalN}`}
                  </div>
                  <div className="helper-text">
                    Total N = <strong>{powerResult.requiredTotalN}</strong> · achieved power = <strong>{(powerResult.achievedPower * 100).toFixed(1)}%</strong>
                  </div>
                </div>
                {powerResult.adjustedTotalN > powerResult.requiredTotalN && (
                  <span className="stars-badge sig" style={{ textAlign: 'center', fontSize: 12 }}>
                    With dropout: {isPerGroup ? `n=${powerResult.adjustedNPerGroup}` : `N=${powerResult.adjustedTotalN}`}
                  </span>
                )}
              </div>
              <div className="metrics-grid">
                {[
                  ['80% power', powerResult.powerAt80N],
                  ['90% power', powerResult.powerAt90N],
                  ['95% power', powerResult.powerAt95N],
                ].map(([lbl, n]) => (
                  <div className="metric-box" key={lbl as string}>
                    <div className="metric-label">For {lbl}</div>
                    <div className="metric-value">{isPerGroup ? `n = ${n}` : `N = ${n}`}</div>
                  </div>
                ))}
                <div className="metric-box">
                  <div className="metric-label">Adjusted total N</div>
                  <div className="metric-value" style={{ color: 'var(--success)' }}>
                    {powerResult.adjustedTotalN}
                  </div>
                </div>
              </div>
              <div className="helper-text" style={{ marginTop: 8 }}>
                n counts biological replicates (animals, donors, independent cultures). Technical wells do not add to n.
              </div>
            </>
          ) : (
            <div className="guardrail-item warn">
              <div className="guardrail-title">Check parameters</div>
              <div className="guardrail-detail">{powerResult?.message}</div>
            </div>
          )}
        </div>
        {powerResult?.success && (
          <div className="card">
            <div className="card-header">
              <div className="card-title">Protocol / methods justification</div>
              <button className="btn btn-sm" onClick={copyJustification}>
                {copiedJustif ? <Check size={13} color="var(--success)" /> : <Copy size={13} />}
                {copiedJustif ? 'Copied!' : 'Copy text'}
              </button>
            </div>
            <div className="guardrail-item pass" style={{ marginBottom: 0, lineHeight: 1.55 }}>
              <div className="guardrail-detail" style={{ color: 'var(--text-primary)' }}>
                {powerResult.justificationText}
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  // --- Linear / quadratic standard curve ---
  const lr = bundle.linear;
  const lo: LinearOptions = { model: 'linear', weighting: 'none', ...(project.linearOptions ?? {}) };
  const setLo = (patch: Partial<LinearOptions>) => onUpdate({ linearOptions: { ...lo, ...patch } });
  const quad = lr?.model === 'quadratic';
  return (
    <>
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <SlidersHorizontal size={16} color="var(--accent)" />
            Standard curve model
          </div>
        </div>
        <div className="metrics-grid">
          <Field label="Model" hint="BCA and Bradford: use Linear. If it bends, run new dilutions in a narrower range. Other assays: quadratic is OK.">
            <select className="select-input" style={selectStyle} value={lo.model} onChange={(e) => setLo({ model: e.target.value as LinearOptions['model'] })}>
              <option value="linear">Linear</option>
              <option value="quadratic">Quadratic</option>
            </select>
          </Field>
          <Field label="Weighting" hint="1/X² when error grows with concentration">
            <select className="select-input" style={selectStyle} value={lo.weighting} onChange={(e) => setLo({ weighting: e.target.value as LinearOptions['weighting'] })}>
              <option value="none">None (OLS)</option>
              <option value="1/X">1/X</option>
              <option value="1/X2">1/X²</option>
            </select>
          </Field>
        </div>
      </div>

      {bundle.modeWhy && <WhyCard view={bundle.modeWhy} guardrails={fitChecks(lr?.warnings)} checksWhere="Fit warnings below" />}

      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Activity size={16} color="var(--accent)" />
            {quad ? 'Quadratic' : 'Linear'} standard curve{lr?.weighting && lr.weighting !== 'none' ? `, weighted ${lr.weighting}` : ''}
          </div>
        </div>
        {lr?.success ? (
          <>
            <div className="stat-hero">
              <div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Equation</div>
                <div style={{ fontSize: 15, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                  y = {quad ? `${fmtNum(lr.quadCoef, 4)}x² + ` : ''}
                  {fmtNum(lr.slope, 4)}x + {fmtNum(lr.intercept, 4)}
                </div>
                {!quad && (
                  <div className="helper-text">
                    Slope 95% CI: {fmtCI(lr.slopeCI95[0], lr.slopeCI95[1], 4)}
                  </div>
                )}
              </div>
              <span className="stars-badge sig">R² = {lr.r2.toFixed(4)}</span>
            </div>
            <div className="metrics-grid">
              <div className="metric-box">
                <div className="metric-label">Residual SD (n={lr.n})</div>
                <div className="metric-value">{fmtNum(lr.rmse, 4)}</div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Standards range</div>
                <div className="metric-value" style={{ fontSize: 12.5 }}>
                  {lr.standardsRange ? `${fmtNum(lr.standardsRange[0], 3)} – ${fmtNum(lr.standardsRange[1], 3)}` : '—'}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Pearson r / Spearman ρ</div>
                <div className="metric-value" style={{ fontSize: 12.5 }}>
                  {fmtNum(lr.pearsonR, 4)} / {fmtNum(lr.spearmanRho, 4)}
                </div>
              </div>
            </div>
            <div className="helper-text" style={{ marginTop: 6 }}>
              R² near 1 does not prove linearity. Check the curvature warning and the %recovery of the standards below.
            </div>
          </>
        ) : (
          <div className="guardrail-item info">
            <div className="guardrail-title">Ready for standard curve data</div>
            <div className="guardrail-detail">{lr?.message || 'Enter X standards in column 1 and Y readings in columns 2+.'}</div>
          </div>
        )}
      </div>
      <WarningsCard warnings={lr?.warnings} />
      {lr?.success && <BackCalcCard backCalc={lr.backCalc} xLabel="Concentration" recovery={lr.recovery} onInterpolatedPoint={onInterpolatedPoint} />}
    </>
  );
};

/** Copy-ready methods and results sentences */
export const MethodsCard: React.FC<{ project: ExperimentProject; bundle: AnalysisBundle }> = ({ project, bundle }) => {
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => methodsAndResults(project, bundle), [project, bundle]);
  if (!text) return null;
  const all = `Statistical methods. ${text.methods}\n\nResults. ${text.results}`;
  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">Methods &amp; results text</div>
        <button
          className="btn btn-sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(all);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            } catch {
              // clipboard unavailable
            }
          }}
        >
          {copied ? <Check size={13} color="var(--success)" /> : <Copy size={13} />}
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <div className="guardrail-detail" style={{ color: 'var(--text-primary)', lineHeight: 1.55 }}>
        <p style={{ margin: '0 0 8px' }}>
          <strong>Statistical methods.</strong> {text.methods}
        </p>
        <p style={{ margin: 0 }}>
          <strong>Results.</strong> {text.results}
        </p>
      </div>
    </div>
  );
};
