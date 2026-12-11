// Parity harness: writes the exported Python and R scripts for each preset/test variant plus the app's own numbers.
// Run: npx vite-node tests/reference/codegen_parity.ts, then run each .scratch/gen/*.py and *.R and compare with summary.json.
import { writeFileSync } from 'fs';
import { createStarterPresets } from '../../src/storage/projectStore';
import { runAnalysis } from '../../src/core/pipeline';
import { generatePythonCode, generateRCode } from '../../src/core/codegen';
import type { ExperimentProject, GroupTestChoice } from '../../src/core/types';

(globalThis as any).localStorage = { getItem: () => null, setItem: () => {} };
const presets = createStarterPresets();
const cases: { name: string; p: ExperimentProject }[] = [];
for (const p of presets) cases.push({ name: p.id, p });
const grp = presets.find((p) => p.id === 'preset_qpcr_anova')!;
const tests: GroupTestChoice[] = ['welch_anova', 'anova', 'dunnett', 'welch_control', 'kruskal'];
for (const t of tests) cases.push({ name: `grp_${t}`, p: { ...grp, testChoice: t } });
cases.push({ name: 'grp_log_ctrl_kruskal', p: { ...grp, testChoice: 'kruskal', groupOptions: { design: 'independent', comparison: 'vs_control', transform: 'log10', techReps: 1, alpha: 0.05 } } });
cases.push({ name: 'grp_paired_rm', p: { ...grp, testChoice: 'rm_anova', groupOptions: { design: 'paired', comparison: 'all_pairs', transform: 'none', techReps: 1, alpha: 0.05 } } });
cases.push({ name: 'grp_paired_friedman', p: { ...grp, testChoice: 'friedman', groupOptions: { design: 'paired', comparison: 'all_pairs', transform: 'none', techReps: 1, alpha: 0.05 } } });
const two = { ...grp, columns: grp.columns.slice(0, 2) };
for (const t of ['welch', 'unpaired', 'mann_whitney'] as GroupTestChoice[]) cases.push({ name: `two_${t}`, p: { ...two, testChoice: t } });
cases.push({ name: 'two_tost_log', p: { ...two, testChoice: 'tost', groupOptions: { design: 'independent', comparison: 'all_pairs', transform: 'log10', techReps: 1, alpha: 0.05, tostMargin: 1.25 } } });
for (const t of ['paired', 'wilcoxon'] as GroupTestChoice[]) cases.push({ name: `pair_${t}`, p: { ...two, testChoice: t, groupOptions: { design: 'paired', comparison: 'all_pairs', transform: 'none', techReps: 1, alpha: 0.05 } } });
cases.push({ name: 'two_techreps', p: { ...two, testChoice: 'welch', groupOptions: { design: 'independent', comparison: 'all_pairs', transform: 'none', techReps: 2, alpha: 0.05 } } });
const curve = presets.find((p) => p.id === 'preset_ic50_4pl')!;
cases.push({ name: 'curve_w', p: { ...curve, curveOptions: { model: '4PL', weighting: '1/Y2' } } });
cases.push({ name: 'curve_5pl', p: { ...curve, curveOptions: { model: '5PL', weighting: 'none' } } });
const lin = presets.find((p) => p.id === 'preset_bca_linear')!;
// zero standard -> weighting needs x>0; use unweighted linear
cases.push({ name: 'lin_linear', p: { ...lin, linearOptions: { model: 'linear', weighting: 'none' } } });

const summary: Record<string, unknown> = {};
for (const c of cases) {
  const b = runAnalysis(c.p);
  writeFileSync(`.scratch/gen/${c.name}.py`, generatePythonCode(c.p, b));
  writeFileSync(`.scratch/gen/${c.name}.R`, generateRCode(c.p, b));
  summary[c.name] = {
    group: b.group && { test: b.group.result?.testName, p: b.group.result?.pValue, stat: b.group.result?.stat, ci: [b.group.result?.ci95Lower, b.group.result?.ci95Upper], ratio: b.group.result?.ratioCI, post: b.group.result?.postHoc?.map((x) => [x.groupA, x.groupB, +x.adjustedPValue.toPrecision(4), x.ciLower, x.ciUpper]) },
    twoWay: b.twoWay && { table: b.twoWay.table.map((r) => [r.source, r.f, r.p]), se: b.twoWay.simpleEffects.map((x) => [x.groupA, x.groupB, x.diff, x.adjustedPValue]) },
    ddct: b.ddct && b.ddct.groups.map((g) => [g.group, g.fc, g.fcCI, g.pValue, g.adjustedP]),
    doe: b.doe && { eff: b.doe.effects.map((e) => [e.term, +e.effect.toPrecision(5), e.p]), curv: b.doe.curvature, pse: b.doe.pse },
    curve: b.curve && { ec50: b.curve.ec50, ci: b.curve.ci95.ec50, hill: b.curve.hillSlope },
    linear: b.linear && { slope: b.linear.slope, int: b.linear.intercept, q: b.linear.quadCoef, r2: b.linear.r2 },
    spc: b.spc && { chart: b.spc.chartType, cpk: b.spc.capability.cpk, ci: b.spc.capability.cpkCI95, sw: b.spc.capability.sigmaWithin },
    power: b.power && { n: b.power.requiredNPerGroup, N: b.power.requiredTotalN },
  };
}
writeFileSync('.scratch/gen/summary.json', JSON.stringify(summary, null, 1));
console.log('wrote', cases.length);
