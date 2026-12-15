/**
 * The Compare Groups decision tree as plain data (no functions), so it can be exported to JSON
 * and walked by an independent implementation. Change a route here and bump TREE_VERSION.
 */
import type { GroupTestChoice } from '../types';
import type { FactKey, FactValue } from './facts';

export const TREE_VERSION = 'compare-1';

export interface AskNode {
  kind: 'ask';
  id: string;
  fact: FactKey;
  branches: { value: FactValue; next: string }[];
}

export interface LeafNode {
  kind: 'leaf';
  id: string;
  test: Exclude<GroupTestChoice, 'auto'>;
  /** Every test the scientist may pick by hand for this design, in menu order (includes `test`) */
  menu: Exclude<GroupTestChoice, 'auto'>[];
}

export type DecisionNode = AskNode | LeafNode;

export interface DecisionTree {
  version: string;
  root: string;
  nodes: Record<string, DecisionNode>;
}

const IND_TWO: LeafNode['menu'] = ['welch', 'unpaired', 'mann_whitney', 'tost'];
const IND_MANY: LeafNode['menu'] = ['welch_anova', 'anova', 'dunnett', 'welch_control', 'kruskal'];
const REP_TWO: LeafNode['menu'] = ['paired', 'wilcoxon', 'tost', 'rm_anova'];
const REP_MANY: LeafNode['menu'] = ['rm_anova', 'friedman'];

export const COMPARE_TREE: DecisionTree = {
  version: TREE_VERSION,
  root: 'structure',
  nodes: {
    structure: {
      kind: 'ask',
      id: 'structure',
      fact: 'structure',
      branches: [
        { value: 'independent', next: 'ind_k' },
        { value: 'repeated', next: 'rep_k' },
      ],
    },
    ind_k: {
      kind: 'ask',
      id: 'ind_k',
      fact: 'k',
      branches: [
        { value: '2', next: 'welch_t' },
        { value: '3+', next: 'ind_comparisons' },
      ],
    },
    ind_comparisons: {
      kind: 'ask',
      id: 'ind_comparisons',
      fact: 'comparisons',
      branches: [
        { value: 'all_pairs', next: 'welch_anova' },
        { value: 'vs_control', next: 'dunnett' },
      ],
    },
    rep_k: {
      kind: 'ask',
      id: 'rep_k',
      fact: 'k',
      branches: [
        { value: '2', next: 'paired_t' },
        { value: '3+', next: 'rm_anova' },
      ],
    },
    welch_t: { kind: 'leaf', id: 'welch_t', test: 'welch', menu: IND_TWO },
    welch_anova: { kind: 'leaf', id: 'welch_anova', test: 'welch_anova', menu: IND_MANY },
    dunnett: { kind: 'leaf', id: 'dunnett', test: 'dunnett', menu: IND_MANY },
    paired_t: { kind: 'leaf', id: 'paired_t', test: 'paired', menu: REP_TWO },
    rm_anova: { kind: 'leaf', id: 'rm_anova', test: 'rm_anova', menu: REP_MANY },
  },
};
