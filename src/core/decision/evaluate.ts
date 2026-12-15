/**
 * Walk the decision tree. evaluate() is a pure function of the facts: it returns the outcome
 * (a leaf with a test, or a hand-off) and the path. buildTrace() adds the explanation the
 * "Why this test?" card and the Methods text show.
 */
import type { GroupTestChoice } from '../types';
import { FACT_DOMAINS, type DesignFacts, type FactKey, type FactProvenance, type FactValue, type Provenance } from './facts';
import { FACT_TEXT, HANDOFF_TEXT, LEAF_TEXT } from './content';
import { testLabel } from './labels';
import { COMPARE_TREE, type DecisionTree, type OutcomeNode } from './tree';

export interface DecisionStep {
  nodeId: string;
  fact: FactKey;
  value: FactValue;
  provenance: Provenance;
  question: string;
  answer: string;
  consequence: string;
}

export interface Counterfactual {
  fact: FactKey;
  ifValue: FactValue;
  /** The outcome node that answer leads to */
  outcomeId: string;
  /** The test it gives, when it is a leaf */
  test?: GroupTestChoice;
  text: string;
}

export type DecisionOutcome =
  | { kind: 'leaf'; leafId: string; test: GroupTestChoice; menu: GroupTestChoice[] }
  | { kind: 'handoff'; handoffId: string; method: string; why: string; where: string[]; exportHint: string };

export interface DecisionTrace {
  treeVersion: string;
  facts: DesignFacts;
  steps: DecisionStep[];
  outcome: DecisionOutcome;
  /** Recommended test, or the hand-off method, in words */
  testName: string;
  /** One line: "Welch's t-test, because: independent · 2 groups · linear scale" */
  summary: string;
  reason: string;
  /** Settings that shape the analysis but not the choice of test (scale, wells, α, follow-up comparisons) */
  modifiers: { id: string; text: string }[];
  notes: string[];
  counterfactuals: Counterfactual[];
  /** Methods sentence for the test actually used ('' for a hand-off with no test run) */
  justification: string;
  /** Set when the scientist picked a different test by hand */
  overriddenBy?: GroupTestChoice;
  overrideText?: string;
}

const MAX_STEPS = 64;

export interface Evaluation {
  outcome: OutcomeNode;
  path: { nodeId: string; fact: FactKey; value: FactValue }[];
}

/** Walk from the root to a leaf or hand-off. Throws if the tree is broken (tests make sure it is not). */
export function evaluate(facts: DesignFacts, tree: DecisionTree = COMPARE_TREE): Evaluation {
  const path: Evaluation['path'] = [];
  let id = tree.root;
  for (let i = 0; i < MAX_STEPS; i++) {
    const node = tree.nodes[id];
    if (!node) throw new Error(`Decision tree: unknown node "${id}"`);
    if (node.kind !== 'ask') return { outcome: node, path };
    const value = facts[node.fact];
    const branch = node.branches.find((b) => b.value === value);
    if (!branch) throw new Error(`Decision tree: node "${id}" has no branch for ${node.fact} = ${String(value)}`);
    path.push({ nodeId: id, fact: node.fact, value });
    id = branch.next;
  }
  throw new Error('Decision tree: path too long (a cycle?)');
}

/** The test of a leaf, or the method of a hand-off, in words */
export function outcomeLabel(o: OutcomeNode): string {
  return o.kind === 'leaf' ? testLabel(o.test) : HANDOFF_TEXT[o.id].method;
}

/** Two outcomes give the same analysis (the same test, or the same hand-off) */
const sameOutcome = (a: OutcomeNode, b: OutcomeNode) =>
  a.kind === 'leaf' && b.kind === 'leaf' ? a.test === b.test : a.kind === 'handoff' && b.kind === 'handoff' ? a.id === b.id : false;

/** Every alternative answer on the path that would change the outcome */
export function counterfactuals(facts: DesignFacts, tree: DecisionTree = COMPARE_TREE): Counterfactual[] {
  const { outcome, path } = evaluate(facts, tree);
  const out: Counterfactual[] = [];
  for (const step of path) {
    for (const alt of FACT_DOMAINS[step.fact] as readonly FactValue[]) {
      if (alt === step.value) continue;
      const other = evaluate({ ...facts, [step.fact]: alt } as DesignFacts, tree).outcome;
      if (sameOutcome(other, outcome)) continue;
      const lead = FACT_TEXT[step.fact].answers[alt].ifText;
      out.push({
        fact: step.fact,
        ifValue: alt,
        outcomeId: other.id,
        ...(other.kind === 'leaf' ? { test: other.test } : {}),
        text: other.kind === 'leaf' ? `${lead}, you would get ${testLabel(other.test)}.` : `${lead}, the app would point you to ${outcomeLabel(other)}.`,
      });
    }
  }
  return out;
}

export interface TraceExtras {
  provenance: FactProvenance;
  transform: 'none' | 'log10';
  techReps: number;
  alpha: number;
  ciPercent: string;
  /** The test the scientist picked ('auto' = follow the recommendation) */
  selectedTest: GroupTestChoice;
  /** The test that actually ran ('auto' when nothing ran, as for a hand-off) */
  effectiveTest: GroupTestChoice;
}

export function buildTrace(facts: DesignFacts, extras: TraceExtras, tree: DecisionTree = COMPARE_TREE): DecisionTrace {
  const { outcome, path } = evaluate(facts, tree);
  const steps: DecisionStep[] = path.map((s) => {
    const t = FACT_TEXT[s.fact];
    return {
      ...s,
      provenance: extras.provenance[s.fact],
      question: t.question,
      answer: t.answers[s.value].short,
      consequence: t.answers[s.value].consequence,
    };
  });
  const isLog = extras.transform === 'log10';
  const name = outcomeLabel(outcome);
  const because = [
    ...path.filter((s) => !FACT_TEXT[s.fact].answers[s.value].quiet).map((s) => FACT_TEXT[s.fact].answers[s.value].short),
    ...(outcome.kind === 'leaf' ? [isLog ? 'log scale' : 'linear scale'] : []),
  ].join(' · ');
  const cfs = counterfactuals(facts, tree);

  if (outcome.kind === 'handoff') {
    const h = HANDOFF_TEXT[outcome.id];
    const ran = extras.effectiveTest !== 'auto';
    return {
      treeVersion: tree.version,
      facts,
      steps,
      outcome: { kind: 'handoff', handoffId: outcome.id, method: h.method, why: h.why, where: h.where, exportHint: h.exportHint },
      testName: name,
      summary: `Not analysed here: use ${name}, because: ${because}`,
      reason: h.why,
      modifiers: [],
      notes: [],
      counterfactuals: cfs,
      justification: ran ? `${testLabel(extras.effectiveTest)} was chosen by the analyst although the design called for ${name}.` : '',
      ...(ran
        ? {
            overriddenBy: extras.effectiveTest,
            overrideText: `You chose ${testLabel(extras.effectiveTest)}. For this design the app recommends ${name}, which it does not run. ${h.why}`,
          }
        : {}),
    };
  }

  const leafText = LEAF_TEXT[outcome.id];
  const followUp =
    facts.k === '3+' && leafText.followUp && !path.some((s) => s.fact === 'comparisons')
      ? [{ id: 'comparisons', text: leafText.followUp[facts.comparisons] }]
      : [];
  const modifiers = [
    {
      id: 'scale',
      text: isLog
        ? 'Log scale: the test runs on log10 values, and differences are reported as ratios of geometric means.'
        : 'Linear scale: differences are reported in the raw units.',
    },
    ...(extras.techReps > 1
      ? [{ id: 'wells', text: `${extras.techReps} wells per biological sample are averaged first, so n counts samples, not wells.` }]
      : []),
    ...followUp,
    { id: 'alpha', text: `α = ${extras.alpha}: a result is called significant when p < ${extras.alpha}, and CIs are ${extras.ciPercent}%.` },
  ];
  const overridden = extras.selectedTest !== 'auto' && extras.effectiveTest === extras.selectedTest && extras.selectedTest !== outcome.test;

  return {
    treeVersion: tree.version,
    facts,
    steps,
    outcome: { kind: 'leaf', leafId: outcome.id, test: outcome.test, menu: ['auto', ...outcome.menu] },
    testName: name,
    summary: `${name}, because: ${because}`,
    reason: leafText.reason,
    modifiers,
    notes: leafText.notes ?? [],
    counterfactuals: cfs,
    justification: overridden
      ? `${testLabel(extras.effectiveTest)} was chosen by the analyst; the design-based default was ${name}.`
      : leafText.justification,
    ...(overridden
      ? {
          overriddenBy: extras.effectiveTest,
          overrideText: `You chose ${testLabel(extras.effectiveTest)}. For this design the recommendation is ${name}. ${leafText.reason}`,
        }
      : {}),
  };
}
