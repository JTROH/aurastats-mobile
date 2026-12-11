import { describe, expect, it } from 'vitest';
import {
  annotateTableAnomalies,
  cellFromToken,
  cleanLabToken,
  cleanLabTokenDetailed,
  clusterWordsIntoTable,
  ocrRowsToCSV,
} from '../src/ocr/tableCluster';
import type { OcrWordBox } from '../src/ocr/types';

describe('Image-to-CSV Table Reconstruction & Anomaly Guardrails', () => {
  it('cleans common lab OCR typos and strips trailing units from numeric tokens', () => {
    expect(cleanLabToken('1.2O')).toBe('1.20');
    expect(cleanLabToken('l2.5')).toBe('12.5');
    expect(cleanLabToken('10.5uM')).toBe('10.5');
    expect(cleanLabToken('1,45')).toBe('1.45');
    expect(cleanLabToken('Control')).toBe('Control');
  });

  it('never guesses on "1,450" and keeps units so mixed units can be flagged', () => {
    expect(cleanLabTokenDetailed('1,450')).toEqual({ value: '1,450', unit: undefined, ambiguous: true });
    expect(cleanLabTokenDetailed('12,5')).toEqual({ value: '12.5', unit: undefined });
    expect(cleanLabTokenDetailed('10 nM')).toEqual({ value: '10', unit: 'nM' });
    const raw = [
      [{ value: 'Conc', confidence: 1 }, { value: 'Signal', confidence: 1 }],
      [cellFromToken('10 nM', 0.95), cellFromToken('1,450', 0.95)],
      [cellFromToken('1 uM', 0.95), cellFromToken('1,2', 0.95)],
      [cellFromToken('100 nM', 0.95), cellFromToken('1,3', 0.95)],
    ];
    const { rows, notes } = annotateTableAnomalies(raw);
    expect(rows[1][0].warning).toContain('Mixed units');
    expect(rows[1][1].warning).toContain('Ambiguous separator');
    expect(notes.some((n) => n.includes('mixes units'))).toBe(true);
    expect(notes.some((n) => n.includes('ambiguous'))).toBe(true);
  });

  it('clusters 2D OCR word bounding boxes into aligned columns with blank cells preserved', () => {
    const words: OcrWordBox[] = [
      // Row 0 headers
      { text: 'Control', confidence: 0.98, bbox: { x0: 0.1, y0: 0.1, x1: 0.25, y1: 0.14 } },
      { text: 'Drug', confidence: 0.97, bbox: { x0: 0.45, y0: 0.1, x1: 0.55, y1: 0.14 } },
      { text: 'A', confidence: 0.96, bbox: { x0: 0.56, y0: 0.1, x1: 0.59, y1: 0.14 } },
      { text: 'Drug', confidence: 0.96, bbox: { x0: 0.78, y0: 0.1, x1: 0.87, y1: 0.14 } },
      { text: 'B', confidence: 0.95, bbox: { x0: 0.88, y0: 0.1, x1: 0.91, y1: 0.14 } },
      // Row 1
      { text: '1.21', confidence: 0.95, bbox: { x0: 0.12, y0: 0.2, x1: 0.22, y1: 0.24 } },
      { text: '2.45', confidence: 0.94, bbox: { x0: 0.47, y0: 0.2, x1: 0.57, y1: 0.24 } },
      { text: '3.12', confidence: 0.96, bbox: { x0: 0.79, y0: 0.2, x1: 0.89, y1: 0.24 } },
      // Row 2 (missing middle cell!)
      { text: '1.18', confidence: 0.95, bbox: { x0: 0.12, y0: 0.3, x1: 0.22, y1: 0.34 } },
      { text: '3.05', confidence: 0.94, bbox: { x0: 0.79, y0: 0.3, x1: 0.89, y1: 0.34 } },
    ];

    const table = clusterWordsIntoTable(words);
    expect(table.length).toBe(3);
    expect(table[0].map((c) => c.value)).toEqual(['Control', 'Drug A', 'Drug B']);
    expect(table[1].map((c) => c.value)).toEqual(['1.21', '2.45', '3.12']);
    expect(table[2].map((c) => c.value)).toEqual(['1.18', '', '3.05']);
    expect(ocrRowsToCSV(table)).toBe('Control,Drug A,Drug B\n1.21,2.45,3.12\n1.18,,3.05');
  });

  it('flags suspected missed decimal points and low-confidence cells', () => {
    const raw = [
      [{ value: 'Control', confidence: 0.99 }, { value: 'Treated', confidence: 0.99 }],
      [{ value: '1.24', confidence: 0.95 }, { value: '2.10', confidence: 0.96 }],
      [{ value: '1.31', confidence: 0.94 }, { value: '2.25', confidence: 0.62 }],
      [{ value: '128', confidence: 0.91 }, { value: '2.18', confidence: 0.94 }],
      [{ value: '1.19', confidence: 0.96 }, { value: '2.30', confidence: 0.95 }],
    ];

    const { rows, suggestedMode, notes } = annotateTableAnomalies(raw);
    expect(suggestedMode).toBe('group');
    // Cell (3, 0) = 128 is ~100x column median (~1.28)
    expect(rows[3][0].warning).toContain('Possible missed decimal');
    // Cell (2, 1) has confidence 0.62 < 0.80
    expect(rows[2][1].warning).toContain('Low OCR confidence');
    expect(notes.length).toBeGreaterThanOrEqual(2);
  });

  it('auto-detects dose-response curve mode from concentration headers or wide dynamic range', () => {
    const raw = [
      [{ value: 'Conc (uM)', confidence: 0.99 }, { value: 'Viability %', confidence: 0.99 }],
      [{ value: '0.1', confidence: 0.98 }, { value: '99', confidence: 0.98 }],
      [{ value: '1', confidence: 0.98 }, { value: '85', confidence: 0.98 }],
      [{ value: '10', confidence: 0.98 }, { value: '45', confidence: 0.98 }],
      [{ value: '100', confidence: 0.98 }, { value: '8', confidence: 0.98 }],
    ];
    const { suggestedMode } = annotateTableAnomalies(raw);
    expect(suggestedMode).toBe('curve');
  });
});
