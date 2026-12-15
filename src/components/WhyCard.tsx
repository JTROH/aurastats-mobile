import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Lightbulb } from 'lucide-react';
import type { Provenance, WhyView } from '../core/decision';
import type { GuardrailItem } from '../core/types';

const PROVENANCE_LABEL: Record<Provenance, string> = {
  declared: 'you set',
  detected: 'from your data',
  default: 'default',
};

export const TOPIC_LABEL: Record<NonNullable<GuardrailItem['topic']>, string> = {
  design: 'Design checks',
  assumption: 'Assumption diagnostics',
  data: 'Data quality',
};

const TOPIC_ORDER: NonNullable<GuardrailItem['topic']>[] = ['design', 'assumption', 'data'];

const countLine = (label: string, its: GuardrailItem[]) => {
  const warns = its.filter((g) => g.level === 'warn').length;
  return `${label}: ${its.length}${warns ? ` (${warns} warning${warns > 1 ? 's' : ''})` : ''}`;
};

/** One line per check group: "Design checks: 2 (1 warning)". Modes without topics get one line. */
function checkSummary(items: GuardrailItem[]): string[] {
  const grouped = TOPIC_ORDER.map((t) => {
    const its = items.filter((g) => g.topic === t);
    return its.length ? countLine(TOPIC_LABEL[t], its) : '';
  }).filter(Boolean);
  const other = items.filter((g) => !g.topic);
  return other.length ? [...grouped, countLine(grouped.length ? 'Other checks' : 'Checks', other)] : grouped;
}

/**
 * "Why this test?" (Compare Groups, from the decision tree) or "Why this analysis?" (the other
 * modes): the path behind the choice, and what would change it
 */
export const WhyCard: React.FC<{ view: WhyView; guardrails: GuardrailItem[]; checksWhere?: string }> = ({
  view: trace,
  guardrails,
  checksWhere = 'Guardrails & Assumptions below',
}) => {
  const [open, setOpen] = useState(false);
  const checks = checkSummary(guardrails);
  return (
    <div className="card why-card">
      <div className="card-header">
        <div className="card-title">
          <Lightbulb size={16} color="var(--accent)" />
          {trace.heading}
        </div>
        <button
          type="button"
          className="btn btn-sm why-toggle"
          aria-expanded={open}
          aria-controls="why-card-body"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          {open ? 'Hide' : 'Show the reasons'}
        </button>
      </div>

      <div className="why-summary">{trace.summary}</div>
      <div className="helper-text" style={{ marginTop: 4 }}>
        {trace.reason}
      </div>
      {trace.handoff && (
        <div className="guardrail-item warn why-handoff" style={{ marginTop: 8, marginBottom: 0 }}>
          <div className="guardrail-title">Use {trace.handoff.method}</div>
          <div className="guardrail-detail">
            AuraStats does not run this method. Where to run it:
            <ul className="why-list">
              {trace.handoff.where.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            <div style={{ marginTop: 6 }}>{trace.handoff.exportHint}</div>
          </div>
        </div>
      )}
      {trace.overrideText && (
        <div className="guardrail-item" style={{ marginTop: 8, marginBottom: 0 }}>
          <div className="guardrail-title">You picked a different test</div>
          <div className="guardrail-detail">{trace.overrideText}</div>
        </div>
      )}

      {open && (
        <div id="why-card-body" className="why-body">
          <div className="why-section">
            <div className="metric-label">{trace.pathLabel}</div>
            <ol className="why-steps">
              {trace.steps.map((s) => (
                <li key={s.key}>
                  <div>
                    <span className="why-question">{s.question}</span>{' '}
                    <strong>{s.answer}</strong>{' '}
                    <span className={`why-prov ${s.provenance}`}>{PROVENANCE_LABEL[s.provenance]}</span>
                  </div>
                  <div className="helper-text">{s.consequence}</div>
                </li>
              ))}
              <li>
                <div>
                  <span className="why-question">{trace.resultLabel}</span> <strong>{trace.resultName}</strong>
                </div>
              </li>
            </ol>
          </div>

          {trace.modifiers.length > 0 && (
          <div className="why-section">
            <div className="metric-label">Settings that shape the result, not the test</div>
            <ul className="why-list">
              {trace.modifiers.map((m) => (
                <li key={m.id}>{m.text}</li>
              ))}
            </ul>
          </div>
          )}

          {trace.notes.length > 0 && (
            <div className="why-section">
              <div className="metric-label">Good to know</div>
              <ul className="why-list">
                {trace.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="why-section">
            <div className="metric-label">What would change it</div>
            {trace.counterfactuals.length ? (
              <ul className="why-list">
                {trace.counterfactuals.map((c) => (
                  <li key={c.key}>{c.text}</li>
                ))}
              </ul>
            ) : (
              <div className="helper-text">{trace.noCounterfactual}</div>
            )}
          </div>

          <div className="why-section">
            <div className="metric-label">Checks</div>
            <div className="helper-text">
              {checks.length ? `${checks.join(' · ')}. Details are in ${checksWhere}.` : 'No checks to show.'} The checks never change the analysis.
            </div>
          </div>

          <div className="helper-text why-version">{trace.version}</div>
        </div>
      )}
    </div>
  );
};
