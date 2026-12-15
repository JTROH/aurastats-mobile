import type { GroupOptions } from '../types';
import { kBand, type DesignFacts, type FactProvenance } from './facts';

/**
 * Facts from the Compare Groups settings. `declared` holds only the settings the scientist set
 * (project.groupOptions); anything missing there came from the defaults.
 */
export function groupFacts(opts: GroupOptions, k: number, declared: Partial<GroupOptions>): { facts: DesignFacts; provenance: FactProvenance } {
  return {
    facts: {
      structure: opts.design === 'paired' ? 'repeated' : 'independent',
      k: kBand(k),
      comparisons: opts.comparison,
    },
    provenance: {
      structure: declared.design !== undefined ? 'declared' : 'default',
      k: 'detected',
      comparisons: declared.comparison !== undefined ? 'declared' : 'default',
    },
  };
}
