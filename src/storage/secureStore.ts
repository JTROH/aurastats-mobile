/**
 * Secret storage for the scanner key and proxy token.
 *
 * - iOS: the Keychain (SecureStorePlugin.swift), readable only by this app, on this device,
 *   after the first unlock.
 * - Android: an AES-256-GCM key held in the Android Keystore encrypts the values
 *   (SecureStorePlugin.java). The key cannot be read out of the Keystore.
 * - Web: no secure store exists in a browser, so the caller keeps using localStorage.
 */

import { Capacitor, registerPlugin } from '@capacitor/core';

export interface SecretBackend {
  get(options: { key: string }): Promise<{ value?: string | null }>;
  set(options: { key: string; value: string }): Promise<void>;
  remove(options: { key: string }): Promise<void>;
}

const NativeSecureStore = registerPlugin<SecretBackend>('SecureStore');

/** The device's secure store, or null on the web */
export function defaultSecretBackend(): SecretBackend | null {
  return Capacitor.isNativePlatform() ? NativeSecureStore : null;
}
