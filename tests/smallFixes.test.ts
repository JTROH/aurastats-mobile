import { afterEach, describe, expect, it, vi } from 'vitest';
import { fit4PL, eval4PL } from '../src/core/regression';
import { buildChartSvgString } from '../src/components/Charts';
import { loadTheme, saveTheme } from '../src/storage/projectStore';

describe('theme choice is saved', () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubStorage() {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  }

  it('is dark when nothing is saved', () => {
    stubStorage();
    expect(loadTheme()).toBe('dark');
  });

  it('comes back as light after it is saved as light', () => {
    stubStorage();
    saveTheme('light');
    expect(loadTheme()).toBe('light');
    saveTheme('dark');
    expect(loadTheme()).toBe('dark');
  });

  it('falls back to dark when storage cannot be read', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(() => saveTheme('light')).not.toThrow();
    expect(loadTheme()).toBe('dark');
  });
});

describe('dose-response chart caption names the fitted model', () => {
  const xs = [0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30];
  function chartFor(model: '4PL' | '5PL'): string {
    const ys = xs.map((x) => eval4PL(x, 5, 95, 0, 1.2, model === '5PL' ? 1.8 : 1));
    const curve = fit4PL(xs, ys, { model });
    expect(curve.success).toBe(true);
    return buildChartSvgString({
      mode: 'curve',
      xy: { xs, ys, byX: xs.map((x, i) => ({ x, ys: [ys[i]] })) },
      groupReport: null,
      curveResult: curve,
      linearResult: null,
      errorBarType: 'sd',
      publicationWhite: true,
    });
  }

  it('says 4PL for a 4PL fit', () => {
    const svg = chartFor('4PL');
    expect(svg).toContain('4PL Fit');
    expect(svg).not.toContain('5PL Fit');
  });

  it('says 5PL for a 5PL fit', () => {
    const svg = chartFor('5PL');
    expect(svg).toContain('5PL Fit');
    expect(svg).not.toContain('4PL Fit');
  });
});
