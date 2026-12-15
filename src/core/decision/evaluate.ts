/**
 * Walk the decision tree. evaluate() is a pure function of the facts: it returns the leaf and the
 * path. buildTrace() adds the explanation the "Why this test?" card and the Methods text show.
 */
import type { GroupTestChoice } from '../types';
import { FACT_DOMAINS, type DesignFacts, type FactKey, type FactProvenance, type FactValue, type Provenance } from './facts';
import { FACT_TEXT, LEAF_TEXT } from './content';
import { testLabel } from './labels';
import { COMPARE_TREE, type DecisionTree, type LeafNode } from './tree';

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
  test: GroupTestChoice;
  text: string;
}

export interface DecisionTrace {
  treeVersion: string;
  facts: DesignFacts;
  steps: DecisionStep[];
  outcome: { kind: 'leaf'; leafId: string; test: GroupTestChoice; menu: GroupTestChoice[] };
  /** Recommended test, in words */
  testName: string;
  /** One line: "Welch's t-test, because: independent · 2 groups · linear scale" */
  summary: string;
  reason: string;
  /** Settings that shape the analysis but not the choice of test (scale, wells, α) */
  modifiers: { id: string; text: string }[];
  notes: string[];
  counterfactuals: Counterfactual[];
  /** Methods sentence for the test actually used */
  justification: string;
  /** Set when the scientist picked a different test by hand */
  overriddenBy?: GroupTestChoice;
  overrideText?: string;
}

const MAX_STEPS = 64;

/** Walk from the root to a leaf. Throws if the tree is broken (tests make sure it is not). */
export function evaluate(facts: DesignFacts, tree: DecisionTree = COMPARE_TREE): { leaf: LeafNode; path: { nodeId: string; fact: FactKey; value: FactValue }[] } {
  const path: { nodeId: string; fact: FactKey; value: FactValue }[] = [];
  let id = tree.root;
  for (let i = 0; i < MAX_STEPS; i++) {
    const node = tree.nodes[id];
    if (!node) throw new Error(`Decision tree: unknown node "${id}"`);
    if (node.kind === 'leaf') return { leaf: node, path };
    const value = facts[node.fact];
    const branch = node.branches.find((b) => b.value === value);
    if (!branch) throw new Error(`Decision tree: node "${id}" has no branch for ${node.fact} = ${String(value)}`);
    path.push({ nodeId: id, fact: node.fact, value });
    id = branch.next;
  }
  throw new Error('Decision tree: path too long (a cycle?)');
}

/** Every alternative answer on the path that would change the recommended test */
export function counterfactuals(facts: DesignFacts, tree: DecisionTree = COMPARE_TREE): Counterfactual[] {
  const { leaf, path } = evaluate(facts, tree);
  const out: Counterfactual[] = [];
  for (const step of path) {
    for (const alt of FACT_DOMAINS[step.fact] as readonly FactValue[]) {
      if (alt === step.value) continue;
      const other = evaluate({ ...facts, [step.fact]: alt } as DesignFacts, tree).leaf;
      if (other.test === leaf.test) continue;
      out.push({
        fact: step.fact,
        ifValue: alt,
        test: other.test,
        text: `${FACT_TEXT[step.fact].answers[alt].ifText}, you would get ${testLabel(other.test)}.`,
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
  /** The test that actually ran */
  effectiveTest: GroupTestChoice;
}

export function buildTrace(facts: DesignFacts, extras: TraceExtras, tree: DecisionTree = COMPARE_TREE): DecisionTrace {
  const { leaf, path } = evaluate(facts, tree);
  const leafText = LEAF_TEXT[leaf.id];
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
    // Off the path, the comparisons still choose which pairwise comparisons follow the overall test
    ...(facts.k === '3+' && !path.some((s) => s.fact === 'comparisons')
      ? [
          {
            id: 'comparisons',
            text:
              facts.comparisons === 'vs_control'
                ? 'Comparisons of interest does not change the test here. It limits the follow-up comparisons to each group vs the first column (control).'
                : 'Comparisons of interest does not change the test here. All pairs are compared after the overall test.',
          },
        ]
      : []),
    { id: 'alpha', text: `α = ${extras.alpha}: a result is called significant when p < ${extras.alpha}, and CIs are ${extras.ciPercent}%.` },
  ];

  const testName = testLabel(leaf.test);
  const because = [...steps.map((s) => s.answer), isLog ? 'log scale' : 'linear scale'].join(' · ');
  const overridden = extras.selectedTest !== 'auto' && extras.effectiveTest === extras.selectedTest && extras.selectedTest !== leaf.test;

  return {
    treeVersion: tree.version,
    facts,
    steps,
    outcome: { kind: 'leaf', leafId: leaf.id, test: leaf.test, menu: ['auto', ...leaf.menu] },
    testName,
    summary: `${testName}, because: ${because}`,
    reason: leafText.reason,
    modifiers,
    notes: leafText.notes ?? [],
    counterfactuals: counterfactuals(facts, tree),
    justification: overridden
      ? `${testLabel(extras.effectiveTest)} was chosen by the analyst; the design-based default was ${testName}.`
      : leafText.justification,
    ...(overridden
      ? {
          overriddenBy: extras.effectiveTest,
          overrideText: `You chose ${testLabel(extras.effectiveTest)}. For this design the recommendation is ${testName}. ${leafText.reason}`,
        }
      : {}),
  };
}
