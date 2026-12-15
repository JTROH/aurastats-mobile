/**
 * Declared-vs-detected checks for Compare Groups (docs/method-advisor-plan.md, section 4.4): the
 * data does not fit what the scientist declared. They only warn; they never change the analysis.
 * Two other mismatches are checked where the analysis runs (hypothesis.ts): incomplete rows in a
 * matched design, and values ≤ 0 on the log scale.
 */
import type { RowAlignedData } from './numeric';
import { DEFAULT_GROUP_OPTIONS, type ExperimentProject, type GuardrailItem } from './types';

/** Columns with at least one value, as the analysis uses them */
const activeColumns = (data: RowAlignedData) =>
  data.values.map((values, i) => ({ name: data.names[i], values })).filter((c) => c.values.some((v) => v !== null));

/**
 * "Wells per biological sample" = m means every m rows of a column are one sample. A sample with
 * 1 to m − 1 values is averaged over fewer wells: expected after an excluded well, but a sign of
 * a wrong layout when the wells are not in blocks of m.
 */
export function wellsMismatch(data: RowAlignedData, techReps: number): GuardrailItem | null {
  const m = Math.max(1, Math.floor(techReps || 1));
  if (m <= 1) return null;
  const short: string[] = [];
  let count = 0;
  for (const col of activeColumns(data)) {
    for (let start = 0; start < col.values.length; start += m) {
      const have = col.values.slice(start, start + m).filter((v) => v !== null).length;
      if (have > 0 && have < m) {
        count++;
        if (short.length < 4) short.push(`${col.name}: sample ${start / m + 1} (rows ${start + 1}–${start + m}) has ${have}`);
      }
    }
  }
  if (!count) return null;
  return {
    level: 'warn',
    topic: 'design',
    title: `${count} sample${count > 1 ? 's' : ''} with fewer than ${m} wells`,
    detail: `Wells per biological sample is ${m}, so every ${m} rows of a column are one sample. ${short.join('; ')}${count > short.length ? '; …' : ''}. A short sample is averaged over the wells it has. That is expected after a missing or excluded well. If the wells are not in blocks of ${m} rows, they are grouped wrongly: check the layout or the setting.`,
  };
}

/** The number of groups the Method Advisor was told, against the columns that have data */
export function advisorGroupsMismatch(p: ExperimentProject, groupsWithData: number): GuardrailItem | null {
  const created = (p.log ?? []).find((e) => e.kind === 'created');
  if (created?.detail.source !== 'advisor' || p.mode !== 'group' || groupsWithData < 2) return null;
  const k = (created.detail.answers as Record<string, string> | undefined)?.k;
  const said = k === '2' ? 2 : k === '3+' ? 3 : null;
  if (said === null) return null;
  const fits = said === 2 ? groupsWithData === 2 : groupsWithData >= 3;
  if (fits) return null;
  return {
    level: 'warn',
    topic: 'design',
    title: `The plan said ${said === 2 ? '2 groups' : '3 or more groups'}; the data has ${groupsWithData}`,
    detail: `You told the Method Advisor ${said === 2 ? '2 groups' : '3 or more groups'}, but ${groupsWithData} columns have data. The test follows the data, so it can differ from the advisor's recommendation. Check that every column is a group, and that no group is missing.`,
  };
}

/** Every mismatch check for a Compare Groups project */
export function groupMismatches(p: ExperimentProject, data: RowAlignedData): GuardrailItem[] {
  const techReps = { ...DEFAULT_GROUP_OPTIONS, ...(p.groupOptions ?? {}) }.techReps;
  return [wellsMismatch(data, techReps), advisorGroupsMismatch(p, activeColumns(data).length)].filter((g): g is GuardrailItem => g !== null);
}
