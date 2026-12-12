# Step log: plan

Status: Phase 1 is done (PR #1). Phase 2 is done (PR #2). Phase 3 is done (PR #3). Phase 4 is done (PR #6). Phase 5 is built (Methods text for Standard Curve, Factorial, SPC and Sample Size; snapshot tests in `tests/methodsText.test.ts`). All five phases are built.

Plan lock, as built (`src/core/planLock.ts`, `src/components/PlanLockCard.tsx`): the plan holds the settings of the current mode, the test, the decimal format, and three optional written parts (primary comparison, planned n, exclusion rule). The planned n can come from a sample-size project. The plan cannot be changed or unlocked; to start again, duplicate or delete the project. Typing data after the lock is not a deviation (data entry is expected). A deviation is a changed setting, an exclusion or restore after the lock, a data import, a removed column with data, or an n that is not the planned n. The sample-size planner cannot be locked.

First look, as built: a valid result is on screen with no change to the project for 2 seconds on phones (Results tab open) or 5 seconds on wide screens (results column in view). The timer does not run while focus is in the data grid, while a modal is open, or while the app is in the background, and any edit restarts it. So typing data with the results column open is not a look. The sample-size planner never counts as a look.

## Goal

AuraStats records every step that changes an analysis. With that record, it does three jobs:

1. **Plan:** you lock your analysis plan before you see the results.
2. **Do:** the app logs each change: data, exclusions, settings, and test.
3. **Report:** the app writes the Methods text and an "analysis receipt". The Methods text includes the changes from the plan. Anyone can re-run the receipt and check the numbers.

Why: the market research showed that no tool does all three for people who do not write code. JASP has an AI assistant, but it does not keep a record you can check. Posit's `/report` command is for people who code. RegCheck only compares a finished paper with its preregistration.

## What AuraStats has now

- `updateActiveProject(patch)` in `src/App.tsx` is the single path for most project changes. Import, scan, create, and delete use their own handlers in `App.tsx`. → **Hook point.**
- `DataCell` already has `excludedReason` and `excludedAt`. → Exclusions are partly logged now.
- `src/core/report.ts` writes Methods and Results text for `group`, `twoway`, `ddct`, and `curve`. It has no Methods text for `linear`, `doe`, `spc`, or `power`.
- `src/core/codegen.ts` writes Python and R scripts. `tests/reference/codegen_parity.ts` checks that those scripts give the app's numbers.
- `runAnalysis()` in `src/core/pipeline.ts` is a pure function. The same input always gives the same result. → The receipt can be re-run and checked on the device.
- The power planner (`PowerConfig`, `justificationText`) already makes a planned n.

## Design

### Log events (new file: `src/core/stepLog.ts`)

```ts
type LogEvent = {
  id: string;
  at: number;              // epoch ms (device clock)
  afterFirstLook: boolean; // true if results were already shown
  kind:
    | 'created'            // source: blank | preset | file (name + SHA-256) | scan
    | 'cells_edited'       // edits grouped together: count, list of {col,row,from,to}
    | 'excluded' | 'restored'   // cell, value, reason
    | 'setting_changed'    // path (e.g. groupOptions.transform), from, to
    | 'test_changed' | 'mode_changed'
    | 'first_look'         // first time a valid result is on screen
    | 'plan_locked'
    | 'exported';          // what was exported + hash of the data
  detail: Record<string, unknown>;
};
```

- Add `log?: LogEvent[]` and `plan?: LockedPlan` to `ExperimentProject`.
- New pure function: `diffToEvents(prev, next, ctx)`. It takes the before and after versions of a project and returns the list of events. Put this one function inside `updateActiveProject`. The import, scan, and create handlers add a `created` event.
- **Group the typing.** Edits to the same cell within 5 seconds become one event. Before the first look, all data entry becomes one `cells_edited` summary.
- **The most important flag is `afterFirstLook`.** If someone edits data or changes the test after they see a p-value, the log shows it. This is the p-hacking signal. (p-hacking means trying many analyses until one gives a significant result.)
- **The log is append-only.** You cannot edit or delete one event. You can still delete the whole project.
- **Old projects:** the first event is "Log started; earlier history unknown". The app never invents history.
- **Size cap:** 2,000 events per project. Above the cap, the oldest cell edits become one summary. Exclusions, settings, and the plan are never summarized.

### Plan lock (from idea #2)

- `LockedPlan` holds a copy of these items: mode, `testChoice`, the options for that mode, alpha, the primary comparison, the planned n (you can link it to a sample-size project), and an exclusion rule that you write. It also holds a timestamp and a SHA-256 hash.
- To lock the plan, you press **Lock plan**. You can lock it only before the first look. If you lock it later, the plan gets the label "locked after results were seen".
- **Deviation report:** a pure function `planDeviations(plan, project, bundle)`. It lists:
  - each setting that is different from the plan
  - each exclusion made after the lock
  - the n you got compared with the n you planned
- **Be honest about limits:** the device clock and storage are not tamper-proof. The app says so in the receipt. A stronger option (an OSF export or a timestamp service) is for later.

### Outputs

1. **Methods text:** `report.ts` gets three more sentences:
   - the plan ("The analysis plan was locked on …")
   - the deviations, with reasons
   - "Steps after the first look at results: …"
   Also add Methods text for `linear`, `doe`, `spc`, and `power`.
2. **Analysis receipt:** one `.aurastats-receipt.json` file and one `.md` summary. The JSON holds:
   - the app version and engine version
   - a SHA-256 hash of the tidy data
   - the settings, the plan, the log, the key results, and the Python/R script
   The `.md` summary is for people to read.
3. **Verify receipt:** you open a receipt, and the app re-runs `runAnalysis()`. It then compares each number with the receipt, within a tolerance, and shows "Match" or "Different" for each number.
4. **Step log screen:** a timeline for each project. A line marks the first look. Exclusions and changes made after the first look are shown in a highlight color.

## Build phases

| Phase | Work | Done when |
|---|---|---|
| 1 | `stepLog.ts` types + `diffToEvents` + hook in `App.tsx`; migration for old projects | Vitest: each kind of change gives the correct event; grouping of edits works; old projects load |
| 2 | Step log screen + `first_look` event | Timeline shows on web and iOS; you can see the line for the first look |
| 3 | Receipt export + Verify | Round trip test: export → verify gives "Match" for all 26 codegen parity cases |
| 4 | Plan lock + `planDeviations` + Methods sentences | Tests for: no deviation, a changed setting, a late exclusion, an n shortfall |
| 5 | Methods text for `linear`, `doe`, `spc`, `power` | Each mode gives Methods text; snapshot tests |

Phases 1 → 2 → 3 must be built in that order. You can build phase 5 at any time.

## Decisions needed

1. **Record each cell edit before the first look?** Recommendation: no. Before the first look, record one summary. After the first look, record each edit.
2. **How strong is the plan lock?** Recommendation: local only for now. Add an OSF export later.
3. **Can users hide log events?** Recommendation: no. The log is append-only, and you can delete only the whole project.

## Risks

- Plagiarism checkers flag Methods text that comes from a template, as happened with fMRIPrep. → Keep the text short and specific to the data, and tell users to edit it.
- The log can make storage bigger. → Grouping of edits and the 2,000-event cap.
- People may think the log is proof. → The receipt says that it is a record from the device and not a tamper-proof proof.
