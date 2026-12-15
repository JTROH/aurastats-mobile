# AuraStats Bench (iOS + Android + Web)

A validated, design-aware statistics companion for wet-lab scientists and students. It is built for the
analysis you do at the bench, right after the plate reader or the qPCR run: it gets the design right
(what is a replicate, what is matched, what is being compared), reports effect sizes with confidence
intervals before p-values, and hands clean data plus a reproducible script to Prism, JMP, Minitab, R or
Python for anything deeper.

Built with **Capacitor + Vite + React + TypeScript**. Everything runs on the device; nothing leaves it
unless you opt in to cloud handwriting OCR.

**Try the web version:** https://jtroh.github.io/aurastats-mobile/ (data stays in your browser).

**User manual:** https://claude.ai/artifact/EBr8RvtT5ZZFqcfcK9zkXv (how to enter data, pick an analysis with the
Method Advisor, read the results, and lock a plan).

## Analyses

| Mode | Layout | What it does |
|---|---|---|
| Compare Groups | one column per group | Welch t (2 groups) · Welch ANOVA + Games-Howell (3+, all pairs) · Dunnett or Welch-t vs control · paired t / RM-ANOVA (Greenhouse-Geisser) / Friedman for matched rows · Mann-Whitney / Wilcoxon (exact when small and untied) · Kruskal-Wallis + Dunn · TOST equivalence |
| Two-Factor | Factor A · Factor B · Response | Type III two-way ANOVA (sum-to-zero coding), interaction plot, simple effects of A within B (Holm) |
| Dose-Response | concentration · replicates | 4PL / 5PL, 1/Y or 1/Y² weighting, fixed top/bottom, EC50 with CI on log scale, back-calculated unknowns with CI and range flags, %recovery of standards |
| Standard Curve | standard · replicates | linear or quadratic, 1/X or 1/X² weighting, curvature test, back-calculation with CI, %recovery |
| qPCR ΔΔCt | Group · Bio rep · Target Ct · Ref Ct | 2^−ΔΔCt or Pfaffl efficiency correction, technical wells averaged per biological replicate, Welch t on ΔCt vs control (Holm), fold change with asymmetric CI, reference-gene stability check |
| Factorial Screen | factor settings · response | 2^k / 2^(k−p) screening with center points: effects, alias structure, residual t-tests or Lenth's PSE/ME/SME, curvature test, Pareto chart |
| Sample Size | — | noncentral t/F power, two proportions, correlation; pilot data from a saved experiment with an upper confidence limit on the pilot SD |
| SPC & Cpk | one row per subgroup | I-MR / X̄-R / X̄-S (variable subgroup sizes), run rules on standardized values, Cp/Cpk/Pp/Ppk with Bissell CIs; capability is reported as not assessable while the process is out of control |

## Design decisions (and why)

* **The design picks the test, not a normality pre-test.** Choosing between t-test and Mann-Whitney on a
  Shapiro-Wilk p-value inflates error rates and has almost no power at bench sample sizes. Welch-type tests
  are the default because they lose essentially nothing when variances are equal. Normality and outlier
  checks are shown as diagnostics only.
* **Replicates are biological unless you say otherwise.** Set "wells per biological sample" and technical
  replicates are averaged before testing; the app shows technical versus biological variance. With six or
  more rows per group it asks whether you have pseudoreplication.
* **Paired designs keep rows together.** Blank or excluded cells drop the whole row (listwise), so pairs are
  never silently misaligned.
* **Effect first.** Differences (or ratios on the log scale) with 95% CIs lead the results; post-hoc tables
  carry simultaneous CIs. When n is so small that the test cannot reach α at all, the app says so.
* **Undefined is not "ns".** Zero-variance groups give an undefined statistic, reported as such.
* **Exclusions need a reason.** Every excluded value keeps its reason and timestamp, stays in the exports,
  and the result is re-run with exclusions restored (sensitivity p).
* **Ambiguous numbers are never guessed.** "1,450" is flagged until you choose a decimal convention;
  `<LOD`, `n.d.` and similar are treated as censored, not as zero.

## Validation

`tests/reference/generate_reference.py` computes reference results with SciPy, statsmodels, pingouin and
scikit-posthocs; the Vitest suites compare the app's engine against them (`npm test`, 70+ tests):

* distributions: normal tails to ~1e-13 relative error, studentized range, noncentral t, Dunnett
  (multivariate t), exact Mann-Whitney and Wilcoxon distributions (checked against brute-force enumeration);
* group tests, post-hoc tests and CIs, TOST, RM-ANOVA with Greenhouse-Geisser, Friedman;
* 4PL/5PL (weighted) against `scipy.optimize.curve_fit`, back-calculation CIs against an independent
  delta-method implementation, linear/quadratic WLS against statsmodels;
* two-way Type III ANOVA, ΔΔCt/Pfaffl, factorial effects and Lenth against statsmodels.

`tests/reference/codegen_parity.ts` writes the exported Python script for every preset and test variant;
running those scripts reproduces the app's numbers (checked for 26 cases).

To regenerate references: create a Python venv with `scipy statsmodels pingouin scikit-posthocs`, run
`python tests/reference/generate_reference.py`, then `npm test`.

## Hand-off exports

* **Tidy CSV**: one row per measurement with design columns (group, biological replicate, factor levels),
  excluded values kept and flagged with the reason. Imports directly into JMP, Minitab, R and pandas.
* **Wide CSV**: the grid as shown, excluded values blank (Prism column/grouped tables).
* **Python / R script**: embeds the tidy data and reproduces the exact analysis (same test, p-value method
  and multiplicity adjustment). R scripts use base R plus car, emmeans, multcomp, rstatix, drc and qcc as
  needed.

## Commands

```bash
npm install
npm test          # validation suite
npm run dev       # local web preview
npm run build     # type-check + production bundle
```

## Native iOS & Android (Capacitor)

```bash
npm run build
npx cap sync
npx cap open ios      # Xcode
npx cap open android  # Android Studio
```

Projects are saved to the app's private data directory on iOS/Android (with a browser-storage mirror), so
they survive WebView storage clean-up.

## Optional handwriting OCR proxy (Cloudflare Worker)

The proxy refuses all requests until it is configured, so a deployed URL cannot become an open relay.

```bash
wrangler secret put GEMINI_API_KEY
wrangler secret put APP_TOKEN        # long random string
wrangler deploy worker/gemini-ocr-proxy.ts
```

Optional variables: `ALLOWED_ORIGINS` (web origins allowed to call it), `ALLOWED_MODELS` (default
`gemini-2.5-flash`), and a `RATE_LIMITER` rate-limiting binding. In the app, enter the Worker URL and the
same APP_TOKEN under **Settings**. A token inside an app can be extracted, so also set a spending cap on the
Gemini key.

## Spreadsheet import

`.csv`, `.tsv`, `.txt` and `.xlsx` (first sheet). Legacy `.xls` is not supported: save as `.xlsx` or CSV.

## License

MIT. See [LICENSE](LICENSE). The statistics are provided as is, without warranty: check important results with a second tool, for example with the exported Python or R script.
