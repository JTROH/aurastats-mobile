# AuraStats: plan for a guided Method Advisor and a "Why this test?" explanation

Prepared 14 Dec 2026 for JT, to hand to Claude Code on the Mac. This is a plan only; no code was changed.

**Code snapshot read.** The Mac was offline when this was written, so the audit is based on the last synced copy of the repo (`aurastats-validation.bundle`, master `fb38213`, 11 Dec 2026). Line numbers refer to that commit. If you have committed since, ask Claude Code to re-check the references in section 1 before starting phase 0.

**Drift check, 14 Dec 2026 (HEAD `af72084`).** Every reference in section 1 still points at the same logic; only line numbers moved. Commit `fb38213` is not in this repo's history, so the check was done by symbol, not by diff.

| Reference in this plan | Now at |
|---|---|
| `App.tsx:44-53` mode pills | `App.tsx:58` (`MODES`) |
| `App.tsx:294` mode strip | `App.tsx:420` |
| `App.tsx:214` `handleCreateProject` | `App.tsx:322` |
| `pipeline.ts:111` `runAnalysis` | unchanged (switch at 116) |
| `tableCluster.ts:235-253` | unchanged |
| `hypothesis.ts:978` `analyzeGroupData` | `hypothesis.ts:997` |
| `hypothesis.ts:806-813` `allowedTests` | `hypothesis.ts:824-831` |
| `hypothesis.ts:815-826` `recommendTest` | `hypothesis.ts:833-844` |
| `hypothesis.ts:1145-1155` effective test | `hypothesis.ts:1167` |
| `hypothesis.ts:1039-1048` incomplete rows | `hypothesis.ts:~1060-1069` |
| `hypothesis.ts:1053-1070` biological or technical | `hypothesis.ts:1072-1089` |
| `hypothesis.ts:1101-1112` non-normal residuals | `hypothesis.ts:1106-1136` |
| `hypothesis.ts:1160-1167` SD ratio | `hypothesis.ts:1180-1187` |
| `hypothesis.ts:1175-1182` min attainable p | `hypothesis.ts:1196-1203` (now compares with the user's α) |
| `twoWay.ts:75-95`, `:113` | unchanged |
| `doe.ts:138-160` | method chosen at `doe.ts:131`, Lenth guardrail at 158 |
| `qpcr.ts:150-160` | `qpcr.ts:146-155` |
| `ResultsPanel.tsx:281` / `299-301` / `481` | `:298` / `:317` / `:498` |
| `DesignResults.tsx` ~147-153, 243-249, 331-340 | `:153`, `:249`, `:338-340` |
| `projectStore.ts:183` `createBlankProject` | `projectStore.ts:197` |
| README "Design decisions" 25-43 | README line 27 onward |

Two differences that matter for the plan:
- **The `validation/` harness (34 kinds, `compare.py`, the 547/547 and 463/464 parity counts) is not in this repo.** The repo's reference checks live in `tests/reference/` (`parityCases.ts`, `codegen_parity.ts`, `generate_reference.py`). Phase 2's Python evaluator and golden table should go there, or the harness must be added first.
- **α is now a user setting in Compare Groups** (`GroupOptions.alpha`, PR #15). It does not change routing, but the trace should show it: the min-attainable-p check and the CI level (1 − α) depend on it.

---

## 0. The short version

AuraStats already makes its test choice from the declared design rather than from a normality pre-test, which is the right foundation. What it lacks is visibility of the reasoning. The whole decision lives in a 12-line `if/else` (`recommendTest`) with three inputs, a second hand-maintained list of allowed tests that must stay in sync with it, and a single line of helper text in the UI. The choice of *analysis mode* (Compare Groups vs Two-Factor vs DoE, and so on) has no guidance at all. The user picks one of eight pills.

The plan is to move the decision logic into a **decision tree stored as data** (`src/core/decision/`). That tree becomes the single source of truth for three consumers:

1. **The pipeline.** `recommendTest` and `allowedTests` become thin readers of the tree, and every analysis returns a structured **decision trace**.
2. **A "Why this test?" card** on every result. It shows the path taken, the facts used and where each came from, the checks run, and what would change the answer. The counterfactuals are computed by re-evaluating the tree, not written by hand, so they can't drift.
3. **A Method Advisor interview** before data entry. It asks about goal, response type, experimental unit, matching or blocking, comparisons and n. Then it recommends a mode, a test and a data layout, and creates a project pre-configured with those answers.

Because the tree is plain data, the validation harness can enumerate it exhaustively (every combination of facts reaches exactly one outcome), lock it against the current behaviour, and test it against a golden table of wet-lab scenarios that you sign off as the domain expert. Any LLM is optional, comes last, and may only paraphrase the trace.

Phases: **0** lock the current behaviour with tests (½ day). **1** tree plus "Why this test?" for Compare Groups (this alone fixes the complaint). **2** advisor interview and routing across all modes. **3** DoE design selection and run-sheet generation. **4** optional LLM paraphrase.

---

## 1. Current state: how AuraStats decides, and what it tells the user

### 1.1 Mode selection is entirely manual

`src/App.tsx:44-53` defines eight mode pills (Compare Groups, Two-Factor, Dose-Response, Standard Curve, qPCR ΔΔCt, Factorial Screen, Sample Size, SPC). `runAnalysis` (`src/core/pipeline.ts:111`) simply `switch`es on `p.mode`. Nothing asks what the experiment is, so the hardest decision for a novice, *which kind of analysis this even is*, gets no support.

The only automatic routing is the OCR heuristic in `src/ocr/tableCluster.ts:235-253`. It matches the first header against regexes (`conc|dose|ic50…` → curve, `std|standard|calib…` → linear) and otherwise defaults to `group`. It is a keyword guess, and the user never sees why it was made.

### 1.2 Test selection within Compare Groups

`analyzeGroupData` (`src/core/hypothesis.ts:978`) is well designed statistically. The decision itself happens in two functions:

- `recommendTest(design, comparison, k)` (`hypothesis.ts:815-826`) is a hand-coded `if/else` over three inputs. It returns one test and one reason string:
  - paired, k=2 → paired t; paired, k≥3 → RM-ANOVA (GG)
  - independent, k=2 → Welch t
  - independent, k≥3, vs control → ANOVA + Dunnett
  - independent, k≥3, all pairs → Welch ANOVA + Games-Howell
- `allowedTests(design, k)` (`hypothesis.ts:806-813`) is a *separate* list of which manual overrides are legal. These two functions encode the same knowledge twice and nothing checks that they agree.
- At `hypothesis.ts:1145-1155` the effective test is `selectedTest === 'auto' ? rec.test : selectedTest`. If the manual choice isn't allowed, it falls back to the recommendation and adds an info guardrail.

Neither function is covered by `tests/` or by the `validation/` harness. I grepped both, and the 34 validation `kind`s test the numerical routines, not the routing. That is the first gap to close (phase 0).

### 1.3 Decisions that change the result but are not part of the "reason"

Several user-set or data-driven factors shape the analysis but never appear in the explanation:

| Decision | Where | How the user sees it today |
|---|---|---|
| Analysis scale (linear vs log10) | `GroupOptions.transform`, design card | A dropdown. No guidance beyond a non-normality guardrail that suggests log after the fact |
| Technical-replicate averaging (the pseudoreplication guard) | `GroupOptions.techReps`, `prepare()` | An info guardrail. With n ≥ 6 per group it asks "biological or technical?" (`hypothesis.ts:1053-1070`) |
| Listwise row deletion in paired designs | `hypothesis.ts:1039-1048` | A warn guardrail |
| SD ratio > 2 with a pooled-variance test | `hypothesis.ts:1160-1167` | A warn guardrail suggesting the Welch alternative |
| Non-normal residuals | `hypothesis.ts:1101-1112` | A warn guardrail. It explicitly does **not** switch tests (correct) and says why |
| Minimum attainable p > α | `hypothesis.ts:1175-1182` | A warn guardrail |
| Two-way: additive model forced when there are no replicates or empty cells | `twoWay.ts:75-95` | A warn guardrail |
| Two-way: simple effects always A within B | `twoWay.ts:113` | Not explained; the user must know to put the "primary" factor in column 1 |
| DoE: residual t-tests vs Lenth's PSE, decided by residual df | `doe.ts:138-160` | Guardrails ("Saturated design: Lenth's method") |
| qPCR: Welch t on ΔCt vs control, Holm; Pfaffl if E ≠ 100% | `qpcr.ts:150-160` | Guardrails |
| Curve weighting and 4PL vs 5PL | `regression.ts`, manual options | Only a recovery warning suggesting "weighting or 5PL" |

### 1.4 What the UI shows

- **Compare Groups:** one `helper-text` line under the design card (`src/components/ResultsPanel.tsx:299-301`) prints `rec.reason`. The Test dropdown labels the auto option `Auto: <test>` (`ResultsPanel.tsx:281`). Guardrails appear in a flat list titled "Guardrails & Assumptions" (`ResultsPanel.tsx:481`), mixing design checks, assumption diagnostics and data-quality notes with no structure.
- **Two-Factor, qPCR, DoE** (`src/components/DesignResults.tsx`): guardrails only, with no statement of which model was fitted and why.
- **Exports:** `report.ts` writes good Methods text (unit of replication, test, multiplicity, α). It says *what* was done but never *why it was chosen*, which is exactly the sentence reviewers ask for ("Welch's test was chosen a priori because equal variances were not assumed").
- **README "Design decisions (and why)"** (lines 25-43) explains the philosophy well, but it lives in the repo, not in the app.

### 1.5 Coverage gaps the advisor will surface

An honest advisor will hit these immediately, so the plan has to decide whether each one is a recommendation or a hand-off:

1. **Experimental unit ≠ measurement unit beyond equal, consecutive wells.** `techReps` assumes every biological unit has the same number of consecutive rows. Unequal subsampling (for example 3-5 cells imaged per animal) and two-level nesting (wells within plates within donors) aren't supported. → Hand off to a mixed model (lme4 / JMP Fit Mixed), or add a "Unit ID" column layout later.
2. **Randomized complete block vs true repeated measures.** "Matched (same donor / plate / day)" maps everything to RM-ANOVA with a Greenhouse-Geisser correction. For a **plate or day block** where treatment order is randomized within the block, the textbook analysis is the additive two-way ANOVA (RCBD). Sphericity isn't the concern there, so GG only costs power. For **the same animal measured over time**, sphericity matters and GG is right, but a time course is better treated as a trend or mixed model. *Question for you:* split "matched" into "same subject, repeated" and "same plate/day block"? I recommend yes, with RCBD as the leaf for blocks. The engine already has the additive model in `twoWay.ts`. It needs a variant that suppresses simple effects within blocks.
3. **Incomplete blocks** (not every condition on every plate) → hand off (mixed model).
4. **Non-continuous responses.** Binary or proportion (Fisher / χ² / logistic), small counts (Poisson / NB GLM), time-to-event (KM / log-rank) and agreement between methods (Bland-Altman, Deming / Passing-Bablok) have no analysis path. The power planner already has a two-proportions design, but there is no matching test. Large counts such as CFU or cell counts are fine on the log scale.
5. **Ordinal scores.** Rank tests exist but are only reachable by manual override. A *declared* ordinal response is a legitimate, non-data-driven reason to recommend Mann-Whitney / Kruskal / Wilcoxon / Friedman, and it doesn't violate the "no pre-test switching" principle.
6. **Ordered doses compared to control.** Trend tests (Williams, linear contrast) are not available. → Dunnett with a note, or Dose-Response mode.
7. **Optimisation designs.** RSM (CCD / Box-Behnken), mixture and definitive screening designs aren't supported. `doe.ts` analyses 2-level full and regular fractional factorials. It does not *generate* designs.

One inconsistency is worth a conscious decision. For k ≥ 3 all-pairs the default is Welch-type, but for vs-control the default is **pooled-variance** Dunnett, and it relies on the SD-ratio guardrail to point at `welch_control`. That's defensible, since Dunnett has exact simultaneous coverage while Welch + Holm is conservative. But the trace must say so explicitly, or the app will look inconsistent to an expert user.

---

## 2. Design principles

1. **The deterministic engine decides; text explains.** The tree's output is a pure function of facts. Explanations are authored text attached to tree nodes. An LLM, if one is ever added, receives the finished trace and may only rephrase it.
2. **One source of truth.** The advisor, `recommendTest`, `allowedTests`, the "Why" card, the Methods sentence and the export header all read the same tree. Nothing else encodes routing.
3. **Facts carry provenance.** Each fact is `declared` (the user answered), `detected` (measured from the data, such as k, n, complete rows, ties, zero variance, positivity, censoring), or `default` (the user didn't answer, so the conservative value is used and labelled as an assumption).
4. **Detected facts never switch the test on distributional grounds.** Data can establish *structure* (k, n, completeness) and can *block* an analysis (zero variance, non-positive values on a log scale). Normality, outliers and variance ratio produce guardrails only, as they do now. This keeps the README principle intact.
5. **Out of scope is an outcome, not a failure.** When the tree reaches a design AuraStats can't analyse honestly, it says so. It names the method and the downstream tool (Prism / JMP / Minitab / R function) and offers the clean export. That matches the "bench companion, deeper analysis downstream" positioning.
6. **Teach while deciding.** Each question carries a one-line "why we ask" and an optional "learn more" with a bench example, so the interview doubles as instruction.

---

## 3. The decision tree as data

### 3.1 Files

```
src/core/decision/
  facts.ts       DesignFacts type, fact domains (enumerable), provenance, defaults
  tree.ts        the tree: plain object literals only (no closures), exported as const
  evaluate.ts    evaluate(tree, facts) -> DecisionTrace; counterfactuals(); allowedFor()
  content.ts     authored text per node/leaf: question, why-we-ask, learn-more, assumptions, handoff
  derive.ts      factsFromProject(p, bundle) -> facts (declared from project, detected from data)
  index.ts
scripts/export-decision-tree.ts   writes validation/out/decision_tree.json for the Python harness
```

### 3.2 Fact schema (what the interview asks and what the pipeline derives)

| Fact | Domain | Source | Why it matters |
|---|---|---|---|
| `goal` | compare · calibrate · potency · relative_expression · screen · optimize · sample_size · monitor · agreement · survival | declared (advisor); `default` = from the project's mode | Routes to a mode or a hand-off |
| `response` | continuous · ratio_scale (positive, multiplicative) · ct · ordinal · binary · count_small · count_large · time_to_event | declared | Scale (log), rank tests, out-of-scope responses |
| `nFactors` | 1 · 2 · 3+ | declared, or detected from layout | Compare Groups vs Two-Factor vs DoE |
| `factorLevels` | two_level · multi_level | declared | 3+ factors at 2 levels → DoE screen; otherwise hand-off |
| `unitMatch` | same (each row is one biological unit) · subsampled_equal · subsampled_unequal · nested | declared ("What did you apply the treatment to? What did you measure?") | The pseudoreplication guard: `techReps`, or a hand-off |
| `structure` | independent · repeated_subject · complete_block · incomplete_block | declared | Welch vs paired/RM vs RCBD vs hand-off |
| `k` | 2 · 3+ | detected | |
| `question` | difference · equivalence | declared | TOST |
| `comparisons` | all_pairs · vs_control · ordered_dose_trend | declared | Games-Howell vs Dunnett vs trend note |
| `nPerGroup` | numeric | detected (or planned, in the advisor) | Minimum-attainable-p, Shapiro power, "n too small" outcomes |
| `margin` | numeric or unset | declared | TOST validity |

Fact domains are finite enums so the tree can be enumerated exhaustively. Numeric facts (`n`) enter as derived bands (`n<3`, `3-5`, `6-19`, `≥20`) for routing and are kept raw for messages.

### 3.3 Node types

```ts
type Cond = { fact: FactKey; op: 'eq' | 'in' | 'gte' | 'lt'; value: unknown }; // data, not functions

type Node =
  | { kind: 'ask'; id: string; fact: FactKey; branches: { when: Cond; next: string }[] }
  | { kind: 'modifier'; id: string; effect: ModifierEffect; next: string }   // e.g. set transform=log10, techReps=m
  | { kind: 'leaf'; id: string; mode: AnalysisMode; test?: GroupTestChoice;
      alternatives: GroupTestChoice[];          // replaces allowedTests()
      requires?: Cond[];                        // e.g. margin set for TOST
      checks: CheckId[] }                       // which diagnostics/guardrails are relevant here
  | { kind: 'handoff'; id: string; method: string; tools: string[]; exportFormat: 'long_csv' | 'r_script' };
```

Conditions are serialisable data so that `export-decision-tree.ts` can dump the tree to JSON and Python can walk the same object. Alternatives live on the leaf, which deletes `allowedTests` as an independent list.

### 3.4 Coverage (phase 1 + 2)

**Root: `goal`**

| goal | outcome |
|---|---|
| compare | → Compare branch (below) |
| calibrate | Standard Curve (linear/quadratic) if the readout is linear over the range; Dose-Response 4PL/5PL if sigmoidal (immunoassay). Leaf text covers weighting (1/X, 1/Y²) when the variance grows with signal |
| potency | Dose-Response (EC50 on log scale) |
| relative_expression | qPCR ΔΔCt; modifier: Pfaffl when efficiencies are known and ≠ 100% |
| screen | DoE factorial screen (2^k or 2^(k−p) with center points). Phase 3 adds the design generator |
| optimize | Hand-off: RSM (CCD / Box-Behnken) in JMP / Design-Expert / R `rsm` (phase 3 candidate) |
| sample_size | Sample Size planner with the matching `PowerDesign` |
| monitor | SPC & Cpk |
| agreement | Hand-off: Bland-Altman, Deming / Passing-Bablok (R `mcr`) |
| survival | Hand-off: Kaplan-Meier / log-rank (Prism, R `survival`) |

**Compare branch**

1. `response`: binary → hand-off (Fisher exact / χ², logistic); count_small → hand-off (Poisson / NB GLM); time_to_event → hand-off; ratio_scale → modifier `transform=log10` (report ratios of geometric means); ct → stays linear (Ct is already log2, CV meaningless); ordinal → rank sub-branch; continuous / count_large → continue (count_large gets a log suggestion).
2. `unitMatch`: subsampled_equal → modifier `techReps=m` with a teaching note on pseudoreplication; subsampled_unequal / nested → hand-off (mixed model, `lme4::lmer(y ~ trt + (1|unit))`) with a long-format export.
3. `nFactors`: 2 → Two-Factor mode (only if `structure = independent`; otherwise hand-off to a mixed model); 3+ two_level → DoE; 3+ multi_level → hand-off.
4. `structure`: independent / repeated_subject / complete_block / incomplete_block → hand-off.
5. `k`, `question`, `comparisons` → leaf.

**Compare leaves (one factor)**

| structure | k | question / comparisons | response | leaf (alternatives) |
|---|---|---|---|---|
| independent | 2 | difference | continuous | **Welch t** (Student t, Mann-Whitney, TOST) |
| independent | 2 | equivalence | continuous | **TOST** (requires margin) |
| independent | 2 | difference | ordinal | **Mann-Whitney** (exact when small and untied) |
| independent | 3+ | all_pairs | continuous | **Welch ANOVA + Games-Howell** (ANOVA + Tukey, Kruskal) |
| independent | 3+ | vs_control | continuous | **ANOVA + Dunnett** (Welch t vs control + Holm) |
| independent | 3+ | ordered_dose_trend | continuous | **ANOVA + Dunnett** + note: a trend test is more powerful (hand-off), or use Dose-Response |
| independent | 3+ | any | ordinal | **Kruskal-Wallis + Dunn** (vs control when declared) |
| repeated_subject | 2 | difference | continuous | **Paired t** (Wilcoxon, TOST paired) |
| repeated_subject | 3+ | any | continuous | **RM-ANOVA, GG** + Holm paired (Friedman); time-course note |
| repeated_subject | 2 / 3+ | any | ordinal | **Wilcoxon / Friedman** |
| complete_block | 2 | difference | continuous | **Paired t** (identical to RCBD with 2 treatments) |
| complete_block | 3+ | any | continuous | **RCBD additive ANOVA** (new leaf, if you agree with 1.5 #2); until it exists, RM-ANOVA with a note |

**n-dependent outcome modifiers** (detected, never switching the test):
- Rank leaf with min attainable p > α. For example, Mann-Whitney 3 vs 3 cannot go below p = 0.10, and Wilcoxon with n = 5 pairs cannot go below 0.0625. The trace states this before the user collects data, which is where the advisor adds the most value.
- n < 3 per group: Shapiro not assessable; the trace says the normality check is absent, not passed.
- n ≥ 6 per group with `unitMatch` undeclared: the existing "biological or technical?" prompt becomes an advisor question.

### 3.5 Evaluation output: the decision trace

```ts
interface DecisionTrace {
  treeVersion: string;                 // bump on any routing change; stored with the project and exports
  steps: { nodeId: string; fact: FactKey; value: unknown; provenance: 'declared' | 'detected' | 'default';
           consequence: string }[];   // e.g. "Matched rows -> within-row differences"
  outcome: { kind: 'leaf'; mode; test; alternatives } | { kind: 'handoff'; method; tools };
  modifiers: { id: string; text: string }[];       // log scale, techReps averaging
  checks: { id: CheckId; status: 'pass' | 'warn' | 'info' | 'not_assessable'; text: string }[]; // mapped from guardrails
  counterfactuals: { fact: FactKey; ifValue: unknown; outcome: string }[];  // computed, see below
  overriddenBy?: GroupTestChoice;      // manual test choice, recorded and explained
}
```

**Counterfactuals are computed, not written.** For each fact on the path, `evaluate` is re-run with every other value in that fact's domain. Wherever the outcome differs, it records a line such as "If rows were matched (same donor), you would get a paired t-test." Detected facts get an "if you had" phrasing ("With 6 per group the rank test could reach p < 0.05"). This is how "what would change the answer" stays truthful without any hand-maintained text.

---

## 4. UX

### 4.1 Entry points
- **Home / new project:** a "Not sure which analysis? Plan it" button next to the mode strip (`App.tsx:294`). The mode pills remain for experienced users.
- **Results, every mode:** a "Why this analysis?" card at the top of the results. It replaces the one-line helper at `ResultsPanel.tsx:299-301`, and `DesignResults.tsx` gets the same card for Two-Factor / qPCR / DoE.
- **Scan import:** the OCR `suggestedMode` becomes a *detected* hint shown in the advisor ("The table looks like a dose series; is that right?") instead of a silent switch.

### 4.2 Advisor interview (phase 2)
One question per screen with large tap targets, a progress bar, and a "Why we ask" line under each question. "Learn more" expands to a short explanation with a bench analogy. For example, for the experimental unit: "If you treat one flask and image 50 cells, you've asked the flask one question 50 times, not asked 50 flasks."

Every question offers "I'm not sure". That applies the conservative default, labels it as an assumption in the trace, and lets the user continue. Questions are skipped when the answer can't change the outcome. This comes for free: only `ask` nodes on the live path are shown.

Order: goal → response → what you treated / what you measured → how many factors → matching/blocking → how many groups and which comparisons → difference or equivalence → planned n (optional, triggers the min-p and power hints, with a link to Sample Size pre-filled).

### 4.3 Recommendation screen
- Headline: the mode and test in plain words, plus one sentence on why.
- **Data layout preview.** The exact column template for that mode, for example "Group | Bio rep | Target Ct | Ref Ct". Many novice errors are layout errors, not test errors.
- The reasoning path as a vertical stepper (question → your answer → consequence). Each step is tappable to change the answer, and the recommendation updates live.
- "What this test assumes and how we check it."
- "What would change this recommendation" (counterfactuals).
- For a hand-off: the named method, where to run it, and which export to use.
- Primary button: **Create project with this setup**. This calls `createBlankProject` (`src/storage/projectStore.ts:183`) with mode, `groupOptions` and `designFacts` pre-filled.

### 4.4 "Why this analysis?" card (phase 1)
Collapsed: "Welch's t-test, because: 2 groups · independent · comparing means · linear scale". Expanded, it has four short sections that replace today's flat guardrail list:
1. **Path:** the steps, with provenance badges (you said / from your data / assumed).
2. **Checks:** guardrails regrouped under *design checks* (pseudoreplication, incomplete rows, min-p), *assumption diagnostics* (normality, variance, outliers) and *data quality* (censored, excluded, CV).
3. **What would change it:** the counterfactuals.
4. **If you overrode the test:** "You chose Student's t; the recommendation for this design is Welch's t because…". Data-driven conflicts are flagged too, such as SD ratio > 2 with a pooled test.

**Declared-vs-detected mismatch checks** (new guardrails, phase 2): declared 3 wells per sample but row count isn't a multiple of 3; declared complete blocks but rows are incomplete; declared ratio scale but values ≤ 0; declared 2 groups but 3 columns have data.

### 4.5 Exports
- `report.ts` Methods gains a justification sentence from the leaf, such as "Welch's t-test was chosen a priori because equal variances were not assumed; the choice did not depend on normality testing."
- `codegen.ts` prints the decision path as a comment block at the top of the exported Python/R script, with `treeVersion`, so the script records why as well as what.

---

## 5. Integration points (by file)

| File | Change |
|---|---|
| `src/core/decision/*` (new) | Facts, tree, evaluator, counterfactuals, content, `factsFromProject` |
| `src/core/types.ts` | `DesignFacts`, `DecisionTrace`; `ExperimentProject.designFacts?` and `advisorTreeVersion?`; `GroupAnalysisReport.decision`; `AnalysisBundle.decision` |
| `src/core/hypothesis.ts:806-826` | `allowedTests` → `allowedFor(tree, facts)`; `recommendTest` → `evaluate(...)`; keep both signatures as wrappers so callers and tests don't break |
| `src/core/hypothesis.ts:1145-1155` | Attach the trace; record `overriddenBy` when `selectedTest ≠ auto` |
| `src/core/pipeline.ts:111` | After the mode switch, build `out.decision = evaluate(tree, factsFromProject(p, out))` for every mode. Two-way/DoE/qPCR traces read the existing flags (`additiveOnly`, `method`, efficiencies); no change to the maths |
| `src/core/twoWay.ts` | Phase 2 (if agreed): RCBD variant (`blockFactor` flag) that skips simple effects within blocks |
| `src/core/report.ts`, `src/core/codegen.ts` | Justification sentence and path comment |
| `src/components/WhyCard.tsx` (new) | Used by `ResultsPanel.tsx` (replaces lines 299-301 and restructures 481) and `DesignResults.tsx` (lines ~147-153, 243-249, 331-340) |
| `src/components/AdvisorFlow.tsx` (new) | Interview + recommendation; opened from `App.tsx` |
| `src/App.tsx:214` | `handleCreateProject(mode, preset?)` accepts the advisor preset |
| `src/storage/projectStore.ts` | Persist `designFacts`; migration: existing projects derive facts from `groupOptions` with provenance `default` |
| `src/ocr/tableCluster.ts:235-253` | Return the mode hint and its reason as a detected fact |

The design card in Compare Groups stays, because it is the advanced view of the same facts. Editing it updates `designFacts` and the trace live.

---

## 6. Validation

The tree is decision logic for statistics, so it deserves the same rigour as the numerics. The harness already has the right shape (cases → engine JSON → reference → compare → summary).

1. **Phase 0 regression lock (vitest).** Snapshot `recommendTest` and `allowedTests` for every `(design, comparison, k ∈ {2,3,6})` combination before refactoring. After the refactor, the tree must reproduce them exactly, except for deliberate, listed changes (such as RCBD).
2. **Structural properties (vitest, exhaustive).** Enumerate the Cartesian product of all fact domains (a few thousand combinations):
   - Every combination reaches exactly one `leaf` or `handoff` (complete and deterministic).
   - Every node is reachable, and no leaf is dead.
   - Every leaf's `test` and `alternatives` are valid `GroupTestChoice`s implemented in `runTest`.
   - Every `ask` node has content (question, why-we-ask) in `content.ts`.
   - Counterfactual lines are non-empty wherever the outcome actually differs.
3. **Golden scenario table** (`validation/advisor_cases.py`, around 40 cases). Wet-lab vignettes written in words, with the expected outcome, **signed off by you** as the domain reference. They include the traps that motivate the feature: triplicate wells × n = 3 animals (pseudoreplication); donors measured under 4 conditions (repeated); 3 plates × 4 treatments (RCBD); ΔCt in triplicate wells; fold-change data (log scale); 2 × 2 with one value per cell (additive model); 5 vs control with unequal SDs; Mann-Whitney 3 vs 3 (min p = 0.10); a binary outcome (hand-off); unequal cells per animal (hand-off); equivalence without a margin (blocked). Python walks `decision_tree.json` independently, which gives two implementations of the evaluator, as the numerics already have.
4. **Pipeline consistency (harness).** For golden cases with data attached, `runAnalysis` must produce `effectiveTest == leaf.test` and the same trace path. compare.py gains a "Decision routing" family in `summary.md`, next to the 547/547 Python and 463/464 R parity results.
5. **Content review.** A generated markdown listing every leaf with its explanation, assumptions and hand-off text, for you to read once per tree version. It is cheap, and it catches wording that a test can't.
6. **Usability check (light).** Give 4-5 students or junior scientists 3 vignettes each and record whether they reach the right analysis with the advisor vs with the mode pills alone. That is enough to tell whether the questions are understandable, which is the real risk.

---

## 7. Phases

| Phase | Scope | Done when | Size |
|---|---|---|---|
| **0** | Lock current routing with snapshot tests | Tests green on the current code | ½ day |
| **1** | `src/core/decision/` for Compare Groups; `recommendTest`/`allowedTests` refactored onto it; trace in `GroupAnalysisReport`; WhyCard in Compare Groups; Methods justification sentence; structural tests | Snapshot unchanged, structural tests pass, card shows path, checks and counterfactuals | 3-4 days |
| **2** | Advisor interview + recommendation + pre-filled project; root routing for all modes and hand-offs; traces for Two-Factor / qPCR / DoE / curves; mismatch guardrails; golden table + harness family; RCBD leaf if agreed; ordinal leaves | Golden table passes in TS and Python; you've signed off the table and the content review | 1.5-2 weeks |
| **3** | DoE design selection and run sheets: goal screen with k factors → full 2^k (k ≤ 4) or resolution IV/V 2^(k−p) with 3-5 center points, randomised run order, blocks by day; export a run sheet that re-imports into Factorial Screen. Optimisation stays a hand-off unless you want CCD/BBD generation | Generated designs match published generators (Montgomery tables / R `FrF2`) in the harness | 1 week |
| **4** (optional) | "Explain in plainer words" via the Worker: send the trace JSON only (no data values), with a system prompt that forbids changing the recommendation; show it labelled as AI text under the authored text. Requires the Worker deployment you still own | Output never contradicts the trace in a red-team set | 2 days after deploy |

Phase 1 alone answers "the app doesn't explain its decision tree", and it is low risk because the regression lock guarantees the results don't move.

---

## 8. Decisions for you before phase 2

1. **Split "matched"** into repeated-subject vs complete-block, and add an RCBD leaf (additive ANOVA, no simple effects within blocks)? I recommend yes.
2. **Ordinal response → rank test by default.** I recommend yes, since it's a declared fact, not a pre-test.
3. **Vs-control default:** keep pooled Dunnett (exact simultaneous coverage) with the SD-ratio guardrail, or switch to Welch-vs-control + Holm for consistency with the all-pairs default? I lean towards keeping Dunnett and making the trace explain the trade-off.
4. **Scope of hand-offs:** which out-of-scope designs are worth adding later instead of handing off? My candidates: Fisher's exact for 2 × 2 binary (tiny, and very common at the bench), and a Unit-ID layout for unequal subsampling (it averages per unit and makes the pseudoreplication guard general).
5. **DoE generation in phase 3:** screening only, or CCD/Box-Behnken as well?

---

## 9. Prompt to give Claude Code on the Mac

> Read `docs/method-advisor-plan.md`. Before anything else, re-verify the file/line references in section 1 against the current HEAD and note any drift. Then do **phase 0 only**: add vitest snapshot tests that lock `recommendTest` and `allowedTests` in `src/core/hypothesis.ts` for every design × comparison × k ∈ {2,3,6}. Don't change behaviour. Run `npm test`, show me the results, and stop. After I review, continue with phase 1 as written in section 7. Keep `recommendTest` and `allowedTests` as wrappers over the new tree, and make the phase 0 snapshots pass unchanged.
