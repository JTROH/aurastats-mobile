import { describe, expect, it } from 'vitest';
import { runAnalysis } from '../src/core/pipeline';
import { methodsAndResults } from '../src/core/report';
import type { ExperimentProject } from '../src/core/types';
import { createStarterPresets } from '../src/storage/projectStore';
import { parityCases } from './reference/parityCases';

const text = (p: ExperimentProject) => methodsAndResults(p, runAnalysis(p));
const preset = (id: string) => JSON.parse(JSON.stringify(createStarterPresets().find((p) => p.id === id)!)) as ExperimentProject;
const keepRows = (p: ExperimentProject, n: number): ExperimentProject => ({ ...p, columns: p.columns.map((c) => ({ ...c, cells: c.cells.slice(0, n) })) });

const NEW_MODES = ['linear', 'doe', 'spc', 'power'];

describe('Methods text for every mode (snapshots)', () => {
  // A wording change shows up as a snapshot diff: read it, then update with `npx vitest run -u`
  for (const c of parityCases().filter((c) => NEW_MODES.includes(c.p.mode))) {
    it(c.name, () => {
      const t = text(c.p);
      expect(t).not.toBeNull();
      expect(t).toMatchSnapshot();
    });
  }

  it('every example project has Methods text', () => {
    const missing = createStarterPresets()
      .filter((p) => !text(p))
      .map((p) => p.id);
    expect(missing).toEqual([]);
  });
});

describe('Standard Curve', () => {
  it('a straight line reports the slope with its CI and the recovery range', () => {
    const t = text(parityCases().find((c) => c.name === 'lin_linear')!.p)!;
    expect(t.methods).toContain('A straight-line standard curve was fitted to 14 points (7 standard levels) by ordinary least squares.');
    expect(t.results).toMatch(/^Slope \S+ \(95% CI \S+ to \S+\), intercept \S+, R² = \S+, n = 14\. Recovery of the standards ranged from \S+% to \S+%\.$/);
  });

  it('the recovery range uses the same numbers as the %Recovery table', () => {
    const p = preset('preset_bca_linear');
    const pcts = runAnalysis(p).linear!.recovery!.flatMap((r) => (r.recoveryPct === null ? [] : [r.recoveryPct]));
    const lo = Math.min(...pcts).toFixed(1);
    const hi = Math.max(...pcts).toFixed(1);
    expect(text(p)!.results).toContain(`Recovery of the standards ranged from ${lo}% to ${hi}%.`);
  });

  it('one reading per standard: the points are the standards', () => {
    const p = preset('preset_bca_linear');
    const t = text({ ...p, columns: p.columns.slice(0, 2) })!;
    expect(t.methods).toContain('fitted to 7 standards by');
  });

  it('a fit that fails gives no text', () => {
    expect(text(keepRows(preset('preset_bca_linear'), 1))).toBeNull();
  });
});

describe('Factorial screen', () => {
  it('names the factor behind each letter', () => {
    const t = text(preset('preset_doe_transfection'))!;
    expect(t.methods).toContain('(A = DNA (ug), 1 to 3; B = Reagent ratio, 2 to 4; C = Cell density (M/mL), 0.5 to 1)');
    expect(t.methods).toContain('Center points were used to test for curvature.');
    expect(t.results).toContain('Curvature: ');
  });

  it("without center points or replicates, it says Lenth's method was used", () => {
    const t = text(keepRows(preset('preset_doe_transfection'), 8))!;
    expect(t.methods).toContain("Lenth's pseudo standard error");
    expect(t.methods).not.toContain('Center points');
    expect(t.results).not.toContain('R²');
    expect(t).toMatchSnapshot();
  });

  it('short factor names are used as their own labels, as in the effect names', () => {
    const p = preset('preset_doe_transfection');
    const cols = p.columns.map((c, i) => (i === 0 ? { ...c, header: 'pH' } : c));
    const t = text({ ...p, columns: cols })!;
    expect(t.methods).toContain('(pH, 1 to 3; B = Reagent ratio, 2 to 4; C = Cell density (M/mL), 0.5 to 1)');
    expect(t.results).toMatch(/Active effects: pH /);
    expect(t.results).toContain('pH×B');
  });

  it('one center point with a full model: curvature is estimated but not tested', () => {
    const t = text(keepRows(preset('preset_doe_transfection'), 9))!;
    expect(t.methods).toContain('Center points gave a curvature estimate, but no degrees of freedom were left to test it.');
    expect(t.methods).not.toContain('used to test for curvature');
    expect(t.results).toMatch(/Curvature estimate: \S+ \(not tested\)\./);
    expect(t.results).not.toContain('undefined');
  });
});

describe('SPC', () => {
  it('X-bar/R with specs: limits with enough decimals, capability and a full stop', () => {
    const t = text(preset('preset_spc_shaft'))!;
    expect(t.methods).toContain('15 subgroups of 3 were plotted on X-bar and R charts');
    expect(t.methods).toContain('Capability against LSL = 9.95, USL = 10.05');
    expect(t.results).toMatch(/^Center line 10\.\d{4}, control limits 10\.\d{4} to 10\.\d{4}\./);
    expect(t.results).toMatch(/\.$/);
  });

  it('one value per row is an I-MR chart; no specs, no capability', () => {
    const p = preset('preset_spc_shaft');
    const t = text({ ...p, spcConfig: {}, columns: p.columns.slice(0, 1) })!;
    expect(t.methods).toContain('15 individual values were plotted on an individuals and moving-range (I-MR) chart');
    expect(t.methods).not.toContain('Capability');
    expect(t.results).not.toContain('Cpk');
    expect(t).toMatchSnapshot();
  });

  it('unequal subgroup sizes use X-bar and S charts', () => {
    const p = preset('preset_spc_shaft');
    const cols = p.columns.map((c, i) => (i === 2 ? { ...c, cells: c.cells.map((x, r) => (r < 5 ? { ...x, value: '' } : x)) } : c));
    const t = text({ ...p, columns: cols })!;
    expect(t.methods).toContain('were plotted on X-bar and S charts; the within sigma was the pooled within-subgroup SD, corrected with c4.');
    expect(t.results).toMatch(/control limits vary with subgroup size \(lower \S+ to \S+, upper \S+ to \S+\)\./);
  });

  it('a signal on the spread chart is named', () => {
    const p = preset('preset_spc_shaft');
    const vals = ['10.00', '10.01', '9.99', '10.00', '10.01', '9.99', '10.00', '10.30', '10.00', '10.01', '9.99', '10.00', '10.01', '9.99', '10.00'];
    const t = text({ ...p, spcConfig: {}, columns: [{ ...p.columns[0], cells: vals.map((value) => ({ value })) }] })!;
    expect(t.methods).toContain('A point outside the moving-range chart limits was also a signal.');
    expect(t.results).toMatch(/moving-range chart: [1-9]/);
  });

  it('with one spec limit, only Cpk and Ppk are named', () => {
    const p = preset('preset_spc_shaft');
    const t = text({ ...p, spcConfig: { usl: 10.05 } })!;
    expect(t.methods).toContain('Capability against USL = 10.05 was computed as Cpk (within sigma) and Ppk (overall sigma)');
    expect(t.methods).not.toContain('Cp and');
  });
});

describe('Sample size', () => {
  it('uses the protocol justification and names the enrollment target', () => {
    const t = text(preset('preset_power_planner'))!;
    expect(t.methods).toBe(runAnalysis(preset('preset_power_planner')).power!.justificationText);
    expect(t.results).toContain('n = 26 per group (total N = 52)');
    expect(t.results).toContain('the enrollment target is n = 29 per group (total N = 58)');
  });

  it('paired and correlation designs count pairs or observations, not groups', () => {
    const p = preset('preset_power_planner');
    const paired = text({ ...p, powerConfig: { ...p.powerConfig!, design: 'paired_t', effectSize: 0.5 } })!;
    expect(paired.results).toMatch(/: N = \d+ total pairs gives /);
    expect(paired.results).toMatch(/enrollment target is N = \d+ total pairs\.$/);
    expect(paired.results).not.toContain('per group');
    const corr = text({ ...p, powerConfig: { ...p.powerConfig!, design: 'correlation', effectSize: 0.3 } })!;
    expect(corr.results).toMatch(/: N = \d+ total observations gives /);
    expect(corr.results).not.toContain('per group');
  });

  it('with no dropout, there is no enrollment target', () => {
    const p = preset('preset_power_planner');
    const t = text({ ...p, powerConfig: { ...p.powerConfig!, dropoutPercent: 0 } })!;
    expect(t.results).not.toContain('enrollment');
  });
});
