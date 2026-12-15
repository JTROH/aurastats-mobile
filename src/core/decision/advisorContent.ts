/**
 * Authored text for the Method Advisor interview (docs/method-advisor-plan.md, sections 4.2 and 4.3).
 * The advisor tree (advisor.ts) decides; this text only asks and explains. Structural tests check
 * that every fact, every answer, every mode leaf and every hand-off has text here.
 */
import type { AnalysisMode } from '../types';

export interface InterviewAnswer {
  /** Button text */
  label: string;
  /** One line under the button: a bench example */
  help?: string;
  /** Short answer for the path ("measured value") */
  short: string;
  /** Start of a "what would change it" line ("If you were comparing groups") */
  ifText: string;
}

export interface InterviewQuestion {
  question: string;
  /** One line: why the answer matters */
  whyWeAsk: string;
  /** "Learn more": a short explanation with a bench example */
  learnMore: string;
  answers: Record<string, InterviewAnswer>;
}

/** Every fact the interview can ask: the root facts and the Compare Groups facts */
export const INTERVIEW_TEXT: Record<string, InterviewQuestion> = {
  goal: {
    question: 'What do you want to find out?',
    whyWeAsk: 'The goal picks the kind of analysis. A test that compares groups cannot read an unknown off a standard curve.',
    learnMore:
      'Say what you want to report at the end. "Drug lowers IL-6" is a comparison. "The sample has 12 ng/mL" is a calibration. "EC50 = 40 nM" is a potency. "Fold change of GAPDH-normalized MYC" is relative expression.',
    answers: {
      compare: { label: 'Compare groups or conditions', help: 'Control vs treated, 3 strains, before vs after', short: 'compare groups', ifText: 'If you were comparing groups' },
      calibrate: { label: 'Read unknowns off a standard curve', help: 'ELISA, BCA, a calibration series', short: 'standard curve', ifText: 'If you were reading unknowns off a standard curve' },
      potency: { label: 'Find a potency (EC50 / IC50)', help: 'A dose-response series of a compound', short: 'potency', ifText: 'If you wanted a potency (EC50 / IC50)' },
      relative_expression: { label: 'Relative gene expression (qPCR)', help: 'Target and reference Ct values', short: 'qPCR expression', ifText: 'If you wanted relative expression from qPCR' },
      screen: { label: 'Find which factors matter', help: 'Several settings at a low and a high level', short: 'factor screen', ifText: 'If you wanted to find which factors matter' },
      optimize: { label: 'Find the best settings (optimum)', help: 'Tune 2 or 3 factors that you know matter', short: 'optimum', ifText: 'If you wanted to find an optimum' },
      sample_size: { label: 'Plan how many samples I need', help: 'Before the experiment', short: 'sample size', ifText: 'If you wanted to plan the sample size' },
      monitor: { label: 'Monitor a process over time', help: 'Batch results, control charts, Cpk', short: 'process monitoring', ifText: 'If you wanted to monitor a process' },
      agreement: { label: 'Check if two methods agree', help: 'New assay vs reference assay on the same samples', short: 'method agreement', ifText: 'If you wanted to check method agreement' },
      survival: { label: 'Time until an event', help: 'Survival, time to tumour, time to relapse', short: 'time to event', ifText: 'If you measured time until an event' },
    },
  },
  calibShape: {
    question: 'What shape is your standard curve?',
    whyWeAsk: 'A straight line and an S-shaped curve need different models. The wrong model gives wrong concentrations at the ends.',
    learnMore:
      'A BCA or Bradford assay is usually straight over a narrow range. If yours bends, run the standards again with a new set of dilutions in a narrower range. Some other assays bend slightly; a quadratic can fit them. An ELISA or other immunoassay is usually S-shaped: flat at the bottom, steep in the middle, flat at the top. If you are not sure, the 4-parameter (4PL) model also fits curves that are close to straight.',
    answers: {
      linear: { label: 'A straight line (or a slight bend)', help: 'BCA, Bradford, most absorbance assays', short: 'straight line', ifText: 'If the curve were a straight line' },
      sigmoidal: { label: 'An S-shaped curve', help: 'ELISA and other immunoassays', short: 'S-shaped', ifText: 'If the curve were S-shaped' },
    },
  },
  nFactors: {
    question: 'How many things did you change on purpose?',
    whyWeAsk: 'One factor gives groups to compare. Two factors can interact, so they need a model that tests the interaction.',
    learnMore:
      'A factor is something you set: drug, dose, genotype, time. "Drug A, drug B, vehicle" is one factor with 3 levels. "Drug (yes/no) × genotype (WT/KO)" is two factors. Do not count plates, days or donors here; the app asks about them later.',
    answers: {
      '1': { label: 'One factor', help: 'Control vs drug, or 4 doses, or 3 strains', short: '1 factor', ifText: 'With one factor' },
      '2': { label: 'Two factors, crossed', help: 'Drug × genotype, treatment × time', short: '2 factors', ifText: 'With two crossed factors' },
      '3+': { label: 'Three or more factors', help: 'Temperature, pH, concentration, …', short: '3+ factors', ifText: 'With three or more factors' },
    },
  },
  factorLevels: {
    question: 'How many levels does each factor have?',
    whyWeAsk: 'Two levels per factor (low and high) give a factorial screen. More levels need a general model.',
    learnMore:
      'A 2-level screen tests each factor at a low and a high setting, often with a few center points. It finds the factors that matter with few runs. If a factor has 3 or more fixed levels, a general multi-way ANOVA is needed.',
    answers: {
      two_level: { label: 'Two levels each (low / high)', help: 'Optionally with center points', short: '2 levels', ifText: 'With two levels per factor' },
      multi_level: { label: 'Three or more levels for some factor', help: 'For example 3 temperatures', short: '3+ levels', ifText: 'With 3 or more levels for some factor' },
    },
  },
  response: {
    question: 'What did you measure?',
    whyWeAsk: 'The kind of value picks the family of tests. Scores need rank tests; yes/no outcomes, small counts and survival times need other methods.',
    learnMore:
      'A measured value has real units: ng/mL, absorbance, tumour volume, Ct. A score is an ordered category: 0–4 histology, a pain scale. A yes/no outcome is one of two states per sample. Small counts are a few events per sample (0–20 colonies). Large counts (CFU in the thousands) count as measured values on the log scale.',
    answers: {
      continuous: { label: 'A measured value', help: 'Concentration, signal, size, Ct', short: 'measured value', ifText: 'If the response were a measured value' },
      ordinal: { label: 'A score or rank', help: 'Histology score 0–4, pain scale', short: 'score / rank', ifText: 'If the response were a score or rank' },
      binary: { label: 'Yes / no per sample', help: 'Tumour formed, infected, responded', short: 'yes / no', ifText: 'If the response were yes/no' },
      count_small: { label: 'Small counts (0–20)', help: 'Revertant colonies, foci per field', short: 'small counts', ifText: 'If the response were small counts (0–20)' },
      time_to_event: { label: 'Time to an event', help: 'Some samples have no event by the end', short: 'time to event', ifText: 'If the response were a time to an event' },
    },
  },
  unitMatch: {
    question: 'What got the treatment, and what did you measure?',
    whyWeAsk: 'The unit that got the treatment is the unit of n. Wells or cells from one sample are not independent replicates.',
    learnMore:
      'If you treat one flask and image 50 cells, you asked the flask one question 50 times; you did not ask 50 flasks. n is the number of flasks. Triplicate wells of one mouse\'s serum are one mouse. With one factor, the app averages equal wells for you. With two factors, you average them before you enter the data. Unequal or nested wells need a mixed model.',
    answers: {
      same: { label: 'One value per sample', help: 'Each value is its own mouse, culture or donor', short: 'one value per sample', ifText: 'If each value were one biological sample' },
      subsampled_equal: { label: 'The same number of wells per sample', help: 'Every sample run in triplicate', short: 'wells averaged', ifText: 'If every sample had the same number of wells' },
      subsampled_unequal: { label: 'Unequal wells or cells per sample', help: '3 to 7 cells imaged per animal', short: 'unequal wells', ifText: 'If samples had unequal numbers of wells or cells' },
      nested: { label: 'Nested (wells in plates in donors)', help: 'Two or more levels of grouping', short: 'nested', ifText: 'If the design were nested' },
    },
  },
  structure: {
    question: 'How are the groups related?',
    whyWeAsk: 'Matched rows let the test remove the row-to-row variation. A subject measured repeatedly and a randomized plate or day block need different models.',
    learnMore:
      'Independent: each group has its own mice or cultures. Same subject: one donor or animal is measured under every condition. Block: each plate or day holds every condition, with positions randomized; the plate is not a subject, it only shifts all values together.',
    answers: {
      independent: { label: 'Independent samples', help: 'Each group has its own animals or cultures', short: 'independent', ifText: 'If the samples were independent' },
      repeated: { label: 'Same subject, measured repeatedly', help: 'Each donor or animal gets every condition', short: 'same subject', ifText: 'If each subject were measured under every condition' },
      complete_block: { label: 'Same plate / day block (order randomized)', help: 'Every plate or day has every condition', short: 'complete blocks', ifText: 'If each plate or day held every condition' },
      incomplete_block: { label: 'Blocks, but not every condition in every block', help: 'Too many conditions to fit on one plate', short: 'incomplete blocks', ifText: 'If some blocks were missing a condition' },
    },
  },
  k: {
    question: 'How many groups or conditions?',
    whyWeAsk: 'Two groups need one comparison. Three or more need an overall test and a correction for many comparisons.',
    learnMore: 'Count the control too. Control + 3 doses is 4 groups.',
    answers: {
      '2': { label: '2', help: 'For example control and treated', short: '2 groups', ifText: 'With 2 groups' },
      '3+': { label: '3 or more', help: 'For example control and 3 doses', short: '3+ groups', ifText: 'With 3 or more groups' },
    },
  },
  question: {
    question: 'Do you want to find a difference, or show they are the same?',
    whyWeAsk: 'A non-significant difference does not show that groups are the same. To show that, you need an equivalence test and a margin set in advance.',
    learnMore:
      'Most experiments look for a difference. A lot-to-lot or method-transfer study wants to show the results are equivalent: within a margin you choose before the run, for example ±10%.',
    answers: {
      difference: { label: 'Find a difference', help: 'Does the drug change the readout?', short: 'difference', ifText: 'If you were looking for a difference' },
      equivalence: { label: 'Show they are equivalent', help: 'New lot vs old lot within ±10%', short: 'equivalence', ifText: 'If you wanted to show equivalence' },
    },
  },
  comparisons: {
    question: 'Which comparisons do you care about?',
    whyWeAsk: 'Every extra comparison costs power. Testing only the comparisons you care about keeps more of it.',
    learnMore: 'With a control and 4 doses, "each vs control" is 4 comparisons. "All pairs" is 10. Decide before you see the data.',
    answers: {
      all_pairs: { label: 'All pairs', help: 'Every group against every other group', short: 'all pairs', ifText: 'If you wanted all pairs' },
      vs_control: { label: 'Each group vs the control', help: 'The control goes in the first column', short: 'vs control', ifText: 'If you only wanted each group vs the control' },
    },
  },
};

/** "I'm not sure": the conservative value used instead, and what to say about it */
export const UNSURE_TEXT: Record<string, string> = {
  goal: 'Assumed: you compare groups. You can change this at any time.',
  calibShape: 'Assumed: S-shaped. The 4PL model also fits curves that are close to straight.',
  nFactors: 'Assumed: one factor.',
  factorLevels: 'Assumed: two levels per factor.',
  response: 'Assumed: a measured value.',
  unitMatch: 'Assumed: one value per sample. If you ran wells in replicate, set "Wells per biological sample" in the project.',
  structure: 'Assumed: independent samples. This rarely makes false positives more likely; with matched rows it usually costs power.',
  k: 'Assumed: 2 groups. The project uses the number of columns you fill in.',
  question: 'Assumed: you look for a difference.',
  comparisons: 'Assumed: all pairs. This is the safe choice; it only costs some power.',
};

/** Two-Factor has no wells setting, so its text for the unit question differs */
export const UNSURE_UNIT_TWOWAY = 'Assumed: one value per sample. If you ran wells in replicate, average the wells of each sample before you enter the data.';

/** Shown when samples were run in equal wells and the recommended mode does not average them */
export const AVERAGE_WELLS_TEXT =
  'Average the wells of each sample before you enter the data. Two-Factor does not average wells. If you enter each well as a row, n counts wells and p is too small.';

export interface ModeLeafText {
  mode: AnalysisMode;
  /** Headline: the analysis in words */
  title: string;
  reason: string;
  /** What the analysis assumes, and how the app checks it */
  assumes: { assumption: string; check: string }[];
  layout: { columns: string[]; note: string };
}

/** Advisor leaves that open a mode other than Compare Groups */
export const MODE_LEAF_TEXT: Record<string, ModeLeafText> = {
  m_twoway: {
    mode: 'twoway',
    title: 'Two-Factor (2-way ANOVA)',
    reason: 'Two crossed factors, independent samples → two-way ANOVA with the interaction. The interaction tells you if the effect of one factor depends on the other.',
    assumes: [
      { assumption: 'Independent samples', check: 'From your answers. The app cannot see this in the data.' },
      { assumption: 'Normal residuals', check: 'Shapiro-Wilk on the residuals.' },
      { assumption: 'Balance helps', check: 'The app warns when the cells have unequal n (Type II/III sums of squares differ).' },
    ],
    layout: { columns: ['Factor A', 'Factor B', 'Response'], note: 'One row per sample. Average the wells of each sample first.' },
  },
  m_curve_potency: {
    mode: 'curve',
    title: 'Dose-Response (4PL / 5PL)',
    reason: 'A dose series to find a potency → a 4-parameter logistic fit on the log-dose scale, which reports the EC50 / IC50 with a confidence interval.',
    assumes: [
      { assumption: 'Doses span the bottom and the top of the curve', check: 'The fit reports wide CIs when a plateau is missing; fix the bottom or top only if you know it.' },
      { assumption: 'Constant variance (or the right weighting)', check: 'Choose 1/Y or 1/Y² weighting when the scatter grows with the signal.' },
    ],
    layout: { columns: ['Conc (X)', 'Rep 1', 'Rep 2', 'Rep 3'], note: 'One row per concentration; replicates side by side. Use a positive concentration (the fit uses log dose).' },
  },
  m_curve_calib: {
    mode: 'curve',
    title: 'Dose-Response (4PL / 5PL) as a standard curve',
    reason: 'An S-shaped standard curve (immunoassay) → a 4PL or 5PL fit; unknowns are read back from the curve.',
    assumes: [
      { assumption: 'Standards cover the range of the unknowns', check: 'Standards that back-calculate outside 80–120% recovery are flagged.' },
      { assumption: 'Constant variance (or the right weighting)', check: 'Choose 1/Y or 1/Y² weighting when the scatter grows with the signal.' },
    ],
    layout: { columns: ['Conc (X)', 'Rep 1', 'Rep 2', 'Rep 3'], note: 'One row per standard; replicates side by side.' },
  },
  m_linear: {
    mode: 'linear',
    title: 'Standard Curve (linear / quadratic)',
    reason: 'A straight standard curve → least-squares line; unknowns are read back from it. If a BCA or Bradford curve bends, run the standards again with new dilutions in a narrower range. For other assays, a quadratic can fit a slight bend.',
    assumes: [
      { assumption: 'A straight line over the range', check: 'A curvature test compares the line with a quadratic.' },
      { assumption: 'Constant variance (or the right weighting)', check: 'Choose 1/X or 1/X² weighting when the scatter grows with the concentration.' },
      { assumption: 'Accurate standards', check: 'Standards that back-calculate outside 80–120% recovery are flagged.' },
    ],
    layout: { columns: ['Standard (X)', 'Reading (Y1)', 'Reading (Y2)'], note: 'One row per standard; replicate readings side by side.' },
  },
  m_ddct: {
    mode: 'ddct',
    title: 'qPCR ΔΔCt',
    reason: 'Target and reference Ct values → ΔΔCt (or Pfaffl when the efficiencies differ from 100%); statistics run on ΔCt, per biological replicate.',
    assumes: [
      { assumption: 'Efficiency close to 100% (or entered)', check: 'Enter the measured efficiencies to use the Pfaffl correction.' },
      { assumption: 'The reference gene is stable', check: 'The app warns when the reference Ct differs between groups.' },
      { assumption: 'n counts biological replicates', check: 'Technical wells with the same Bio rep are averaged first.' },
    ],
    layout: { columns: ['Group', 'Bio rep', 'Target Ct', 'Reference Ct'], note: 'One row per well. Wells with the same Bio rep are averaged.' },
  },
  m_doe_screen: {
    mode: 'doe',
    title: 'Factorial Screen (DoE)',
    reason: 'Several factors at two levels → a factorial screen. A full design estimates every main effect and interaction. A fractional design saves runs but mixes some of them.',
    assumes: [
      { assumption: 'Effects are close to linear between low and high', check: 'Center points give a curvature check and pure error.' },
      { assumption: 'Enough residual df', check: 'With a saturated design, the app uses Lenth\'s method and warns about it.' },
    ],
    layout: { columns: ['Factor 1', 'Factor 2', 'Factor 3', 'Response'], note: 'One row per run, in run order. Add 3 or more center points if you can.' },
  },
  m_doe_factors: {
    mode: 'doe',
    title: 'Factorial Screen (DoE)',
    reason: 'Three or more factors at two levels → a factorial screen. A full design estimates every main effect and interaction. A fractional design saves runs but mixes some of them.',
    assumes: [
      { assumption: 'Effects are close to linear between low and high', check: 'Center points give a curvature check and pure error.' },
      { assumption: 'Enough residual df', check: 'With a saturated design, the app uses Lenth\'s method and warns about it.' },
    ],
    layout: { columns: ['Factor 1', 'Factor 2', 'Factor 3', 'Response'], note: 'One row per run, in run order. Add 3 or more center points if you can.' },
  },
  m_power: {
    mode: 'power',
    title: 'Sample Size',
    reason: 'Plan n before the experiment → power analysis for your design and the effect you need to detect.',
    assumes: [
      { assumption: 'A realistic effect size', check: 'Use pilot data from a Compare Groups project, or the smallest effect that matters.' },
      { assumption: 'Some dropout', check: 'Enter the expected dropout; n is raised to cover it.' },
    ],
    layout: { columns: [], note: 'No data table: you enter the design, α, power and the effect size.' },
  },
  m_spc: {
    mode: 'spc',
    title: 'SPC & Cpk',
    reason: 'Batch or process results over time → control charts and capability (Cpk) against your spec limits.',
    assumes: [
      { assumption: 'The process is in control before Cpk means anything', check: 'Out-of-control subgroups are flagged.' },
      { assumption: 'Normal data for Cpk', check: 'Shapiro-Wilk on all values.' },
    ],
    layout: { columns: ['Meas 1', 'Meas 2', 'Meas 3'], note: 'One row per subgroup (batch, day), in time order. Enter the spec limits above the table.' },
  },
};

/** What each Compare Groups test assumes, and how the app checks it */
export const TEST_ASSUMES: Record<string, { assumption: string; check: string }[]> = {
  welch: [
    { assumption: 'Independent samples', check: 'From your answers.' },
    { assumption: 'Roughly normal values in each group', check: 'Shapiro-Wilk on the residuals, and an outlier check. The test does not change after the check.' },
    { assumption: 'Equal variances are NOT needed', check: 'Welch corrects for unequal SDs.' },
  ],
  tost: [
    { assumption: 'A margin set before the run', check: 'The app asks for the margin and warns when it is missing.' },
    { assumption: 'Roughly normal values (or differences)', check: 'Shapiro-Wilk on the residuals.' },
  ],
  welch_anova: [
    { assumption: 'Independent samples', check: 'From your answers.' },
    { assumption: 'Roughly normal values in each group', check: 'Shapiro-Wilk on the residuals, and an outlier check.' },
    { assumption: 'Equal variances and equal n are NOT needed', check: 'Welch and Games-Howell correct for them.' },
  ],
  dunnett: [
    { assumption: 'Similar SDs in all groups (Dunnett pools them)', check: 'The app warns when the SDs differ a lot and points to Welch t vs control.' },
    { assumption: 'Roughly normal values', check: 'Shapiro-Wilk on the residuals.' },
    { assumption: 'The control is the first column', check: 'Put the control first in the table.' },
  ],
  paired: [
    { assumption: 'Rows are matched (same subject or block)', check: 'Incomplete rows are left out and counted.' },
    { assumption: 'Roughly normal differences', check: 'Shapiro-Wilk on the residuals.' },
  ],
  rm_anova: [
    { assumption: 'Rows are the same subjects', check: 'Incomplete rows are left out and counted.' },
    { assumption: 'Sphericity', check: 'Not assumed: the Greenhouse-Geisser correction is always applied.' },
    { assumption: 'Roughly normal residuals', check: 'Shapiro-Wilk on the residuals.' },
  ],
  rcbd: [
    { assumption: 'Every block has every condition, order randomized', check: 'Incomplete rows are left out and counted.' },
    { assumption: 'No block × condition interaction (additive model)', check: 'From the design: randomization makes this reasonable.' },
    { assumption: 'Roughly normal residuals', check: 'Shapiro-Wilk on the residuals.' },
  ],
  mann_whitney: [
    { assumption: 'Independent samples', check: 'From your answers.' },
    { assumption: 'Enough samples to reach p < α', check: 'The app warns when the smallest possible p is above α.' },
  ],
  kruskal: [
    { assumption: 'Independent samples', check: 'From your answers.' },
    { assumption: 'Enough samples per group', check: 'Rank tests have little power in small groups. Plan the sample size before the run.' },
  ],
  wilcoxon: [
    { assumption: 'Rows are matched', check: 'Incomplete rows are left out and counted.' },
    { assumption: 'Enough pairs to reach p < α', check: 'The app warns when the smallest possible p is above α.' },
  ],
  friedman: [
    { assumption: 'Rows are matched', check: 'Incomplete rows are left out and counted.' },
    { assumption: 'Enough rows', check: 'Rank tests have little power with few rows. Plan the sample size before the run.' },
  ],
};

/** Hand-offs that only the advisor reaches (the Compare Groups hand-offs are in content.ts) */
export const ADVISOR_HANDOFF_IDS = ['h_optimize', 'h_agreement', 'h_twoway_rank', 'h_twoway_unit', 'h_twoway_mixed', 'h_multilevel'] as const;

export interface SettingText {
  question: string;
  whyWeAsk: string;
  learnMore: string;
  kind: 'choice' | 'number';
  /** For a choice: the answers, in order */
  answers?: Record<string, { label: string; help?: string }>;
  /** For a number: quick picks, the allowed range, and whether "Skip" is offered */
  picks?: number[];
  min?: number;
  max?: number;
  integer?: boolean;
  optional?: boolean;
  placeholder?: string;
  /** "I'm not sure" is offered */
  unsure?: boolean;
}

/** Settings the interview asks: they shape the project, not the choice of analysis */
export const SETTING_TEXT: Record<'wells' | 'scale' | 'margin' | 'plannedN', SettingText> = {
  wells: {
    question: 'How many wells per sample?',
    whyWeAsk: 'The app averages the wells of each sample first, so n counts samples, not wells.',
    learnMore: 'Triplicate wells of one mouse\'s serum are 3 wells per sample. Enter them in 3 rows next to each other in the table.',
    kind: 'number',
    picks: [2, 3, 4],
    min: 2,
    max: 20,
    integer: true,
    unsure: true,
  },
  scale: {
    question: 'How do you read the change?',
    whyWeAsk: 'Fold changes are ratios. On the log scale the test compares ratios and reports them as fold changes with CIs.',
    learnMore:
      'Choose the log scale when the values are all positive, span a wide range, or the SD grows with the mean (concentrations, expression, CFU). Do not log Ct values: they are already on a log2 scale.',
    kind: 'choice',
    answers: {
      none: { label: 'As a difference in units', help: 'For example 5 ng/mL higher' },
      log10: { label: 'As a fold change (ratio)', help: 'For example 2-fold higher' },
    },
    unsure: true,
  },
  margin: {
    question: 'What equivalence margin did you set?',
    whyWeAsk: 'TOST needs the margin before the run. A margin chosen after you see the data makes the test meaningless.',
    learnMore: 'Give it in raw units (for example 0.5 for ±0.5 ng/mL), or as a ratio on the log scale (1.25 means within 80–125%).',
    kind: 'number',
    min: 0,
    optional: true,
    placeholder: 'e.g. 0.5, or 1.25 on the log scale',
  },
  plannedN: {
    question: 'How many samples per group do you plan?',
    whyWeAsk: 'Some tests cannot reach p < 0.05 with very small groups. It is better to know before the experiment.',
    learnMore: 'For matched designs, give the number of subjects or blocks. This only checks what is possible with this n; use Sample Size to plan the power.',
    kind: 'number',
    picks: [3, 4, 6, 8],
    min: 1,
    max: 1000,
    integer: true,
    optional: true,
  },
};
