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
}

export interface OcrTableResult {
  engine: 'on-device' | 'gemini-flash';
  rows: OcrCellResult[][];
  csv: string;
  suggestedMode: AnalysisMode;
  notes: string[];
  elapsedMs: number;
}

export interface OcrSettings {
  preferredEngine: 'on-device' | 'gemini-flash';
  /** Optional stateless proxy endpoint (recommended for production iOS/Android) */
  proxyUrl: string;
  /** Optional user-supplied Gemini API key for beta/lab self-hosting */
  geminiApiKey: string;
  geminiModel: string;
  /** Whether the user has explicitly acknowledged cloud processing for opt-in mode */
  cloudConsentAccepted: boolean;
}

export const DEFAULT_OCR_SETTINGS: OcrSettings = {
  preferredEngine: 'on-device',
  proxyUrl: '',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  cloudConsentAccepted: false,
};
