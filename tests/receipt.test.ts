import { describe, expect, it } from 'vitest';
import {
  buildReceipt,
  ENGINE_VERSION,
  parseReceipt,
  receiptMarkdown,
  RECEIPT_FORMAT,
  sameValue,
  verifyReceipt,
  type Receipt,
} from '../src/core/receipt';
import { makeEvent } from '../src/core/stepLog';
import { parityCases } from './reference/parityCases';

/** Export → JSON text → import, as a reader with the file would do it */
async function roundTrip(r: Receipt): Promise<Receipt> {
  const parsed = parseReceipt(JSON.stringify(r));
  expect(parsed.error).toBeUndefined();
  return parsed.receipt!;
}

describe('receipt round trip: export → verify matches for every reference case', () => {
  const cases = parityCases();

  it('has the 26 reference cases', () => {
    expect(cases).toHaveLength(26);
  });

  it.each(cases.map((c) => [c.name, c.p] as const))('%s', async (_name, p) => {
    const receipt = await buildReceipt(p, new Date('2026-12-11T12:00:00Z'));
    expect(Object.keys(receipt.results).length).toBeGreaterThan(0);
    const report = await verifyReceipt(await roundTrip(receipt));
    expect(report.mismatches).toBe(0);
    expect(report.dataMatch).toBe(true);
    expect(report.sameEngine).toBe(true);
    expect(report.ok).toBe(true);
  });
});

describe('receipt: what it holds', () => {
  const base = parityCases().find((c) => c.name === 'preset_qpcr_anova')!.p;

  it('holds format, versions, data hash, log, Methods text, scripts and limits', async () => {
    const r = await buildReceipt(base, new Date('2026-12-11T12:00:00Z'));
    expect(r.format).toBe(RECEIPT_FORMAT);
    expect(r.createdAt).toBe('2026-12-11T12:00:00.000Z');
    expect(r.app.engine).toBe(ENGINE_VERSION);
    expect(r.dataSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.project.log?.[0].kind).toBe('created');
    expect(r.methods?.methods).toContain('Groups were compared');
    expect(r.scripts.python).toContain('import');
    expect(r.scripts.r.length).toBeGreaterThan(0);
    expect(r.limits).toContain('not tamper-proof');
  });

  it('leaves out the scanned source image', async () => {
    const r = await buildReceipt({ ...base, sourceImageDataUrl: 'data:image/png;base64,AAAA' });
    expect('sourceImageDataUrl' in r.project).toBe(false);
  });

  it('does not change the project it was built from', async () => {
    const before = JSON.stringify(base);
    await buildReceipt(base);
    expect(JSON.stringify(base)).toBe(before);
  });

  it('stores non-finite numbers as null so they survive JSON', async () => {
    const p = { ...base, columns: base.columns.map((c) => ({ ...c, cells: c.cells.map((x) => ({ ...x, value: x.value ? '1' : '' })) })) };
    const r = await buildReceipt(p);
    expect(Object.values(r.results).every((v) => v === null || typeof v === 'string' || Number.isFinite(v))).toBe(true);
    const report = await verifyReceipt(await roundTrip(r));
    expect(report.mismatches).toBe(0);
  });

  it('the Markdown summary has the key numbers, the step log and the limits', async () => {
    const r = await buildReceipt({ ...base, log: [...(base.log ?? []), makeEvent('first_look', { mode: 'group', test: "Welch's ANOVA", p: 0.001 }, 1)] });
    const md = receiptMarkdown(r);
    expect(md).toContain(`# Analysis receipt: ${base.title}`);
    expect(md).toContain('| p |');
    expect(md).toContain('**First look at results**');
    expect(md).toContain('## Limits');
  });
});

describe('receipt: verify catches changes', () => {
  const base = parityCases().find((c) => c.name === 'preset_qpcr_anova')!.p;

  it('a changed data value fails the data hash and the numbers', async () => {
    const r = await roundTrip(await buildReceipt(base));
    r.project.columns[1].cells[0].value = '9.99';
    const report = await verifyReceipt(r);
    expect(report.dataMatch).toBe(false);
    expect(report.mismatches).toBeGreaterThan(0);
    expect(report.ok).toBe(false);
  });

  it('a changed result fails that row only', async () => {
    const r = await roundTrip(await buildReceipt(base));
    r.results.p = 0.04;
    const report = await verifyReceipt(r);
    expect(report.dataMatch).toBe(true);
    expect(report.rows.filter((x) => !x.match).map((x) => x.key)).toEqual(['p']);
    expect(report.ok).toBe(false);
  });

  it('a removed exclusion changes the result', async () => {
    const p = JSON.parse(JSON.stringify(base));
    p.columns[2].cells[0] = { ...p.columns[2].cells[0], excluded: true, excludedReason: 'Pipetting error' };
    const r = await roundTrip(await buildReceipt(p));
    r.project.columns[2].cells[0].excluded = false;
    const report = await verifyReceipt(r);
    expect(report.ok).toBe(false);
  });

  it('a receipt from another engine version says so', async () => {
    const r = await roundTrip(await buildReceipt(base));
    r.app.engine = '0.9.0';
    const report = await verifyReceipt(r);
    expect(report.sameEngine).toBe(false);
    expect(report.receiptEngine).toBe('0.9.0');
  });

  it('rejects files that are not receipts', () => {
    expect(parseReceipt('not json').error).toContain('not valid JSON');
    expect(parseReceipt('{"format":"other"}').error).toContain('not an AuraStats receipt');
    expect(parseReceipt(JSON.stringify({ format: RECEIPT_FORMAT })).error).toContain('missing');
  });

  it('sameValue: equal within tolerance, null only equals null, strings exact', () => {
    expect(sameValue(0.1 + 0.2, 0.3)).toBe(true);
    expect(sameValue(1, 1.0001)).toBe(false);
    expect(sameValue(null, null)).toBe(true);
    expect(sameValue(null, 0)).toBe(false);
    expect(sameValue('a', 'a')).toBe(true);
    expect(sameValue(1, undefined)).toBe(false);
  });

  it('sameValue: tiny p-values are compared relatively, not swallowed by an absolute floor', () => {
    expect(sameValue(2.1e-13, 9.0e-13)).toBe(false);
    expect(sameValue(1e-20, 1e-20 * (1 + 1e-12))).toBe(true);
    expect(sameValue(0, 0)).toBe(true);
  });

  it('a changed tiny p-value is caught', async () => {
    const r = await roundTrip(await buildReceipt(base));
    const p = r.results.p as number;
    expect(p).toBeLessThan(1e-6);
    r.results.p = p * 4;
    expect((await verifyReceipt(r)).ok).toBe(false);
  });

  it('rejects a receipt whose columns have the wrong shape', () => {
    const bad = (columns: unknown) =>
      parseReceipt(JSON.stringify({ format: RECEIPT_FORMAT, project: { ...base, columns }, results: {} })).error;
    expect(bad([{ id: 'a', header: 'A' }])).toContain('damaged');
    expect(bad([{ id: 'a', header: 'A', cells: [{ value: 3 }] }])).toContain('damaged');
    expect(bad(base.columns)).toBeUndefined();
  });

  it('sameValue: tiny p-values are compared relatively, not swallowed by an absolute floor', () => {
    expect(sameValue(2.1e-13, 9.0e-13)).toBe(false);
    expect(sameValue(1e-20, 1e-20 * (1 + 1e-12))).toBe(true);
    expect(sameValue(0, 0)).toBe(true);
  });

  it('a changed tiny p-value is caught', async () => {
    const r = await roundTrip(await buildReceipt(base));
    const p = r.results.p as number;
    expect(p).toBeLessThan(1e-6);
    r.results.p = p * 4;
    expect((await verifyReceipt(r)).ok).toBe(false);
  });

  it('rejects a receipt whose columns have the wrong shape', () => {
    const bad = (columns: unknown) =>
      parseReceipt(JSON.stringify({ format: RECEIPT_FORMAT, project: { ...base, columns }, results: {} })).error;
    expect(bad([{ id: 'a', header: 'A' }])).toContain('damaged');
    expect(bad([{ id: 'a', header: 'A', cells: [{ value: 3 }] }])).toContain('damaged');
    expect(bad(base.columns)).toBeUndefined();
  });
});
