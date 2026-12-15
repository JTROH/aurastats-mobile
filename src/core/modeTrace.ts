/**
 * "Why this analysis?" for the modes outside Compare Groups: Two-Factor, qPCR ΔΔCt, Factorial
 * Screen, Dose-Response and Standard Curve (docs/method-advisor-plan.md, phase 2). Each step reads
 * a setting the scientist set (or its default) or something the data shows. Nothing here changes
 * the analysis: it only explains the choices the mode already made.
 */
import { HANDOFF_TEXT } from './decision/content';
import type { Provenance } from './decision/facts';
import type { WhyStep, WhyView } from './decision/whyView';
import type { AnalysisBundle } from './pipeline';
import { MODE_LABELS } from './stepLogView';
import type { AnalysisMode, ExperimentProject } from './types';

export const MODE_TRACE_VERSION = 'modes-1';

/** "A linear mixed model…" → "a linear mixed model…", for use inside a sentence */
const lowerFirst = (s: string) => (/^(A|An) /.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const handoffMethod = (id: string) => lowerFirst(HANDOFF_TEXT[id].method);

const num = (x: number) => String(Number(x.toPrecision(4)));
const fmtP = (p: number) => (p < 0.0001 ? 'p < 0.0001' : `p = ${p.toFixed(4)}`);

/**
 * Where the mode came from: the Method Advisor or the scientist picked it ("you set"), or the
 * scan suggested it from the table ("from your data"). A mode changed since then is the scientist's.
 */
export function modeOrigin(p: ExperimentProject): { provenance: Provenance; text: string } {
  const created = (p.log ?? []).find((e) => e.kind === 'created');
  const source = created?.detail.source;
  if (created && created.detail.mode === p.mode) {
    if (source === 'advisor') return { provenance: 'declared', text: 'The Method Advisor recommended this mode from your answers.' };
    if (source === 'scan') {
      const suggested = created.detail.suggestedMode;
      // Older scans did not store the suggestion: their mode was always the suggestion
      if (suggested === undefined || suggested === p.mode) return { provenance: 'detected', text: 'The scan suggested this mode from the layout of the table.' };
      return { provenance: 'declared', text: 'You chose this mode when you imported the scan.' };
    }
  }
  return { provenance: 'declared', text: 'You chose this mode.' };
}

function modeStep(p: ExperimentProject, consequence: string): WhyStep {
  const o = modeOrigin(p);
  return { key: 'mode', question: 'Which analysis?', answer: MODE_LABELS[p.mode], provenance: o.provenance, consequence: `${o.text} ${consequence}` };
}

const prov = (set: boolean): Provenance => (set ? 'declared' : 'default');

function view(
  mode: AnalysisMode,
  parts: Pick<WhyView, 'summary' | 'reason' | 'steps' | 'resultName' | 'counterfactuals'> & Partial<Pick<WhyView, 'notes' | 'modifiers'>>
): WhyView {
  return {
    heading: 'Why this analysis?',
    pathLabel: 'How the analysis was set up',
    resultLabel: 'Result',
    modifiers: [],
    notes: [],
    noCounterfactual: 'No other setting changes the analysis.',
    version: `${MODE_LABELS[mode]} · ${MODE_TRACE_VERSION}`,
    ...parts,
  };
}

const cf = (key: string, text: string) => ({ key, text });

/** Number of rows with a value in a text column (Bio rep IDs, factor labels) */
const filledRows = (p: ExperimentProject, c: number) => (p.columns[c]?.cells ?? []).filter((cell) => cell.value.trim() !== '').length;

function twoWay(p: ExperimentProject, b: AnalysisBundle): WhyView {
  const r = b.twoWay;
  const ok = Boolean(r?.success);
  const isLog = (p.groupOptions?.transform ?? 'none') === 'log10';
  const vsControl = p.groupOptions?.comparison === 'vs_control';
  const fa = r?.factorA || p.columns[0]?.header || 'Factor A';
  const fb = r?.factorB || p.columns[1]?.header || 'Factor B';
  const steps: WhyStep[] = [modeStep(p, 'Two factors set on purpose, crossed: every level of one with every level of the other.')];
  const additive = ok && r!.additiveOnly;
  const empty = ok && r!.cellMeans.some((c) => c.n === 0);
  if (ok) {
    steps.push({
      key: 'replication',
      question: 'Values in each cell?',
      answer: empty ? 'some cells are empty' : additive ? 'one value per cell' : 'replicates in every cell',
      provenance: 'detected',
      consequence: additive
        ? `The interaction cannot be tested${empty ? ' with empty cells' : ' without replicates inside a cell'}. The app fits the additive model (main effects only), which assumes no interaction.`
        : `The interaction can be tested, so the model has ${fa}, ${fb} and ${fa} × ${fb}.`,
    });
    const ns = r!.cellMeans.filter((c) => c.n > 0).map((c) => c.n);
    const balanced = ns.every((n) => n === ns[0]);
    steps.push({
      key: 'balance',
      question: 'Same n in every cell?',
      answer: balanced ? 'yes (balanced)' : 'no (unbalanced)',
      provenance: 'detected',
      consequence: balanced
        ? 'With equal cells, the sums of squares do not depend on the order of the terms.'
        : 'With unequal cells, Type III sums of squares test each effect adjusted for the others (sum-to-zero coding).',
    });
  }
  steps.push({
    key: 'scale',
    question: 'How do you read the change?',
    answer: isLog ? 'log scale' : 'linear scale',
    provenance: prov(p.groupOptions?.transform !== undefined),
    consequence: isLog ? 'The model runs on log10 values; simple effects are ratios.' : 'The model runs on the raw values; simple effects are differences.',
  });
  steps.push({
    key: 'comparisons',
    question: `Which ${fa} comparisons?`,
    answer: vsControl ? 'each vs the first level' : 'all pairs',
    provenance: prov(p.groupOptions?.comparison !== undefined),
    consequence: `Simple effects of ${fa} within each level of ${fb}, with the model error term and Holm adjustment.`,
  });
  const name = `Two-way ANOVA (Type III${additive ? ', additive model' : ''})`;
  return view('twoway', {
    summary: `${name}, because: two crossed factors · ${ok ? (additive ? 'one value per cell' : 'replicated cells') : 'no data yet'} · ${isLog ? 'log' : 'linear'} scale`,
    reason: 'Both factors were set on purpose and crossed, so one model estimates the effect of each factor and whether one changes the effect of the other (the interaction).',
    steps,
    resultName: name,
    counterfactuals: [
      ...(ok
        ? [additive ? cf('replication', 'With 2 or more replicates in every cell, you would also get the interaction test.') : cf('replication', 'With one value per cell, the app would fit the additive model and could not test the interaction.')]
        : []),
      cf('structure', `If the same subjects or blocks got every condition, the advisor would point you to ${handoffMethod('h_twoway_mixed')}.`),
      cf('unit', `If samples had unequal or nested wells, the advisor would point you to ${handoffMethod('h_twoway_unit')}.`),
      cf('response', `If the response were a score or rank, the advisor would point you to ${handoffMethod('h_twoway_rank')}.`),
      cf('factors', 'With only one factor, you would use Compare Groups.'),
    ],
  });
}

function ddct(p: ExperimentProject, b: AnalysisBundle): WhyView {
  const r = b.ddct;
  const ok = Boolean(r?.success);
  const effT = p.ddctOptions?.efficiencyTarget ?? 100;
  const effR = p.ddctOptions?.efficiencyRef ?? 100;
  const livak = effT === 100 && effR === 100;
  const hasBio = filledRows(p, 1) > 0;
  const steps: WhyStep[] = [modeStep(p, 'Relative expression of a target gene, against a reference gene and a control group.')];
  steps.push({
    key: 'efficiency',
    question: 'Primer efficiencies?',
    answer: livak ? '100% for both' : `target ${effT}%, reference ${effR}%`,
    provenance: prov(p.ddctOptions !== undefined),
    consequence: livak ? 'Classic 2^−ΔΔCt (Livak): each cycle doubles the product.' : 'Pfaffl method: the fold change uses the efficiencies you entered.',
  });
  steps.push({
    key: 'bio',
    question: 'Bio rep IDs?',
    answer: hasBio ? 'given' : 'none',
    provenance: 'detected',
    consequence: hasBio
      ? 'Wells with the same group and Bio rep are averaged first, so n counts biological replicates, not wells.'
      : 'Each row counts as one biological replicate.',
  });
  if (ok) {
    const k = r!.groups.length;
    steps.push({
      key: 'control',
      question: 'Control group?',
      answer: r!.control,
      provenance: 'detected',
      consequence: `The first group listed is the calibrator. Fold changes are relative to it${k > 2 ? `, and the ${k - 1} comparisons with it are Holm-adjusted` : ''}.`,
    });
  }
  const name = livak ? '2^−ΔΔCt with Welch t on ΔCt' : 'Pfaffl (efficiency-corrected) with Welch t on ΔCt';
  return view('ddct', {
    summary: `${name}, because: target vs reference gene · ${livak ? 'efficiencies 100%' : 'measured efficiencies'} · ${hasBio ? 'wells averaged per Bio rep' : 'one row per sample'}`,
    reason: 'Ct values are already on a log2 scale. The app tests ΔCt (target − reference) per biological replicate against the control, then reports the fold change with an asymmetric CI.',
    steps,
    resultName: name,
    counterfactuals: [
      livak
        ? cf('efficiency', 'If the primer efficiencies were not 100%, you would enter them and get the Pfaffl method.')
        : cf('efficiency', 'With efficiencies of 100% for both genes, you would get the classic 2^−ΔΔCt method.'),
      ...(hasBio ? [] : [cf('bio', 'If some rows were repeat wells of one sample, a Bio rep ID would average them first, so n would count samples, not wells.')]),
    ],
  });
}

function doe(p: ExperimentProject, b: AnalysisBundle): WhyView {
  const r = b.doe;
  const ok = Boolean(r?.success);
  const steps: WhyStep[] = [modeStep(p, 'A two-level factorial screen: which factors change the response the most.')];
  let because = 'no data yet';
  let name = 'Factorial screen';
  if (ok) {
    const k = r!.factors.length;
    const fractional = r!.aliases.length > 0;
    const lenth = r!.method === 'lenth';
    const center = r!.curvature !== null && r!.curvature !== undefined;
    steps.push({
      key: 'factors',
      question: 'Factors?',
      answer: `${k} at two levels`,
      provenance: 'detected',
      consequence: 'Each effect is the mean at the high level minus the mean at the low level.',
    });
    steps.push({
      key: 'fraction',
      question: 'Every combination run?',
      answer: fractional ? 'no (fractional)' : 'yes (full factorial)',
      provenance: 'detected',
      consequence: fractional
        ? 'Some effects are estimated together (aliased). The app cannot tell the two terms of an aliased pair apart.'
        : 'Every main effect and interaction is estimated on its own.',
    });
    steps.push({
      key: 'error',
      question: 'Replicates or spare runs?',
      answer: lenth ? 'none' : `${r!.dfResidual} residual df`,
      provenance: 'detected',
      consequence: lenth
        ? "No error estimate is left, so Lenth's method judges each effect against the spread of the small effects (PSE, ME, SME)."
        : 'Effects are tested with t-tests against the residual error.',
    });
    steps.push({
      key: 'center',
      question: 'Center points?',
      answer: center ? 'yes' : 'no',
      provenance: 'detected',
      consequence: center ? 'The app tests for curvature between the low and the high levels.' : 'The app cannot check for curvature.',
    });
    name = lenth ? "Factorial screen (Lenth's method)" : 'Factorial screen (t-tests on effects)';
    because = `${k} factors · two levels · ${fractional ? 'fractional' : 'full factorial'} · ${lenth ? 'unreplicated' : 'residual error'}`;
  }
  const lenth = ok && r!.method === 'lenth';
  const center = ok && r!.curvature !== null && r!.curvature !== undefined;
  return view('doe', {
    summary: `${name}, because: ${because}`,
    reason: 'A two-level design changes several factors at once, so a few runs show which factors matter. It ranks factors for the next experiment; it does not find the best settings.',
    steps,
    resultName: name,
    counterfactuals: [
      ...(lenth ? [cf('error', 'With replicate runs or center points, effects would be tested with t-tests against the residual error.')] : []),
      ...(ok && !center ? [cf('center', 'With 3 to 5 center points, you would also get a curvature test.')] : []),
      cf('levels', `If some factor had 3 or more levels, the advisor would point you to ${handoffMethod('h_multilevel')}.`),
      cf('goal', `If you wanted the best settings (an optimum), the advisor would point you to ${handoffMethod('h_optimize')}.`),
    ],
  });
}

const WEIGHT_TEXT: Record<string, string> = {
  none: 'Every point counts the same. Right when the SD is about the same at every level.',
  '1/Y': 'Points with a high signal count less. Use it when the SD grows with the signal.',
  '1/Y2': 'High signals count much less. Typical for immunoassays, where the CV stays about the same.',
  '1/X': 'High standards count less. Use it when the SD grows with the amount.',
  '1/X2': 'High standards count much less. Use it when the CV stays about the same; the low standards then fit better.',
};
const weightLabel = (w: string) => (w === 'none' ? 'no weighting' : `weighted ${w.replace('2', '²')}`);

function curve(p: ExperimentProject, b: AnalysisBundle): WhyView {
  const r = b.curve;
  const ok = Boolean(r?.success);
  const model = p.curveOptions?.model ?? '4PL';
  const weighting = p.curveOptions?.weighting ?? 'none';
  const fixB = p.curveOptions?.fixBottom;
  const fixT = p.curveOptions?.fixTop;
  const fixed = [fixB !== undefined && fixB !== null ? `bottom = ${fixB}` : '', fixT !== undefined && fixT !== null ? `top = ${fixT}` : ''].filter(Boolean);
  const steps: WhyStep[] = [modeStep(p, 'An S-shaped response against log concentration.')];
  steps.push({
    key: 'model',
    question: 'Curve model?',
    answer: model,
    provenance: prov(p.curveOptions?.model !== undefined),
    consequence:
      model === '4PL'
        ? 'A symmetric S-curve with 4 parameters: bottom, top, EC50 and Hill slope.'
        : 'A fifth parameter lets the curve bend more at one end. It needs more points and can be less stable.',
  });
  steps.push({ key: 'weighting', question: 'Weighting?', answer: weightLabel(weighting), provenance: prov(p.curveOptions?.weighting !== undefined), consequence: WEIGHT_TEXT[weighting] ?? '' });
  steps.push({
    key: 'plateaus',
    question: 'Plateaus?',
    answer: fixed.length ? `fixed: ${fixed.join(', ')}` : 'both free',
    provenance: prov(fixed.length > 0),
    consequence: fixed.length
      ? 'A fixed plateau is not estimated. Use it only when the data do not reach that plateau and you know its value.'
      : 'The fit estimates both plateaus from the data.',
  });
  if (ok) {
    const falls = r!.hillSlope < 0;
    steps.push({
      key: 'direction',
      question: 'Does the response rise or fall with dose?',
      answer: falls ? 'falls' : 'rises',
      provenance: 'detected',
      consequence: falls ? 'The midpoint is reported as the IC50 (inhibition).' : 'The midpoint is reported as the EC50.',
    });
  }
  const name = `${model} fit${weighting !== 'none' ? `, ${weightLabel(weighting)}` : ''}`;
  return view('curve', {
    summary: `${name}, because: dose series · S-shaped · ${weightLabel(weighting)}`,
    reason: 'A dose series gives an S-shaped response against log concentration. A 4PL or 5PL curve fits that shape and gives the EC50 (or IC50) with a CI computed on the log scale.',
    steps,
    resultName: name,
    counterfactuals: [
      model === '4PL'
        ? cf('model', 'If the curve bent more at one end than the other, you would use the 5PL model.')
        : cf('model', 'If the curve were symmetric, the 4PL model would be simpler and more stable.'),
      weighting === 'none'
        ? cf('weighting', 'If the SD grew with the signal, you would use 1/Y or 1/Y² weighting.')
        : cf('weighting', 'If the SD were about the same at every level, you would use no weighting.'),
      cf('shape', 'If the signal were a straight line over the range of the standards, you would use Standard Curve.'),
    ],
  });
}

function linear(p: ExperimentProject, b: AnalysisBundle): WhyView {
  const r = b.linear;
  const ok = Boolean(r?.success);
  const model = p.linearOptions?.model ?? 'linear';
  const weighting = p.linearOptions?.weighting ?? 'none';
  const steps: WhyStep[] = [modeStep(p, 'A line through the standards, used to read the amount in each unknown.')];
  steps.push({
    key: 'model',
    question: 'Line or slight bend?',
    answer: model === 'linear' ? 'straight line' : 'quadratic',
    provenance: prov(p.linearOptions?.model !== undefined),
    consequence: model === 'linear' ? 'Y = a + b·X.' : 'Y = a + b·X + c·X², for a slight bend at the top of the range.',
  });
  steps.push({ key: 'weighting', question: 'Weighting?', answer: weightLabel(weighting), provenance: prov(p.linearOptions?.weighting !== undefined), consequence: WEIGHT_TEXT[weighting] ?? '' });
  if (ok) {
    const levels = b.xy?.byX.length ?? 0;
    const range = r!.standardsRange;
    steps.push({
      key: 'standards',
      question: 'Standards?',
      answer: `${r!.n} points at ${levels} levels`,
      provenance: 'detected',
      consequence: range
        ? `The fit uses every replicate. Unknowns are read reliably only inside the standards, from ${num(range[0])} to ${num(range[1])}.`
        : 'The fit uses every replicate.',
    });
  }
  const curvatureP = ok && model === 'linear' ? (r!.curvatureP ?? null) : null;
  if (curvatureP !== null) {
    steps.push({
      key: 'curvature',
      question: 'Do the standards bend?',
      answer: curvatureP < 0.05 ? `yes (${fmtP(curvatureP)})` : `no (${fmtP(curvatureP)})`,
      provenance: 'detected',
      consequence:
        curvatureP < 0.05
          ? 'A straight line misplaces unknowns even when R² looks excellent. BCA or Bradford: run the standards again with new dilutions in a narrower range. Other assays: try the quadratic model or Dose-Response.'
          : 'A test of a quadratic term finds no bend, so the straight line is fine.',
    });
  }
  const name = `${model === 'linear' ? 'Linear' : 'Quadratic'} fit${weighting !== 'none' ? `, ${weightLabel(weighting)}` : ''}`;
  return view('linear', {
    summary: `${name}, because: standards · ${model === 'linear' ? 'straight line' : 'slight bend'} · ${weightLabel(weighting)}`,
    reason: 'Over the working range the signal changes in step with the amount, so a fit through the standards turns the signal of each unknown back into an amount.',
    steps,
    resultName: name,
    counterfactuals: [
      model === 'linear'
        ? cf('model', 'If the standards bent slightly, you would use the quadratic model. For BCA or Bradford, you would run new dilutions in a narrower range instead.')
        : cf('model', 'If the standards were on a straight line, the linear model would be simpler. For BCA or Bradford, use a range where the line is straight.'),
      weighting === 'none'
        ? cf('weighting', 'If the SD grew with the amount, you would use 1/X or 1/X² weighting.')
        : cf('weighting', 'If the SD were about the same at every level, you would use no weighting.'),
      cf('shape', 'If the curve were S-shaped (an ELISA, for example), you would use Dose-Response (4PL or 5PL).'),
    ],
  });
}

/** "Why this analysis?" for the current mode, or null for a mode without one (Compare Groups has its own trace) */
export function buildModeWhy(p: ExperimentProject, b: AnalysisBundle): WhyView | null {
  switch (p.mode) {
    case 'twoway':
      return twoWay(p, b);
    case 'ddct':
      return ddct(p, b);
    case 'doe':
      return doe(p, b);
    case 'curve':
      return curve(p, b);
    case 'linear':
      return linear(p, b);
    default:
      return null;
  }
}
