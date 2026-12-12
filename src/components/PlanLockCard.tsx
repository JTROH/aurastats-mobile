import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardList, Lock, TriangleAlert } from 'lucide-react';
import { runAnalysis, type AnalysisBundle } from '../core/pipeline';
import {
  buildPlan,
  canLockPlan,
  planDeviations,
  nPlanText,
  planIntact,
  planSettings,
  settingLabel,
  settingValue,
  type LockedPlan,
} from '../core/planLock';
import { hasFirstLook } from '../core/stepLog';
import type { ExperimentProject } from '../core/types';

interface PlanLockCardProps {
  project: ExperimentProject;
  bundle: AnalysisBundle;
  /** All projects, to offer the n from a sample-size plan */
  projects: ExperimentProject[];
  onLock: (plan: LockedPlan) => void;
  /** Called when the lock form opens or closes: the first-look timer waits while it is open */
  onFormOpenChange?: (open: boolean) => void;
}

const time = (at: number) =>
  new Date(at).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * Analysis plan: lock the test, settings, planned n and exclusion rule before looking at results.
 * After the lock, the card lists every deviation from the plan.
 */
export const PlanLockCard: React.FC<PlanLockCardProps> = ({ project, bundle, projects, onLock, onFormOpenChange }) => {
  const [open, setOpen] = useState(false);
  const [primary, setPrimary] = useState('');
  const [plannedN, setPlannedN] = useState('');
  const [source, setSource] = useState('');
  const [rule, setRule] = useState('');
  const [busy, setBusy] = useState(false);
  const [intact, setIntact] = useState<boolean | null>(null);

  const plan = project.plan;
  const looked = hasFirstLook(project);

  // Sample-size plans in this app that can supply the planned n
  const sizePlans = useMemo(
    () =>
      projects
        .filter((p) => p.mode === 'power')
        .map((p) => {
          const r = runAnalysis(p).power;
          return { id: p.id, title: p.title, n: r?.requiredNPerGroup, enrol: r?.adjustedNPerGroup };
        })
        .filter((p): p is { id: string; title: string; n: number; enrol: number | undefined } => typeof p.n === 'number' && Number.isFinite(p.n) && p.n > 0),
    [projects]
  );

  // The first-look timer waits while the form is open (see App.tsx)
  const formShown = open && !project.plan && canLockPlan(project.mode);
  useEffect(() => {
    onFormOpenChange?.(formShown);
  }, [formShown, onFormOpenChange]);
  useEffect(() => () => onFormOpenChange?.(false), [onFormOpenChange]);

  useEffect(() => {
    let live = true;
    setIntact(null);
    if (plan) planIntact(plan).then((ok) => live && setIntact(ok));
    return () => {
      live = false;
    };
  }, [plan]);

  // Reset the form when the user switches project
  useEffect(() => {
    setOpen(false);
    setPrimary('');
    setPlannedN('');
    setSource('');
    setRule('');
  }, [project.id]);

  const dev = useMemo(() => (plan ? planDeviations(plan, project, bundle) : null), [plan, project, bundle]);

  if (!canLockPlan(project.mode)) return null;

  const lock = async () => {
    setBusy(true);
    try {
      const sp = sizePlans.find((s) => s.id === source);
      const n = plannedN.trim() === '' ? null : Number(plannedN);
      const next = await buildPlan(
        project,
        {
          primaryComparison: primary,
          plannedN: n,
          plannedNMax: sp && typeof sp.enrol === 'number' ? sp.enrol : null,
          plannedNSource: sp ? { projectId: sp.id, title: sp.title } : null,
          exclusionRule: rule,
        },
        Date.now()
      );
      onLock(next);
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const nowSettings = planSettings(project);

  return (
    <div className="card plan-card">
      <div className="card-header">
        <div className="card-title">
          {plan ? <Lock size={16} color="var(--accent)" /> : <ClipboardList size={16} color="var(--accent)" />}
          Analysis plan
        </div>
        {plan && (
          <span className={`plan-badge ${dev?.none ? 'ok' : 'warn'}`}>
            {dev?.none ? 'No deviations' : `${(dev?.settings.length ?? 0) + (dev?.data.length ?? 0) + (dev?.addedColumns.length ?? 0) + (dev?.n && (dev.n.short.length || dev.n.over.length) ? 1 : 0)} deviation(s)`}
          </span>
        )}
      </div>

      {!plan && !open && (
        <>
          <div className="helper-text">
            Not locked. Lock your plan before you look at the results. After the lock, the app reports every change from
            the plan, and the Methods text says so.
          </div>
          {looked && (
            <div className="helper-text plan-warn">
              <TriangleAlert size={13} /> Results were already seen. A plan locked now is marked "locked after results were
              seen".
            </div>
          )}
          <button className="btn btn-sm" style={{ marginTop: 10 }} onClick={() => setOpen(true)}>
            <Lock size={13} /> Lock a plan…
          </button>
        </>
      )}

      {!plan && open && (
        <div className="plan-form">
          <div className="metric-label">These settings will be locked</div>
          <ul className="plan-list">
            {Object.keys(nowSettings).map((k) => (
              <li key={k}>
                <span>{settingLabel(k)}</span>
                <span>{settingValue(k, nowSettings[k])}</span>
              </li>
            ))}
          </ul>

          <label>
            <div className="metric-label">Primary comparison (optional)</div>
            <input
              className="text-input"
              value={primary}
              maxLength={200}
              placeholder="e.g. Compound A vs Control"
              onChange={(e) => setPrimary(e.target.value)}
            />
          </label>

          <label>
            <div className="metric-label">Planned n per group (optional)</div>
            <div className="plan-row">
              <input
                className="text-input"
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={plannedN}
                placeholder="e.g. 6"
                onChange={(e) => {
                  setPlannedN(e.target.value);
                  setSource('');
                }}
              />
              {sizePlans.length > 0 && (
                <select
                  className="select-input"
                  aria-label="Take the planned n from a sample-size plan"
                  value={source}
                  onChange={(e) => {
                    const sp = sizePlans.find((s) => s.id === e.target.value);
                    setSource(e.target.value);
                    if (sp) setPlannedN(String(sp.n));
                  }}
                >
                  <option value="">From a sample-size plan…</option>
                  {sizePlans.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} (n = {s.n}{s.enrol && s.enrol > s.n ? `, enroll ${s.enrol}` : ''})
                    </option>
                  ))}
                </select>
              )}
            </div>
          </label>

          <label>
            <div className="metric-label">Exclusion rule (optional)</div>
            <textarea
              className="text-input"
              rows={2}
              maxLength={500}
              value={rule}
              placeholder="e.g. Exclude a well only for a recorded pipetting error or Ct > 35"
              onChange={(e) => setRule(e.target.value)}
            />
          </label>

          {looked && (
            <div className="helper-text plan-warn">
              <TriangleAlert size={13} /> Results were already seen. This plan will be marked "locked after results were
              seen".
            </div>
          )}
          <div className="helper-text">The plan cannot be changed after the lock. Later changes are reported as deviations.</div>
          <div className="divider-row" style={{ gap: 8 }}>
            <button className="btn btn-sm btn-primary" disabled={busy} onClick={lock}>
              <Lock size={13} /> Lock plan
            </button>
            <button className="btn btn-sm" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {plan && dev && (
        <div className="plan-locked">
          <div className="helper-text">
            Locked {time(plan.lockedAt)} · {plan.afterFirstLook ? 'after results were seen' : 'before results were seen'}
            {intact === false && <strong className="plan-bad"> · Plan fingerprint does not match: the stored plan was changed.</strong>}
          </div>
          <ul className="plan-list">
            {plan.primaryComparison && (
              <li>
                <span>Primary comparison</span>
                <span>{plan.primaryComparison}</span>
              </li>
            )}
            {plan.plannedN && (
              <li>
                <span>Planned n per group</span>
                <span>
                  {nPlanText(plan)}
                  {plan.plannedNSource ? ` (from "${plan.plannedNSource.title}")` : ''}
                </span>
              </li>
            )}
            {plan.exclusionRule && (
              <li>
                <span>Exclusion rule</span>
                <span>{plan.exclusionRule}</span>
              </li>
            )}
          </ul>

          {dev.none ? (
            <div className="guardrail-item pass" role="status">
              <div className="guardrail-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={15} color="var(--success)" /> No deviations from the plan
              </div>
            </div>
          ) : (
            <div className="guardrail-item warn" role="status">
              <div className="guardrail-title">Deviations from the plan</div>
              <ul className="plan-dev-list">
                {dev.settings.map((s) => (
                  <li key={s.path}>
                    {s.label}: {settingValue(s.path, s.planned)} → {settingValue(s.path, s.actual)}
                  </li>
                ))}
                {dev.data.map((d, i) => (
                  <li key={`${d.at}-${i}`}>
                    {d.text}
                    {d.afterFirstLook ? ' · after the first look' : ''}
                  </li>
                ))}
                {dev.addedColumns.length > 0 && <li>Added after the lock: {dev.addedColumns.join(', ')}</li>}
                {dev.n && (dev.n.short.length > 0 || dev.n.over.length > 0) && (
                  <li>
                    n planned {nPlanText(plan)} per group; achieved {dev.n.groups.map((g) => `${g.name} ${g.n}`).join(', ')}
                  </li>
                )}
              </ul>
            </div>
          )}
          <div className="helper-text" style={{ marginTop: 6 }}>
            The plan is a record on this device, not tamper-proof.
          </div>
        </div>
      )}
    </div>
  );
};
