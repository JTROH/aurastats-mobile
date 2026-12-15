// The 26 reference cases: every example project plus test and option variants.
// Used by the script/R parity harness (codegen_parity.ts) and the receipt round-trip test.
import { createStarterPresets } from '../../src/storage/projectStore';
import type { ExperimentProject, GroupTestChoice } from '../../src/core/types';

export function parityCases(): { name: string; p: ExperimentProject }[] {
  const presets = createStarterPresets();
  const cases: { name: string; p: ExperimentProject }[] = [];
  for (const p of presets) cases.push({ name: p.id, p });
  const grp = presets.find((p) => p.id === 'preset_qpcr_anova')!;
  const tests: GroupTestChoice[] = ['welch_anova', 'anova', 'dunnett', 'welch_control', 'kruskal'];
  for (const t of tests) cases.push({ name: `grp_${t}`, p: { ...grp, testChoice: t } });
  cases.push({ name: 'grp_log_ctrl_kruskal', p: { ...grp, testChoice: 'kruskal', groupOptions: { design: 'independent', comparison: 'vs_control', transform: 'log10', techReps: 1, alpha: 0.05 } } });
  cases.push({ name: 'grp_paired_rm', p: { ...grp, testChoice: 'rm_anova', groupOptions: { design: 'paired', comparison: 'all_pairs', transform: 'none', techReps: 1, alpha: 0.05 } } });
  for (const [nm, comparison, transform] of [
    ['grp_block_rcbd', 'all_pairs', 'none'],
    ['grp_block_rcbd_ctrl', 'vs_control', 'none'],
    ['grp_block_rcbd_log', 'all_pairs', 'log10'],
  ] as const) {
    cases.push({ name: nm, p: { ...grp, testChoice: 'auto', groupOptions: { design: 'block', comparison, transform, techReps: 1, alpha: 0.05 } } });
  }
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
  cases.push({ name: 'lin_quadratic', p: { ...lin, linearOptions: { model: 'quadratic', weighting: 'none' } } });
  return cases;
}
