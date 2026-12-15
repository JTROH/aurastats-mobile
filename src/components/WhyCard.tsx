import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Lightbulb } from 'lucide-react';
import type { DecisionTrace, Provenance } from '../core/decision';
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

/** One line per check group: "Design checks: 2 (1 warning)" */
function checkSummary(items: GuardrailItem[]): string[] {
  return TOPIC_ORDER.map((t) => {
    const its = items.filter((g) => g.topic === t);
    if (!its.length) return '';
    const warns = its.filter((g) => g.level === 'warn').length;
    return `${TOPIC_LABEL[t]}: ${its.length}${warns ? ` (${warns} warning${warns > 1 ? 's' : ''})` : ''}`;
  }).filter(Boolean);
}

/** "Why this test?": the decision-tree path behind the recommendation, and what would change it */
export const WhyCard: React.FC<{ trace: DecisionTrace; guardrails: GuardrailItem[] }> = ({ trace, guardrails }) => {
  const [open, setOpen] = useState(false);
  const checks = checkSummary(guardrails);
  return (
    <div className="card why-card">
      <div className="card-header">
        <div className="card-title">
          <Lightbulb size={16} color="var(--accent)" />
          Why this test?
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
      {trace.outcome.kind === 'handoff' && (
        <div className="guardrail-item warn why-handoff" style={{ marginTop: 8, marginBottom: 0 }}>
          <div className="guardrail-title">Use {trace.outcome.method}</div>
          <div className="guardrail-detail">
            AuraStats does not run this method. Where to run it:
            <ul className="why-list">
              {trace.outcome.where.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            <div style={{ marginTop: 6 }}>{trace.outcome.exportHint}</div>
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
            <div className="metric-label">How the test was picked</div>
            <ol className="why-steps">
              {trace.steps.map((s) => (
                <li key={s.nodeId}>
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
                  <span className="why-question">{trace.outcome.kind === 'handoff' ? 'Hand-off' : 'Result'}</span> <strong>{trace.testName}</strong>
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
                  <li key={`${c.fact}-${c.ifValue}`}>{c.text}</li>
                ))}
              </ul>
            ) : (
              <div className="helper-text">No other answer on this path changes the test.</div>
            )}
          </div>

          <div className="why-section">
            <div className="metric-label">Checks</div>
            <div className="helper-text">
              {checks.length ? `${checks.join(' · ')}. Details are in Guardrails & Assumptions below.` : 'No checks to show.'} The checks never switch the test.
            </div>
          </div>

          <div className="helper-text why-version">Decision tree {trace.treeVersion}</div>
        </div>
      )}
    </div>
  );
};
