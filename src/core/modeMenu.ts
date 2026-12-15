import type { AnalysisMode } from './types';

/** Analyses most bench scientists need: always in the top row, in this order */
export const MAIN_MODES: readonly AnalysisMode[] = ['group', 'twoway', 'curve', 'linear', 'ddct', 'power'];

/** Analyses fewer labs need: under "More" */
export const MORE_MODES: readonly AnalysisMode[] = ['doe', 'spc'];

/** The top row: the main analyses, plus the one in use when it lives under "More" */
export const stripModes = (active: AnalysisMode): AnalysisMode[] =>
  MORE_MODES.includes(active) ? [...MAIN_MODES, active] : [...MAIN_MODES];
