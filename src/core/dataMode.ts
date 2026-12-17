/**
 * Which analysis a table was made for.
 *
 * Every mode reads the same grid in its own way: Compare Groups reads each column as a group,
 * a standard curve reads column 1 as X. So almost any table gives "a result" in every mode, also
 * where that result has no meaning. The project therefore remembers the mode its data was made
 * for, and another mode shows no result until the scientist says that the data fits there.
 */

import type { AnalysisMode, DataColumn, ExperimentProject } from './types';

export const hasData = (columns: DataColumn[]) => columns.some((c) => c.cells.some((cell) => cell.value.trim() !== ''));

type ModeState = Pick<ExperimentProject, 'mode' | 'dataMode' | 'columns'>;

/** The mode the data was made for, when that is not the mode on screen. Null: show results. */
export function dataMadeFor(p: ModeState): AnalysisMode | null {
  // The sample-size planner does not read the table
  if (p.mode === 'power' || !p.dataMode || p.dataMode === p.mode || !hasData(p.columns)) return null;
  return p.dataMode;
}

/** Change of mode: the data keeps its own mode. An empty table belongs to no mode. */
export function modePatch(p: ModeState, mode: AnalysisMode): Pick<ExperimentProject, 'mode' | 'dataMode'> {
  if (!hasData(p.columns)) return { mode, dataMode: undefined };
  return { mode, dataMode: p.dataMode ?? (p.mode === 'power' ? undefined : p.mode) };
}
