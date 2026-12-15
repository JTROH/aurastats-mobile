/**
 * What the "Why this test?" / "Why this analysis?" card shows. Compare Groups builds it from the
 * decision trace (whyFromTrace); the other modes build it from their settings and the data
 * (core/modeTrace.ts). One shape, so one card renders both.
 */
import type { DecisionTrace } from './evaluate';
import type { Provenance } from './facts';

export interface WhyStep {
  key: string;
  question: string;
  answer: string;
  provenance: Provenance;
  consequence: string;
}

export interface WhyView {
  /** Card title */
  heading: string;
  /** Title of the path section */
  pathLabel: string;
  /** One line: "Welch's t-test, because: independent · 2 groups · linear scale" */
  summary: string;
  reason: string;
  steps: WhyStep[];
  /** Last line of the path: "Result" / "Hand-off" and what it is */
  resultLabel: string;
  resultName: string;
  modifiers: { id: string; text: string }[];
  notes: string[];
  counterfactuals: { key: string; text: string }[];
  /** Shown when no other answer changes the result */
  noCounterfactual: string;
  handoff?: { method: string; where: string[]; exportHint: string };
  overrideText?: string;
  /** "Decision tree compare-2" */
  version: string;
}

export function whyFromTrace(t: DecisionTrace): WhyView {
  return {
    heading: 'Why this test?',
    pathLabel: 'How the test was picked',
    summary: t.summary,
    reason: t.reason,
    steps: t.steps.map((s) => ({ key: s.nodeId, question: s.question, answer: s.answer, provenance: s.provenance, consequence: s.consequence })),
    resultLabel: t.outcome.kind === 'handoff' ? 'Hand-off' : 'Result',
    resultName: t.testName,
    modifiers: t.modifiers,
    notes: t.notes,
    counterfactuals: t.counterfactuals.map((c) => ({ key: `${c.fact}-${c.ifValue}`, text: c.text })),
    noCounterfactual: 'No other answer on this path changes the test.',
    ...(t.outcome.kind === 'handoff' ? { handoff: { method: t.outcome.method, where: t.outcome.where, exportHint: t.outcome.exportHint } } : {}),
    ...(t.overrideText ? { overrideText: t.overrideText } : {}),
    version: `Decision tree ${t.treeVersion}`,
  };
}
