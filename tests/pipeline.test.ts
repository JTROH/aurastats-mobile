import { describe, expect, it } from 'vitest';
import { makeCell } from '../src/core/csv';
import { tidyCSV, wideCSV, generatePythonCode, generateRCode } from '../src/core/codegen';
import { runAnalysis } from '../src/core/pipeline';
import type { ExperimentProject } from '../src/core/types';

const col = (header: string, vals: string[]) => ({ id: header, header, cells: vals.map((v) => makeCell(v)) });

function project(patch: Partial<ExperimentProject>): ExperimentProject {
  return { id: 't', title: 'T', mode: 'group', testChoice: 'auto', columns: [], createdAt: 0, updatedAt: 0, ...patch };
}

describe('analysis pipeline', () => {
  it('parses cells once for every mode (comma decimals, <LOD flagged, not coerced)', () => {
    const p = project({ columns: [col('A', ['1,2', '1,4', '1,3', '<LOD']), col('B', ['2,1', '2,3', '2,2', '2,0'])] });
    const b = runAnalysis(p);
    expect(b.group?.nUsed).toEqual([3, 4]);
    expect(b.group?.guardrails.some((g) => g.title.includes('censored'))).toBe(true);
    expect(b.group?.descriptives[0].mean).toBeCloseTo(1.3, 10);
  });

  it('keeps excluded values in the tidy export with their reason', () => {
    const p = project({ columns: [col('Ctrl', ['1', '2', '3']), col('Trt', ['4', '5', '60'])] });
    p.columns[1].cells[2] = { value: '60', excluded: true, excludedReason: 'Bubble in well' };
    const csv = tidyCSV(p).split('\n');
    expect(csv[0]).toBe('group,row,bio_rep,value,excluded,note');
    expect(csv).toContain('Trt,3,3,60,TRUE,excluded: Bubble in well');
    expect(wideCSV(p).split('\n')[3]).toBe('3,');
    const b = runAnalysis(p);
    expect(b.group?.nUsed).toEqual([3, 2]);
    expect(b.group?.sensitivityP).not.toBeNull();
  });

  it('assigns biological replicate IDs from technical-replicate chunks', () => {
    const p = project({
      groupOptions: { design: 'independent', comparison: 'all_pairs', transform: 'none', techReps: 2, alpha: 0.05 },
      columns: [col('A', ['1', '1.1', '2', '2.1']), col('B', ['3', '3.1', '4', '4.1'])],
    });
    const rows = tidyCSV(p).split('\n').slice(1).map((l) => l.split(','));
    expect(rows.map((r) => r[2])).toEqual(['1', '1', '2', '2', '1', '1', '2', '2']);
    expect(runAnalysis(p).group?.nUsed).toEqual([2, 2]);
  });

  it('runs two-way, ddCt and factorial layouts from the grid', () => {
    const tw = runAnalysis(
      project({
        mode: 'twoway',
        columns: [col('G', ['a', 'a', 'a', 'a', 'b', 'b', 'b', 'b']), col('T', ['x', 'x', 'y', 'y', 'x', 'x', 'y', 'y']), col('Y', ['1', '2', '3', '4', '2', '3', '7', '8'])],
      })
    );
    expect(tw.twoWay?.success).toBe(true);
    expect(tw.twoWay?.table.length).toBe(4);
    const dd = runAnalysis(
      project({
        mode: 'ddct',
        columns: [col('Group', ['C', 'C', 'C', 'T', 'T', 'T']), col('Bio', ['1', '2', '3', '1', '2', '3']), col('Ct', ['25', '25.2', '24.9', '23', '23.1', '22.8']), col('Ref', ['18', '18.1', '17.9', '18', '18.1', '18'])],
      })
    );
    expect(dd.ddct?.groups[1].fc).toBeGreaterThan(3);
    const doe = runAnalysis(
      project({ mode: 'doe', columns: [col('A', ['-1', '1', '-1', '1']), col('B', ['-1', '-1', '1', '1']), col('Y', ['1', '3', '2', '6'])] })
    );
    expect(doe.doe?.success).toBe(true);
  });

  it('generates scripts for every mode without throwing', () => {
    const modes: ExperimentProject['mode'][] = ['group', 'twoway', 'curve', 'linear', 'ddct', 'doe', 'spc', 'power'];
    for (const mode of modes) {
      const p = project({ mode, columns: [col('A', ['1', '2', '3']), col('B', ['4', '5', '6']), col('C', ['1', '2', '3']), col('D', ['4', '5', '7'])] });
      const b = runAnalysis(p);
      expect(generatePythonCode(p, b).length).toBeGreaterThan(20);
      expect(generateRCode(p, b).length).toBeGreaterThan(20);
    }
  });
});

import { sdUpperLimit } from '../src/components/PowerPlannerPanel';
describe('pilot SD upper limit', () => {
  it('matches the chi-square formula (scipy: sd*sqrt(df/chi2.ppf(0.2, df)))', () => {
    // df=8: chi2.ppf(0.2, 8) = 4.593573612
    expect(sdUpperLimit(1, 8)).toBeCloseTo(Math.sqrt(8 / 4.593573612056168), 6);
  });
});

import { methodsAndResults } from '../src/core/report';
describe('methods text', () => {
  it('names the unit of replication, test and exclusions', () => {
    const p = project({ columns: [col('Ctrl', ['1', '2', '3', '2.5']), col('Trt', ['4', '5', '6', '60'])] });
    p.columns[1].cells[3] = { value: '60', excluded: true, excludedReason: 'Bubble in well' };
    const t = methodsAndResults(p, runAnalysis(p))!;
    expect(t.methods).toContain("Welch's t-test");
    expect(t.methods).toContain('Bubble in well');
    expect(t.results).toContain('95% CI');
  });
});
