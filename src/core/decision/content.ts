/**
 * Authored text for every node of the Compare Groups tree. The tree decides; this text only
 * explains. Structural tests check that every fact, every answer, every leaf and every hand-off has text here.
 */
import type { FactKey } from './facts';

export interface AnswerText {
  /** Short answer, for the summary line ("independent") */
  short: string;
  /** Leave this answer out of the one-line summary (it is the usual case) */
  quiet?: boolean;
  /** What this answer does to the analysis */
  consequence: string;
  /** Start of a "what would change it" line ("If the rows were matched") */
  ifText: string;
}

export interface FactText {
  /** The question, as the app asks it */
  question: string;
  /** Why the answer matters */
  whyWeAsk: string;
  answers: Record<string, AnswerText>;
}

export interface LeafText {
  /** Reason shown in the Why card (the phase 0 leaves are locked by tests/routing.test.ts) */
  reason: string;
  /** Methods sentence: why this test was used */
  justification: string;
  /** What "Comparisons of interest" does when it is not on the path (3+ groups) */
  followUp?: { all_pairs: string; vs_control: string };
  /** Extra points the scientist should know for this leaf */
  notes?: string[];
}

export interface HandoffText {
  /** The method to use instead */
  method: string;
  /** Why AuraStats does not run it */
  why: string;
  /** Where to run it */
  where: string[];
  /** What to export from AuraStats */
  exportHint: string;
}

export const FACT_TEXT: Record<FactKey, FactText> = {
  response: {
    question: 'What did you measure?',
    whyWeAsk: 'The kind of value decides the family of tests. Scores need rank tests; yes/no outcomes, small counts and survival times need other methods.',
    answers: {
      continuous: {
        short: 'measured value',
        quiet: true,
        consequence: 'A measured value (concentration, signal, size) → tests on means.',
        ifText: 'If the response were a measured value',
      },
      ordinal: {
        short: 'score / rank',
        consequence: 'A score or rank (for example a 0–4 histology score) → rank tests, chosen up front and not after a normality test.',
        ifText: 'If the response were a score or rank',
      },
      binary: {
        short: 'yes / no',
        consequence: 'A yes/no outcome per sample → proportions, not means.',
        ifText: 'If the response were yes/no',
      },
      count_small: {
        short: 'small counts',
        consequence: 'Small counts (0–20 events) → a count model.',
        ifText: 'If the response were small counts (0–20)',
      },
      time_to_event: {
        short: 'time to event',
        consequence: 'Time until an event, with some samples censored → survival methods.',
        ifText: 'If the response were a time to an event',
      },
    },
  },
  unitMatch: {
    question: 'What was treated, and what was measured?',
    whyWeAsk: 'The unit that got the treatment is the unit of n. Wells or cells from one sample are not independent replicates.',
    answers: {
      same: {
        short: 'one value per sample',
        quiet: true,
        consequence: 'Each row is one biological sample → n counts rows.',
        ifText: 'If each row were one biological sample',
      },
      subsampled_equal: {
        short: 'wells averaged',
        consequence: 'The same number of wells per sample → the wells are averaged first, so n counts samples.',
        ifText: 'If every sample had the same number of wells',
      },
      subsampled_unequal: {
        short: 'unequal wells',
        consequence: 'Unequal numbers of wells or cells per sample → a mixed model is needed.',
        ifText: 'If samples had unequal numbers of wells or cells',
      },
      nested: {
        short: 'nested',
        consequence: 'Two levels of nesting (wells in plates in donors) → a mixed model is needed.',
        ifText: 'If the design were nested (wells in plates in donors)',
      },
    },
  },
  structure: {
    question: 'Rows across columns are…',
    whyWeAsk: 'Matched rows let the test remove the row-to-row variation. A subject measured repeatedly and a randomized plate or day block need different models.',
    answers: {
      independent: {
        short: 'independent',
        consequence: 'Independent samples → groups are compared as separate samples.',
        ifText: 'If the samples were independent',
      },
      repeated: {
        short: 'same subject',
        consequence: 'The same subject under every condition → the test works on within-subject differences.',
        ifText: 'If each row were one subject measured repeatedly',
      },
      complete_block: {
        short: 'complete blocks',
        consequence: 'Complete plate or day blocks with every condition → the block effect is taken out of the error.',
        ifText: 'If each row were a complete plate or day block',
      },
      incomplete_block: {
        short: 'incomplete blocks',
        consequence: 'Not every condition in every block → a mixed model is needed.',
        ifText: 'If some blocks were missing a condition',
      },
    },
  },
  k: {
    question: 'Number of groups',
    whyWeAsk: 'Two groups need one comparison. Three or more need an overall test and a correction for many comparisons.',
    answers: {
      '2': {
        short: '2 groups',
        consequence: '2 groups → one direct comparison.',
        ifText: 'With 2 groups',
      },
      '3+': {
        short: '3+ groups',
        consequence: '3 or more groups → an overall test plus adjusted pairwise comparisons.',
        ifText: 'With 3 or more groups',
      },
    },
  },
  question: {
    question: 'What is the question?',
    whyWeAsk: 'A non-significant difference does not show that groups are the same. To show that, you need an equivalence test and a margin set in advance.',
    answers: {
      difference: {
        short: 'difference',
        quiet: true,
        consequence: 'Looking for a difference.',
        ifText: 'If you were looking for a difference',
      },
      equivalence: {
        short: 'equivalence',
        consequence: 'Showing equivalence → two one-sided tests (TOST) against a margin you set in advance.',
        ifText: 'If you wanted to show equivalence',
      },
    },
  },
  comparisons: {
    question: 'Comparisons of interest',
    whyWeAsk: 'Every extra comparison costs power. Testing only the comparisons you care about keeps more of it.',
    answers: {
      all_pairs: {
        short: 'all pairs',
        consequence: 'All pairs → every group is compared with every other group.',
        ifText: 'If you wanted all pairs',
      },
      vs_control: {
        short: 'vs control',
        consequence: 'Each vs control → only the comparisons with the first column are tested.',
        ifText: 'If you only wanted each group vs the control (first column)',
      },
    },
  },
};

const NO_PRETEST = 'it was not chosen after a normality test.';
const RANK_NOTE = 'With small groups a rank test may not be able to reach p < α. The checks warn you when that happens; add samples before the experiment if you can.';

const SIGNED_RANK_NOTE =
  'This test uses the size of each change, so a change from 1 to 2 counts the same as a change from 3 to 4. Some reviewers prefer the sign test for scores, because it uses only the direction of each change.';

export const LEAF_TEXT: Record<string, LeafText> = {
  welch_t: {
    reason:
      "Two independent groups → Welch's t-test. It does not assume equal variances and loses almost nothing when they are equal, so it is the default (no normality or variance pre-test needed).",
    justification:
      "Welch's t-test was chosen from the design (two independent groups) because equal variances were not assumed; normality and variance checks did not change the test.",
  },
  tost_ind: {
    reason: 'Two independent groups, equivalence → TOST: two one-sided Welch t-tests against the margin you set in advance.',
    justification:
      'Equivalence was tested with two one-sided tests (TOST) because the aim was to show that the groups were equivalent within a margin set in advance, not to look for a difference.',
  },
  welch_anova: {
    reason:
      "3+ independent groups, all pairs → Welch's ANOVA + Games-Howell. Robust to unequal variances and unequal n, which are the norm at the bench.",
    justification:
      "Welch's ANOVA with Games-Howell comparisons was chosen from the design (three or more independent groups, all pairs) because equal variances and equal group sizes were not assumed; normality and variance checks did not change the test.",
  },
  dunnett: {
    reason:
      "Every group compared with the first column (control) → Dunnett's test, which spends the error rate only on the comparisons you care about.",
    justification:
      "Dunnett's test was chosen from the design (each group compared only with the control) because it controls the family-wise error rate for exactly those comparisons; normality and variance checks did not change the test.",
    notes: [
      "Dunnett pools the variance of all groups. This gives exact simultaneous coverage when the SDs are similar. If the SDs differ a lot, the checks suggest Welch t vs control (Holm), which does not pool but is more conservative.",
    ],
  },
  paired_t: {
    reason: 'Matched rows, 2 conditions → paired t-test on the within-row differences.',
    justification:
      'A paired t-test was chosen from the design (matched rows, two conditions) because the within-row differences remove the row-to-row variation; normality checks did not change the test.',
  },
  tost_paired: {
    reason: 'Same subject, 2 conditions, equivalence → paired TOST against the margin you set in advance.',
    justification:
      'Equivalence was tested with paired two one-sided tests (TOST) because the aim was to show that the conditions were equivalent within a margin set in advance, not to look for a difference.',
  },
  rm_anova: {
    reason:
      'Matched rows (subjects / days / plates), 3+ conditions → repeated-measures ANOVA with Greenhouse-Geisser correction; Holm-adjusted paired comparisons.',
    justification:
      'Repeated-measures ANOVA with the Greenhouse-Geisser correction was chosen from the design (matched rows, three or more conditions); the correction protects against unequal variances of the differences (non-sphericity), and normality checks did not change the test.',
    followUp: {
      all_pairs: 'Comparisons of interest does not change the test here. All pairs are compared with paired t-tests (Holm).',
      vs_control: 'Comparisons of interest does not change the test here. Only each condition vs the first column is compared (paired t-tests, Holm).',
    },
    notes: [
      'If the rows are plate or day blocks with the order randomized in each block, choose "Same plate / day block": the randomized-block ANOVA needs no Greenhouse-Geisser correction and keeps more power.',
      'If the columns are time points, a trend or mixed model may answer your question better than pairwise tests.',
    ],
  },
  block_paired_t: {
    reason:
      'Complete blocks (plate / day), 2 conditions → paired t-test on the within-block differences. With 2 conditions this is the same as the randomized-block ANOVA.',
    justification:
      'A paired t-test was chosen from the design (complete blocks, two conditions) because the within-block differences remove the block effect; normality checks did not change the test.',
  },
  tost_block: {
    reason: 'Complete blocks, 2 conditions, equivalence → paired TOST on the within-block differences.',
    justification:
      'Equivalence was tested with paired two one-sided tests (TOST) on the within-block differences because the aim was to show equivalence within a margin set in advance.',
  },
  rcbd: {
    reason:
      'Complete blocks (plate / day), 3+ conditions → randomized-block ANOVA: an additive model of condition + block. With the order randomized in each block, sphericity is not a concern, so there is no Greenhouse-Geisser correction.',
    justification:
      'A randomized-block ANOVA (condition + block, additive model) was chosen from the design (complete blocks with randomized order, three or more conditions); comparisons used the block-adjusted residual error, and normality checks did not change the test.',
    followUp: {
      all_pairs: 'Comparisons of interest does not change the test here. Tukey HSD on the block-adjusted error compares all pairs.',
      vs_control: "Comparisons of interest does not change the test here. Dunnett's test on the block-adjusted error compares each condition with the first column.",
    },
    notes: ['If each row is one subject measured over time (not a randomized block), choose "Same subject, measured repeatedly" instead.'],
  },
  mann_whitney: {
    reason: 'Two independent groups, score or rank → Mann-Whitney U, exact when the groups are small and untied. Chosen because the response is a score.',
    justification: `The Mann-Whitney U test was chosen from the design because the response was an ordinal score; ${NO_PRETEST}`,
    notes: [RANK_NOTE],
  },
  kruskal: {
    reason: "3+ independent groups, score or rank → Kruskal-Wallis with Dunn's comparisons (Holm). Chosen because the response is a score.",
    justification: `The Kruskal-Wallis test with Dunn's comparisons was chosen from the design because the response was an ordinal score; ${NO_PRETEST}`,
    followUp: {
      all_pairs: "Comparisons of interest does not change the test here. Dunn's test compares all pairs (Holm).",
      vs_control: "Comparisons of interest does not change the test here. Dunn's test compares each group with the first column (Holm).",
    },
    notes: [RANK_NOTE],
  },
  wilcoxon_rep: {
    reason: 'Same subject, 2 conditions, score or rank → Wilcoxon signed-rank on the within-subject differences.',
    justification: `The Wilcoxon signed-rank test was chosen from the design because the response was an ordinal score and the rows were matched; ${NO_PRETEST}`,
    notes: [SIGNED_RANK_NOTE, RANK_NOTE],
  },
  friedman_rep: {
    reason: 'Same subject, 3+ conditions, score or rank → Friedman test.',
    justification: `The Friedman test was chosen from the design because the response was an ordinal score and the rows were matched; ${NO_PRETEST}`,
    followUp: {
      all_pairs: 'Comparisons of interest does not change the test here. The Friedman test gives only the overall result; it does not compare pairs.',
      vs_control: 'Comparisons of interest does not change the test here. The Friedman test gives only the overall result; it does not compare pairs.',
    },
    notes: [RANK_NOTE],
  },
  wilcoxon_blk: {
    reason: 'Complete blocks, 2 conditions, score or rank → Wilcoxon signed-rank on the within-block differences.',
    justification: `The Wilcoxon signed-rank test was chosen from the design because the response was an ordinal score and the rows were complete blocks; ${NO_PRETEST}`,
    notes: [SIGNED_RANK_NOTE, RANK_NOTE],
  },
  friedman_blk: {
    reason: 'Complete blocks, 3+ conditions, score or rank → Friedman test.',
    justification: `The Friedman test was chosen from the design because the response was an ordinal score and the rows were complete blocks; ${NO_PRETEST}`,
    followUp: {
      all_pairs: 'Comparisons of interest does not change the test here. The Friedman test gives only the overall result; it does not compare pairs.',
      vs_control: 'Comparisons of interest does not change the test here. The Friedman test gives only the overall result; it does not compare pairs.',
    },
    notes: [RANK_NOTE],
  },
};

export const HANDOFF_TEXT: Record<string, HandoffText> = {
  h_binary: {
    method: "Fisher's exact test (2 groups) or a chi-square test; logistic regression for more factors",
    why: "A yes/no outcome is a proportion, not a mean. t-tests and ANOVA do not fit. These tests need independent samples. Same subject or block: use McNemar's test, or Cochran's Q for 3 or more conditions.",
    where: [
      "Prism: Contingency table → Fisher's exact test",
      'R: fisher.test(table(group, outcome)); glm(outcome ~ group, family = binomial)',
      'R, same subject or block: mcnemar.test(table(before, after)) for 2 conditions; DescTools::CochranQTest(outcome ~ condition | subject) for 3 or more',
    ],
    exportHint: 'Export the Tidy CSV: one row per sample, with the group and the outcome as 0 or 1. For matched data, keep the subject or block of each row.',
  },
  h_counts: {
    method: 'Poisson or negative-binomial regression',
    why: 'Small counts (0–20) are skewed, and their variance grows with the mean. Large counts (CFU, cell counts) are fine on the log scale.',
    where: ['R: glm(count ~ group, family = poisson); MASS::glm.nb(count ~ group)', 'JMP: Fit Model → Generalized Linear Model'],
    exportHint: 'Export the Tidy CSV: one row per sample, with the group and the count.',
  },
  h_survival: {
    method: 'Kaplan-Meier curves with a log-rank test',
    why: 'Times to an event often have censored values (no event before the end). A mean ignores them.',
    where: ['Prism: Survival table', 'R: survival::survfit(Surv(time, event) ~ group); survival::survdiff(Surv(time, event) ~ group)'],
    exportHint: 'You need the time and an event flag (1 = event, 0 = censored) for each sample.',
  },
  h_mixed_unit: {
    method: 'A linear mixed model with the biological unit as a random effect',
    why: 'With unequal or nested subsamples, simple averaging weights the samples unequally, and treating wells as n is pseudoreplication.',
    where: ['R: lme4::lmer(y ~ group + (1 | unit))', 'JMP: Fit Model → Mixed Model', 'Prism: nested t-test or nested one-way ANOVA (one level of nesting)'],
    exportHint: 'Export the Tidy CSV and add a column with the unit ID of each row.',
  },
  h_incomplete_block: {
    method: 'A linear mixed model with the block as a random effect',
    why: 'When not every condition is in every block, complete-row methods drop data, and paired methods do not apply.',
    where: ['R: lme4::lmer(y ~ group + (1 | block))', 'JMP: Fit Model with block as a random effect'],
    exportHint: 'Export the Tidy CSV: the bio_rep column holds the block.',
  },
  h_ord_mixed_unit: {
    method: 'An ordinal mixed model with the biological unit as a random effect',
    why: 'A score is an ordered category, so a linear mixed model does not fit. With unequal or nested subsamples, treating wells as n is pseudoreplication.',
    where: ['R: ordinal::clmm(factor(score) ~ group + (1 | unit))', 'SAS: PROC GLIMMIX with dist = multinomial and link = cumlogit'],
    exportHint: 'Export the Tidy CSV and add a column with the unit ID of each row.',
  },
  h_ord_incomplete_block: {
    method: 'An ordinal mixed model with the block as a random effect',
    why: 'A score is an ordered category, so a linear mixed model does not fit. When not every condition is in every block, the Friedman test must drop data.',
    where: ['R: ordinal::clmm(factor(score) ~ group + (1 | block))', 'SAS: PROC GLIMMIX with dist = multinomial and link = cumlogit'],
    exportHint: 'Export the Tidy CSV: the bio_rep column holds the block.',
  },
  h_equiv_many: {
    method: 'Pairwise TOST with a multiplicity adjustment, or simultaneous equivalence CIs',
    why: 'AuraStats runs the equivalence test (TOST) for 2 groups only.',
    where: ['R: the TOSTER package', 'Or split the question into planned 2-group comparisons and run each one here'],
    exportHint: 'Export the Tidy CSV.',
  },
  h_equiv_rank: {
    method: 'A rank-based equivalence test (for example the Wilcoxon TOST)',
    why: 'AuraStats has no equivalence test for scores or ranks.',
    where: ['R: TOSTER::wilcox_TOST()'],
    exportHint: 'Export the Tidy CSV.',
  },
  // Reached only from the Method Advisor (src/core/decision/advisor.ts)
  h_optimize: {
    method: 'A response-surface design (central composite or Box-Behnken)',
    why: 'An optimum needs curvature in every factor: 3 or more levels per factor and a quadratic model. AuraStats runs 2-level screens only.',
    where: ['R: the rsm package (ccd(), bbd(), rsm())', 'JMP: DOE → Response Surface Design', 'Design-Expert'],
    exportHint: 'Screen first with a factorial screen here, then optimize the few factors that matter.',
  },
  h_agreement: {
    method: 'Bland-Altman analysis, with Deming or Passing-Bablok regression',
    why: 'Agreement is not a difference test and not a correlation: a high r can hide a large bias.',
    where: ['Prism: Bland-Altman', 'R: mcr::mcreg() for Deming and Passing-Bablok'],
    exportHint: 'Keep one row per sample, with one column per method.',
  },
  h_twoway_rank: {
    method: 'An aligned-rank-transform ANOVA, or an ordinal (proportional-odds) model',
    why: 'AuraStats has no rank test for two factors.',
    where: ['R: ARTool::art(score ~ A * B)', 'R: ordinal::clm(factor(score) ~ A * B)'],
    exportHint: 'Keep one row per sample, with a column for each factor and the score.',
  },
  h_twoway_unit: {
    method: 'A linear mixed model with the biological unit as a random effect',
    why: 'With unequal or nested wells, simple averaging weights the samples unequally, and treating wells as n is pseudoreplication. Two-Factor mode needs one value per sample.',
    where: ['R: lme4::lmer(y ~ A * B + (1 | unit))', 'R, if the same subjects or blocks got several conditions: add a random effect for them too', 'JMP: Fit Model → Mixed Model'],
    exportHint: 'Keep one row per well, with columns for A, B, the unit ID and the value.',
  },
  h_twoway_mixed: {
    method: 'A linear mixed model with the subject or block as a random effect',
    why: 'Two factors measured on the same subjects or in blocks need a model for the within-subject correlation. Two-Factor mode assumes independent samples.',
    where: ['R: lme4::lmer(y ~ A * B + (1 | subject))', 'JMP: Fit Model → Mixed Model', 'Prism: two-way repeated-measures ANOVA'],
    exportHint: 'Keep one row per measurement, with columns for A, B, the subject and the value.',
  },
  h_multilevel: {
    method: 'A general factorial (multi-way) ANOVA',
    why: 'With 3 or more factors and more than 2 levels for some factor, the 2-level factorial screen does not apply.',
    where: ['R: aov(y ~ A * B * C)', 'JMP: Fit Model', 'Minitab: General Full Factorial Design'],
    exportHint: 'Keep one row per run, with a column per factor and the response.',
  },
};
