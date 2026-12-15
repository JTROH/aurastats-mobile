/**
 * Facts the Compare Groups decision tree routes on (phase 1 of docs/method-advisor-plan.md).
 * Every fact has a finite domain, so the tree can be checked exhaustively in tests.
 */

/** Where a fact came from: the scientist said it, the data showed it, or nobody said and a default was used */
export type Provenance = 'declared' | 'detected' | 'default';

export const FACT_DOMAINS = {
  /** How rows relate across columns */
  structure: ['independent', 'repeated'],
  /** Number of groups, as a routing band */
  k: ['2', '3+'],
  /** Which comparisons the scientist cares about */
  comparisons: ['all_pairs', 'vs_control'],
} as const;

export type FactKey = keyof typeof FACT_DOMAINS;
export type FactValue<K extends FactKey = FactKey> = (typeof FACT_DOMAINS)[K][number];

export type DesignFacts = { [K in FactKey]: FactValue<K> };
export type FactProvenance = { [K in FactKey]: Provenance };

export const FACT_KEYS = Object.keys(FACT_DOMAINS) as FactKey[];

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
