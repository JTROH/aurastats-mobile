export type AnalysisMode = 'group' | 'curve' | 'linear' | 'spc' | 'power';

export type GroupTestChoice =
  | 'auto'
  | 'unpaired'
  | 'welch'
  | 'paired'
  | 'mann_whitney'
  | 'wilcoxon'
  | 'anova'
  | 'kruskal';

export interface DataCell {
  value: string;
  excluded?: boolean;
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
  testChoice: GroupTestChoice;
  columns: DataColumn[];
  spcConfig?: SpcConfig;
  powerConfig?: PowerConfig;
  /** Optional base64 thumbnail/reference of scanned image */
  sourceImageDataUrl?: string;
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
  diff: number;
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
}

export interface GuardrailItem {
  level: 'pass' | 'warn' | 'info';
  title: string;
  detail: string;
}

export interface GroupAnalysisReport {
  groupNames: string[];
  descriptives: DescriptiveStats[];
  normality: NormalityResult[];
  levene: LeveneResult | null;
  outliers: OutlierFlag[][];
  recommendedTest: GroupTestChoice;
  recommendationReason: string;
  result: HypothesisTestResult | null;
  guardrails: GuardrailItem[];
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
}

export interface SpcSubgroupPoint {
  index: number;
  label: string;
  values: number[];
  centerVal: number; // Individual value (I-MR) or subgroup mean (X-bar)
  rangeVal: number | null; // Moving range (I-MR, null for i=0) or subgroup range R
  violations: string[];
  rangeViolation: boolean;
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
  verdict: 'Capable (Cpk ≥ 1.33)' | 'Marginal (1.00 ≤ Cpk < 1.33)' | 'Not Capable (Cpk < 1.00)' | 'Add Spec Limits';
}

export interface SpcAnalysisResult {
  success: boolean;
  message?: string;
  chartType: 'I-MR' | 'Xbar-R';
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
}

export interface SpcSubgroupPoint {
  index: number;
  label: string;
  values: number[];
  centerVal: number; // Individual value (I-MR) or subgroup mean (X-bar)
  rangeVal: number | null; // Moving range (I-MR, null for i=0) or subgroup range R
  violations: string[];
  rangeViolation: boolean;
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
  verdict: 'Capable (Cpk ≥ 1.33)' | 'Marginal (1.00 ≤ Cpk < 1.33)' | 'Not Capable (Cpk < 1.00)' | 'Add Spec Limits';
}

export interface SpcAnalysisResult {
  success: boolean;
  message?: string;
  chartType: 'I-MR' | 'Xbar-R';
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
