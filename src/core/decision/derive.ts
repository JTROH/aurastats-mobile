import type { GroupOptions } from '../types';
import { FACT_DOMAINS, kBand, type DesignFacts, type FactKey, type FactProvenance } from './facts';

const STRUCTURE = { independent: 'independent', paired: 'repeated', block: 'complete_block' } as const;

/** A saved value outside the fact's domain (old or hand-edited project file) is read as the fallback */
function known<K extends FactKey>(key: K, value: unknown, fallback: DesignFacts[K]): DesignFacts[K] {
  return (FACT_DOMAINS[key] as readonly unknown[]).includes(value) ? (value as DesignFacts[K]) : fallback;
}

/**
 * Facts from the Compare Groups settings. `declared` holds only the settings the scientist set
 * (project.groupOptions); anything missing there came from the defaults.
 */
export function groupFacts(opts: GroupOptions, k: number, declared: Partial<GroupOptions>): { facts: DesignFacts; provenance: FactProvenance } {
  const unitDeclared = declared.unitMatch !== undefined;
  return {
    facts: {
      response: known('response', opts.response, 'continuous'),
      unitMatch: known('unitMatch', opts.unitMatch, opts.techReps > 1 ? 'subsampled_equal' : 'same'),
      structure: STRUCTURE[opts.design] ?? 'independent',
      k: kBand(k),
      question: known('question', opts.question, 'difference'),
      comparisons: known('comparisons', opts.comparison, 'all_pairs'),
    },
    provenance: {
      response: declared.response !== undefined ? 'declared' : 'default',
      unitMatch: unitDeclared || (declared.techReps !== undefined && declared.techReps > 1) ? 'declared' : 'default',
      structure: declared.design !== undefined ? 'declared' : 'default',
      k: 'detected',
      question: declared.question !== undefined ? 'declared' : 'default',
      comparisons: declared.comparison !== undefined ? 'declared' : 'default',
    },
  };
}

/** Structure fact for a design value (used by the routing wrappers) */
export const structureOfDesign = (design: GroupOptions['design']): DesignFacts['structure'] => STRUCTURE[design] ?? 'independent';
