import type { DecisionTrace } from './decision/evaluate';
import type { LockedPlan } from './planLock';
import type { LogEvent } from './stepLog';

export type AnalysisMode ='group' | 'twoway' | 'curve' | 'linear' | 'ddct' | 'doe' | 'spc' | 'power';

export type GroupTestChoice =
  | 'auto'
  | 'unpaired'
  | 'welch'
  | 'paired'
  | 'mann_whitney'
  | 'wilcoxon'
  | 'tost'
  | 'welch_anova'
  | 'anova'
  | 'dunnett'
  | 'welch_control'
  | 'kruskal'
  | 'rm_anova'
  | 'rcbd'
  | 'friedman';

/**
 * How rows relate across columns. 'paired' = the same subject (donor, animal) measured under every
 * condition; 'block' = a complete block (plate, day, batch) with every condition, order randomized.
 */
export type GroupDesign = 'independent' | 'paired' | 'block';
/** What kind of value was measured */
export type GroupResponse = 'continuous' | 'ordinal' | 'binary' | 'count_small' | 'time_to_event';
/** What the treatment was applied to vs what was measured */
export type GroupUnitMatch = 'same' | 'subsampled_equal' | 'subsampled_unequal' | 'nested';
/** The question: is there a difference, or are the groups equivalent within a margin? */
export type GroupQuestion = 'difference' | 'equivalence';
/** Which pairwise comparisons the scientist actually cares about */
export type GroupComparison = 'all_pairs' | 'vs_control';
export type GroupTransform = 'none' | 'log10';

export interface GroupOptions {
  design: GroupDesign;
  comparison: GroupComparison;
  transform: GroupTransform;
  /** Consecutive rows per biological replicate (1 = every row is a biological replicate) */
  techReps: number;
  /** TOST equivalence margin: raw units, or a ratio (e.g. 1.25) when transform = log10 */
  tostMargin?: number;
  alpha: number;
  /** Kind of response (default continuous). Ordinal routes to rank tests; binary, small counts and times to hand-offs */
  response?: GroupResponse;
  /** Set when wells per sample are unequal or nested (hand-off to a mixed model); otherwise derived from techReps */
  unitMatch?: GroupUnitMatch;
  /** Difference (default) or equivalence (TOST) */
  question?: GroupQuestion;
}

/** Rows are matched across columns (same subject, or a complete block) */
export const isMatchedDesign = (d: GroupDesign): boolean => d === 'paired' || d === 'block';

export const DEFAULT_GROUP_OPTIONS: GroupOptions = {
  design: 'independent',
  comparison: 'all_pairs',
  transform: 'none',
  techReps: 1,
  alpha: 0.05,
};

export interface DataCell {
  value: string;
  excluded?: boolean;
  /** Why the scientist excluded this value (required for traceability) */
  excludedReason?: string;
  /** When it was excluded (epoch ms) */
  excludedAt?: number;
  /** OCR confidence score in [0, 1], if imported from an image */
  confidence?: number;
  /** Optional warning text (e.g. suspected missed decimal point) */
  warning?: string;
}

export interface DataColumn {
  id: string;
  header: string;
  cells: DataCell[];
}

export interface SpcConfig {
  lsl?: number;
  usl?: number;
  target?: number;
}

export type PowerDesign =
  | 'two_sample_t'
  | 'paired_t'
  | 'one_way_anova'
  | 'two_proportions'
  | 'correlation';

export interface PowerConfig {
  design: PowerDesign;
  alpha: number;
  targetPower: number;
  tails: 1 | 2;
  /** Effect size: Cohen's d (two_sample_t), dz (paired_t), f (anova), or r (correlation) */
  effectSize: number;
  /** Number of groups k (one_way_anova) */
  numGroups: number;
  /** Baseline and treatment proportions for two_proportions (0..1) */
  p1: number;
  p2: number;
  /** Expected attrition/dropout percentage (0..50) */
  dropoutPercent: number;
}

export interface ExperimentProject {
  id: string;
  title: string;
  notes?: string;
  mode: AnalysisMode;
  /** The mode the data was made for (see core/dataMode.ts). Missing: the same as `mode` */
  dataMode?: AnalysisMode;
  testChoice: GroupTestChoice;
  columns: DataColumn[];
  spcConfig?: SpcConfig;
  powerConfig?: PowerConfig;
  groupOptions?: GroupOptions;
  curveOptions?: CurveOptions;
  linearOptions?: LinearOptions;
  ddctOptions?: DdctOptions;
  /** How decimal separators are read in this project's cells */
  numberFormat?: 'auto' | 'dot' | 'comma';
  /** Optional base64 thumbnail/reference of scanned image */
  sourceImageDataUrl?: string;
  /** Append-only step log (see core/stepLog.ts). Missing on projects saved before it existed. */
  log?: LogEvent[];
  /** Analysis plan locked by the scientist (see core/planLock.ts); fixed once set */
  plan?: LockedPlan;
  /** Decision-tree version when the project was made (missing on older projects) */
  treeVersion?: string;
  updatedAt: number;
  createdAt: number;
}

export interface DescriptiveStats {
  n: number;
  mean: number;
  median: number;
  variance: number;
  sd: number;
  sem: number;
  cvPercent: number;
  q1: number;
  q3: number;
  iqr: number;
  ci95Lower: number;
  ci95Upper: number;
  min: number;
  max: number;
}

export interface NormalityResult {
  method: 'Shapiro-Wilk' | "D'Agostino-Pearson" | 'Insufficient n';
  stat: number;
  pValue: number;
  isNormal: boolean | null;
  message: string;
}

export interface LeveneResult {
  stat: number;
  dfBetween: number;
  dfWithin: number;
  pValue: number;
  equalVariance: boolean | null;
  message: string;
}

export interface OutlierFlag {
  index: number;
  value: number;
  gStat: number;
  gCrit: number;
  pValue: number;
}

export interface PostHocPair {
  groupA: string;
  groupB: string;
  idxA: number;
  idxB: number;
  /** Difference A - B on the analysis scale */
  diff: number;
  ciLower?: number;
  ciUpper?: number;
  /** Back-transformed ratio A/B (log10 analyses only) */
  ratio?: number;
  ratioCI?: [number, number];
  stat: number;
  statName: string;
  pValue: number;
  adjustedPValue: number;
  stars: string;
  significant: boolean;
}

export interface HypothesisTestResult {
  testName: string;
  statName: string;
  stat: number;
  df?: number;
  dfBetween?: number;
  dfWithin?: number;
  pValue: number;
  stars: string;
  meanDiff?: number;
  ci95Lower?: number;
  ci95Upper?: number;
  se?: number;
  effectSizeName?: string;
  effectSize?: number;
  postHocMethod?: string;
  postHoc?: PostHocPair[];
  message: string;
  /** Set when the statistic is undefined (e.g. zero variance) and p must not be read as "ns" */
  undefinedReason?: string;
  /** Back-transformed ratio of geometric means and its CI (log10 analyses) */
  ratio?: number;
  ratioCI?: [number, number];
  /** Confidence level of the reported CI (0.95, or 0.90 for TOST) */
  ciLevel?: number;
  /** Equivalence (TOST) details */
  equivalence?: { lower: number; upper: number; pLower: number; pUpper: number; equivalent: boolean };
  /** Exact or asymptotic p-value, for rank tests */
  pMethod?: 'exact' | 'asymptotic';
  /** Smallest p-value this test can produce with these sample sizes */
  minAttainableP?: number;
  /** ANOVA-style table rows (blocked / two-way designs) */
  table?: AnovaTableRow[];
}

export interface AnovaTableRow {
  source: string;
  ss: number;
  df: number;
  ms: number;
  f?: number;
  p?: number;
  /** Greenhouse-Geisser corrected p-value (repeated measures) */
  pGG?: number;
  epsilon?: number;
}

export interface GuardrailItem {
  level: 'pass' | 'warn' | 'info';
  /** Which kind of check this is, so the list can be grouped (Compare Groups sets it) */
  topic?: 'design' | 'assumption' | 'data';
  title: string;
  detail: string;
}

export interface GroupAnalysisReport {
  groupNames: string[];
  /** Descriptives on the ORIGINAL scale (after technical-replicate averaging) */
  descriptives: DescriptiveStats[];
  /** Pooled-residual normality diagnostic (informational only, never selects the test) */
  normality: NormalityResult[];
  levene: LeveneResult | null;
  outliers: OutlierFlag[][];
  /** Generalized ESD per group (flags only; nothing is removed automatically) */
  esd: { ran: boolean; reason?: string; values: number[] }[];
  recommendedTest: GroupTestChoice;
  recommendationReason: string;
  effectiveTest: GroupTestChoice;
  result: HypothesisTestResult | null;
  guardrails: GuardrailItem[];
  options: GroupOptions;
  nEntered: number[];
  nUsed: number[];
  droppedIncompleteRows: number;
  /** Data actually analysed (analysis scale), per group */
  analysedGroups: number[][];
  techRepSummary?: { techSD: number; techCV: number; bioSD: number; nBio: number[] } | null;
  /** p-value when user-excluded points are put back */
  sensitivityP?: number | null;
  /** Why this test: the decision-tree path, checks context and what would change it (null when nothing ran) */
  decision?: DecisionTrace | null;
}

export interface CurveOptions {
  model: '4PL' | '5PL';
  weighting: 'none' | '1/Y' | '1/Y2';
  fixBottom?: number | null;
  fixTop?: number | null;
}

export interface LinearOptions {
  model: 'linear' | 'quadratic';
  weighting: 'none' | '1/X' | '1/X2';
}

export interface DdctOptions {
  /** Amplification efficiency of the target assay in percent (100 = perfect doubling) */
  efficiencyTarget: number;
  efficiencyRef: number;
}

export interface Curve4PLResult {
  success: boolean;
  message?: string;
  iterations: number;
  bottom: number;
  top: number;
  ec50: number;
  log10Ec50: number;
  hillSlope: number;
  ssr: number;
  r2: number;
  rmse: number;
  ci95: {
    bottom: [number, number];
    top: [number, number];
    log10Ec50: [number, number];
    ec50: [number, number];
    hillSlope: [number, number];
  };
  predict: (x: number) => number;
  interpolateX: (y: number) => number | null;
  /** Back-calculation with 95% CI, range check and flags */
  backCalc?: (y: number, replicates?: number) => BackCalcResult;
  model?: '4PL' | '5PL';
  asymmetry?: number;
  weighting?: string;
  standardsRange?: [number, number];
  recovery?: RecoveryRow[];
  warnings?: string[];
}

export interface BackCalcResult {
  x: number | null;
  ciLower: number | null;
  ciUpper: number | null;
  status: 'ok' | 'extrapolated' | 'outside-asymptotes' | 'near-asymptote' | 'invalid';
  message: string;
}

export interface RecoveryRow {
  x: number;
  meanY: number;
  backCalcX: number | null;
  recoveryPct: number | null;
  pass: boolean | null;
}

export interface SpcSubgroupPoint {
  index: number;
  label: string;
  values: number[];
  centerVal: number; // Individual value (I-MR) or subgroup mean (X-bar)
  rangeVal: number | null; // Moving range (I-MR, null for i=0) or subgroup range R
  violations: string[];
  rangeViolation: boolean;
  /** Per-point limits (X-bar/S with unequal subgroup sizes) */
  ucl?: number;
  lcl?: number;
  sigmaPoint?: number;
  rangeUCL?: number;
  rangeLCL?: number;
}

export interface SpcCapability {
  lsl: number | null;
  usl: number | null;
  target: number | null;
  sigmaWithin: number;
  sigmaOverall: number;
  cp: number | null;
  cpk: number | null;
  pp: number | null;
  ppk: number | null;
  sigmaLevel: number | null;
  ppmWithin: number | null;
  ppmOverall: number | null;
  verdict: string;
  cpkCI95?: [number, number] | null;
  ppkCI95?: [number, number] | null;
}

export interface SpcAnalysisResult {
  success: boolean;
  message?: string;
  chartType: 'I-MR' | 'Xbar-R' | 'Xbar-S';
  subgroupSize: number;
  numSubgroups: number;
  totalPoints: number;
  centerLine: number;
  ucl: number;
  lcl: number;
  sigmaChart: number; // 1-sigma on the upper chart (for 2-sigma rules)
  rangeCL: number;
  rangeUCL: number;
  rangeLCL: number;
  points: SpcSubgroupPoint[];
  outOfControlCount: number;
  ruleBreakdown: { rule: string; count: number; indices: number[] }[];
  capability: SpcCapability;
  normality: NormalityResult;
  guardrails: GuardrailItem[];
}

export interface PowerCurvePoint {
  nPerGroup: number;
  power: number;
}

export interface PowerAnalysisResult {
  success: boolean;
  message?: string;
  design: PowerDesign;
  designLabel: string;
  requiredNPerGroup: number;
  requiredTotalN: number;
  adjustedNPerGroup: number;
  adjustedTotalN: number;
  achievedPower: number;
  powerAt80N: number;
  powerAt90N: number;
  powerAt95N: number;
  curve: PowerCurvePoint[];
  justificationText: string;
}

export interface LinearRegressionResult {
  success: boolean;
  message?: string;
  n: number;
  slope: number;
  intercept: number;
  r2: number;
  pearsonR: number;
  pearsonP: number;
  spearmanRho: number;
  spearmanP: number;
  slopeSE: number;
  interceptSE: number;
  slopeCI95: [number, number];
  rmse: number;
  predict: (x: number) => number;
  interpolateX: (y: number) => number | null;
  backCalc?: (y: number, replicates?: number) => BackCalcResult;
  model?: 'linear' | 'quadratic';
  quadCoef?: number;
  /** p of the quadratic term when a straight line is fitted (null when not checked) */
  curvatureP?: number | null;
  weighting?: string;
  standardsRange?: [number, number];
  recovery?: RecoveryRow[];
  warnings?: string[];
  residuals?: { x: number; resid: number }[];
}

