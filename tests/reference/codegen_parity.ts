// Parity harness: writes the exported Python and R scripts for each preset/test variant plus the app's own numbers.
// Run: npx vite-node tests/reference/codegen_parity.ts, then run each .scratch/gen/*.py and *.R and compare with summary.json.
import { writeFileSync } from 'fs';
import { parityCases } from './parityCases';
import { runAnalysis } from '../../src/core/pipeline';
import { generatePythonCode, generateRCode } from '../../src/core/codegen';

(globalThis as any).localStorage = { getItem: () => null, setItem: () => {} };
const cases = parityCases();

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
