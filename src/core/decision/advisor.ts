/**
 * The Method Advisor (docs/method-advisor-plan.md, sections 3.4 and 4.2-4.3). A root tree routes
 * the goal to a mode, a hand-off, or the Compare Groups tree (COMPARE_TREE, unchanged). The
 * interview walks both trees and asks only the questions on the live path, so a question whose
 * answer cannot change the outcome is never shown.
 *
 * ADVISOR_TREE is plain data, like COMPARE_TREE: scripts/export-decision-tree.ts writes it to JSON,
 * and tests/reference/advisor_walk.py walks the same object. Change a route here and bump ADVISOR_VERSION.
 */
import type { AnalysisMode, GroupDesign, GroupOptions, GroupTestChoice } from '../types';
import { FACT_DEFAULTS, FACT_DOMAINS, type DesignFacts, type FactKey } from './facts';
import { COMPARE_TREE, TREE_VERSION, type TestId } from './tree';
import { HANDOFF_TEXT, LEAF_TEXT } from './content';
import { INTERVIEW_TEXT, MODE_LEAF_TEXT } from './advisorContent';
import { testLabel } from './labels';

export const ADVISOR_VERSION = 'advisor-2';

export const ADVISOR_FACT_DOMAINS = {
  /** What the scientist wants to find out */
  goal: ['compare', 'calibrate', 'potency', 'relative_expression', 'screen', 'optimize', 'sample_size', 'monitor', 'agreement', 'survival'],
  /** Shape of a standard curve */
  calibShape: ['linear', 'sigmoidal'],
  /** Factors varied on purpose */
  nFactors: ['1', '2', '3+'],
  /** Levels per factor, with 3+ factors */
  factorLevels: ['two_level', 'multi_level'],
} as const;

export type AdvisorFactKey = keyof typeof ADVISOR_FACT_DOMAINS;
/** Every fact the interview can ask */
export type InterviewFact = AdvisorFactKey | FactKey;

export const INTERVIEW_DOMAINS: Record<InterviewFact, readonly string[]> = { ...ADVISOR_FACT_DOMAINS, ...FACT_DOMAINS };

/** The answer "I'm not sure" */
export const UNSURE = '?';

/** The conservative value used for "I'm not sure" (labelled "assumed" on the recommendation screen) */
export const UNSURE_DEFAULTS: Record<InterviewFact, string> = {
  goal: 'compare',
  calibShape: 'sigmoidal',
  nFactors: '1',
  factorLevels: 'two_level',
  ...FACT_DEFAULTS,
};

/** Settings asked after a fact (wells) or after the outcome (comparisons, scale, margin, n): they shape the project, not the route */
export type SettingKey = 'wells' | 'scale' | 'margin' | 'plannedN';
export type InterviewKey = InterviewFact | SettingKey;
export const SETTING_KEYS: SettingKey[] = ['wells', 'scale', 'margin', 'plannedN'];
export const isSetting = (k: InterviewKey): k is SettingKey => (SETTING_KEYS as string[]).includes(k);

/** The scientist's answers. A fact holds a domain value or UNSURE; a setting holds text ('' = skipped). */
export type Answers = Partial<Record<InterviewKey, string>>;

export interface AdvisorAskNode {
  kind: 'ask';
  id: string;
  fact: InterviewFact;
  branches: { value: string; next: string }[];
}
/** Opens a mode other than Compare Groups */
export interface ModeNode {
  kind: 'mode';
  id: string;
  mode: AnalysisMode;
}
/** Continue in the Compare Groups tree */
export interface SubtreeNode {
  kind: 'subtree';
  id: string;
  tree: 'compare';
}
export interface AdvisorHandoffNode {
  kind: 'handoff';
  id: string;
}
export type AdvisorNode = AdvisorAskNode | ModeNode | SubtreeNode | AdvisorHandoffNode;

export interface AdvisorTree {
  version: string;
  root: string;
  nodes: Record<string, AdvisorNode>;
}

function ask(id: string, fact: InterviewFact, branches: [string, string][]): AdvisorAskNode {
  return { kind: 'ask', id, fact, branches: branches.map(([value, next]) => ({ value, next })) };
}
const mode = (id: string, m: AnalysisMode): ModeNode => ({ kind: 'mode', id, mode: m });
const handoff = (id: string): AdvisorHandoffNode => ({ kind: 'handoff', id });

const ADVISOR_NODES: AdvisorNode[] = [
  ask('goal', 'goal', [
    ['compare', 'factors'],
    ['calibrate', 'calib_shape'],
    ['potency', 'm_curve_potency'],
    ['relative_expression', 'm_ddct'],
    ['screen', 'm_doe_screen'],
    ['optimize', 'h_optimize'],
    ['sample_size', 'm_power'],
    ['monitor', 'm_spc'],
    ['agreement', 'h_agreement'],
    ['survival', 'h_survival'],
  ]),
  ask('calib_shape', 'calibShape', [
    ['linear', 'm_linear'],
    ['sigmoidal', 'm_curve_calib'],
  ]),
  ask('factors', 'nFactors', [
    ['1', 'compare'],
    ['2', 'tw_response'],
    ['3+', 'levels'],
  ]),
  { kind: 'subtree', id: 'compare', tree: 'compare' },
  ask('tw_response', 'response', [
    ['continuous', 'tw_unit'],
    ['ordinal', 'h_twoway_rank'],
    ['binary', 'h_binary'],
    ['count_small', 'h_counts'],
    ['time_to_event', 'h_survival'],
  ]),
  ask('tw_unit', 'unitMatch', [
    ['same', 'tw_structure'],
    ['subsampled_equal', 'tw_structure'],
    ['subsampled_unequal', 'h_twoway_unit'],
    ['nested', 'h_twoway_unit'],
  ]),
  ask('tw_structure', 'structure', [
    ['independent', 'm_twoway'],
    ['repeated', 'h_twoway_mixed'],
    ['complete_block', 'h_twoway_mixed'],
    ['incomplete_block', 'h_twoway_mixed'],
  ]),
  ask('levels', 'factorLevels', [
    ['two_level', 'm_doe_factors'],
    ['multi_level', 'h_multilevel'],
  ]),
  mode('m_twoway', 'twoway'),
  mode('m_curve_potency', 'curve'),
  mode('m_curve_calib', 'curve'),
  mode('m_linear', 'linear'),
  mode('m_ddct', 'ddct'),
  mode('m_doe_screen', 'doe'),
  mode('m_doe_factors', 'doe'),
  mode('m_power', 'power'),
  mode('m_spc', 'spc'),
  handoff('h_optimize'),
  handoff('h_agreement'),
  handoff('h_survival'),
  handoff('h_twoway_rank'),
  handoff('h_twoway_unit'),
  handoff('h_twoway_mixed'),
  handoff('h_multilevel'),
  handoff('h_binary'),
  handoff('h_counts'),
];

export const ADVISOR_TREE: AdvisorTree = {
  version: ADVISOR_VERSION,
  root: 'goal',
  nodes: Object.fromEntries(ADVISOR_NODES.map((n) => [n.id, n])),
};

export interface WalkStep {
  tree: 'advisor' | 'compare';
  nodeId: string;
  fact: InterviewFact;
  /** The value used (the assumed value when the answer was "I'm not sure") */
  value: string;
  unsure: boolean;
}

export type AdvisorOutcome =
  | { kind: 'mode'; id: string; mode: AnalysisMode }
  | { kind: 'test'; id: string; test: TestId; menu: GroupTestChoice[] }
  /** inCompare: reached inside the Compare Groups tree, so a group project can hold the data */
  | { kind: 'handoff'; id: string; inCompare: boolean };

export interface WalkResult {
  path: WalkStep[];
  /** The next question, or undefined when the interview is complete */
  next?: InterviewKey;
  /** Set as soon as the route reaches an outcome (settings may still be pending) */
  outcome?: AdvisorOutcome;
  /** Settings that apply to this outcome, in the order they are asked */
  settings: SettingKey[];
  /** Comparisons asked as a setting (3+ groups, when it only changes the follow-up tests) */
  askComparisons: boolean;
}

const MAX_STEPS = 64;

const valueOf = (answers: Answers, fact: InterviewFact): { value: string; unsure: boolean } | null => {
  const a = answers[fact];
  if (a === undefined) return null;
  if (a === UNSURE || !INTERVIEW_DOMAINS[fact].includes(a)) return { value: UNSURE_DEFAULTS[fact], unsure: true };
  return { value: a, unsure: false };
};

/** Walk the route only: path, the first unanswered fact, or the outcome */
function walkRoute(answers: Answers): { path: WalkStep[]; next?: InterviewFact; outcome?: AdvisorOutcome } {
  const path: WalkStep[] = [];
  let tree: 'advisor' | 'compare' = 'advisor';
  let id = ADVISOR_TREE.root;
  for (let i = 0; i < MAX_STEPS; i++) {
    const node = tree === 'advisor' ? ADVISOR_TREE.nodes[id] : COMPARE_TREE.nodes[id];
    if (!node) throw new Error(`Advisor: unknown node "${id}" in the ${tree} tree`);
    switch (node.kind) {
      case 'ask': {
        const v = valueOf(answers, node.fact);
        if (!v) return { path, next: node.fact };
        const branch = node.branches.find((b) => b.value === v.value);
        if (!branch) throw new Error(`Advisor: node "${id}" has no branch for ${node.fact} = ${v.value}`);
        path.push({ tree, nodeId: id, fact: node.fact, value: v.value, unsure: v.unsure });
        id = branch.next;
        break;
      }
      case 'subtree':
        tree = 'compare';
        id = COMPARE_TREE.root;
        break;
      case 'mode':
        return { path, outcome: { kind: 'mode', id: node.id, mode: node.mode } };
      case 'leaf':
        return { path, outcome: { kind: 'test', id: node.id, test: node.test, menu: ['auto', ...node.menu] } };
      case 'handoff':
        return { path, outcome: { kind: 'handoff', id: node.id, inCompare: tree === 'compare' } };
    }
  }
  throw new Error('Advisor: path too long (a cycle?)');
}

/**
 * The interview state: the path so far and the next question. Settings are asked right after the
 * fact they belong to (wells after "same number of wells"), or after the route reaches a test.
 */
export function walkAdvisor(answers: Answers): WalkResult {
  const route = walkRoute(answers);
  const settings: SettingKey[] = [];
  const onPath = (f: InterviewFact) => route.path.find((s) => s.fact === f);
  // Only Compare Groups has a wells setting; for two factors the recommendation says to average first (averageWellsFirst)
  const unit = onPath('unitMatch');
  if (unit?.value === 'subsampled_equal' && unit.tree === 'compare') settings.push('wells');
  // Wells come straight after the unit question, before the rest of the route
  if (settings.includes('wells') && answers.wells === undefined) {
    return { path: route.path, next: 'wells', outcome: route.outcome, settings, askComparisons: false };
  }
  if (route.next) return { path: route.path, next: route.next, settings, askComparisons: false };

  const outcome = route.outcome!;
  let askComparisons = false;
  if (outcome.kind === 'test') {
    const leaf = LEAF_TEXT[outcome.id];
    askComparisons = onPath('k')?.value === '3+' && !!leaf.followUp && !onPath('comparisons');
    if (onPath('response')?.value === 'continuous') settings.push('scale');
    if (outcome.test === 'tost') settings.push('margin');
    settings.push('plannedN');
  }
  if (askComparisons && answers.comparisons === undefined) return { path: route.path, next: 'comparisons', outcome, settings, askComparisons };
  const next = settings.find((s) => answers[s] === undefined);
  return { path: route.path, outcome, settings, askComparisons, ...(next ? { next } : {}) };
}

/** The recommended mode has no wells setting, and the samples were run in replicate wells: average them before data entry */
export function averageWellsFirst(w: WalkResult): boolean {
  return w.outcome?.kind === 'mode' && w.path.some((s) => s.fact === 'unitMatch' && s.value === 'subsampled_equal');
}

/** Answers with every missing fact filled by its assumed value, so the route always ends */
function completeRoute(answers: Answers): { path: WalkStep[]; outcome: AdvisorOutcome } {
  let a = { ...answers };
  for (let i = 0; i < MAX_STEPS; i++) {
    const r = walkRoute(a);
    if (r.outcome) return { path: r.path, outcome: r.outcome };
    a = { ...a, [r.next!]: UNSURE_DEFAULTS[r.next!] };
  }
  throw new Error('Advisor: could not complete the route');
}

const outcomeKey = (o: AdvisorOutcome): string => (o.kind === 'mode' ? `mode:${o.mode}` : o.kind === 'test' ? `test:${o.test}` : `handoff:${o.id}`);

/** The analysis in words: a mode, a test or the hand-off method */
export function advisorOutcomeLabel(o: AdvisorOutcome): string {
  if (o.kind === 'mode') return MODE_LEAF_TEXT[o.id].title;
  if (o.kind === 'test') return testLabel(o.test);
  return HANDOFF_TEXT[o.id].method;
}

/** "A linear mixed model" → "a linear mixed model" inside a sentence */
const lowerArticle = (t: string) => t.replace(/^(A|An) /, (m) => m.toLowerCase());

export interface AdvisorCounterfactual {
  fact: InterviewFact;
  ifValue: string;
  outcome: AdvisorOutcome;
  text: string;
}

/**
 * "What would change this recommendation": for each answered fact on the path (not the goal),
 * every other answer that leads to a different analysis. Facts the other answer would need, and
 * that were not asked, take their assumed value; root facts (goal, curve shape, factors, levels)
 * are never assumed, so a line is left out when it would need one of them.
 */
export function advisorCounterfactuals(answers: Answers): AdvisorCounterfactual[] {
  const { path, outcome } = completeRoute(answers);
  const here = outcomeKey(outcome);
  const out: AdvisorCounterfactual[] = [];
  for (const step of path) {
    if (step.fact === 'goal') continue;
    for (const alt of INTERVIEW_DOMAINS[step.fact]) {
      if (alt === step.value) continue;
      const altAnswers: Answers = { ...answers, [step.fact]: alt };
      // A root fact the other answer would need, and that nobody answered: leave the line out
      let a = altAnswers;
      let needsRoot = false;
      for (let i = 0; i < MAX_STEPS; i++) {
        const r = walkRoute(a);
        if (r.outcome) break;
        if (r.next! in ADVISOR_FACT_DOMAINS) {
          needsRoot = true;
          break;
        }
        a = { ...a, [r.next!]: UNSURE_DEFAULTS[r.next!] };
      }
      if (needsRoot) continue;
      const other = completeRoute(altAnswers).outcome;
      if (outcomeKey(other) === here) continue;
      const lead = INTERVIEW_TEXT[step.fact].answers[alt].ifText;
      const tail =
        other.kind === 'mode'
          ? `you would use ${advisorOutcomeLabel(other)}.`
          : other.kind === 'test'
            ? `you would get ${advisorOutcomeLabel(other)}.`
            : `the app would point you to ${lowerArticle(advisorOutcomeLabel(other))}.`;
      out.push({ fact: step.fact, ifValue: alt, outcome: other, text: `${lead}, ${tail}` });
    }
  }
  return out;
}

/** Compare Groups facts from the answers (missing or unsure facts take their usual value) */
export function compareFacts(answers: Answers): DesignFacts {
  const f = { ...FACT_DEFAULTS };
  for (const key of Object.keys(FACT_DOMAINS) as FactKey[]) {
    const v = valueOf(answers, key);
    if (v) (f as Record<string, string>)[key] = v.value;
  }
  return f;
}

/** Smallest two-sided p a rank test can give with n per group (n pairs for Wilcoxon); undefined for other tests */
export function minAttainableP(test: GroupTestChoice, n: number): number | undefined {
  if (!(n >= 1)) return undefined;
  if (test === 'mann_whitney') {
    // 2 / C(2n, n), the same bound the analysis reports (hypothesis.ts)
    let c = 1;
    for (let i = 1; i <= n; i++) c = (c * (n + i)) / i;
    return Math.min(1, 2 / c);
  }
  if (test === 'wilcoxon') return Math.min(1, 2 / Math.pow(2, n));
  return undefined;
}

export interface PlanHint {
  level: 'warn' | 'info';
  text: string;
}

/** What the planned n means for this test, before any data exist */
export function plannedNHints(outcome: AdvisorOutcome, n: number, alpha = 0.05, matched = false): PlanHint[] {
  if (outcome.kind !== 'test' || !(n > 0) || !Number.isInteger(n)) return [];
  const unit = matched ? 'rows' : 'per group';
  const hints: PlanHint[] = [];
  if (n < 2) hints.push({ level: 'warn', text: `With ${n} ${unit}, no test can run. Plan at least 2, and more for useful power.` });
  const minP = minAttainableP(outcome.test, n);
  if (minP !== undefined && minP >= alpha) {
    let need = n;
    while ((minAttainableP(outcome.test, need) ?? 0) >= alpha && need < 100) need++;
    hints.push({
      level: 'warn',
      text: `With ${n} ${unit}, the smallest p ${testLabel(outcome.test)} can give is ${minP.toFixed(4)}, so it can never be below ${alpha}. Plan at least ${need} ${unit}.`,
    });
  } else if (outcome.test === 'kruskal' || outcome.test === 'friedman') {
    if (n < 6) hints.push({ level: 'info', text: `Rank tests have little power with ${n} ${unit}. Check the power before the run.` });
  } else if (minP === undefined && n >= 2 && n < 3) {
    hints.push({ level: 'info', text: `With ${n} ${unit}, normality cannot be checked. The test still runs, but the check will say "not assessable".` });
  }
  return hints;
}

const DESIGN_OF: Partial<Record<DesignFacts['structure'], GroupDesign>> = {
  independent: 'independent',
  repeated: 'paired',
  complete_block: 'block',
};

export interface AdvisorSetup {
  mode: AnalysisMode;
  /** Project title; undefined keeps the mode's usual "Untitled …" title */
  title?: string;
  /** Column headers of the data table (Compare Groups only; other modes use their template) */
  headers?: string[];
  /** Only the settings the scientist declared, so "I'm not sure" answers stay defaults */
  groupOptions?: Partial<GroupOptions>;
  /** The analysis in words, for the step log */
  recommended: string;
}

/**
 * The project the "Create project" button makes, or null when no project fits: a hand-off outside
 * Compare Groups, or incomplete blocks (the app has no setting for them).
 */
export function advisorSetup(answers: Answers): AdvisorSetup | null {
  const w = walkAdvisor(answers);
  if (!w.outcome || w.next) return null;
  const o = w.outcome;
  const recommended = advisorOutcomeLabel(o);
  if (o.kind === 'mode') return { mode: o.mode, recommended };
  if (o.kind === 'handoff' && !o.inCompare) return null;

  const declared = (f: FactKey) => w.path.find((s) => s.fact === f && !s.unsure)?.value;
  const structure = w.path.find((s) => s.fact === 'structure')?.value as DesignFacts['structure'] | undefined;
  if (structure === 'incomplete_block') return null;

  const g: Partial<GroupOptions> = {};
  const design = structure && declared('structure') ? DESIGN_OF[structure] : undefined;
  if (design) g.design = design;
  const resp = declared('response');
  if (resp) g.response = resp as GroupOptions['response'];
  const unit = declared('unitMatch');
  if (unit === 'subsampled_unequal' || unit === 'nested') g.unitMatch = unit;
  const wells = Number(answers.wells);
  if (unit === 'subsampled_equal' && Number.isInteger(wells) && wells >= 2) g.techReps = wells;
  const q = declared('question');
  if (q) g.question = q as GroupOptions['question'];
  const cmp = answers.comparisons;
  if (cmp === 'all_pairs' || cmp === 'vs_control') g.comparison = cmp;
  if (answers.scale === 'log10' || answers.scale === 'none') g.transform = answers.scale;
  const margin = Number(answers.margin);
  if (answers.margin && Number.isFinite(margin) && margin > 0) g.tostMargin = margin;

  const k = w.path.find((s) => s.fact === 'k')?.value;
  const headers = k === '3+' ? ['Control', 'Treatment A', 'Treatment B'] : ['Control', 'Treated'];
  const title = o.kind === 'test' ? `Planned: ${recommended}` : 'Untitled Group Comparison';
  return { mode: 'group', title, headers, groupOptions: g, recommended };
}

/** The data layout to show on the recommendation screen */
export function advisorLayout(answers: Answers): { columns: string[]; note: string } | null {
  const w = walkAdvisor(answers);
  const o = w.outcome;
  if (!o) return null;
  if (o.kind === 'mode') return MODE_LEAF_TEXT[o.id].layout;
  const setup = advisorSetup(answers);
  if (!setup?.headers) return null;
  const structure = w.path.find((s) => s.fact === 'structure')?.value;
  const wells = Number(answers.wells);
  const m = Number.isInteger(wells) && wells >= 2 ? wells : 0;
  const unit = structure === 'repeated' ? 'subject (donor, animal)' : structure === 'complete_block' ? 'plate or day block' : '';
  const rows = unit
    ? m
      ? `One column per condition. Each ${unit} takes ${m} rows next to each other, one row per well, in every column. Keep them aligned; the app averages the wells.`
      : `One column per condition. Each row is one ${unit} with every condition. Keep the rows aligned.`
    : m
      ? `One column per group. Put the ${m} wells of each sample in ${m} rows next to each other; the app averages them.`
      : 'One column per group. Each cell is one biological sample; columns may have different lengths.';
  const control = setup.groupOptions?.comparison === 'vs_control' || (o.kind === 'test' && o.test === 'dunnett') ? ' Put the control in the first column.' : '';
  return { columns: setup.headers, note: rows + control };
}

/** Progress through the interview: questions answered on the live path, and an estimate of the total */
export function advisorProgress(answers: Answers): { done: number; total: number } {
  const w = walkAdvisor(answers);
  const answered = w.path.filter((s) => answers[s.fact] !== undefined).length + w.settings.filter((s) => answers[s] !== undefined).length + (w.askComparisons && answers.comparisons !== undefined ? 1 : 0);
  if (!w.next) return { done: answered, total: answered };
  const full = completeRoute(answers);
  const remainingRoute = full.path.filter((s) => answers[s.fact] === undefined).length;
  // Settings still to come after the route: about two (scale, n) for a test, none otherwise
  const remainingSettings = w.outcome ? w.settings.filter((s) => answers[s] === undefined).length + (w.askComparisons && answers.comparisons === undefined ? 1 : 0) : full.outcome.kind === 'test' ? 2 : 0;
  return { done: answered, total: answered + Math.max(1, remainingRoute + remainingSettings) };
}

/** Only the answers that the final route used (answers left behind by a changed route are dropped) */
export function relevantAnswers(answers: Answers): Answers {
  const w = walkAdvisor(answers);
  const keys: InterviewKey[] = [...w.path.map((s) => s.fact), ...w.settings, ...(w.askComparisons ? (['comparisons'] as InterviewKey[]) : [])];
  return Object.fromEntries(keys.filter((k) => answers[k] !== undefined).map((k) => [k, answers[k]!]));
}

/** Both trees as plain data, for tests/reference/decision_tree.json and the Python walker */
export function exportedTrees() {
  return {
    tree: COMPARE_TREE,
    domains: FACT_DOMAINS,
    advisor: { tree: ADVISOR_TREE, domains: ADVISOR_FACT_DOMAINS, unsure: UNSURE, unsureDefaults: UNSURE_DEFAULTS },
  };
}

/** Versions written into a project the advisor creates */
export const ADVISOR_VERSIONS = { advisor: ADVISOR_VERSION, compare: TREE_VERSION };
