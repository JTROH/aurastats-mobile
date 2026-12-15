// Phase 0 of docs/method-advisor-plan.md: lock how Compare Groups picks a test today.
// recommendTest and allowedTests will become thin wrappers over the decision tree (phase 1).
// These tests must pass unchanged after that refactor. A deliberate routing change has to
// update this file on purpose, so it shows up in review.
import { describe, expect, it } from 'vitest';
import { allowedTests, recommendTest } from '../src/core/hypothesis';
import type { GroupOptions } from '../src/core/types';

const DESIGNS: GroupOptions['design'][] = ['independent', 'paired'];
const COMPARISONS: GroupOptions['comparison'][] = ['all_pairs', 'vs_control'];
const KS = [2, 3, 6];

// Every design × comparison × k: the recommended test and the manual choices offered.
const EXPECTED: Record<string, { test: string; allowed: string[] }> = {
  'independent|all_pairs|2': { test: 'welch', allowed: ['auto', 'welch', 'unpaired', 'mann_whitney', 'tost'] },
  'independent|all_pairs|3': { test: 'welch_anova', allowed: ['auto', 'welch_anova', 'anova', 'dunnett', 'welch_control', 'kruskal'] },
  'independent|all_pairs|6': { test: 'welch_anova', allowed: ['auto', 'welch_anova', 'anova', 'dunnett', 'welch_control', 'kruskal'] },
  'independent|vs_control|2': { test: 'welch', allowed: ['auto', 'welch', 'unpaired', 'mann_whitney', 'tost'] },
  'independent|vs_control|3': { test: 'dunnett', allowed: ['auto', 'welch_anova', 'anova', 'dunnett', 'welch_control', 'kruskal'] },
  'independent|vs_control|6': { test: 'dunnett', allowed: ['auto', 'welch_anova', 'anova', 'dunnett', 'welch_control', 'kruskal'] },
  'paired|all_pairs|2': { test: 'paired', allowed: ['auto', 'paired', 'wilcoxon', 'tost', 'rm_anova'] },
  'paired|all_pairs|3': { test: 'rm_anova', allowed: ['auto', 'rm_anova', 'friedman'] },
  'paired|all_pairs|6': { test: 'rm_anova', allowed: ['auto', 'rm_anova', 'friedman'] },
  'paired|vs_control|2': { test: 'paired', allowed: ['auto', 'paired', 'wilcoxon', 'tost', 'rm_anova'] },
  'paired|vs_control|3': { test: 'rm_anova', allowed: ['auto', 'rm_anova', 'friedman'] },
  'paired|vs_control|6': { test: 'rm_anova', allowed: ['auto', 'rm_anova', 'friedman'] },
};

const cases = DESIGNS.flatMap((design) => COMPARISONS.flatMap((comparison) => KS.map((k) => ({ design, comparison, k }))));

describe('Compare Groups routing (phase 0 lock)', () => {
  it('the table covers every design × comparison × k', () => {
    expect(cases).toHaveLength(12);
    expect(Object.keys(EXPECTED).sort()).toEqual(cases.map((c) => `${c.design}|${c.comparison}|${c.k}`).sort());
  });

  it.each(cases)('$design, $comparison, k = $k', ({ design, comparison, k }) => {
    const want = EXPECTED[`${design}|${comparison}|${k}`];
    expect(recommendTest(design, comparison, k).test).toBe(want.test);
    expect(allowedTests(design, k)).toEqual(want.allowed);
  });

  it('the recommended test is always one of the allowed manual choices', () => {
    for (const { design, comparison, k } of cases) {
      expect(allowedTests(design, k)).toContain(recommendTest(design, comparison, k).test);
    }
  });

  it('allowedTests does not depend on the comparison (it has no comparison input today)', () => {
    // Recorded on purpose: in phase 1 the alternatives move onto the tree's leaves, where they could
    // start to depend on the comparison. If that is wanted, change this test deliberately.
    expect(allowedTests.length).toBe(2);
  });

  it('the reason text shown under the design card is unchanged', () => {
    const reasons = Object.fromEntries(cases.map(({ design, comparison, k }) => [`${design}|${comparison}|${k}`, recommendTest(design, comparison, k).reason]));
    expect(reasons).toMatchSnapshot();
  });
});
