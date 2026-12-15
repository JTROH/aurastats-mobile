/**
 * The Compare Groups decision tree. The exported COMPARE_TREE is plain data (no functions), so it
 * can be written to JSON and walked by an independent implementation (tests/reference/advisor_walk.py).
 * The small builder below only saves typing; what it returns is checked by a JSON round trip in tests.
 * Change a route here and bump TREE_VERSION.
 */
import type { GroupTestChoice } from '../types';
import type { FactKey, FactValue } from './facts';

export const TREE_VERSION = 'compare-3';

export type TestId = Exclude<GroupTestChoice, 'auto'>;

export interface AskNode {
  kind: 'ask';
  id: string;
  fact: FactKey;
  branches: { value: FactValue; next: string }[];
}

export interface LeafNode {
  kind: 'leaf';
  id: string;
  test: TestId;
  /** Every test the scientist may pick by hand for this design, in menu order (includes `test`) */
  menu: TestId[];
}

/** A design AuraStats cannot analyse honestly: name the method and where to run it */
export interface HandoffNode {
  kind: 'handoff';
  id: string;
}

export type DecisionNode = AskNode | LeafNode | HandoffNode;
export type OutcomeNode = LeafNode | HandoffNode;

export interface DecisionTree {
  version: string;
  root: string;
  nodes: Record<string, DecisionNode>;
}

const IND_TWO: TestId[] = ['welch', 'unpaired', 'mann_whitney', 'tost'];
const IND_MANY: TestId[] = ['welch_anova', 'anova', 'dunnett', 'welch_control', 'kruskal'];
const REP_TWO: TestId[] = ['paired', 'wilcoxon', 'tost', 'rm_anova'];
const REP_MANY: TestId[] = ['rm_anova', 'friedman'];
const BLK_TWO: TestId[] = ['paired', 'wilcoxon', 'tost', 'rcbd'];
const BLK_MANY: TestId[] = ['rcbd', 'rm_anova', 'friedman'];

type Structure = 'ind' | 'rep' | 'blk';
type Resp = 'c' | 'o';

/** Leaves per response × structure × k (difference question) */
const DIFF_LEAF: Record<Resp, Record<Structure, { two: string; many: string }>> = {
  c: { ind: { two: 'welch_t', many: 'c_ind_comparisons' }, rep: { two: 'paired_t', many: 'rm_anova' }, blk: { two: 'block_paired_t', many: 'rcbd' } },
  o: { ind: { two: 'mann_whitney', many: 'kruskal' }, rep: { two: 'wilcoxon_rep', many: 'friedman_rep' }, blk: { two: 'wilcoxon_blk', many: 'friedman_blk' } },
};
/** Equivalence with 2 groups: TOST for measured values; ranks hand off */
const EQUIV_TWO: Record<Resp, Record<Structure, string>> = {
  c: { ind: 'tost_ind', rep: 'tost_paired', blk: 'tost_block' },
  o: { ind: 'h_equiv_rank', rep: 'h_equiv_rank', blk: 'h_equiv_rank' },
};

function ask(id: string, fact: FactKey, branches: [FactValue, string][]): AskNode {
  return { kind: 'ask', id, fact, branches: branches.map(([value, next]) => ({ value, next })) };
}
const leaf = (id: string, test: TestId, menu: TestId[]): LeafNode => ({ kind: 'leaf', id, test, menu: [...menu] });
const handoff = (id: string): HandoffNode => ({ kind: 'handoff', id });

/** Mixed-model hand-offs: linear for measured values, ordinal for scores */
const MIXED: Record<Resp, { unit: string; block: string }> = {
  c: { unit: 'h_mixed_unit', block: 'h_incomplete_block' },
  o: { unit: 'h_ord_mixed_unit', block: 'h_ord_incomplete_block' },
};

function responseBranch(r: Resp): DecisionNode[] {
  const out: DecisionNode[] = [
    ask(`${r}_unit`, 'unitMatch', [
      ['same', `${r}_structure`],
      ['subsampled_equal', `${r}_structure`],
      ['subsampled_unequal', MIXED[r].unit],
      ['nested', MIXED[r].unit],
    ]),
    ask(`${r}_structure`, 'structure', [
      ['independent', `${r}_ind_k`],
      ['repeated', `${r}_rep_k`],
      ['complete_block', `${r}_blk_k`],
      ['incomplete_block', MIXED[r].block],
    ]),
  ];
  for (const s of ['ind', 'rep', 'blk'] as Structure[]) {
    out.push(
      ask(`${r}_${s}_k`, 'k', [
        ['2', `${r}_${s}_q2`],
        ['3+', `${r}_${s}_q3`],
      ]),
      ask(`${r}_${s}_q2`, 'question', [
        ['difference', DIFF_LEAF[r][s].two],
        ['equivalence', EQUIV_TWO[r][s]],
      ]),
      ask(`${r}_${s}_q3`, 'question', [
        ['difference', DIFF_LEAF[r][s].many],
        ['equivalence', r === 'c' ? 'h_equiv_many' : 'h_equiv_rank'],
      ])
    );
  }
  return out;
}

const NODES: DecisionNode[] = [
  ask('response', 'response', [
    ['continuous', 'c_unit'],
    ['ordinal', 'o_unit'],
    ['binary', 'h_binary'],
    ['count_small', 'h_counts'],
    ['time_to_event', 'h_survival'],
  ]),
  ...responseBranch('c'),
  ...responseBranch('o'),
  ask('c_ind_comparisons', 'comparisons', [
    ['all_pairs', 'welch_anova'],
    ['vs_control', 'dunnett'],
  ]),
  // Measured values
  leaf('welch_t', 'welch', IND_TWO),
  leaf('tost_ind', 'tost', IND_TWO),
  leaf('welch_anova', 'welch_anova', IND_MANY),
  leaf('dunnett', 'dunnett', IND_MANY),
  leaf('paired_t', 'paired', REP_TWO),
  leaf('tost_paired', 'tost', REP_TWO),
  leaf('rm_anova', 'rm_anova', REP_MANY),
  leaf('block_paired_t', 'paired', BLK_TWO),
  leaf('tost_block', 'tost', BLK_TWO),
  leaf('rcbd', 'rcbd', BLK_MANY),
  // Scores and ranks
  leaf('mann_whitney', 'mann_whitney', IND_TWO),
  leaf('kruskal', 'kruskal', IND_MANY),
  leaf('wilcoxon_rep', 'wilcoxon', REP_TWO),
  leaf('friedman_rep', 'friedman', REP_MANY),
  leaf('wilcoxon_blk', 'wilcoxon', BLK_TWO),
  leaf('friedman_blk', 'friedman', BLK_MANY),
  // Out of scope: say so, name the method and where to run it
  handoff('h_binary'),
  handoff('h_counts'),
  handoff('h_survival'),
  handoff('h_mixed_unit'),
  handoff('h_incomplete_block'),
  handoff('h_ord_mixed_unit'),
  handoff('h_ord_incomplete_block'),
  handoff('h_equiv_many'),
  handoff('h_equiv_rank'),
];

export const COMPARE_TREE: DecisionTree = {
  version: TREE_VERSION,
  root: 'response',
  nodes: Object.fromEntries(NODES.map((n) => [n.id, n])),
};
