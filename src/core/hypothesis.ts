/**
 * Parametric and non-parametric hypothesis tests, post-hoc multiple comparisons
 * (Tukey HSD, Dunn's with Holm-Bonferroni), and automated statistical guardrails.
 */

import {
  checkNormality,
  describe,
  grubbsOutliers,
  leveneTest,
  mean,
  variance,
} from './assumptions';
import {
  chiSquareCDF,
  fCDF,
  formatStars,
  normalCDF,
  studentizedRangePValue,
  studentTCDF,
  tCriticalValue,
} from './distributions';
import type {
  GroupAnalysisReport,
  GroupTestChoice,
  GuardrailItem,
  HypothesisTestResult,
  PostHocPair,
} from './types';

function computeRanks(values: number[]): { ranks: number[]; tieSum: number } {
  const indexed = values.map((val, idx) => ({ val, idx })).sort((a, b) => a.val - b.val);
  const ranks = new Array<number>(values.length);
  let tieSum = 0;

  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j < indexed.length - 1 && indexed[j + 1].val === indexed[i].val) {
      j++;
    }
    const numTies = j - i + 1;
    if (numTies > 1) {
      tieSum += numTies * numTies * numTies - numTies;
    }
    const avgRank = (i + 1 + (j + 1)) / 2;
    for (let k = i; k <= j; k++) {
      ranks[indexed[k].idx] = avgRank;
    }
    i = j + 1;
  }

  return { ranks, tieSum };
}

/** Unpaired Student's or Welch's t-test with 95% CI and Hedges' g effect size */
export function tTestUnpaired(
  g1: number[],
  g2: number[],
  equalVar = true
): HypothesisTestResult | null {
  const n1 = g1.length;
  const n2 = g2.length;
  if (n1 < 2 || n2 < 2) return null;

  const m1 = mean(g1);
  const m2 = mean(g2);
  const v1 = variance(g1, true);
  const v2 = variance(g2, true);
  const meanDiff = m1 - m2;

  let tStat: number;
  let df: number;
  let se: number;

  const pooledVar = ((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2);
  if (equalVar) {
    se = Math.sqrt(pooledVar * (1 / n1 + 1 / n2));
    tStat = se === 0 ? 0 : meanDiff / se;
    df = n1 + n2 - 2;
  } else {
    se = Math.sqrt(v1 / n1 + v2 / n2);
    tStat = se === 0 ? 0 : meanDiff / se;
    const num = Math.pow(v1 / n1 + v2 / n2, 2);
    const den =
      Math.pow(v1 / n1, 2) / (n1 - 1) + Math.pow(v2 / n2, 2) / (n2 - 1);
    df = den === 0 ? n1 + n2 - 2 : num / den;
  }

  const pValCDF = studentTCDF(tStat, df);
  const pValue = se === 0 ? 1 : Math.max(0, Math.min(1, 2 * Math.min(pValCDF, 1 - pValCDF)));
  const tCrit = tCriticalValue(df, 0.05);
  const ciHalf = tCrit * se;

  // Hedges' g (small-sample bias-corrected Cohen's d)
  const pooledSD = Math.sqrt(pooledVar);
  const cohenD = pooledSD === 0 ? 0 : meanDiff / pooledSD;
  const jCorr = 1 - 3 / (4 * (n1 + n2 - 2) - 1);
  const hedgesG = cohenD * jCorr;

  return {
    testName: equalVar ? "Unpaired Student's t-test" : "Welch's t-test",
    statName: 't',
    stat: tStat,
    df,
    pValue,
    stars: formatStars(pValue),
    meanDiff,
    ci95Lower: meanDiff - ciHalf,
    ci95Upper: meanDiff + ciHalf,
    se,
    effectSizeName: "Hedges' g",
    effectSize: hedgesG,
    message: `t(${df.toFixed(df % 1 === 0 ? 0 : 2)}) = ${tStat.toFixed(3)}, ${pValue < 0.0001 ? 'p < 0.0001' : `p = ${pValue.toFixed(4)}`}`,
  };
}

/** Paired t-test with 95% CI and Cohen's dz */
export function tTestPaired(g1: number[], g2: number[]): HypothesisTestResult | null {
  if (g1.length !== g2.length || g1.length < 2) return null;
  const diffs = g1.map((x, i) => x - g2[i]);
  const n = diffs.length;
  const mDiff = mean(diffs);
  const vDiff = variance(diffs, true);
  const sdDiff = Math.sqrt(vDiff);
  const se = sdDiff / Math.sqrt(n);
  const df = n - 1;

  if (se === 0) {
    return {
      testName: 'Paired t-test',
      statName: 't',
      stat: 0,
      df,
      pValue: 1,
      stars: 'ns',
      meanDiff: 0,
      ci95Lower: 0,
      ci95Upper: 0,
      se: 0,
      effectSizeName: "Cohen's dz",
      effectSize: 0,
      message: `t(${df}) = 0.000, p = 1.0000`,
    };
  }

  const tStat = mDiff / se;
  const pValCDF = studentTCDF(tStat, df);
  const pValue = Math.max(0, Math.min(1, 2 * Math.min(pValCDF, 1 - pValCDF)));
  const tCrit = tCriticalValue(df, 0.05);

  return {
    testName: 'Paired t-test',
    statName: 't',
    stat: tStat,
    df,
    pValue,
    stars: formatStars(pValue),
    meanDiff: mDiff,
    ci95Lower: mDiff - tCrit * se,
    ci95Upper: mDiff + tCrit * se,
    se,
    effectSizeName: "Cohen's dz",
    effectSize: mDiff / sdDiff,
    message: `t(${df}) = ${tStat.toFixed(3)}, ${pValue < 0.0001 ? 'p < 0.0001' : `p = ${pValue.toFixed(4)}`}`,
  };
}

/** Mann-Whitney U test (tie-corrected normal approx + continuity correction) */
export function mannWhitneyU(g1: number[], g2: number[]): HypothesisTestResult | null {
  const n1 = g1.length;
  const n2 = g2.length;
  if (n1 < 1 || n2 < 1) return null;

  const combined = [...g1, ...g2];
  const { ranks, tieSum } = computeRanks(combined);

  let r1 = 0;
  for (let i = 0; i < n1; i++) r1 += ranks[i];
  const U1 = n1 * n2 + (n1 * (n1 + 1)) / 2 - r1;
  const U2 = n1 * n2 - U1;
  const U = Math.min(U1, U2);

  const N = n1 + n2;
  const meanU = (n1 * n2) / 2;
  const varU =
    ((n1 * n2) / 12) * (N + 1 - (N > 1 ? tieSum / (N * (N - 1)) : 0));
  const sdU = Math.sqrt(Math.max(0, varU));

  let pValue = 1;
  if (sdU > 0) {
    // Continuity correction toward meanU (U <= meanU)
    const z = (U - meanU + 0.5) / sdU;
    pValue = Math.max(0, Math.min(1, 2 * normalCDF(Math.min(0, z))));
  }

  // Rank-biserial correlation
  const rankBiserial = 1 - (2 * U) / (n1 * n2);

  return {
    testName: 'Mann-Whitney U test',
    statName: 'U',
    stat: U,
    pValue,
    stars: formatStars(pValue),
    effectSizeName: 'Rank-biserial r',
    effectSize: rankBiserial,
    message: `U = ${U.toFixed(1)}, ${pValue < 0.0001 ? 'p < 0.0001' : `p = ${pValue.toFixed(4)}`}`,
  };
}

/** Wilcoxon Signed-Rank test (non-parametric paired test) */
export function wilcoxonSignedRank(
  g1: number[],
  g2: number[]
): HypothesisTestResult | null {
  if (g1.length !== g2.length || g1.length < 2) return null;

  const nonZeroDiffs = g1
    .map((x, i) => x - g2[i])
    .filter((d) => d !== 0);
  const n = nonZeroDiffs.length;
  if (n === 0) {
    return {
      testName: 'Wilcoxon signed-rank test',
      statName: 'W',
      stat: 0,
      pValue: 1,
      stars: 'ns',
      message: 'All paired differences are zero (p = 1.0000)',
    };
  }

  const absDiffs = nonZeroDiffs.map((d) => Math.abs(d));
  const { ranks, tieSum } = computeRanks(absDiffs);

  let wPos = 0;
  let wNeg = 0;
  for (let i = 0; i < n; i++) {
    if (nonZeroDiffs[i] > 0) wPos += ranks[i];
    else wNeg += ranks[i];
  }

  const W = Math.min(wPos, wNeg);
  const meanW = (n * (n + 1)) / 4;
  const varW = (n * (n + 1) * (2 * n + 1)) / 24 - tieSum / 48;
  const sdW = Math.sqrt(Math.max(0, varW));

  let pValue = 1;
  if (sdW > 0) {
    const z = (W - meanW + 0.5) / sdW;
    pValue = Math.max(0, Math.min(1, 2 * normalCDF(Math.min(0, z))));
  }

  return {
    testName: 'Wilcoxon signed-rank test',
    statName: 'W',
    stat: W,
    pValue,
    stars: formatStars(pValue),
    message: `W = ${W.toFixed(1)}, ${pValue < 0.0001 ? 'p < 0.0001' : `p = ${pValue.toFixed(4)}`}`,
  };
}

/** Tukey-Kramer HSD post-hoc pairwise comparisons after One-Way ANOVA */
export function tukeyHSD(
  groups: number[][],
  names: string[],
  msWithin: number,
  dfWithin: number
): PostHocPair[] {
  const k = groups.length;
  const means = groups.map((g) => mean(g));
  const pairs: PostHocPair[] = [];

  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const diff = means[i] - means[j];
      const se = Math.sqrt(0.5 * msWithin * (1 / groups[i].length + 1 / groups[j].length));
      const q = se === 0 ? 0 : Math.abs(diff) / se;
      const adjP = se === 0 ? 1 : studentizedRangePValue(q, k, dfWithin);
      pairs.push({
        groupA: names[i],
        groupB: names[j],
        idxA: i,
        idxB: j,
        diff,
        stat: q,
        statName: 'q',
        pValue: adjP,
        adjustedPValue: adjP,
        stars: formatStars(adjP),
        significant: adjP < 0.05,
      });
    }
  }
  return pairs;
}

/** One-Way ANOVA with eta-squared and automatic Tukey-Kramer HSD post-hoc */
export function oneWayAnova(
  groups: number[][],
  names?: string[]
): HypothesisTestResult | null {
  const validIndices: number[] = [];
  groups.forEach((g, idx) => {
    if (g.length > 0) validIndices.push(idx);
  });
  const validGroups = validIndices.map((idx) => groups[idx]);
  const validNames = validIndices.map(
    (idx, i) => (names && names[idx]) || `Group ${i + 1}`
  );

  const k = validGroups.length;
  const allData = validGroups.flat();
  const totalN = allData.length;
  if (k < 2 || totalN <= k) return null;

  const grandMean = mean(allData);
  let ssBetween = 0;
  let ssWithin = 0;

  for (const g of validGroups) {
    const gm = mean(g);
    ssBetween += g.length * (gm - grandMean) * (gm - grandMean);
    for (const x of g) {
      ssWithin += (x - gm) * (x - gm);
    }
  }

  const dfBetween = k - 1;
  const dfWithin = totalN - k;
  const msBetween = ssBetween / dfBetween;
  const msWithin = ssWithin / dfWithin;
  const F = msWithin === 0 ? 0 : msBetween / msWithin;
  const pValue = msWithin === 0 ? 1 : Math.max(0, Math.min(1, 1 - fCDF(F, dfBetween, dfWithin)));
  const etaSq = ssBetween + ssWithin === 0 ? 0 : ssBetween / (ssBetween + ssWithin);

  const postHoc =
    k >= 3 ? tukeyHSD(validGroups, validNames, msWithin, dfWithin) : undefined;

  return {
    testName: 'One-Way ANOVA',
    statName: 'F',
    stat: F,
    dfBetween,
    dfWithin,
    pValue,
    stars: formatStars(pValue),
    effectSizeName: 'η²',
    effectSize: etaSq,
    postHocMethod: postHoc ? 'Tukey-Kramer HSD' : undefined,
    postHoc,
    message: `F(${dfBetween}, ${dfWithin}) = ${F.toFixed(3)}, ${pValue < 0.0001 ? 'p < 0.0001' : `p = ${pValue.toFixed(4)}`}`,
  };
}

/** Dunn's post-hoc pairwise comparisons with Holm-Bonferroni correction */
export function dunnPostHoc(
  groups: number[][],
  names: string[]
): PostHocPair[] {
  const k = groups.length;
  const flat: number[] = [];
  const groupIdx: number[] = [];
  groups.forEach((g, idx) => {
    g.forEach((x) => {
      flat.push(x);
      groupIdx.push(idx);
    });
  });

  const N = flat.length;
  const { ranks, tieSum } = computeRanks(flat);
  const rankSums = new Array<number>(k).fill(0);
  for (let i = 0; i < N; i++) {
    rankSums[groupIdx[i]] += ranks[i];
  }
  const meanRanks = rankSums.map((s, i) => s / groups[i].length);
  const baseVar = (N * (N + 1)) / 12 - tieSum / (12 * (N - 1));

  const rawPairs: PostHocPair[] = [];
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) {
      const diff = meanRanks[i] - meanRanks[j];
      const se = Math.sqrt(Math.max(0, baseVar * (1 / groups[i].length + 1 / groups[j].length)));
      const z = se === 0 ? 0 : Math.abs(diff) / se;
      const rawP = se === 0 ? 1 : Math.max(0, Math.min(1, 2 * (1 - normalCDF(z))));
      rawPairs.push({
        groupA: names[i],
        groupB: names[j],
        idxA: i,
        idxB: j,
        diff,
        stat: z,
        statName: 'z',
        pValue: rawP,
        adjustedPValue: rawP,
        stars: 'ns',
        significant: false,
      });
    }
  }

  // Holm-Bonferroni step-down adjustment
  const order = rawPairs
    .map((p, idx) => ({ p: p.pValue, idx }))
    .sort((a, b) => a.p - b.p);
  const m = rawPairs.length;
  let runningMax = 0;
  for (let rank = 0; rank < m; rank++) {
    const adj = Math.min(1, order[rank].p * (m - rank));
    runningMax = Math.max(runningMax, adj);
    const pair = rawPairs[order[rank].idx];
    pair.adjustedPValue = runningMax;
    pair.stars = formatStars(runningMax);
    pair.significant = runningMax < 0.05;
  }

  return rawPairs;
}

/** Kruskal-Wallis H test with tie correction and Dunn's Holm-Bonferroni post-hoc */
export function kruskalWallis(
  groups: number[][],
  names?: string[]
): HypothesisTestResult | null {
  const validIndices: number[] = [];
  groups.forEach((g, idx) => {
    if (g.length > 0) validIndices.push(idx);
  });
  const validGroups = validIndices.map((idx) => groups[idx]);
  const validNames = validIndices.map(
    (idx, i) => (names && names[idx]) || `Group ${i + 1}`
  );
  const k = validGroups.length;
  if (k < 2) return null;

  const flat: number[] = [];
  const gIdx: number[] = [];
  validGroups.forEach((g, idx) => {
    g.forEach((v) => {
      flat.push(v);
      gIdx.push(idx);
    });
  });
  const N = flat.length;
  if (N <= k) return null;

  const { ranks, tieSum } = computeRanks(flat);
  const rankSums = new Array<number>(k).fill(0);
  for (let i = 0; i < N; i++) {
    rankSums[gIdx[i]] += ranks[i];
  }

  let hSum = 0;
  for (let g = 0; g < k; g++) {
    hSum += (rankSums[g] * rankSums[g]) / validGroups[g].length;
  }
  let H = (12 / (N * (N + 1))) * hSum - 3 * (N + 1);
  const tieCorr = 1 - tieSum / (N * N * N - N);
  if (tieCorr > 0) H /= tieCorr;

  const df = k - 1;
  const pValue = Math.max(0, Math.min(1, 1 - chiSquareCDF(H, df)));
  const postHoc = k >= 3 ? dunnPostHoc(validGroups, validNames) : undefined;

  return {
    testName: 'Kruskal-Wallis test',
    statName: 'H',
    stat: H,
    df,
    pValue,
    stars: formatStars(pValue),
    postHocMethod: postHoc ? "Dunn's (Holm-Bonferroni)" : undefined,
    postHoc,
    message: `H(${df}) = ${H.toFixed(3)}, ${pValue < 0.0001 ? 'p < 0.0001' : `p = ${pValue.toFixed(4)}`}`,
  };
}

/**
 * Full automated group analysis pipeline:
 * 1. Descriptive stats + CV% QC
 * 2. Shapiro-Wilk normality check (works down to n = 3!)
 * 3. Brown-Forsythe / Levene homogeneity of variance check
 * 4. Iterative Grubbs' outlier detection
 * 5. Smart test recommendation & execution
 */
export function analyzeGroups(
  groups: number[][],
  names: string[],
  selectedTest: GroupTestChoice = 'auto'
): GroupAnalysisReport {
  const validIndices: number[] = [];
  groups.forEach((g, idx) => {
    if (g.length > 0) validIndices.push(idx);
  });

  const activeGroups = validIndices.map((i) => groups[i]);
  const activeNames = validIndices.map((i) => names[i] || `Group ${i + 1}`);
  const descriptives = activeGroups.map((g) => describe(g)!);
  const normality = activeGroups.map((g) => checkNormality(g));
  const levene = leveneTest(activeGroups, 'median');
  const outliers = activeGroups.map((g) => grubbsOutliers(g, 0.05));
  const guardrails: GuardrailItem[] = [];

  const k = activeGroups.length;
  if (k < 2) {
    guardrails.push({
      level: 'info',
      title: 'Add at least 2 groups',
      detail: 'Enter or scan numeric measurements into at least two columns to compare groups.',
    });
    return {
      groupNames: activeNames,
      descriptives,
      normality,
      levene,
      outliers,
      recommendedTest: 'unpaired',
      recommendationReason: 'Need at least 2 groups',
      result: null,
      guardrails,
    };
  }

  // Evaluate normality across groups
  const nonNormalGroups = normality
    .map((n, i) => ({ n, name: activeNames[i] }))
    .filter((item) => item.n.isNormal === false);
  const anyTooSmallForNormality = normality.some((n) => n.isNormal === null);
  const allNormal = nonNormalGroups.length === 0 && !anyTooSmallForNormality;
  const unequalVar = levene?.equalVariance === false;

  if (nonNormalGroups.length > 0) {
    guardrails.push({
      level: 'warn',
      title: 'Non-normal distribution detected (Shapiro-Wilk)',
      detail: `${nonNormalGroups.map((g) => `${g.name} (p=${g.n.pValue.toFixed(3)})`).join(', ')} deviated from normality. Non-parametric test recommended.`,
    });
  } else if (anyTooSmallForNormality) {
    guardrails.push({
      level: 'info',
      title: 'Very small sample size (n < 3 in a group)',
      detail: 'Add at least 3 replicates per group to evaluate normality reliably.',
    });
  } else {
    guardrails.push({
      level: 'pass',
      title: 'Normality check passed (Shapiro-Wilk)',
      detail: 'All groups are consistent with a normal distribution (p > 0.05).',
    });
  }

  if (levene) {
    guardrails.push({
      level: unequalVar ? 'warn' : 'pass',
      title: unequalVar ? 'Unequal variances (Brown-Forsythe)' : 'Equal variances supported',
      detail: levene.message,
    });
  }

  // Replicate CV% & Outlier QC guardrails
  const highCvGroups = descriptives
    .map((d, i) => ({ d, name: activeNames[i] }))
    .filter((item) => Number.isFinite(item.d.cvPercent) && item.d.cvPercent > 20);
  if (highCvGroups.length > 0) {
    guardrails.push({
      level: 'warn',
      title: 'High replicate variability (CV > 20%)',
      detail: `${highCvGroups.map((g) => `${g.name}: ${g.d.cvPercent.toFixed(1)}%`).join(', ')}. Check for pipetting errors or OCR missed decimals.`,
    });
  }

  const outlierSummary = outliers
    .map((flags, i) => ({ flags, name: activeNames[i] }))
    .filter((item) => item.flags.length > 0);
  if (outlierSummary.length > 0) {
    guardrails.push({
      level: 'warn',
      title: "Potential outlier flagged (Grubbs' α = 0.05)",
      detail: outlierSummary
        .map((o) => `${o.name}: ${o.flags.map((f) => f.value).join(', ')}`)
        .join(' · ') + '. Long-press a cell in the Data tab to exclude non-destructively.',
    });
  }

  // Decide recommended test
  let recommendedTest: GroupTestChoice;
  let recommendationReason: string;

  if (k === 2) {
    if (!allNormal && nonNormalGroups.length > 0) {
      recommendedTest = 'mann_whitney';
      recommendationReason = 'Non-normal distribution detected → Mann-Whitney U test.';
    } else if (unequalVar) {
      recommendedTest = 'welch';
      recommendationReason = "Normal data with unequal variances → Welch's t-test.";
    } else {
      recommendedTest = 'welch';
      recommendationReason =
        "Normal data with homogeneous variance; Welch's t-test (or Student's t-test) is appropriate.";
    }
  } else {
    if (!allNormal && nonNormalGroups.length > 0) {
      recommendedTest = 'kruskal';
      recommendationReason =
        "Non-normal group detected across 3+ groups → Kruskal-Wallis + Dunn's post-hoc.";
    } else {
      recommendedTest = 'anova';
      recommendationReason =
        'Groups consistent with normality → One-Way ANOVA + Tukey-Kramer HSD post-hoc.';
    }
  }

  const effectiveChoice = selectedTest === 'auto' ? recommendedTest : selectedTest;

  let result: HypothesisTestResult | null = null;
  if (k === 2) {
    switch (effectiveChoice) {
      case 'unpaired':
        result = tTestUnpaired(activeGroups[0], activeGroups[1], true);
        break;
      case 'welch':
        result = tTestUnpaired(activeGroups[0], activeGroups[1], false);
        break;
      case 'paired':
        result = tTestPaired(activeGroups[0], activeGroups[1]);
        break;
      case 'mann_whitney':
        result = mannWhitneyU(activeGroups[0], activeGroups[1]);
        break;
      case 'wilcoxon':
        result = wilcoxonSignedRank(activeGroups[0], activeGroups[1]);
        break;
      case 'anova':
        result = oneWayAnova(activeGroups, activeNames);
        break;
      case 'kruskal':
        result = kruskalWallis(activeGroups, activeNames);
        break;
      default:
        result = tTestUnpaired(activeGroups[0], activeGroups[1], false);
    }
  } else {
    result =
      effectiveChoice === 'kruskal'
        ? kruskalWallis(activeGroups, activeNames)
        : oneWayAnova(activeGroups, activeNames);
  }

  return {
    groupNames: activeNames,
    descriptives,
    normality,
    levene,
    outliers,
    recommendedTest,
    recommendationReason,
    result,
    guardrails,
  };
}
