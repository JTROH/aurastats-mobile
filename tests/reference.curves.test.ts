import { describe, expect, it } from 'vitest';
import ref from './reference/reference.json';
import { fit4PL, fitLinear } from '../src/core/regression';

const R = ref as Record<string, { inputs: any; expected: any }>;
const close = (a: number, b: number, rel = 1e-6, abs = 1e-9) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(Math.max(abs, rel * Math.abs(b)));

describe('4PL / 5PL vs scipy.optimize.curve_fit', () => {
  for (const key of ['curve_4pl_none', 'curve_4pl_1y2', 'curve_5pl_none']) {
    it(key, () => {
      const { x, y, model, weighting, y0, m } = R[key].inputs;
      const e = R[key].expected;
      const fit = fit4PL(x, y, { model, weighting });
      expect(fit.success).toBe(true);
      const params = [fit.bottom, fit.top, fit.log10Ec50, fit.hillSlope, ...(model === '5PL' ? [fit.asymmetry!] : [])];
      // 5PL is a flatter likelihood surface: optimiser agreement ~1e-4
      const tol = model === '5PL' ? 2e-3 : 1e-5;
      params.forEach((p, i) => close(p, e.params[i], tol, 1e-6));
      const ciHalfEc = (fit.ci95.log10Ec50[1] - fit.ci95.log10Ec50[0]) / 2;
      expect(ciHalfEc).toBeGreaterThan(0);
      const bc = fit.backCalc!(y0, m);
      close(bc.x!, e.backcalc[0], model === '5PL' ? 2e-3 : 1e-5);
      close(bc.ciLower!, e.backcalc[1], model === '5PL' ? 5e-3 : 1e-4);
      close(bc.ciUpper!, e.backcalc[2], model === '5PL' ? 5e-3 : 1e-4);
    });
  }
  it('flags extrapolation below the lowest standard', () => {
    const { x, y } = R.curve_4pl_none.inputs;
    const fit = fit4PL(x, y);
    const bc = fit.backCalc!(fit.top - 0.01);
    expect(['extrapolated', 'near-asymptote']).toContain(bc.status);
    expect(bc.status).toBe('extrapolated');
  });
  it('warns when the top plateau is not defined by the data', () => {
    const fit = fit4PL([0.01, 0.03, 0.1, 0.3, 1, 3], [2, 3.5, 8, 20, 41, 60]);
    expect(fit.warnings!.some((w) => /Top plateau/.test(w))).toBe(true);
  });
});

describe('linear / quadratic standard curves vs statsmodels WLS', () => {
  for (const key of ['std_lin', 'std_quad', 'std_lin_1x2']) {
    it(key, () => {
      const { x, y, model, weighting, y0 } = R[key].inputs;
      const e = R[key].expected;
      const fit = fitLinear(x, y, { model, weighting });
      expect(fit.success).toBe(true);
      close(fit.intercept, e.beta[0], 1e-8);
      close(fit.slope, e.beta[1], 1e-8);
      if (model === 'quadratic') close(fit.quadCoef!, e.beta[2], 1e-7);
      close(fit.slopeSE, e.se[1], 1e-7);
      const bc = fit.backCalc!(y0, 1);
      close(bc.x!, e.x0, 1e-8);
      close(bc.ciLower!, e.ci[0], 1e-5);
      close(bc.ciUpper!, e.ci[1], 1e-5);
    });
  }
  it('detects curvature in a BCA-style curve fitted with a straight line', () => {
    const { x, y } = R.std_lin.inputs;
    const fit = fitLinear(x, y);
    expect(fit.warnings!.some((w) => /curvature/i.test(w))).toBe(true);
  });
  it('flags extrapolated unknowns', () => {
    const { x, y } = R.std_lin.inputs;
    const bc = fitLinear(x, y).backCalc!(3.0);
    expect(bc.status).toBe('extrapolated');
  });
});
