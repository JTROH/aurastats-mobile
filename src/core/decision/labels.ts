import type { GroupTestChoice } from '../types';

/** Display names for every Compare Groups test (moved here so the decision module can use them) */
export const TEST_LABEL: Record<GroupTestChoice, string> = {
  auto: 'Auto',
  welch: "Welch's t-test",
  unpaired: "Student's t-test",
  paired: 'Paired t-test',
  mann_whitney: 'Mann-Whitney U',
  wilcoxon: 'Wilcoxon signed-rank',
  tost: 'Equivalence (TOST)',
  welch_anova: "Welch's ANOVA + Games-Howell",
  anova: 'One-way ANOVA + Tukey',
  dunnett: "ANOVA + Dunnett's vs control",
  welch_control: 'Welch t vs control (Holm)',
  kruskal: "Kruskal-Wallis + Dunn's",
  rm_anova: 'Repeated-measures ANOVA',
  rcbd: 'Randomized-block ANOVA',
  friedman: 'Friedman test',
};

export function testLabel(t: GroupTestChoice): string {
  return TEST_LABEL[t];
}
