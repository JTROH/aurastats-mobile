import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_OCR_SETTINGS, type OcrSettings } from '../src/ocr/types';
import { loadOcrSecrets, loadOcrSettings, saveOcrSettings } from '../src/storage/projectStore';
import type { SecretBackend } from '../src/storage/secureStore';

const SETTINGS_KEY = 'aurastats_bench_ocr_settings_v1';
let local: Map<string, string>;

function fakeSecureStore() {
  const items = new Map<string, string>();
  const backend: SecretBackend = {
    get: async ({ key }) => ({ value: items.get(key) ?? null }),
    set: async ({ key, value }) => void items.set(key, value),
    remove: async ({ key }) => void items.delete(key),
  };
  return { backend, items };
}

const withSecrets: OcrSettings = {
  ...DEFAULT_OCR_SETTINGS,
  proxyUrl: 'https://proxy.example',
  geminiApiKey: 'AIza-test-key',
  proxyToken: 'tok-123',
};

beforeEach(() => {
  local = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('scanner secrets on a phone (secure store present)', () => {
  it('never writes the key or token to localStorage', async () => {
    const { backend, items } = fakeSecureStore();
    await saveOcrSettings(withSecrets, backend);
    const raw = local.get(SETTINGS_KEY) ?? '';
    expect(raw).not.toContain('AIza-test-key');
    expect(raw).not.toContain('tok-123');
    expect(raw).toContain('https://proxy.example');
    expect([...items.values()].sort()).toEqual(['AIza-test-key', 'tok-123']);
  });

  it('comes back after a restart', async () => {
    const { backend } = fakeSecureStore();
    await saveOcrSettings(withSecrets, backend);
    const start = loadOcrSettings(backend);
    expect(start.geminiApiKey).toBe('');
    expect(start.proxyUrl).toBe('https://proxy.example');
    expect(await loadOcrSecrets(backend)).toEqual({ geminiApiKey: 'AIza-test-key', proxyToken: 'tok-123' });
  });

  it('removes a secret from the secure store when it is cleared', async () => {
    const { backend, items } = fakeSecureStore();
    await saveOcrSettings(withSecrets, backend);
    await saveOcrSettings({ ...withSecrets, geminiApiKey: '  ' }, backend);
    expect([...items.values()]).toEqual(['tok-123']);
  });

  it('moves a key an older version left in localStorage', async () => {
    const { backend, items } = fakeSecureStore();
    local.set(SETTINGS_KEY, JSON.stringify(withSecrets));
    expect(loadOcrSettings(backend).geminiApiKey).toBe('');
    expect(await loadOcrSecrets(backend)).toEqual({ geminiApiKey: 'AIza-test-key', proxyToken: 'tok-123' });
    const raw = local.get(SETTINGS_KEY) ?? '';
    expect(raw).not.toContain('AIza-test-key');
    expect(raw).not.toContain('tok-123');
    expect(raw).toContain('https://proxy.example');
    expect(items.size).toBe(2);
  });

  it('keeps the old copy if the move to the secure store fails', async () => {
    const backend: SecretBackend = {
      get: async () => ({}),
      set: async () => {
        throw new Error('keychain locked');
      },
      remove: async () => undefined,
    };
    local.set(SETTINGS_KEY, JSON.stringify(withSecrets));
    await expect(loadOcrSecrets(backend)).rejects.toThrow('keychain locked');
    expect(local.get(SETTINGS_KEY)).toContain('AIza-test-key');
  });
});

describe('scanner secrets on the web (no secure store)', () => {
  it('keeps them in localStorage, as before', async () => {
    await saveOcrSettings(withSecrets, null);
    expect(loadOcrSettings(null).geminiApiKey).toBe('AIza-test-key');
    expect(await loadOcrSecrets(null)).toBeNull();
  });
});
