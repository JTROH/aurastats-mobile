/**
 * Facts the Compare Groups decision tree routes on (docs/method-advisor-plan.md, sections 3.2 and 3.4).
 * Every fact has a finite domain, so the tree can be checked exhaustively in tests.
 */

/** Where a fact came from: the scientist said it, the data showed it, or nobody said and a default was used */
export type Provenance = 'declared' | 'detected' | 'default';

export const FACT_DOMAINS = {
  /** What kind of value was measured */
  response: ['continuous', 'ordinal', 'binary', 'count_small', 'time_to_event'],
  /** What the treatment was applied to vs what was measured */
  unitMatch: ['same', 'subsampled_equal', 'subsampled_unequal', 'nested'],
  /** How rows relate across columns */
  structure: ['independent', 'repeated', 'complete_block', 'incomplete_block'],
  /** Number of groups, as a routing band */
  k: ['2', '3+'],
  /** Difference or equivalence */
  question: ['difference', 'equivalence'],
  /** Which comparisons the scientist cares about */
  comparisons: ['all_pairs', 'vs_control'],
} as const;

export type FactKey = keyof typeof FACT_DOMAINS;
export type FactValue<K extends FactKey = FactKey> = (typeof FACT_DOMAINS)[K][number];

export type DesignFacts = { [K in FactKey]: FactValue<K> };
export type FactProvenance = { [K in FactKey]: Provenance };

export const FACT_KEYS = Object.keys(FACT_DOMAINS) as FactKey[];

/** The value used when nobody said: the most common bench case, labelled "default" in the trace */
export const FACT_DEFAULTS: DesignFacts = {
  response: 'continuous',
  unitMatch: 'same',
  structure: 'independent',
  k: '2',
  question: 'difference',
  comparisons: 'all_pairs',
};

/**
 * Routing band for the number of groups. Only exactly 2 is "2": this keeps the behaviour of the
 * old if/else (k < 2 never reaches routing, because the analysis stops first).
 */
export function kBand(k: number): FactValue<'k'> {
  return k === 2 ? '2' : '3+';
}

/** Every combination of fact values (the Cartesian product of the domains) */
export function allFactCombinations(): DesignFacts[] {
  let out: Partial<DesignFacts>[] = [{}];
  for (const key of FACT_KEYS) {
    out = out.flatMap((f) => FACT_DOMAINS[key].map((v) => ({ ...f, [key]: v })));
  }
  return out as DesignFacts[];
}
