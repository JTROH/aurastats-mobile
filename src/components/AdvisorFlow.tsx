import React, { useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, Compass, FilePlus2, X } from 'lucide-react';
import {
  AVERAGE_WELLS_TEXT,
  averageWellsFirst,
  advisorCounterfactuals,
  advisorLayout,
  advisorOutcomeLabel,
  advisorProgress,
  advisorSetup,
  FACT_TEXT,
  HANDOFF_TEXT,
  INTERVIEW_TEXT,
  isSetting,
  LEAF_TEXT,
  MODE_LEAF_TEXT,
  plannedNHints,
  SETTING_TEXT,
  TEST_ASSUMES,
  UNSURE,
  UNSURE_TEXT,
  UNSURE_UNIT_TWOWAY,
  walkAdvisor,
  type AdvisorSetup,
  type Answers,
  type InterviewKey,
  type SettingKey,
  type WalkResult,
} from '../core/decision';

interface AdvisorFlowProps {
  onClose: () => void;
  onCreate: (setup: AdvisorSetup, answers: Answers) => void;
}

const UNSURE_SETTING_TEXT: Partial<Record<SettingKey, string>> = {
  wells: 'Wells per sample: not set. Set "Wells per biological sample" in the project before you analyse.',
  scale: 'Assumed: a difference in units (linear scale). You can switch to the log scale in the project.',
};

/** The answer to one interview key, in words */
function answerText(key: InterviewKey, value: string): string {
  if (value === UNSURE) return 'not sure';
  if (isSetting(key)) {
    const t = SETTING_TEXT[key];
    if (t.kind === 'choice') return t.answers?.[value]?.label ?? value;
    if (value === '') return 'skipped';
    return key === 'wells' ? `${value} wells per sample` : value;
  }
  return INTERVIEW_TEXT[key].answers[value]?.label ?? value;
}

const MATCHED_N_QUESTION = 'How many subjects or blocks do you plan?';

function questionText(key: InterviewKey, matched = false): string {
  if (key === 'plannedN' && matched) return MATCHED_N_QUESTION;
  return isSetting(key) ? SETTING_TEXT[key].question : INTERVIEW_TEXT[key].question;
}

/**
 * The Method Advisor: one question per screen, then the recommendation. Only questions on the live
 * path of the decision tree are asked (docs/method-advisor-plan.md, section 4.2).
 */
export const AdvisorFlow: React.FC<AdvisorFlowProps> = ({ onClose, onCreate }) => {
  const [answers, setAnswers] = useState<Answers>({});
  const [history, setHistory] = useState<InterviewKey[]>([]);
  const [editKey, setEditKey] = useState<InterviewKey | null>(null);
  const [learnOpen, setLearnOpen] = useState(false);
  const [draft, setDraft] = useState('');

  const walk = walkAdvisor(answers);
  const current = editKey ?? walk.next ?? null;
  const progress = advisorProgress(answers);

  const answer = (key: InterviewKey, value: string) => {
    setAnswers((a) => ({ ...a, [key]: value }));
    if (editKey) setEditKey(null);
    else setHistory((h) => [...h, key]);
    setLearnOpen(false);
    setDraft('');
  };

  const back = () => {
    setLearnOpen(false);
    setDraft('');
    if (editKey) {
      setEditKey(null);
      return;
    }
    const last = history[history.length - 1];
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    setAnswers((a) => {
      const next = { ...a };
      delete next[last];
      return next;
    });
  };

  const edit = (key: InterviewKey) => {
    setLearnOpen(false);
    setDraft(answers[key] && answers[key] !== UNSURE ? String(answers[key]) : '');
    setEditKey(key);
  };

  const pct = progress.total ? Math.round((100 * progress.done) / progress.total) : 0;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Method Advisor">
      <div className="modal-sheet advisor-sheet" style={{ maxWidth: 640 }}>
        <div className="modal-header">
          <div className="card-title">
            <Compass size={17} color="var(--accent)" />
            Plan your analysis
          </div>
          <button className="btn btn-icon" onClick={onClose} aria-label="Close the advisor">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div
            className="progress-track"
            role="progressbar"
            aria-label="Advisor progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={current ? pct : 100}
          >
            <div className="progress-fill" style={{ width: `${current ? pct : 100}%` }} />
          </div>
          {current ? (
            <QuestionView
              key={current}
              qKey={current}
              value={answers[current]}
              learnOpen={learnOpen}
              onToggleLearn={() => setLearnOpen((v) => !v)}
              draft={draft}
              onDraft={setDraft}
              onAnswer={(v) => answer(current, v)}
              matched={walk.path.some((s) => s.fact === 'structure' && s.value !== 'independent')}
            />
          ) : (
            <Recommendation answers={answers} walk={walk} onEdit={edit} />
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button className="btn" onClick={back} disabled={!editKey && history.length === 0}>
            <ArrowLeft size={14} /> {editKey ? 'Cancel' : 'Back'}
          </button>
          {!current &&
            (() => {
              const setup = advisorSetup(answers);
              return setup ? (
                <button className="btn btn-primary" onClick={() => onCreate(setup, answers)}>
                  <FilePlus2 size={14} /> Create project with this setup
                </button>
              ) : (
                <button className="btn btn-primary" onClick={onClose}>
                  Done
                </button>
              );
            })()}
        </div>
      </div>
    </div>
  );
};

const QuestionView: React.FC<{
  qKey: InterviewKey;
  value: string | undefined;
  learnOpen: boolean;
  onToggleLearn: () => void;
  draft: string;
  onDraft: (v: string) => void;
  onAnswer: (v: string) => void;
  matched: boolean;
}> = ({ qKey, value, learnOpen, onToggleLearn, draft, onDraft, onAnswer, matched }) => {
  const setting = isSetting(qKey) ? SETTING_TEXT[qKey] : null;
  const fact = isSetting(qKey) ? null : INTERVIEW_TEXT[qKey];
  const text = setting ?? fact!;
  const question = questionText(qKey, matched);
  const num = Number(draft);
  const numberOk =
    setting?.kind === 'number' &&
    draft.trim() !== '' &&
    Number.isFinite(num) &&
    (setting.min === undefined || (setting.min === 0 ? num > 0 : num >= setting.min)) &&
    (setting.max === undefined || num <= setting.max) &&
    (!setting.integer || Number.isInteger(num));
  const choices: [string, { label: string; help?: string }][] = fact
    ? Object.entries(fact.answers).map(([v, a]) => [v, { label: a.label, help: a.help }])
    : setting?.kind === 'choice'
      ? Object.entries(setting.answers ?? {})
      : [];
  const offerUnsure = fact ? true : !!setting?.unsure;

  return (
    <div className="advisor-question">
      <h2 className="advisor-q-title">{question}</h2>
      <div className="helper-text">{text.whyWeAsk}</div>
      <button type="button" className="btn btn-sm advisor-learn" aria-expanded={learnOpen} onClick={onToggleLearn}>
        {learnOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} Learn more
      </button>
      {learnOpen && <div className="advisor-learn-text">{text.learnMore}</div>}

      {choices.length > 0 && (
        <div className="advisor-choices">
          {choices.map(([v, a]) => (
            <button
              key={v}
              type="button"
              className={`advisor-choice ${value === v ? 'selected' : ''}`}
              aria-label={a.help ? `${a.label}. ${a.help}` : a.label}
              aria-pressed={value === v}
              onClick={() => onAnswer(v)}
            >
              <span className="advisor-choice-label">{a.label}</span>
              {a.help && <span className="advisor-choice-help">{a.help}</span>}
            </button>
          ))}
        </div>
      )}

      {setting?.kind === 'number' && (
        <div className="advisor-number">
          {setting.picks && (
            <div className="advisor-picks">
              {setting.picks.map((p) => (
                <button key={p} type="button" className={`btn ${value === String(p) ? 'btn-primary' : ''}`} onClick={() => onAnswer(String(p))}>
                  {p}
                </button>
              ))}
            </div>
          )}
          <div className="advisor-number-row">
            <input
              className="text-input"
              inputMode="decimal"
              aria-label={question}
              placeholder={setting.placeholder ?? (setting.picks ? 'Another number' : '')}
              value={draft}
              onChange={(e) => onDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && numberOk) onAnswer(String(num));
              }}
            />
            <button type="button" className="btn btn-primary" disabled={!numberOk} onClick={() => onAnswer(String(num))}>
              Continue
            </button>
          </div>
          {setting.optional && (
            <button type="button" className="btn advisor-unsure" onClick={() => onAnswer('')}>
              Skip this question
            </button>
          )}
        </div>
      )}

      {offerUnsure && (
        <button type="button" className={`btn advisor-unsure ${value === UNSURE ? 'selected' : ''}`} onClick={() => onAnswer(UNSURE)}>
          I'm not sure
        </button>
      )}
    </div>
  );
};

const Recommendation: React.FC<{ answers: Answers; walk: WalkResult; onEdit: (k: InterviewKey) => void }> = ({ answers, walk, onEdit }) => {
  const o = walk.outcome!;
  const title = advisorOutcomeLabel(o);
  const handoff = o.kind === 'handoff' ? HANDOFF_TEXT[o.id] : null;
  const reason = o.kind === 'mode' ? MODE_LEAF_TEXT[o.id].reason : o.kind === 'test' ? LEAF_TEXT[o.id].reason : handoff!.why;
  const assumes = o.kind === 'mode' ? MODE_LEAF_TEXT[o.id].assumes : o.kind === 'test' ? TEST_ASSUMES[o.test] ?? [] : [];
  const notes = o.kind === 'test' ? LEAF_TEXT[o.id].notes ?? [] : [];
  const layout = advisorLayout(answers);
  const setup = advisorSetup(answers);
  const counterfactuals = advisorCounterfactuals(answers);
  const matched = walk.path.some((s) => s.fact === 'structure' && s.value !== 'independent');
  const n = Number(answers.plannedN);
  const hints = answers.plannedN ? plannedNHints(o, n, 0.05, matched) : [];
  const assumed = [
    ...walk.path.filter((s) => s.unsure).map((s) => (s.fact === 'unitMatch' && s.tree === 'advisor' ? UNSURE_UNIT_TWOWAY : UNSURE_TEXT[s.fact])),
    ...walk.settings.filter((s) => answers[s] === UNSURE && UNSURE_SETTING_TEXT[s]).map((s) => UNSURE_SETTING_TEXT[s]!),
    ...(walk.askComparisons && answers.comparisons === UNSURE ? [UNSURE_TEXT.comparisons] : []),
  ];
  // In the order they were asked: wells straight after the unit question, the other settings at the end
  const stepKeys: InterviewKey[] = [
    ...walk.path.flatMap((s): InterviewKey[] => (s.fact === 'unitMatch' && walk.settings.includes('wells') ? [s.fact, 'wells'] : [s.fact])),
    ...(walk.askComparisons ? (['comparisons'] as InterviewKey[]) : []),
    ...walk.settings.filter((k) => k !== 'wells'),
  ];

  return (
    <div className="advisor-rec">
      <div className="metric-label">{handoff ? 'Use another method' : o.kind === 'test' ? 'Recommended test (Compare Groups)' : 'Recommended analysis'}</div>
      <h2 className="advisor-rec-title">{title}</h2>
      <div className="helper-text" style={{ fontSize: 13 }}>
        {reason}
      </div>

      {assumed.length > 0 && (
        <div className="guardrail-item info" style={{ marginTop: 10, marginBottom: 0 }}>
          <div className="guardrail-title">Assumed, because you were not sure</div>
          <ul className="why-list">
            {assumed.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}

      {averageWellsFirst(walk) && (
        <div className="guardrail-item warn" style={{ marginTop: 10, marginBottom: 0 }}>
          <div className="guardrail-title">Average the wells first</div>
          <div className="guardrail-detail">{AVERAGE_WELLS_TEXT}</div>
        </div>
      )}

      {hints.map((h) => (
        <div key={h.text} className={`guardrail-item ${h.level}`} style={{ marginTop: 10, marginBottom: 0 }}>
          <div className="guardrail-detail">{h.text}</div>
        </div>
      ))}

      {handoff && (
        <div className="guardrail-item warn" style={{ marginTop: 10, marginBottom: 0 }}>
          <div className="guardrail-title">AuraStats does not run this method. Where to run it:</div>
          <ul className="why-list">
            {handoff.where.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <div className="guardrail-detail" style={{ marginTop: 6 }}>
            {handoff.exportHint}
            {setup ? ' You can still enter the data here and export it.' : ''}
          </div>
        </div>
      )}

      {layout && (
        <div className="why-section advisor-section">
          <div className="metric-label">Data layout</div>
          {layout.columns.length > 0 && (
            <div className="advisor-layout" aria-label="Columns of the data table">
              {layout.columns.map((c) => (
                <span key={c} className="advisor-col">
                  {c}
                </span>
              ))}
            </div>
          )}
          <div className="helper-text" style={{ marginTop: 6 }}>
            {layout.note}
          </div>
        </div>
      )}

      <div className="why-section advisor-section">
        <div className="metric-label">Your answers (tap one to change it)</div>
        <ol className="advisor-steps">
          {stepKeys.map((k) => {
            const v = answers[k];
            const step = walk.path.find((s) => s.fact === k);
            const consequence = step && !step.unsure && step.tree === 'compare' && k in FACT_TEXT ? FACT_TEXT[k as keyof typeof FACT_TEXT].answers[step.value]?.consequence : undefined;
            return (
              <li key={k}>
                <button
                  type="button"
                  className="advisor-step"
                  aria-label={`Change: ${questionText(k, matched)} ${v === undefined ? '' : answerText(k, v)}`}
                  onClick={() => onEdit(k)}
                >
                  <span className="why-question">{questionText(k, matched)}</span>{' '}
                  <strong>{v === undefined ? '' : answerText(k, v)}</strong>
                  {v === UNSURE && step && <span className="why-prov"> assumed: {INTERVIEW_TEXT[step.fact].answers[step.value].short}</span>}
                  {consequence && <span className="helper-text advisor-step-cons">{consequence}</span>}
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {assumes.length > 0 && (
        <div className="why-section advisor-section">
          <div className="metric-label">What it assumes, and how the app checks it</div>
          <ul className="why-list">
            {assumes.map((a) => (
              <li key={a.assumption}>
                <strong>{a.assumption}.</strong> {a.check}
              </li>
            ))}
          </ul>
        </div>
      )}

      {notes.length > 0 && (
        <div className="why-section advisor-section">
          <div className="metric-label">Good to know</div>
          <ul className="why-list">
            {notes.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="why-section advisor-section">
        <div className="metric-label">What would change this recommendation</div>
        {counterfactuals.length ? (
          <ul className="why-list">
            {counterfactuals.map((c) => (
              <li key={`${c.fact}-${c.ifValue}`}>{c.text}</li>
            ))}
          </ul>
        ) : (
          <div className="helper-text">No other answer changes it.</div>
        )}
      </div>

      {!setup && !handoff && <div className="helper-text" style={{ marginTop: 10 }}>No project is needed for this.</div>}
      {!setup && handoff && <div className="helper-text" style={{ marginTop: 10 }}>No AuraStats project fits this design, so there is nothing to create.</div>}
    </div>
  );
};
