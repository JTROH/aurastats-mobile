/**
 * Hand-off exports for downstream analysis (Prism, JMP, Minitab, R, Python).
 *
 * 1. Tidy long-format CSV: one row per measurement, with design columns (group,
 *    biological replicate, factor levels) and every excluded value kept and flagged with
 *    its reason, so the audit trail travels with the data.
 * 2. Self-contained Python and R scripts that embed that CSV and reproduce the exact
 *    analysis the app ran (same test, same p-value method, same multiplicity adjustment).
 *    Where a mainstream package implements the method identically it is used (SciPy,
 *    statsmodels, pingouin; base R, multcomp, rstatix, car, emmeans, drc); where packages
 *    differ in a detail (e.g. Holm over k−1 control comparisons for Dunn), the few
 *    lines are written out so the numbers match.
 */

import { analyzeGroupData, ciPct, safeAlpha } from './hypothesis';
import { extractRowAligned, parseNumericCell, type DecimalMode } from './numeric';
import type { AnalysisBundle } from './pipeline';
import { DEFAULT_GROUP_OPTIONS, isMatchedDesign, type ExperimentProject, type GroupOptions } from './types';

type Cell = string | number | boolean | null;
interface Tidy {
  header: string[];
  rows: Cell[][];
}

const csvEscape = (v: Cell): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function toCSV(t: Tidy): string {
  return [t.header.join(','), ...t.rows.map((r) => r.map(csvEscape).join(','))].join('\n');
}

const groupOpts = (p: ExperimentProject): GroupOptions => ({ ...DEFAULT_GROUP_OPTIONS, ...(p.groupOptions ?? {}) });

/** Parse one cell: value, whether usable, and a note (excluded reason / censored / unreadable) */
function cellInfo(p: ExperimentProject, c: number, r: number) {
  const mode: DecimalMode = p.numberFormat ?? 'auto';
  const cell = p.columns[c]?.cells[r];
  const raw = (cell?.value ?? '').trim();
  const parsed = parseNumericCell(raw, mode);
  const value = parsed.status === 'ok' ? parsed.value : null;
  const excluded = Boolean(cell?.excluded) && value !== null;
  const note = excluded
    ? `excluded: ${cell?.excludedReason || 'no reason recorded'}`
    : parsed.status === 'ok' || parsed.status === 'empty'
      ? ''
      : `${parsed.status}: ${raw}`;
  return { raw, value, excluded, note, empty: parsed.status === 'empty' };
}

function rowCount(p: ExperimentProject): number {
  let n = 0;
  p.columns.forEach((c) => c.cells.forEach((cell, r) => cell.value.trim() !== '' && (n = Math.max(n, r + 1))));
  return n;
}

/** Long-format table for the project's layout (excluded and unreadable values included, flagged) */
export function tidyTable(p: ExperimentProject): Tidy {
  const n = rowCount(p);
  const rows: Cell[][] = [];
  const head = (h: string | undefined, i: number) => (h || '').trim() || `Column ${i + 1}`;
  switch (p.mode) {
    case 'group': {
      const m = Math.max(1, Math.floor(groupOpts(p).techReps || 1));
      p.columns.forEach((col, c) => {
        for (let r = 0; r < n; r++) {
          const ci = cellInfo(p, c, r);
          if (ci.empty) continue;
          rows.push([head(col.header, c), r + 1, Math.floor(r / m) + 1, ci.value, ci.excluded, ci.note]);
        }
      });
      return { header: ['group', 'row', 'bio_rep', 'value', 'excluded', 'note'], rows };
    }
    case 'twoway': {
      for (let r = 0; r < n; r++) {
        const a = (p.columns[0]?.cells[r]?.value ?? '').trim();
        const b = (p.columns[1]?.cells[r]?.value ?? '').trim();
        for (let c = 2; c < p.columns.length; c++) {
          const ci = cellInfo(p, c, r);
          if (ci.empty) continue;
          rows.push([a, b, r + 1, ci.value, ci.excluded, ci.note]);
        }
      }
      return { header: ['factor_a', 'factor_b', 'row', 'response', 'excluded', 'note'], rows };
    }
    case 'ddct': {
      for (let r = 0; r < n; r++) {
        const g = (p.columns[0]?.cells[r]?.value ?? '').trim();
        const bio = (p.columns[1]?.cells[r]?.value ?? '').trim();
        const t = cellInfo(p, 2, r);
        const ref = cellInfo(p, 3, r);
        if (!g && t.empty && ref.empty) continue;
        rows.push([g, bio || `${r + 1}`, t.value, ref.value, t.excluded || ref.excluded, [t.note, ref.note].filter(Boolean).join('; ')]);
      }
      return { header: ['group', 'bio_rep', 'ct_target', 'ct_ref', 'excluded', 'note'], rows };
    }
    case 'doe': {
      const k = p.columns.length - 1;
      for (let r = 0; r < n; r++) {
        const fs = Array.from({ length: k }, (_, c) => cellInfo(p, c, r));
        const y = cellInfo(p, k, r);
        if (y.empty && fs.every((f) => f.empty)) continue;
        rows.push([r + 1, ...fs.map((f) => f.value), y.value, y.excluded || fs.some((f) => f.excluded), [...fs, y].map((f) => f.note).filter(Boolean).join('; ')]);
      }
      return { header: ['run', ...p.columns.slice(0, k).map((c, i) => head(c.header, i)), 'response', 'excluded', 'note'], rows };
    }
    case 'curve':
    case 'linear': {
      for (let r = 0; r < n; r++) {
        const x = cellInfo(p, 0, r);
        for (let c = 1; c < p.columns.length; c++) {
          const y = cellInfo(p, c, r);
          if (y.empty) continue;
          rows.push([x.value, c, y.value, x.excluded || y.excluded, [x.note, y.note].filter(Boolean).join('; ')]);
        }
      }
      return { header: ['x', 'replicate', 'y', 'excluded', 'note'], rows };
    }
    case 'spc': {
      for (let r = 0; r < n; r++) {
        p.columns.forEach((_, c) => {
          const v = cellInfo(p, c, r);
          if (!v.empty) rows.push([r + 1, c + 1, v.value, v.excluded, v.note]);
        });
      }
      return { header: ['subgroup', 'position', 'value', 'excluded', 'note'], rows };
    }
    default:
      return { header: [], rows: [] };
  }
}

export function tidyCSV(p: ExperimentProject): string {
  return toCSV(tidyTable(p));
}

/** Wide table as shown in the grid (Prism "Column" table layout); excluded values left blank */
export function wideCSV(p: ExperimentProject): string {
  const n = rowCount(p);
  const header = p.columns.map((c, i) => csvEscape((c.header || '').trim() || `Column ${i + 1}`)).join(',');
  const lines = [header];
  for (let r = 0; r < n; r++) {
    lines.push(p.columns.map((col) => (col.cells[r]?.excluded ? '' : csvEscape(col.cells[r]?.value ?? ''))).join(','));
  }
  return lines.join('\n');
}

/* -------------------------------------------------------------------------- */
/* Python                                                                       */
/* -------------------------------------------------------------------------- */

const pyStr = (s: string) => JSON.stringify(s);

function pyHeader(p: ExperimentProject, extraImports: string[] = []): string[] {
  return [
    `# ${p.title} — reproducible analysis exported from AuraStats Bench`,
    '# The data below are the tidy export: every measurement, with excluded values kept and flagged.',
    'import io',
    'import numpy as np',
    'import pandas as pd',
    'from scipy import stats',
    ...extraImports,
    '',
    `DATA = """${tidyCSV(p)}"""`,
    'df = pd.read_csv(io.StringIO(DATA))',
    'df["excluded"] = df["excluded"].astype(str).str.upper().eq("TRUE")',
    'print("Excluded values (kept in the file, left out of the analysis):")',
    'print(df[df["excluded"]].to_string() if df["excluded"].any() else "  none")',
    '',
  ];
}

const PY_HOLM = [
  'def holm(p):',
  '    """Holm step-down adjustment (same as statsmodels multipletests(method="holm"))."""',
  '    p = np.asarray(p, float); order = np.argsort(p); m = len(p)',
  '    adj = np.empty(m); running = 0.0',
  '    for rank, i in enumerate(order):',
  '        running = max(running, min(1.0, (m - rank) * p[i])); adj[i] = running',
  '    return adj',
  '',
];

function pythonGroup(p: ExperimentProject, bundle: AnalysisBundle): string {
  const o = groupOpts(p);
  const alpha = safeAlpha(o.alpha);
  const conf = +(1 - alpha).toFixed(6);
  const rep = bundle.group ?? analyzeGroupData(extractRowAligned(p.columns, p.numberFormat ?? 'auto'), o, p.testChoice);
  const test = rep.effectiveTest;
  const res = rep.result;
  const isLog = o.transform === 'log10';
  const vsControl = o.comparison === 'vs_control';
  const L: string[] = pyHeader(p, test === 'welch_anova' ? ['import pingouin as pg  # pip install pingouin'] : []);
  L.push(...PY_HOLM);
  L.push(`alpha = ${alpha}  # significance level; CIs are ${ciPct(conf)}% (1 - alpha)`, '');
  L.push(
    'd = df[~df["excluded"]].dropna(subset=["value"])',
    o.techReps > 1
      ? `# ${o.techReps} technical wells per biological replicate: average them first (n = biological replicates)`
      : '# each row is one biological replicate',
    'd = d.groupby(["group", "bio_rep"], sort=False, as_index=False)["value"].mean()',
    isLog ? 'd["y"] = np.log10(d["value"])  # analysis on log10 scale; differences back-transform to ratios' : 'd["y"] = d["value"]'
  );
  if (isMatchedDesign(o.design)) {
    L.push(
      'names = list(dict.fromkeys(d["group"]))',
      'wide = d.pivot(index="bio_rep", columns="group", values="y")[names].dropna()  # complete rows only',
      'cols = [wide[n].to_numpy() for n in names]'
    );
  } else {
    L.push('names = list(dict.fromkeys(d["group"]))', 'cols = [d.loc[d["group"] == n, "y"].to_numpy() for n in names]');
  }
  L.push('for n, c in zip(names, cols):', '    print(f"{n}: n={len(c)}, mean={c.mean():.6g}, sd={c.std(ddof=1):.6g}")', '');
  const back = isLog ? '10 ** ' : '';
  const effLabel = isLog ? 'ratio' : 'difference';
  switch (test) {
    case 'welch':
    case 'unpaired':
      L.push(
        `res = stats.ttest_ind(cols[0], cols[1], equal_var=${test === 'unpaired' ? 'True' : 'False'})`,
        `ci = res.confidence_interval(${conf})`,
        `print(f"${effLabel} {names[0]} vs {names[1]}: {${back}(cols[0].mean() - cols[1].mean()):.6g} [{${back}ci.low:.6g}, {${back}ci.high:.6g}]")`,
        'print(res)'
      );
      break;
    case 'paired':
      L.push(
        'res = stats.ttest_rel(cols[0], cols[1])',
        `ci = res.confidence_interval(${conf})`,
        `print(f"paired ${effLabel}: {${back}(cols[0] - cols[1]).mean():.6g} [{${back}ci.low:.6g}, {${back}ci.high:.6g}]")`,
        'print(res)'
      );
      break;
    case 'mann_whitney':
      L.push(
        `res = stats.mannwhitneyu(cols[0], cols[1], alternative="two-sided", method="${res?.pMethod === 'exact' ? 'exact' : 'asymptotic'}", use_continuity=True)`,
        'print(res)  # statistic = U of the first group'
      );
      break;
    case 'wilcoxon':
      L.push(
        `res = stats.wilcoxon(cols[0], cols[1], method="${res?.pMethod === 'exact' ? 'exact' : 'asymptotic'}", correction=True)`,
        'print(res)'
      );
      break;
    case 'tost': {
      const m = o.tostMargin ?? NaN;
      const lo = isLog ? `-np.log10(${m})` : `${-m}`;
      const hi = isLog ? `np.log10(${m})` : `${m}`;
      L.push(
        'from statsmodels.stats.weightstats import ttost_ind, ttost_paired',
        isMatchedDesign(o.design)
          ? `p, lower, upper = ttost_paired(cols[0], cols[1], ${lo}, ${hi})`
          : `p, lower, upper = ttost_ind(cols[0], cols[1], ${lo}, ${hi}, usevar="unequal")`,
        'print("TOST p =", p, "| lower:", lower, "| upper:", upper)',
        'print("equivalent (TOST p < alpha):", p < alpha)'
      );
      break;
    }
    case 'welch_anova':
      L.push(
        'print(pg.welch_anova(data=d, dv="y", between="group"))',
        vsControl
          ? '# (vs control requested: see Welch t vs control below)'
          : 'print(pg.pairwise_gameshowell(data=d, dv="y", between="group"))'
      );
      break;
    case 'anova':
      L.push('print(stats.f_oneway(*cols))', 'tk = stats.tukey_hsd(*cols)', 'print(tk)', `print(tk.confidence_interval(${conf}))`);
      break;
    case 'dunnett':
      L.push(
        'print(stats.f_oneway(*cols))',
        'dn = stats.dunnett(*cols[1:], control=cols[0])',
        `ci = dn.confidence_interval(${conf})`,
        'for i, n in enumerate(names[1:]):',
        `    print(f"{n} vs {names[0]}: ${effLabel} {${back}(cols[i+1].mean() - cols[0].mean()):.6g} [{${back}ci.low[i]:.6g}, {${back}ci.high[i]:.6g}], p={dn.pvalue[i]:.4g}")`
      );
      break;
    case 'welch_control':
      L.push(
        'ps, out = [], []',
        'for i in range(1, len(cols)):',
        '    r = stats.ttest_ind(cols[i], cols[0], equal_var=False); ps.append(r.pvalue); out.append((names[i], r))',
        'for (n, r), pa in zip(out, holm(ps)):',
        '    print(f"{n} vs {names[0]}: t={r.statistic:.4f}, p={r.pvalue:.4g}, Holm p={pa:.4g}")'
      );
      break;
    case 'kruskal':
      L.push(
        'print(stats.kruskal(*cols))',
        "# Dunn's test (tie-corrected), Holm-adjusted",
        'allv = np.concatenate(cols); ranks = stats.rankdata(allv); N = len(allv)',
        '_, counts = np.unique(allv, return_counts=True); tie = (counts**3 - counts).sum()',
        'base = N * (N + 1) / 12 - tie / (12 * (N - 1))',
        'idx = np.cumsum([0] + [len(c) for c in cols]); mr = [ranks[idx[i]:idx[i+1]].mean() for i in range(len(cols))]',
        vsControl
          ? 'pairs = [(j, 0) for j in range(1, len(cols))]'
          : 'pairs = [(i, j) for i in range(len(cols)) for j in range(i + 1, len(cols))]',
        'z = [(mr[a] - mr[b]) / np.sqrt(base * (1/len(cols[a]) + 1/len(cols[b]))) for a, b in pairs]',
        'praw = [2 * stats.norm.sf(abs(v)) for v in z]',
        'for (a, b), zz, pr, pa in zip(pairs, z, praw, holm(praw)):',
        '    print(f"{names[a]} vs {names[b]}: z={zz:.4f}, p={pr:.4g}, Holm p={pa:.4g}")'
      );
      break;
    case 'rm_anova':
      L.push(
        'import pingouin as pg  # pip install pingouin',
        'long = wide.reset_index().melt(id_vars="bio_rep", var_name="group", value_name="y")',
        'print(pg.rm_anova(data=long, dv="y", within="group", subject="bio_rep", correction=True))',
        vsControl
          ? 'pairs = [(j, 0) for j in range(1, len(cols))]'
          : 'pairs = [(i, j) for i in range(len(cols)) for j in range(i + 1, len(cols))]',
        'tt = [stats.ttest_rel(cols[a], cols[b]) for a, b in pairs]',
        'for (a, b), r, pa in zip(pairs, tt, holm([r.pvalue for r in tt])):',
        '    print(f"{names[a]} vs {names[b]}: t={r.statistic:.4f}, Holm p={pa:.4g}")'
      );
      break;
    case 'friedman':
      L.push('print(stats.friedmanchisquare(*cols))');
      break;
    case 'rcbd':
      L.push(
        'import statsmodels.formula.api as smf',
        'from statsmodels.stats.anova import anova_lm',
        '# Randomized-block ANOVA: additive model group + block (rows = blocks); no sphericity correction',
        'long = wide.reset_index().melt(id_vars="bio_rep", var_name="group", value_name="y")',
        'fit = smf.ols("y ~ C(group) + C(bio_rep)", data=long).fit()',
        'print(anova_lm(fit))',
        'mse, dfe, b, k = fit.mse_resid, fit.df_resid, len(wide), len(cols)',
        'means = [c.mean() for c in cols]'
      );
      if (vsControl) {
        L.push(
          "# Dunnett vs the first column on the block-adjusted error (multivariate t, equal n: correlation 0.5)",
          'from scipy.stats import multivariate_t',
          'm = k - 1; corr = np.full((m, m), 0.5); np.fill_diagonal(corr, 1.0)',
          'mvt = multivariate_t(shape=corr, df=dfe, seed=1)',
          'p_adj = lambda t: 1 - mvt.cdf(np.full(m, abs(t)), lower_limit=np.full(m, -abs(t)), maxpts=2_000_000)',
          'from scipy.optimize import brentq',
          'crit = brentq(lambda c: p_adj(c) - alpha, 0.5, 20, xtol=1e-8)',
          'se = np.sqrt(2 * mse / b)',
          'for j in range(1, k):',
          '    diff = means[j] - means[0]',
          `    print(f"{names[j]} vs {names[0]}: ${effLabel} {${back}diff:.6g} [{${back}(diff - crit * se):.6g}, {${back}(diff + crit * se):.6g}], t={diff / se:.4f}, adj p={p_adj(diff / se):.4g}")`
        );
      } else {
        L.push(
          '# Tukey HSD on the block-adjusted error',
          'se = np.sqrt(mse / b); qc = stats.studentized_range.ppf(1 - alpha, k, dfe)',
          'for i in range(k):',
          '    for j in range(i + 1, k):',
          '        diff = means[i] - means[j]',
          `        print(f"{names[i]} vs {names[j]}: ${effLabel} {${back}diff:.6g} [{${back}(diff - qc * se):.6g}, {${back}(diff + qc * se):.6g}], adj p={stats.studentized_range.sf(abs(diff) / se, k, dfe):.4g}")`
        );
      }
      break;
  }
  if (rep?.decision?.outcome.kind === 'handoff') {
    L.push('', `# Not analysed: this design needs ${rep.decision.outcome.method}.`, ...rep.decision.outcome.where.map((w) => `# ${w}`));
  }
  if (test === 'welch_anova' && vsControl) {
    L.push(
      'ps, out = [], []',
      'for i in range(1, len(cols)):',
      '    r = stats.ttest_ind(cols[i], cols[0], equal_var=False); ps.append(r.pvalue); out.append((names[i], r))',
      'for (n, r), pa in zip(out, holm(ps)):',
      '    print(f"{n} vs {names[0]}: t={r.statistic:.4f}, Holm p={pa:.4g}")'
    );
  }
  if (res && Number.isFinite(res.pValue)) L.push('', `# AuraStats result: ${res.testName}, p = ${res.pValue.toPrecision(6)}`);
  return L.join('\n');
}

function pythonTwoWay(p: ExperimentProject, bundle: AnalysisBundle): string {
  const r = bundle.twoWay;
  const isLog = r?.transform === 'log10';
  const L = pyHeader(p, ['import statsmodels.formula.api as smf', 'from statsmodels.stats.anova import anova_lm']);
  L.push(
    ...PY_HOLM,
    'd = df[~df["excluded"]].dropna(subset=["response"]).copy()',
    `d["y"] = ${isLog ? 'np.log10(d["response"])' : 'd["response"]'}`,
    '# Sum-to-zero coding + Type III SS (same as SAS / Prism / car::Anova(type=3))',
    `fit = smf.ols("y ~ C(factor_a, Sum) ${r?.additiveOnly ? '+' : '*'} C(factor_b, Sum)", data=d).fit()`,
    'print(anova_lm(fit, typ=3))',
    '',
    '# Simple effects: factor A levels compared within each level of factor B, model MSE, Holm over all comparisons',
    'mse, dfe = fit.mse_resid, fit.df_resid',
    'cells = d.groupby(["factor_a", "factor_b"], sort=False)["y"].agg(["mean", "count"])',
    'A = list(dict.fromkeys(d["factor_a"])); B = list(dict.fromkeys(d["factor_b"]))',
    'rows = []',
    'for b in B:',
    p.groupOptions?.comparison === 'vs_control'
      ? '    for a1 in A[1:]:\n        a2 = A[0]'
      : '    for i, a1 in enumerate(A):\n      for a2 in A[i+1:]:',
    p.groupOptions?.comparison === 'vs_control'
      ? '        if (a1, b) in cells.index and (a2, b) in cells.index:\n            m1, n1 = cells.loc[(a1, b)]; m2, n2 = cells.loc[(a2, b)]\n            se = np.sqrt(mse * (1/n1 + 1/n2)); t = (m1 - m2) / se\n            rows.append((f"{a1} vs {a2} @ {b}", m1 - m2, t, 2 * stats.t.sf(abs(t), dfe)))'
      : '        if (a1, b) in cells.index and (a2, b) in cells.index:\n          m1, n1 = cells.loc[(a1, b)]; m2, n2 = cells.loc[(a2, b)]\n          se = np.sqrt(mse * (1/n1 + 1/n2)); t = (m1 - m2) / se\n          rows.append((f"{a1} vs {a2} @ {b}", m1 - m2, t, 2 * stats.t.sf(abs(t), dfe)))',
    'for (lab, diff, t, pr), pa in zip(rows, holm([x[3] for x in rows])):',
    `    print(f"{lab}: ${isLog ? 'ratio {10**diff:.4g}' : 'diff {diff:.4g}'}, t={t:.3f}, p={pr:.4g}, Holm p={pa:.4g}")`
  );
  return L.join('\n');
}

function pythonDdct(p: ExperimentProject): string {
  const o = { efficiencyTarget: 100, efficiencyRef: 100, ...(p.ddctOptions ?? {}) };
  const L = pyHeader(p);
  L.push(
    ...PY_HOLM,
    `E_T, E_R = 1 + ${o.efficiencyTarget} / 100, 1 + ${o.efficiencyRef} / 100  # amplification factors`,
    'd = df[~df["excluded"]].dropna(subset=["ct_target", "ct_ref"]).copy()',
    '# y = Ct_target*log2(E_T) - Ct_ref*log2(E_R); with 100% efficiency this is the usual dCt',
    'd["y"] = d["ct_target"] * np.log2(E_T) - d["ct_ref"] * np.log2(E_R)',
    'bio = d.groupby(["group", "bio_rep"], sort=False, as_index=False)["y"].mean()  # average technical wells',
    'groups = list(dict.fromkeys(bio["group"])); ctrl = groups[0]',
    'yc = bio.loc[bio["group"] == ctrl, "y"].to_numpy()',
    'out = []',
    'for g in groups[1:]:',
    '    y = bio.loc[bio["group"] == g, "y"].to_numpy()',
    '    r = stats.ttest_ind(y, yc, equal_var=False); ci = r.confidence_interval(0.95)',
    '    out.append((g, len(y), y.mean() - yc.mean(), ci, r.pvalue))',
    'for (g, n, ddct, ci, pr), pa in zip(out, holm([x[4] for x in out])):',
    '    print(f"{g} (n={n}): fold change {2**-ddct:.4g} [{2**-ci.high:.4g}, {2**-ci.low:.4g}], p={pr:.4g}, Holm p={pa:.4g}")'
  );
  return L.join('\n');
}

function pythonDoe(p: ExperimentProject): string {
  const k = p.columns.length - 1;
  const L = pyHeader(p, ['import itertools', 'import statsmodels.api as sm']);
  L.push(
    `factors = list(df.columns[1:${k + 1}])`,
    'd = df[~df["excluded"]].dropna(subset=factors + ["response"]).copy()',
    '# code each factor to -1 / +1 (center = 0)',
    'X = pd.DataFrame({f: (d[f] - (d[f].min() + d[f].max()) / 2) / ((d[f].max() - d[f].min()) / 2) for f in factors})',
    'center = (X.abs().sum(axis=1) == 0).astype(float)',
    'terms = {}',
    'for order in range(1, len(factors) + 1):',
    '    for combo in itertools.combinations(factors, order):',
    '        terms["×".join(combo)] = X[list(combo)].prod(axis=1)',
    'M = pd.DataFrame(terms)',
    'if center.sum() > 0: M.insert(0, "CtPt", center)',
    'M = sm.add_constant(M)',
    '# drop aliased columns (identical up to sign to an earlier one)',
    'keep = []',
    'for c in M.columns:',
    '    if not any(np.allclose(M[c], M[k2]) or np.allclose(M[c], -M[k2]) for k2 in keep): keep.append(c)',
    'fit = sm.OLS(d["response"].to_numpy(), M[keep]).fit()',
    'eff = 2 * fit.params.drop(["const"] + (["CtPt"] if "CtPt" in keep else []))',
    'if fit.df_resid > 0:',
    '    print(pd.DataFrame({"effect": eff, "p": fit.pvalues[eff.index]}).sort_values("effect", key=abs, ascending=False))',
    'else:',
    "    # unreplicated: Lenth's pseudo standard error",
    '    a = eff.abs(); s0 = 1.5 * a.median(); pse = 1.5 * a[a < 2.5 * s0].median(); m = len(eff)',
    '    me = stats.t.ppf(0.975, m / 3) * pse; sme = stats.t.ppf((1 + 0.95 ** (1 / m)) / 2, m / 3) * pse',
    '    print(eff.sort_values(key=abs, ascending=False)); print(f"PSE={pse:.4g}, ME={me:.4g}, SME={sme:.4g}")'
  );
  return L.join('\n');
}

function pythonCurve(p: ExperimentProject, bundle: AnalysisBundle): string {
  const co = { model: '4PL', weighting: 'none', ...(p.curveOptions ?? {}) };
  const five = co.model === '5PL';
  const sigma = co.weighting === '1/Y2' ? 'np.abs(y)' : co.weighting === '1/Y' ? 'np.sqrt(np.abs(y))' : 'None';
  const fixB = co.fixBottom !== undefined && co.fixBottom !== null;
  const fixT = co.fixTop !== undefined && co.fixTop !== null;
  const free = [!fixB && 'bottom', !fixT && 'top', 'log10_ec50', 'hill', five && 's'].filter(Boolean) as string[];
  const cr = bundle.curve;
  const L = pyHeader(p, ['from scipy.optimize import curve_fit']);
  L.push(
    'd = df[~df["excluded"]].dropna(subset=["x", "y"]); d = d[d["x"] > 0]',
    'x, y = d["x"].to_numpy(float), d["y"].to_numpy(float)',
    `def model(x, ${free.join(', ')}):`,
    `    bottom_, top_ = ${fixB ? co.fixBottom : 'bottom'}, ${fixT ? co.fixTop : 'top'}`,
    `    return bottom_ + (top_ - bottom_) / (1 + 10 ** ((log10_ec50 - np.log10(x)) * hill)) ** ${five ? 's' : '1'}`,
    `# weighting ${co.weighting}: curve_fit takes sigma = 1/sqrt(weight)`,
    `p0 = [${[!fixB && 'y.min()', !fixT && 'y.max()', 'np.median(np.log10(x))', cr?.success ? String(cr.hillSlope.toPrecision(3)) : '-1.0', five && '1.0'].filter(Boolean).join(', ')}]`,
    `popt, pcov = curve_fit(model, x, y, p0=p0, sigma=${sigma}, absolute_sigma=False, maxfev=20000)`,
    'se = np.sqrt(np.diag(pcov)); dof = len(x) - len(popt); tq = stats.t.ppf(0.975, dof)',
    `names = ${JSON.stringify(free)}`,
    'for n, v, s in zip(names, popt, se): print(f"{n} = {v:.6g} [{v - tq*s:.6g}, {v + tq*s:.6g}]")',
    'i = names.index("log10_ec50")',
    'print(f"EC50 = {10**popt[i]:.6g} [{10**(popt[i]-tq*se[i]):.6g}, {10**(popt[i]+tq*se[i]):.6g}]")'
  );
  if (cr?.success) L.push(`# AuraStats: EC50 = ${cr.ec50.toPrecision(6)}, Hill = ${cr.hillSlope.toPrecision(5)}`);
  return L.join('\n');
}

function pythonLinear(p: ExperimentProject): string {
  const lo = { model: 'linear', weighting: 'none', ...(p.linearOptions ?? {}) };
  const L = pyHeader(p, ['import statsmodels.formula.api as smf']);
  L.push(
    'd = df[~df["excluded"]].dropna(subset=["x", "y"])',
    `w = ${lo.weighting === '1/X' ? '1 / d["x"]' : lo.weighting === '1/X2' ? '1 / d["x"] ** 2' : 'np.ones(len(d))'}`,
    `fit = smf.wls("y ~ x${lo.model === 'quadratic' ? ' + I(x**2)' : ''}", data=d, weights=w).fit()`,
    'print(fit.summary())',
    '# lack-of-fit / curvature check: compare with the quadratic model',
    'quad = smf.wls("y ~ x + I(x**2)", data=d, weights=w).fit()',
    'print("quadratic term p =", quad.pvalues["I(x ** 2)"])'
  );
  return L.join('\n');
}

function pythonSpc(p: ExperimentProject): string {
  const s = p.spcConfig ?? {};
  const L = pyHeader(p, ['from math import gamma, sqrt']);
  L.push(
    'd = df[~df["excluded"]].dropna(subset=["value"])',
    'subs = [g["value"].to_numpy() for _, g in d.groupby("subgroup", sort=True)]',
    'sizes = np.array([len(g) for g in subs]); allv = np.concatenate(subs); N = len(allv)',
    'c4 = lambda n: sqrt(2 / (n - 1)) * gamma(n / 2) / gamma((n - 1) / 2)',
    'd2 = {2: 1.128, 3: 1.693, 4: 2.059, 5: 2.326, 6: 2.534, 7: 2.704, 8: 2.847, 9: 2.970, 10: 3.078}',
    'if np.median(sizes) == 1:   # I-MR',
    '    x = np.array([g.mean() for g in subs]); sigma_w = np.abs(np.diff(x)).mean() / 1.128; chart = "I-MR"',
    'elif sizes.min() == sizes.max() and sizes[0] <= 10:   # X-bar / R',
    '    sigma_w = np.mean([np.ptp(g) for g in subs]) / d2[int(sizes[0])]; chart = "Xbar-R"',
    'else:   # X-bar / S, pooled SD / c4(d) for unequal or large subgroups',
    '    dfp = (sizes - 1).sum(); sp = sqrt(sum((len(g) - 1) * g.var(ddof=1) for g in subs) / dfp)',
    '    sigma_w = sp / c4(dfp + 1); chart = "Xbar-S"',
    'mu, sigma_o = allv.mean(), allv.std(ddof=1)',
    'print(f"{chart}: mean={mu:.6g}, sigma_within={sigma_w:.6g}, sigma_overall={sigma_o:.6g}")'
  );
  if (s.lsl !== undefined && s.usl !== undefined) {
    L.push(
      `lsl, usl = ${s.lsl}, ${s.usl}`,
      'cpk = min(usl - mu, mu - lsl) / (3 * sigma_w); ppk = min(usl - mu, mu - lsl) / (3 * sigma_o)',
      "ci = lambda c: (c - 1.96 * sqrt(1/(9*N) + c**2/(2*(N-1))), c + 1.96 * sqrt(1/(9*N) + c**2/(2*(N-1))))  # Bissell",
      'print(f"Cp={(usl-lsl)/(6*sigma_w):.3f}  Cpk={cpk:.3f} CI={ci(cpk)}  Ppk={ppk:.3f} CI={ci(ppk)}")'
    );
  }
  return L.join('\n');
}

function pythonPower(p: ExperimentProject): string {
  const c = p.powerConfig;
  if (!c) return '# no power configuration';
  const alt = c.tails === 2 ? 'two-sided' : 'larger';
  const L = ['# Sample size — exported from AuraStats Bench', 'import numpy as np', 'from scipy import stats'];
  switch (c.design) {
    case 'two_sample_t':
      L.push('from statsmodels.stats.power import TTestIndPower', `n = TTestIndPower().solve_power(effect_size=${c.effectSize}, alpha=${c.alpha}, power=${c.targetPower}, alternative="${alt}")`, 'print("n per group:", int(np.ceil(n)))');
      break;
    case 'paired_t':
      L.push('from statsmodels.stats.power import TTestPower', `n = TTestPower().solve_power(effect_size=${c.effectSize}, alpha=${c.alpha}, power=${c.targetPower}, alternative="${alt}")`, 'print("pairs:", int(np.ceil(n)))');
      break;
    case 'one_way_anova':
      L.push('from statsmodels.stats.power import FTestAnovaPower', `N = FTestAnovaPower().solve_power(effect_size=${c.effectSize}, k_groups=${c.numGroups}, alpha=${c.alpha}, power=${c.targetPower})`, `print("n per group:", int(np.ceil(N / ${c.numGroups})))`);
      break;
    case 'two_proportions':
      L.push(
        '# Normal approximation, pooled SE under H0 and unpooled under H1 (same formula as the app; no continuity correction)',
        `p1, p2, alpha, tails, target = ${c.p1}, ${c.p2}, ${c.alpha}, ${c.tails}, ${c.targetPower}`,
        'def power(n):',
        '    diff = abs(p1 - p2); pbar = (p1 + p2) / 2',
        '    se0 = np.sqrt(2 * pbar * (1 - pbar) / n); se1 = np.sqrt((p1*(1-p1) + p2*(1-p2)) / n)',
        '    z = stats.norm.ppf(1 - alpha / tails)',
        '    return stats.norm.sf((z*se0 - diff)/se1) + (stats.norm.cdf((-z*se0 - diff)/se1) if tails == 2 else 0)',
        'n = 2',
        'while power(n) < target: n += 1',
        'print("n per group:", n)'
      );
      break;
    case 'correlation':
      L.push(`r, alpha, tails, target = ${c.effectSize}, ${c.alpha}, ${c.tails}, ${c.targetPower}`, 'zr = np.arctanh(abs(r))', 'n = int(np.ceil(((stats.norm.ppf(1 - alpha/tails) + stats.norm.ppf(target)) / zr) ** 2 + 3))', 'print("total N:", n)');
      break;
  }
  return L.join('\n');
}

export function generatePythonCode(p: ExperimentProject, bundle: AnalysisBundle): string {
  switch (p.mode) {
    case 'group':
      return pythonGroup(p, bundle);
    case 'twoway':
      return pythonTwoWay(p, bundle);
    case 'ddct':
      return pythonDdct(p);
    case 'doe':
      return pythonDoe(p);
    case 'curve':
      return pythonCurve(p, bundle);
    case 'linear':
      return pythonLinear(p);
    case 'spc':
      return pythonSpc(p);
    case 'power':
      return pythonPower(p);
  }
}

/* -------------------------------------------------------------------------- */
/* R                                                                            */
/* -------------------------------------------------------------------------- */

function rHeader(p: ExperimentProject, pkgs: string[] = []): string[] {
  return [
    `# ${p.title} — reproducible analysis exported from AuraStats Bench`,
    '# The data below are the tidy export: every measurement, with excluded values kept and flagged.',
    ...pkgs.map((k) => `library(${k})  # install.packages("${k}") if needed`),
    `DATA <- ${pyStr(tidyCSV(p))}`,
    'df <- read.csv(text = DATA, stringsAsFactors = FALSE, check.names = FALSE)  # keep column names as typed',
    'df$excluded <- toupper(as.character(df$excluded)) == "TRUE"',
    'cat("Excluded values (kept in the file, left out of the analysis):\\n"); print(df[df$excluded, ])',
    '',
  ];
}

function rGroup(p: ExperimentProject, bundle: AnalysisBundle): string {
  const o = groupOpts(p);
  const alpha = safeAlpha(o.alpha);
  const conf = +(1 - alpha).toFixed(6);
  const confTost = +(1 - 2 * alpha).toFixed(6);
  const rep = bundle.group;
  const test = rep?.effectiveTest ?? 'welch';
  const res = rep?.result;
  const isLog = o.transform === 'log10';
  const vsControl = o.comparison === 'vs_control';
  const pkgs =
    test === 'welch_anova' ? ['rstatix'] : test === 'dunnett' || (test === 'rcbd' && vsControl) ? ['multcomp'] : test === 'rm_anova' ? ['rstatix'] : [];
  const L = rHeader(p, pkgs);
  L.push(`alpha <- ${alpha}  # significance level; CIs are ${ciPct(conf)}% (1 - alpha)`);
  L.push(
    'd <- subset(df, !excluded & !is.na(value))',
    o.techReps > 1 ? `# ${o.techReps} technical wells per biological replicate are averaged first` : '# each row is one biological replicate',
    'd <- aggregate(value ~ group + bio_rep, data = d, FUN = mean)',
    'lv <- unique(df$group[df$group %in% d$group]); d$group <- factor(d$group, levels = lv)',
    isLog ? 'd$y <- log10(d$value)  # log scale: differences back-transform to ratios' : 'd$y <- d$value'
  );
  if (isMatchedDesign(o.design)) {
    L.push(
      'wide <- reshape(d[, c("bio_rep", "group", "y")], idvar = "bio_rep", timevar = "group", direction = "wide")',
      'wide <- wide[complete.cases(wide), ]; cols <- lapply(levels(d$group), function(g) wide[[paste0("y.", g)]])'
    );
  } else {
    L.push('cols <- split(d$y, d$group)');
  }
  L.push('names(cols) <- levels(d$group)', 'print(sapply(cols, function(v) c(n = length(v), mean = mean(v), sd = sd(v))))', '');
  const exact = res?.pMethod === 'exact' ? 'TRUE' : 'FALSE';
  switch (test) {
    case 'welch':
    case 'unpaired':
      L.push(`tt <- t.test(cols[[1]], cols[[2]], var.equal = ${test === 'unpaired' ? 'TRUE' : 'FALSE'}, conf.level = ${conf})`, 'print(tt)', isLog ? 'cat("ratio:", 10^diff(rev(tt$estimate)), "CI:", 10^tt$conf.int, "\\n")' : '');
      break;
    case 'paired':
      L.push(`tt <- t.test(cols[[1]], cols[[2]], paired = TRUE, conf.level = ${conf})`, 'print(tt)', isLog ? 'cat("ratio:", 10^tt$estimate, "CI:", 10^tt$conf.int, "\\n")' : '');
      break;
    case 'mann_whitney':
      L.push(`print(wilcox.test(cols[[1]], cols[[2]], exact = ${exact}, correct = TRUE))  # W = U of the first group`);
      break;
    case 'wilcoxon':
      L.push(`print(wilcox.test(cols[[1]], cols[[2]], paired = TRUE, exact = ${exact}, correct = TRUE))`);
      break;
    case 'tost': {
      const m = o.tostMargin ?? NaN;
      const lo = isLog ? `-log10(${m})` : `${-m}`;
      const hi = isLog ? `log10(${m})` : `${m}`;
      const paired = isMatchedDesign(o.design) ? 'TRUE' : 'FALSE';
      L.push(
        `lower <- t.test(cols[[1]], cols[[2]], mu = ${lo}, alternative = "greater", paired = ${paired}, var.equal = FALSE)`,
        `upper <- t.test(cols[[1]], cols[[2]], mu = ${hi}, alternative = "less", paired = ${paired}, var.equal = FALSE)`,
        'cat("TOST p =", max(lower$p.value, upper$p.value), "| equivalent:", max(lower$p.value, upper$p.value) < alpha, "\\n")',
        `ciT <- t.test(cols[[1]], cols[[2]], paired = ${paired}, conf.level = ${confTost})$conf.int; print(ciT)  # (1 - 2 alpha) CI`,
        isLog ? `cat("${ciPct(confTost)}% CI of the ratio:", 10^ciT, "\\n")` : ''
      );
      break;
    }
    case 'welch_anova':
      L.push('print(oneway.test(y ~ group, data = d, var.equal = FALSE))', vsControl ? '' : `print(games_howell_test(d, y ~ group, conf.level = ${conf}))`);
      break;
    case 'anova':
      L.push('fit <- aov(y ~ group, data = d); print(summary(fit)); print(TukeyHSD(fit, conf.level = ' + conf + '))');
      break;
    case 'dunnett':
      L.push('fit <- aov(y ~ group, data = d)', 'dn <- glht(fit, linfct = mcp(group = "Dunnett"))', `print(summary(dn)); print(confint(dn, level = ${conf}))`);
      break;
    case 'kruskal':
      L.push(
        'print(kruskal.test(y ~ group, data = d))',
        "# Dunn's test (tie-corrected), Holm-adjusted",
        'r <- rank(d$y); N <- length(r); tie <- sum(table(d$y)^3 - table(d$y))',
        'base <- N * (N + 1) / 12 - tie / (12 * (N - 1)); mr <- tapply(r, d$group, mean); nn <- table(d$group)',
        vsControl ? 'pairs <- lapply(2:length(mr), function(j) c(j, 1))' : 'pairs <- combn(length(mr), 2, simplify = FALSE)',
        'z <- sapply(pairs, function(ab) (mr[ab[1]] - mr[ab[2]]) / sqrt(base * (1/nn[ab[1]] + 1/nn[ab[2]])))',
        'praw <- 2 * pnorm(-abs(z))',
        'print(data.frame(comparison = sapply(pairs, function(ab) paste(names(mr)[ab], collapse = " vs ")), z = z, p = praw, p.holm = p.adjust(praw, "holm")))'
      );
      break;
    case 'rm_anova':
      L.push(
        'long <- data.frame(id = factor(rep(seq_along(cols[[1]]), length(cols))), group = factor(rep(names(cols), each = length(cols[[1]])), levels = names(cols)), y = unlist(cols))',
        'print(get_anova_table(anova_test(long, dv = y, wid = id, within = group), correction = "GG"))',
        vsControl ? 'pairs <- lapply(2:length(cols), function(j) c(j, 1))' : 'pairs <- combn(length(cols), 2, simplify = FALSE)',
        'pp <- sapply(pairs, function(ab) t.test(cols[[ab[1]]], cols[[ab[2]]], paired = TRUE)$p.value)',
        'print(data.frame(comparison = sapply(pairs, function(ab) paste(names(cols)[ab], collapse = " vs ")), p = pp, p.holm = p.adjust(pp, "holm")))'
      );
      break;
    case 'friedman':
      L.push('print(friedman.test(do.call(cbind, cols)))');
      break;
    case 'rcbd':
      L.push(
        '# Randomized-block ANOVA: additive model group + block (rows = blocks); no sphericity correction',
        'long <- data.frame(block = factor(rep(seq_along(cols[[1]]), length(cols))), group = factor(rep(levels(d$group), each = length(cols[[1]])), levels = levels(d$group)), y = unlist(cols))',
        'fit <- aov(y ~ group + block, data = long); print(summary(fit))',
        vsControl
          ? `dn <- glht(fit, linfct = mcp(group = "Dunnett")); print(summary(dn)); print(confint(dn, level = ${conf}))  # Dunnett on the block-adjusted error`
          : `print(TukeyHSD(fit, "group", conf.level = ${conf}))  # Tukey HSD on the block-adjusted error`
      );
      break;
    case 'welch_control':
      L.push('print(oneway.test(y ~ group, data = d, var.equal = FALSE))');
      break;
  }
  if (test === 'welch_control' || (test === 'welch_anova' && vsControl)) {
    L.push(
      'pp <- sapply(2:length(cols), function(i) t.test(cols[[i]], cols[[1]], var.equal = FALSE)$p.value)',
      'print(data.frame(comparison = paste(names(cols)[-1], "vs", names(cols)[1]), p = pp, p.holm = p.adjust(pp, "holm")))'
    );
  }
  if (rep?.decision?.outcome.kind === 'handoff') {
    L.push(`# Not analysed: this design needs ${rep.decision.outcome.method}.`, ...rep.decision.outcome.where.map((w) => `# ${w}`));
  }
  if (res && Number.isFinite(res.pValue)) L.push('', `# AuraStats result: ${res.testName}, p = ${res.pValue.toPrecision(6)}`);
  return L.filter((x) => x !== '').join('\n');
}

function rTwoWay(p: ExperimentProject, bundle: AnalysisBundle): string {
  const r = bundle.twoWay;
  const L = rHeader(p, ['car', 'emmeans']);
  L.push(
    'd <- subset(df, !excluded & !is.na(response))',
    'd$A <- factor(d$factor_a, levels = unique(d$factor_a)); d$B <- factor(d$factor_b, levels = unique(d$factor_b))',
    `d$y <- ${r?.transform === 'log10' ? 'log10(d$response)' : 'd$response'}`,
    'options(contrasts = c("contr.sum", "contr.poly"))  # required for meaningful Type III tests',
    `fit <- lm(y ~ A ${r?.additiveOnly ? '+' : '*'} B, data = d)`,
    'print(Anova(fit, type = 3))',
    'emm <- emmeans(fit, ~ A | B)',
    `ct <- ${p.groupOptions?.comparison === 'vs_control' ? 'contrast(emm, "trt.vs.ctrl")' : 'pairs(emm)'}`,
    '# p-values are Holm-adjusted across all simple effects; the 95% CIs are per-comparison (unadjusted), as in the app',
    'print(summary(ct, adjust = "holm", by = NULL, infer = c(FALSE, TRUE)))',
    'print(confint(ct, adjust = "none", by = NULL))'
  );
  return L.join('\n');
}

function rDdct(p: ExperimentProject): string {
  const o = { efficiencyTarget: 100, efficiencyRef: 100, ...(p.ddctOptions ?? {}) };
  const L = rHeader(p);
  L.push(
    `E_T <- 1 + ${o.efficiencyTarget} / 100; E_R <- 1 + ${o.efficiencyRef} / 100`,
    'd <- subset(df, !excluded & !is.na(ct_target) & !is.na(ct_ref))',
    'd$y <- d$ct_target * log2(E_T) - d$ct_ref * log2(E_R)',
    'bio <- aggregate(y ~ group + bio_rep, data = d, FUN = mean)  # average technical wells',
    'groups <- unique(d$group); yc <- bio$y[bio$group == groups[1]]',
    'res <- do.call(rbind, lapply(groups[-1], function(g) {',
    '  y <- bio$y[bio$group == g]; tt <- t.test(y, yc, var.equal = FALSE)',
    '  data.frame(group = g, n = length(y), fold_change = 2^-(mean(y) - mean(yc)), lower = 2^-tt$conf.int[2], upper = 2^-tt$conf.int[1], p = tt$p.value)',
    '}))',
    'res$p.holm <- p.adjust(res$p, "holm"); print(res)'
  );
  return L.join('\n');
}

function rDoe(p: ExperimentProject): string {
  const k = p.columns.length - 1;
  const L = rHeader(p);
  L.push(
    `fac <- names(df)[2:${k + 1}]`,
    'd <- subset(df, !excluded); d <- d[complete.cases(d[c(fac, "response")]), ]',
    'X <- as.data.frame(lapply(d[fac], function(v) (v - (min(v) + max(v)) / 2) / ((max(v) - min(v)) / 2)))',
    'names(X) <- LETTERS[seq_along(fac)]; X$y <- d$response; X$CtPt <- as.numeric(rowSums(abs(X[LETTERS[seq_along(fac)]])) == 0)',
    `form <- as.formula(paste("y ~ (", paste(LETTERS[seq_along(fac)], collapse = "+"), ")^${k}", if (any(X$CtPt == 1)) "+ CtPt" else ""))`,
    'fit <- lm(form, data = X); eff <- 2 * coef(fit)[-1]; eff <- eff[!is.na(eff) & names(eff) != "CtPt"]',
    'print(data.frame(factor = LETTERS[seq_along(fac)], name = fac))',
    'if (df.residual(fit) > 0) print(summary(fit)) else {',
    "  a <- abs(eff); s0 <- 1.5 * median(a); pse <- 1.5 * median(a[a < 2.5 * s0]); m <- length(eff)  # Lenth",
    '  print(sort(eff, decreasing = TRUE)); cat("PSE =", pse, " ME =", qt(0.975, m/3) * pse, " SME =", qt((1 + 0.95^(1/m))/2, m/3) * pse, "\\n")',
    '}'
  );
  return L.join('\n');
}

function rCurve(p: ExperimentProject): string {
  const co = { model: '4PL', weighting: 'none', ...(p.curveOptions ?? {}) };
  const fb = co.fixBottom ?? 'NA';
  const ft = co.fixTop ?? 'NA';
  // drc weights multiply residuals (1/SD): variance ∝ Y² → weights 1/|Y|; variance ∝ Y → 1/sqrt|Y|
  const w = co.weighting === '1/Y2' ? ', weights = 1 / abs(y)' : co.weighting === '1/Y' ? ', weights = 1 / sqrt(abs(y))' : '';
  const L = rHeader(p, ['drc']);
  L.push(
    'd <- subset(df, !excluded & !is.na(y) & x > 0)',
    `# drc LL.${co.model === '5PL' ? 5 : 4}: b = -Hill (natural-log x), c = bottom, d = top, e = EC50`,
    `fit <- drm(y ~ x, data = d${w}, fct = ${co.model === '5PL' ? `LL.5(fixed = c(NA, ${fb}, ${ft}, NA, NA))` : `LL.4(fixed = c(NA, ${fb}, ${ft}, NA))`})`,
    'print(summary(fit))',
    'print(ED(fit, 50, interval = "delta", type = "absolute"))  # note: delta CI on EC50 scale (symmetric); the app uses log10(EC50)',
    '# back-calculate unknown signals: ED(fit, <signal>, type = "absolute")'
  );
  return L.join('\n');
}

function rLinear(p: ExperimentProject): string {
  const lo = { model: 'linear', weighting: 'none', ...(p.linearOptions ?? {}) };
  const L = rHeader(p);
  L.push(
    'd <- subset(df, !excluded & !is.na(y))',
    `w <- ${lo.weighting === '1/X' ? '1 / d$x' : lo.weighting === '1/X2' ? '1 / d$x^2' : 'rep(1, nrow(d))'}`,
    `fit <- lm(y ~ x${lo.model === 'quadratic' ? ' + I(x^2)' : ''}, data = d, weights = w)`,
    'print(summary(fit)); print(confint(fit))',
    'print(anova(lm(y ~ x, data = d, weights = w), lm(y ~ x + I(x^2), data = d, weights = w)))  # curvature check'
  );
  return L.join('\n');
}

function rSpc(p: ExperimentProject): string {
  const s = p.spcConfig ?? {};
  const L = rHeader(p, ['qcc']);
  L.push(
    'd <- subset(df, !excluded & !is.na(value))',
    'sizes <- table(d$subgroup)',
    'if (median(sizes) == 1) { q <- qcc(d$value, type = "xbar.one") } else {',
    '  m <- qcc.groups(d$value, d$subgroup)',
    '  q <- qcc(m, type = if (length(unique(sizes)) == 1 && max(sizes) <= 10) "xbar" else "xbar", std.dev = if (length(unique(sizes)) == 1 && max(sizes) <= 10) "UWAVE-R" else "UWAVE-SD")',
    '}',
    'print(summary(q))'
  );
  if (s.lsl !== undefined && s.usl !== undefined) L.push(`print(process.capability(q, spec.limits = c(${s.lsl}, ${s.usl})))`);
  return L.join('\n');
}

function rPower(p: ExperimentProject): string {
  const c = p.powerConfig;
  if (!c) return '# no power configuration';
  const alt = c.tails === 2 ? 'two.sided' : 'one.sided';
  const L = ['# Sample size — exported from AuraStats Bench'];
  switch (c.design) {
    case 'two_sample_t':
      L.push(`print(power.t.test(delta = ${c.effectSize}, sd = 1, sig.level = ${c.alpha}, power = ${c.targetPower}, type = "two.sample", alternative = "${alt}"))`);
      break;
    case 'paired_t':
      L.push(`print(power.t.test(delta = ${c.effectSize}, sd = 1, sig.level = ${c.alpha}, power = ${c.targetPower}, type = "paired", alternative = "${alt}"))`);
      break;
    case 'one_way_anova':
      L.push(`library(pwr); print(pwr.anova.test(k = ${c.numGroups}, f = ${c.effectSize}, sig.level = ${c.alpha}, power = ${c.targetPower}))`);
      break;
    case 'two_proportions':
      L.push(`print(power.prop.test(p1 = ${c.p1}, p2 = ${c.p2}, sig.level = ${c.alpha}, power = ${c.targetPower}, alternative = "${alt}"))  # same pooled/unpooled normal approximation as the app`);
      break;
    case 'correlation':
      L.push(`library(pwr); print(pwr.r.test(r = ${c.effectSize}, sig.level = ${c.alpha}, power = ${c.targetPower}))`);
      break;
  }
  return L.join('\n');
}

export function generateRCode(p: ExperimentProject, bundle: AnalysisBundle): string {
  switch (p.mode) {
    case 'group':
      return rGroup(p, bundle);
    case 'twoway':
      return rTwoWay(p, bundle);
    case 'ddct':
      return rDdct(p);
    case 'doe':
      return rDoe(p);
    case 'curve':
      return rCurve(p);
    case 'linear':
      return rLinear(p);
    case 'spc':
      return rSpc(p);
    case 'power':
      return rPower(p);
  }
}
