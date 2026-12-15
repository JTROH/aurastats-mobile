/**
 * Authored text for every node of the Compare Groups tree. The tree decides; this text only
 * explains. Structural tests check that every ask node, every answer and every leaf has text here.
 */
import type { FactKey } from './facts';

export interface AnswerText {
  /** Short answer, for the summary line ("independent") */
  short: string;
  /** What this answer does to the analysis */
  consequence: string;
  /** Start of a "what would change it" line ("If the rows were matched") */
  ifText: string;
}

export interface FactText {
  /** The question, as the design card asks it */
  question: string;
  /** Why the answer matters */
  whyWeAsk: string;
  answers: Record<string, AnswerText>;
}

export interface LeafText {
  /** Reason shown under the design card (locked by tests/routing.test.ts) */
  reason: string;
  /** Methods sentence: why this test was used */
  justification: string;
  /** Extra points the scientist should know for this leaf */
  notes?: string[];
}

export const FACT_TEXT: Record<FactKey, FactText> = {
  structure: {
    question: 'Rows across columns are…',
    whyWeAsk: 'Matched rows (same donor, plate or day) let the test remove the row-to-row variation. Independent samples have no such link.',
    answers: {
      independent: {
        short: 'independent',
        consequence: 'Independent samples → groups are compared as separate samples.',
        ifText: 'If the samples were independent',
      },
      repeated: {
        short: 'matched rows',
        consequence: 'Matched rows → the test works on within-row differences.',
        ifText: 'If the rows were matched (same donor / plate / day)',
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

export const LEAF_TEXT: Record<string, LeafText> = {
  welch_t: {
    reason:
      "Two independent groups → Welch's t-test. It does not assume equal variances and loses almost nothing when they are equal, so it is the default (no normality or variance pre-test needed).",
    justification:
      "Welch's t-test was chosen from the design (two independent groups) because equal variances were not assumed; normality and variance checks did not change the test.",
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
  rm_anova: {
    reason:
      'Matched rows (subjects / days / plates), 3+ conditions → repeated-measures ANOVA with Greenhouse-Geisser correction; Holm-adjusted paired comparisons.',
    justification:
      'Repeated-measures ANOVA with the Greenhouse-Geisser correction was chosen from the design (matched rows, three or more conditions); the correction protects against unequal variances of the differences (non-sphericity), and normality checks did not change the test.',
    notes: [
      'If the columns are time points, a trend or mixed model may answer your question better than pairwise tests.',
    ],
  },
};
