import type { AnalysisMode } from '../core/types';

export interface NormalizedBBox {
  /** Normalized coordinates in [0, 1] relative to image dimensions */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrWordBox {
  text: string;
  /** Confidence in [0, 1] */
  confidence: number;
  bbox: NormalizedBBox;
}

export interface OcrCellResult {
  value: string;
  confidence: number;
  bbox?: NormalizedBBox;
  warning?: string;
  /** Unit that was attached to the number in the image (removed from the value) */
  unit?: string;
}

export interface OcrTableResult {
  engine: 'on-device' | 'gemini-flash';
  rows: OcrCellResult[][];
  csv: string;
  suggestedMode: AnalysisMode;
  /** Why the layout suggests that mode (shown in the scan window, so the scientist can change it) */
  modeReason: string;
  notes: string[];
  elapsedMs: number;
}

export interface OcrSettings {
  preferredEngine: 'on-device' | 'gemini-flash';
  /** Optional stateless proxy endpoint (recommended for production iOS/Android) */
  proxyUrl: string;
  /** Shared token the proxy requires (X-App-Token header); set as APP_TOKEN on the Worker */
  proxyToken: string;
  /** Optional user-supplied Gemini API key for beta/lab self-hosting */
  geminiApiKey: string;
  geminiModel: string;
  /** Whether the user has explicitly acknowledged cloud processing for opt-in mode */
  cloudConsentAccepted: boolean;
}

export const DEFAULT_OCR_SETTINGS: OcrSettings = {
  preferredEngine: 'on-device',
  proxyUrl: '',
  proxyToken: '',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  cloudConsentAccepted: false,
};
