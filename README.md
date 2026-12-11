# AuraStats Bench (iOS + Android + Web)

Mobile-first, local-first statistical analysis companion for lab scientists, engineers and students in academia and industry.
Built with **Capacitor + Vite + React + TypeScript**.

## Highlights
- **100% Offline Statistical Engine (`src/core/`)** validated against SciPy 1.17.0:
  - Small-sample **Shapiro-Wilk** (`n >= 3`), Brown-Forsythe / Levene's variance test, iterative **Grubbs' outlier detection**, and per-group **CV%**.
  - Student's t, Welch's t, Paired t, Mann-Whitney U, Wilcoxon signed-rank, One-Way ANOVA + **exact Tukey-Kramer HSD**, and Kruskal-Wallis + **Dunn's Holm-Bonferroni** post-hoc.
  - **Levenberg-Marquardt 4PL** dose-response / ELISA curve fitting with exact Jacobian **95% CIs** + unknown sample interpolation.
  - **Linear Standard Curve** (OLS, Pearson *r*, Spearman ρ, unknown X interpolation).
  - **SPC & Process Capability:** Automatic **I-MR** and **X-bar / R** control charts (exact AIAG constants), Western Electric / Nelson out-of-control rule alarms, and **Cp / Cpk / Pp / Ppk / PPM** capability indices.
  - **Power & Sample Size Planner:** Exact noncentral *t* / noncentral *F* / two-proportion / correlation power curves, attrition buffer, and copy-ready protocol justification text.
- **Hybrid Image-to-CSV Scanner (`src/ocr/`)**:
  - **On-Device Offline OCR (Default):** Canvas contrast enhancement + geometric row/column clustering + missed-decimal anomaly guardrails.
  - **Opt-In Cloud Vision-LLM (Gemini Flash):** Structured JSON extraction for handwritten lab notebooks and crossed-out entries, backed by a stateless Cloudflare Worker proxy (`worker/gemini-ocr-proxy.ts`).
- **Manual & File Workflows:** Touch-friendly numeric grid, serial dilution auto-fill, non-destructive outlier exclusion, `.csv`/`.tsv`/`.xlsx` import, clipboard paste, publication white-background SVG/3×PNG export, and reproducible Python (`scipy`) / R (`stats`/`drc`) scripts.

## Commands
```bash
npm install
npm test          # Run Vitest suite validated against SciPy 1.17.0
npm run dev       # Start local web preview
npm run build     # Type-check + production bundle
```

## Native iOS & Android Setup (Capacitor)
```bash
npm run build
npx cap add ios
npx cap add android
npx cap sync
npx cap open ios      # Opens Xcode
npx cap open android  # Opens Android Studio
```

## Deploying the Stateless Gemini Flash Proxy (Optional for Handwriting Mode)
```bash
cd worker
wrangler secret put GEMINI_API_KEY
wrangler deploy gemini-ocr-proxy.ts
```
Then paste your Worker URL into **Settings → Stateless Proxy URL** inside the app.
