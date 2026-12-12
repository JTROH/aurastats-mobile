/**
 * Plain-language "Statistical methods" and "Results" sentences for a lab notebook, thesis or
 * manuscript. Wording states the unit of replication, the test, the multiplicity adjustment
 * and effect sizes with CIs, which reviewers most often find missing.
 */

import { afterLookSentence, planSentences } from './planLock';
import type { AnalysisBundle } from './pipeline';
import { DEFAULT_GROUP_OPTIONS, type ExperimentProject } from './types';

const sig = (v: number | null | undefined, d = 3) => (v === null || v === undefined || !Number.isFinite(v) ? 'NA' : Number(v.toPrecision(d)).toString());
const pTxt = (p: number | null | undefined) =>
  p === null || p === undefined || !Number.isFinite(p) ? 'p undefined' : p < 0.0001 ? 'p < 0.0001' : `p = ${p.toFixed(p < 0.001 ? 4 : 3)}`;

/**
 * Methods and Results text, with the plan (if locked), the deviations from it, and what changed
 * after the results were first viewed, so the text reports the process and not only the end.
 */
export function methodsAndResults(p: ExperimentProject, b: AnalysisBundle): { methods: string; results: string } | null {
  const base = baseMethodsAndResults(p, b);
  if (!base) return null;
  const trail = [planSentences(p, b), afterLookSentence(p)].filter(Boolean).join(' ');
  return trail ? { methods: `${base.methods} ${trail}`, results: base.results } : base;
}

function baseMethodsAndResults(p: ExperimentProject, b: AnalysisBundle): { methods: string; results: string } | null {
  switch (p.mode) {
    case 'group': {
      const r = b.group;
      const res = r?.result;
      if (!r || !res) return null;
      const o = { ...DEFAULT_GROUP_OPTIONS, ...(p.groupOptions ?? {}) };
      const isLog = o.transform === 'log10';
      const unit =
        o.techReps > 1
          ? `Technical replicates (${o.techReps} per sample) were averaged and the biological replicate was the unit of analysis.`
          : 'Each value was treated as an independent biological replicate.';
      const scale = isLog ? ' Data were log10-transformed before analysis; differences are reported as ratios of geometric means.' : '';
      const exList = b.data?.excluded ?? [];
      const reasons = [...new Set(exList.map((e) => e.reason))].join('; ');
      const exclusions = exList.length
        ? ` ${exList.length} value${exList.length > 1 ? 's were' : ' was'} excluded before analysis (${reasons}); with ${exList.length > 1 ? 'them' : 'it'} restored, ${pTxt(r.sensitivityP)}.`
        : ' No values were excluded.';
      const methods = `${unit}${scale} Groups were compared with ${res.testName}${res.postHocMethod ? ` followed by ${res.postHocMethod}` : ''}${res.pMethod ? ` (${res.pMethod} p-values)` : ''}, two-sided, α = ${o.alpha}. Analyses were run in AuraStats Bench; the exported Python/R script reproduces them.${exclusions}`;
      const n = r.groupNames.map((g, i) => `${g} n = ${r.nUsed[i]}`).join(', ');
      let results: string;
      if (res.undefinedReason) {
        results = `The test statistic was undefined (${res.undefinedReason}).`;
      } else if (r.groupNames.length === 2 && (res.meanDiff !== undefined || res.ratio !== undefined)) {
        const eff =
          isLog && res.ratio !== undefined
            ? `the ratio ${r.groupNames[0]}/${r.groupNames[1]} was ${sig(res.ratio)} (${Math.round((res.ciLevel ?? 0.95) * 100)}% CI ${sig(res.ratioCI?.[0])} to ${sig(res.ratioCI?.[1])})`
            : `the difference ${r.groupNames[0]} − ${r.groupNames[1]} was ${sig(res.meanDiff)} (${Math.round((res.ciLevel ?? 0.95) * 100)}% CI ${sig(res.ci95Lower)} to ${sig(res.ci95Upper)})`;
        results = `${n}: ${eff}; ${res.message}${res.effectSizeName ? `, ${res.effectSizeName} = ${sig(res.effectSize)}` : ''}.`;
      } else {
        const ph = (res.postHoc ?? [])
          .map((x) =>
            isLog && x.ratio !== undefined
              ? `${x.groupA} vs ${x.groupB}: ratio ${sig(x.ratio)} (95% CI ${sig(x.ratioCI?.[0])} to ${sig(x.ratioCI?.[1])}), adjusted ${pTxt(x.adjustedPValue)}`
              : `${x.groupA} vs ${x.groupB}: ${x.ciLower !== undefined ? `difference ${sig(x.diff)} (95% CI ${sig(x.ciLower)} to ${sig(x.ciUpper)}), ` : ''}adjusted ${pTxt(x.adjustedPValue)}`
          )
          .join('; ');
        results = `${n}. ${res.testName}: ${res.message}${res.effectSizeName ? `, ${res.effectSizeName} = ${sig(res.effectSize)}` : ''}.${ph ? ` Pairwise: ${ph}.` : ''}`;
      }
      return { methods, results };
    }
    case 'twoway': {
      const r = b.twoWay;
      if (!r?.success) return null;
      const methods = `${r.factorA} and ${r.factorB} effects were tested by two-way ANOVA ${r.additiveOnly ? '(additive model)' : 'with interaction'} using Type III sums of squares and sum-to-zero contrasts${r.transform === 'log10' ? ' on log10-transformed data' : ''}. Levels of ${r.factorA} were compared within each level of ${r.factorB} using the model residual variance, Holm-adjusted.`;
      const rows = r.table.filter((t) => t.f !== undefined).map((t) => `${t.source}: F(${t.df}, ${r.table.find((x) => x.source === 'Residual')?.df ?? '?'}) = ${sig(t.f)}, ${pTxt(t.p)}`);
      return { methods, results: rows.join('; ') + '.' };
    }
    case 'ddct': {
      const r = b.ddct;
      if (!r?.success) return null;
      const effs = r.efficiencyTarget === 100 && r.efficiencyRef === 100;
      const methods = `Relative expression was calculated with the ${effs ? '2^−ΔΔCt method' : `Pfaffl method (efficiencies ${r.efficiencyTarget}% target, ${r.efficiencyRef}% reference)`} relative to ${r.control}. Technical wells were averaged per biological replicate; ΔCt values were compared with ${r.control} by Welch's t-test with Holm adjustment, and fold changes with 95% CIs were back-transformed from the ΔCt scale.`;
      const results = r.groups
        .filter((g) => g.group !== r.control)
        .map((g) => `${g.group} (n = ${g.nBio}): ${sig(g.fc)}-fold (95% CI ${sig(g.fcCI?.[0])} to ${sig(g.fcCI?.[1])}), adjusted ${pTxt(g.adjustedP)}`)
        .join('; ');
      return { methods, results: results + '.' };
    }
    case 'curve': {
      const r = b.curve;
      if (!r?.success) return null;
      const methods = `Concentration-response data were fitted with a ${r.model ?? '4PL'} logistic model by weighted least squares (${r.weighting && r.weighting !== 'none' ? `${r.weighting} weighting` : 'unweighted'}); the ${r.hillSlope < 0 ? 'IC50' : 'EC50'} CI was computed on the log10 scale.`;
      return { methods, results: `${r.hillSlope < 0 ? 'IC50' : 'EC50'} = ${sig(r.ec50)} (95% CI ${sig(r.ci95.ec50[0])} to ${sig(r.ci95.ec50[1])}), Hill slope ${sig(r.hillSlope)}, R² = ${sig(r.r2, 4)}.` };
    }
    case 'linear': {
      const r = b.linear;
      if (!r?.success) return null;
      const quad = r.model === 'quadratic';
      const w = r.weighting && r.weighting !== 'none' ? `weighted least squares (${r.weighting} weighting)` : 'ordinary least squares';
      const rec = (r.recovery ?? []).filter((x) => x.recoveryPct !== null && Number.isFinite(x.recoveryPct));
      const methods = `A ${quad ? 'quadratic' : 'straight-line'} standard curve was fitted to ${r.n} standards by ${w}. Unknowns are back-calculated through the curve with a 95% CI (delta method: curve uncertainty plus the unknown's own replicate noise) and flagged when they fall outside the range of the standards.${rec.length ? ' Each standard was also back-calculated to check its recovery.' : ''}`;
      const fit = quad
        ? `Quadratic term ${sig(r.quadCoef)}, linear term ${sig(r.slope)}, intercept ${sig(r.intercept)}`
        : `Slope ${sig(r.slope)} (95% CI ${sig(r.slopeCI95[0])} to ${sig(r.slopeCI95[1])}), intercept ${sig(r.intercept)}`;
      const pcts = rec.map((x) => x.recoveryPct as number);
      const recTxt = pcts.length ? ` Recovery of the standards ranged from ${sig(Math.min(...pcts))}% to ${sig(Math.max(...pcts))}%.` : '';
      return { methods, results: `${fit}, R² = ${sig(r.r2, 4)}, n = ${r.n}.${recTxt}` };
    }
    case 'doe': {
      const r = b.doe;
      if (!r?.success) return null;
      const k = r.factors.length;
      const sigTest =
        r.method === 'residual'
          ? ` Effects were tested with t-tests on ${r.dfResidual} residual degrees of freedom (α = 0.05).`
          : ` There were no residual degrees of freedom, so effects were judged with Lenth's pseudo standard error (PSE = ${sig(r.pse)}); an effect larger than the margin of error (ME = ${sig(r.me)}) was called active, and the simultaneous margin of error is ${sig(r.sme)}.`;
      const methods = `A two-level factorial screen in ${k} factor${k === 1 ? '' : 's'} (${r.factors.map((f, i) => `${String.fromCharCode(65 + i)} = ${f.name}, ${f.low} to ${f.high}`).join('; ')}) was analysed by least squares on coded −1/+1 levels; an effect is the change in response from the low to the high level.${sigTest}${r.curvature ? ' Center points were used to test for curvature.' : ''}${r.aliases.length ? ` Aliased terms: ${r.aliases.join('; ')}.` : ''}`;
      const active = r.effects.filter((e) => e.significant);
      const eff = active.length
        ? `Active effects: ${active.map((e) => `${e.term} ${sig(e.effect)}${e.p !== null ? ` (${pTxt(e.p)})` : ''}`).join('; ')}.`
        : 'No effect was active.';
      const curv = r.curvature ? ` Curvature: ${sig(r.curvature.estimate)}, ${pTxt(r.curvature.p)}.` : '';
      return { methods, results: `${eff}${curv} R² = ${sig(r.r2, 4)}.` };
    }
    case 'spc': {
      const r = b.spc;
      if (!r?.success) return null;
      const chart =
        r.chartType === 'I-MR'
          ? `${r.totalPoints} individual values were plotted on an individuals and moving-range (I-MR) chart; the within sigma was the average moving range divided by d2 = 1.128.`
          : r.chartType === 'Xbar-R'
            ? `${r.numSubgroups} subgroups of ${r.subgroupSize} were plotted on X-bar and R charts; the within sigma was the average range divided by d2 (AIAG constants).`
            : `${r.numSubgroups} subgroups (${r.totalPoints} values) were plotted on X-bar and S charts; the within sigma was the pooled within-subgroup SD, corrected with c4.`;
      const cap = r.capability;
      const specs = [cap.lsl !== null ? `LSL = ${cap.lsl}` : '', cap.usl !== null ? `USL = ${cap.usl}` : ''].filter(Boolean).join(', ');
      const capM = specs
        ? ` Capability against ${specs} was computed as Cp and Cpk (within sigma) and Pp and Ppk (overall sigma), with approximate 95% CIs (Bissell); normality was checked with the ${r.normality.method} test.`
        : '';
      const methods = `${chart} Control limits are at ±3 sigma. Each point was checked with four run rules: one point beyond 3σ, 9 points in a row on one side of the center line, 6 points in a row rising or falling, and 2 of 3 points beyond 2σ on the same side.${capM}`;
      const rules = r.ruleBreakdown.map((x) => `${x.rule}: ${x.count}`).join('; ');
      // Enough decimals to tell the limits apart (they can be close to each other and far from 0)
      const width = Math.abs(r.ucl - r.lcl);
      const dec = width > 0 && Number.isFinite(width) ? Math.min(10, Math.max(0, Math.ceil(-Math.log10(width)) + 2)) : 3;
      const fx = (v: number) => (Number.isFinite(v) ? v.toFixed(dec) : 'NA');
      const ctl = `Center line ${fx(r.centerLine)}, control limits ${fx(r.lcl)} to ${fx(r.ucl)}. ${
        r.outOfControlCount === 0 ? 'No point gave an out-of-control signal.' : `${r.outOfControlCount} of ${r.points.length} points gave an out-of-control signal${rules ? ` (${rules})` : ''}.`
      }`;
      const ci = (c: [number, number] | null | undefined) => (c ? ` (95% CI ${sig(c[0])} to ${sig(c[1])})` : '');
      const capR = specs && cap.cpk !== null ? ` Cpk = ${sig(cap.cpk)}${ci(cap.cpkCI95)}, Ppk = ${sig(cap.ppk)}${ci(cap.ppkCI95)}. ${cap.verdict}${/[.!?]$/.test(cap.verdict) ? '' : '.'}` : '';
      return { methods, results: `${ctl}${capR}`.trim() };
    }
    case 'power': {
      const r = b.power;
      if (!r?.success) return null;
      const enrol = r.adjustedNPerGroup > r.requiredNPerGroup ? `; with the expected dropout, the enrollment target is ${r.adjustedNPerGroup} per group (total N = ${r.adjustedTotalN})` : '';
      return {
        methods: r.justificationText,
        results: `${r.designLabel}: n = ${r.requiredNPerGroup} per group (total N = ${r.requiredTotalN}) gives ${(r.achievedPower * 100).toFixed(1)}% power${enrol}.`,
      };
    }
    default:
      return null;
  }
}
