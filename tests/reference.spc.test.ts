import { describe, expect, it } from 'vitest';
import ref from './reference/reference.json';
import { analyzeSpc } from '../src/core/spc';

const R = ref as Record<string, { inputs: any; expected: any }>;
const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(b)));

describe('SPC X̄-S with unequal subgroup sizes (textbook formulas)', () => {
  it('pooled sigma / c4, per-point limits, Cpk with Bissell CI', () => {
    const { subs, lsl, usl } = R.spc_xbars.inputs;
    const e = R.spc_xbars.expected;
    const r = analyzeSpc(subs, undefined, { lsl, usl });
    expect(r.chartType).toBe('Xbar-S');
    close(r.capability.sigmaWithin, e.sigma);
    close(r.centerLine, e.cl);
    r.points.forEach((p, i) => {
      close(p.lcl!, e.limits[i][0]);
      close(p.ucl!, e.limits[i][1]);
    });
    close(r.capability.cpk!, e.cpk);
    close(r.capability.cpkCI95![0], e.cpk_ci[0]);
    close(r.capability.cpkCI95![1], e.cpk_ci[1]);
  });
  it('warns that fewer than 20 subgroups give provisional limits', () => {
    const r = analyzeSpc(R.spc_xbars.inputs.subs);
    expect(r.guardrails.some((g) => /Phase I/.test(g.title))).toBe(true);
  });
});
