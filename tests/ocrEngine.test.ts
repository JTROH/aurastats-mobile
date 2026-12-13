import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localOcrEnginePaths } from '../src/ocr/onDeviceOcr';

const PUBLIC = join(__dirname, '..', 'public');

describe('On-device OCR engine ships inside the app', () => {
  it('points the worker, core and language data at the app, never at a CDN', () => {
    const p = localOcrEnginePaths('https://jtroh.github.io/aurastats-mobile/');
    expect(p).toEqual({
      workerPath: 'https://jtroh.github.io/aurastats-mobile/tesseract/worker.min.js',
      corePath: 'https://jtroh.github.io/aurastats-mobile/tesseract/core',
      langPath: 'https://jtroh.github.io/aurastats-mobile/tesseract/lang',
    });
    for (const url of Object.values(p)) expect(url).not.toMatch(/jsdelivr|unpkg|cdn/i);
  });

  it('follows the page on the iOS and Android WebViews', () => {
    expect(localOcrEnginePaths('capacitor://localhost/').workerPath).toBe('capacitor://localhost/tesseract/worker.min.js');
    expect(localOcrEnginePaths('https://localhost/').langPath).toBe('https://localhost/tesseract/lang');
  });

  it('has the files the worker loads for OEM 1 (LSTM only), after the copy step', () => {
    // `npm test` does not run the copy step, so skip when it has not run yet
    if (!existsSync(join(PUBLIC, 'tesseract'))) return;
    for (const f of [
      'worker.min.js',
      'core/tesseract-core-simd-lstm.wasm.js',
      'core/tesseract-core-lstm.wasm.js',
      // unpacked: the Android build would strip a .gz name
      'lang/eng.traineddata',
    ]) {
      expect(existsSync(join(PUBLIC, 'tesseract', f)), f).toBe(true);
    }
  });
});
