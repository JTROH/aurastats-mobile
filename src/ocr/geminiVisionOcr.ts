/**
 * Opt-in Cloud Vision-LLM (Gemini Flash) Structured Table Extractor.
 * Ideal for handwritten lab notebooks, crossed-out entries, and complex instrument screens.
 * Supports either:
 *  1) A stateless backend proxy URL (recommended for production iOS/Android builds)
 *  2) A user-supplied Gemini API key (for academic beta / self-hosted lab use)
 */

import { preprocessImageForOcr, type CropRect } from './onDeviceOcr';
import { annotateTableAnomalies, cellFromToken, ocrRowsToCSV } from './tableCluster';
import type { OcrCellResult, OcrSettings, OcrTableResult } from './types';

const EXTRACTION_PROMPT = `You are a scientific laboratory data transcription assistant.
Extract the tabular data from this photo of a lab notebook, printed readout, or instrument screen.
Rules:
1. Return a clean rectangular 2D grid of cells ("rows") where row 0 is the column headers (infer concise headers like "Control", "Treated", "Conc", "Rep1" only if none are printed).
2. Ignore crossed-out handwritten values.
3. Preserve decimal points, decimal commas, thousands separators and negative signs exactly as written; do not convert or reformat numbers. Keep any unit written next to a number (e.g. "10 uM") so mixed units can be detected.
4. For each cell, estimate your transcription confidence from 0.0 to 1.0 (use < 0.75 if handwriting is ambiguous or blurry).
5. Return ONLY valid JSON matching the schema.`;

interface GeminiStructuredPayload {
  rows: { value: string; confidence?: number }[][];
  notes?: string[];
}

export async function runGeminiFlashTableOcr(
  imageDataUrl: string,
  settings: OcrSettings,
  crop?: CropRect,
  onProgress?: (pct: number, status: string) => void
): Promise<OcrTableResult> {
  if (!settings.cloudConsentAccepted) {
    throw new Error('Cloud Vision consent has not been accepted yet.');
  }
  const hasProxy = settings.proxyUrl.trim().length > 0;
  const hasKey = settings.geminiApiKey.trim().length > 0;
  if (!hasProxy && !hasKey) {
    throw new Error(
      'Configure a Gemini Flash Proxy URL or API key in Settings to use Enhanced Handwriting Scan.'
    );
  }

  const t0 = performance.now();
  onProgress?.(15, 'Preparing cropped image for Gemini Flash…');
  // Keep original color (no harsh grayscale) so Vision-LLM reads ink/cross-outs cleanly
  const { processedDataUrl } = await preprocessImageForOcr(imageDataUrl, crop, false);
  const base64Data = processedDataUrl.replace(/^data:image\/\w+;base64,/, '');

  onProgress?.(45, 'Extracting handwritten/printed table with Gemini Flash…');

  let parsed: GeminiStructuredPayload;

  if (hasProxy) {
    const resp = await fetch(settings.proxyUrl.trim(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-App-Token': (settings.proxyToken || '').trim() },
      body: JSON.stringify({
        imageBase64: base64Data,
        mimeType: 'image/jpeg',
        model: settings.geminiModel || 'gemini-2.5-flash',
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Vision proxy error (${resp.status}): ${errText.slice(0, 180)}`);
    }
    parsed = (await resp.json()) as GeminiStructuredPayload;
  } else {
    const model = settings.geminiModel || 'gemini-2.5-flash';
    // Key in a header, not the URL, so it does not end up in proxy or server logs
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': settings.geminiApiKey.trim() },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: EXTRACTION_PROMPT },
              {
                inlineData: {
                  mimeType: 'image/jpeg',
                  data: base64Data,
                },
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              rows: {
                type: 'ARRAY',
                items: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      value: { type: 'STRING' },
                      confidence: { type: 'NUMBER' },
                    },
                    required: ['value', 'confidence'],
                  },
                },
              },
              notes: {
                type: 'ARRAY',
                items: { type: 'STRING' },
              },
            },
            required: ['rows'],
          },
        },
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Gemini API error (${resp.status}): ${errText.slice(0, 180)}`);
    }

    const json = await resp.json();
    const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      throw new Error('Gemini Flash returned an empty response.');
    }
    parsed = JSON.parse(rawText) as GeminiStructuredPayload;
  }

  onProgress?.(85, 'Running automated decimal & confidence checks…');

  const rawRows: OcrCellResult[][] = (parsed.rows || []).map((row) =>
    row.map((cell) =>
      cellFromToken(String(cell.value ?? ''), typeof cell.confidence === 'number' ? Math.max(0, Math.min(1, cell.confidence)) : 0.9)
    )
  );

  const { rows, suggestedMode, modeReason, notes } = annotateTableAnomalies(rawRows);
  const allNotes = [...(parsed.notes || []), ...notes];

  return {
    engine: 'gemini-flash',
    rows,
    csv: ocrRowsToCSV(rows),
    suggestedMode,
    modeReason,
    notes: allNotes,
    elapsedMs: Math.round(performance.now() - t0),
  };
}
