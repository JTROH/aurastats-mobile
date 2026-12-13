import React, { useState } from 'react';
import { Cloud, Moon, ShieldCheck, Sun, X } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import type { OcrSettings } from '../ocr/types';

const SECRET_STORAGE_NOTE = Capacitor.isNativePlatform()
  ? `The key and the proxy token are kept in the ${Capacitor.getPlatform() === 'ios' ? 'iPhone Keychain' : 'Android Keystore'}, on this device only.`
  : "On the web, the key and the proxy token are kept in this browser's storage. Use a key you can revoke, with a spending limit.";

interface SettingsModalProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  ocrSettings: OcrSettings;
  onSaveSettings: (next: OcrSettings) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  theme,
  onToggleTheme,
  ocrSettings,
  onSaveSettings,
  onClose,
}) => {
  const [draft, setDraft] = useState<OcrSettings>({ ...ocrSettings });

  const handleSave = () => {
    onSaveSettings(draft);
    onClose();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="App & OCR Settings">
      <div className="modal-sheet" style={{ maxWidth: 560 }}>
        <div className="modal-header">
          <div className="card-title">Settings & Privacy Controls</div>
          <button className="btn btn-icon" onClick={onClose} aria-label="Close settings">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {/* Appearance */}
          <div className="card" style={{ background: 'var(--bg-elevated)' }}>
            <div className="divider-row" style={{ justifyContent: 'space-between' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>Display Theme</div>
                <div className="helper-text">
                  Exported SVG &amp; PNG plots always use a crisp white publication background.
                </div>
              </div>
              <button className="btn btn-sm" onClick={onToggleTheme}>
                {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
                {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              </button>
            </div>
          </div>

          {/* Offline Guarantee */}
          <div className="guardrail-item pass">
            <div className="guardrail-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <ShieldCheck size={15} /> 100% Local-First Statistical Engine
            </div>
            <div className="guardrail-detail">
              All statistical tests, curve fits, plots, CSV imports, and On-Device OCR run locally on
              your phone or tablet. No account or internet connection is required.
            </div>
          </div>

          {/* Opt-In Cloud Vision-LLM (Gemini Flash) */}
          <div className="card" style={{ background: 'var(--bg-elevated)', marginTop: 12 }}>
            <div className="card-title" style={{ marginBottom: 8 }}>
              <Cloud size={16} color="var(--accent)" />
              Opt-In Cloud Vision-LLM (Gemini Flash)
            </div>
            <div className="helper-text" style={{ marginBottom: 12 }}>
              Enable only if you want enhanced table transcription for handwritten lab notebooks or
              crossed-out values. Cropped photos are transmitted strictly when you choose Gemini Flash
              in the Scanner.
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 8,
                fontSize: 12.5,
                marginBottom: 12,
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={draft.cloudConsentAccepted}
                onChange={(e) =>
                  setDraft({ ...draft, cloudConsentAccepted: e.target.checked })
                }
              />
              <span>
                I understand that opting into <strong>Gemini Flash</strong> sends the cropped table
                image over HTTPS for structured extraction (avoid uploading PHI or restricted IP).
              </span>
            </label>

            <div style={{ display: 'grid', gap: 10 }}>
              <label>
                <div className="metric-label" style={{ marginBottom: 4 }}>
                  Default OCR Engine
                </div>
                <select
                  className="select-input"
                  style={{ width: '100%' }}
                  value={draft.preferredEngine}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      preferredEngine: e.target.value as 'on-device' | 'gemini-flash',
                    })
                  }
                >
                  <option value="on-device">On-Device Offline OCR (Default)</option>
                  <option value="gemini-flash">Gemini Flash (Opt-in Handwriting Mode)</option>
                </select>
              </label>

              <label>
                <div className="metric-label" style={{ marginBottom: 4 }}>
                  Stateless Proxy URL (Recommended for Production iOS/Android)
                </div>
                <input
                  className="text-input"
                  style={{ width: '100%' }}
                  placeholder="https://your-worker.workers.dev"
                  value={draft.proxyUrl}
                  onChange={(e) => setDraft({ ...draft, proxyUrl: e.target.value })}
                />
              </label>

              <label>
                <div className="metric-label" style={{ marginBottom: 4 }}>
                  Proxy App Token (the APP_TOKEN secret set on the Worker)
                </div>
                <input
                  className="text-input"
                  type="password"
                  style={{ width: '100%' }}
                  placeholder="required by the proxy"
                  value={draft.proxyToken ?? ''}
                  onChange={(e) => setDraft({ ...draft, proxyToken: e.target.value })}
                />
              </label>

              <label>
                <div className="metric-label" style={{ marginBottom: 4 }}>
                  OR Lab / Personal Gemini API Key
                </div>
                <input
                  className="text-input"
                  type="password"
                  style={{ width: '100%' }}
                  placeholder="AIza..."
                  value={draft.geminiApiKey}
                  onChange={(e) => setDraft({ ...draft, geminiApiKey: e.target.value })}
                />
              </label>

              <div className="helper-text">{SECRET_STORAGE_NOTE}</div>

              <label>
                <div className="metric-label" style={{ marginBottom: 4 }}>
                  Gemini Model ID
                </div>
                <input
                  className="text-input"
                  style={{ width: '100%' }}
                  value={draft.geminiModel}
                  onChange={(e) => setDraft({ ...draft, geminiModel: e.target.value })}
                />
              </label>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={handleSave}>
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};
