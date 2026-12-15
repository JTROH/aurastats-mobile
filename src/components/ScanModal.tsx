import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  Check,
  Cloud,
  Download,
  Image as ImageIcon,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  firstRowLooksLikeHeader,
  makeCell,
  makeColumnId,
} from '../core/csv';
import { MODE_LABELS } from '../core/stepLogView';
import type { AnalysisMode, DataColumn } from '../core/types';
import { runGeminiFlashTableOcr } from '../ocr/geminiVisionOcr';
import { runOnDeviceTableOcr } from '../ocr/onDeviceOcr';
import { ocrRowsToCSV } from '../ocr/tableCluster';
import type { OcrCellResult, OcrSettings, OcrTableResult } from '../ocr/types';
import {
  captureLabImage,
  exportTextFile,
  generateDemoLabPhotoDataUrl,
} from '../storage/nativeBridge';

interface ScanModalProps {
  ocrSettings: OcrSettings;
  onOpenSettings: () => void;
  onClose: () => void;
  onApplyTable: (payload: {
    columns: DataColumn[];
    /** The mode the scientist kept or picked */
    mode: AnalysisMode;
    /** The mode the scan suggested from the layout */
    suggestedMode: AnalysisMode;
    sourceImageDataUrl: string;
  }) => void;
}

export const ScanModal: React.FC<ScanModalProps> = ({
  ocrSettings,
  onOpenSettings,
  onClose,
  onApplyTable,
}) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [engine, setEngine] = useState<'on-device' | 'gemini-flash'>(
    ocrSettings.preferredEngine
  );
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [ocrResult, setOcrResult] = useState<OcrTableResult | null>(null);
  const [chosenMode, setChosenMode] = useState<AnalysisMode | null>(null);
  const [rows, setRows] = useState<OcrCellResult[][]>([]);
  const [hasHeader, setHasHeader] = useState(true);
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number } | null>(null);

  const cloudConfigured =
    ocrSettings.cloudConsentAccepted &&
    (ocrSettings.proxyUrl.trim().length > 0 || ocrSettings.geminiApiKey.trim().length > 0);

  const runExtraction = async (img: string, chosenEngine: 'on-device' | 'gemini-flash') => {
    setBusy(true);
    setErrorMsg(null);
    setProgress(5);
    setStatusText('Starting table extraction…');
    try {
      const result =
        chosenEngine === 'gemini-flash'
          ? await runGeminiFlashTableOcr(img, ocrSettings, undefined, (pct, msg) => {
              setProgress(pct);
              setStatusText(msg);
            })
          : await runOnDeviceTableOcr(img, undefined, (pct, msg) => {
              setProgress(pct);
              setStatusText(msg);
            });

      setOcrResult(result);
      setChosenMode(result.suggestedMode);
      setRows(result.rows);
      setHasHeader(firstRowLooksLikeHeader(result.rows.map((r) => r.map((c) => c.value))));
      setSelectedCell(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'OCR extraction failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCapture = async (source: 'camera' | 'gallery' | 'demo') => {
    setErrorMsg(null);
    const dataUrl =
      source === 'demo' ? generateDemoLabPhotoDataUrl() : await captureLabImage(source);
    if (!dataUrl) return;
    setImageUrl(dataUrl);
    await runExtraction(dataUrl, engine);
  };

  const handleEditCell = (r: number, c: number, value: string) => {
    setRows((prev) =>
      prev.map((row, ri) =>
        ri === r
          ? row.map((cell, ci) =>
              ci === c ? { ...cell, value, warning: undefined, confidence: 1 } : cell
            )
          : row
      )
    );
  };

  const handleTranspose = () => {
    if (rows.length === 0) return;
    const cols = Math.max(...rows.map((r) => r.length));
    const transposed: OcrCellResult[][] = Array.from({ length: cols }, (_, c) =>
      rows.map((row) => row[c] ?? { value: '', confidence: 1 })
    );
    setRows(transposed);
    setHasHeader(firstRowLooksLikeHeader(transposed.map((r) => r.map((c) => c.value))));
    setSelectedCell(null);
  };

  const handleDownloadCsv = async () => {
    const csv = ocrRowsToCSV(rows);
    await exportTextFile(`lab-scan-${Date.now()}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleCommit = () => {
    if (rows.length === 0 || !imageUrl) return;
    const numCols = Math.max(...rows.map((r) => r.length));
    const dataRows = hasHeader ? rows.slice(1) : rows;
    const totalRows = Math.max(8, dataRows.length);

    const columns: DataColumn[] = Array.from({ length: numCols }, (_, c) => ({
      id: makeColumnId(),
      header: hasHeader ? rows[0][c]?.value.trim() || `Col ${c + 1}` : `Col ${c + 1}`,
      cells: Array.from({ length: totalRows }, (_, r) => {
        const src = dataRows[r]?.[c];
        return makeCell(src?.value ?? '', {
          confidence: src?.confidence,
          warning: src?.warning,
        });
      }),
    }));

    onApplyTable({
      columns,
      mode: chosenMode ?? ocrResult?.suggestedMode ?? 'group',
      suggestedMode: ocrResult?.suggestedMode ?? 'group',
      sourceImageDataUrl: imageUrl,
    });
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Scan Lab Table to CSV">
      <div className="modal-sheet">
        <div className="modal-header">
          <div className="card-title">
            <Camera size={18} color="var(--accent)" />
            Image-to-CSV Lab Scanner
          </div>
          <button className="btn btn-icon" onClick={onClose} aria-label="Close scanner">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {/* Engine Selector: 100% Offline On-Device vs Opt-In Gemini Flash */}
          <div
            className="card"
            style={{ background: 'var(--bg-elevated)', padding: 10, marginBottom: 12 }}
          >
            <div className="divider-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>OCR Engine Mode</span>
              <button className="btn btn-sm" onClick={onOpenSettings}>
                <Settings size={12} /> Configure Cloud
              </button>
            </div>
            <div className="choice-grid">
              <button
                type="button"
                className={`btn btn-sm ${engine === 'on-device' ? 'btn-primary' : ''}`}
                onClick={() => {
                  setEngine('on-device');
                  if (imageUrl && !busy) runExtraction(imageUrl, 'on-device');
                }}
              >
                <ShieldCheck size={14} /> On-Device (100% Offline)
              </button>
              <button
                type="button"
                className={`btn btn-sm ${engine === 'gemini-flash' ? 'btn-primary' : ''}`}
                onClick={() => {
                  if (!cloudConfigured) {
                    onOpenSettings();
                    return;
                  }
                  setEngine('gemini-flash');
                  if (imageUrl && !busy) runExtraction(imageUrl, 'gemini-flash');
                }}
              >
                <Cloud size={14} /> Gemini Flash (Handwriting)
              </button>
            </div>
            <div className="helper-text" style={{ marginTop: 6 }}>
              {engine === 'on-device'
                ? 'Images stay 100% on your device. Best for printed tables & instrument screens.'
                : cloudConfigured
                  ? 'Opt-in Gemini Flash enabled. Best for handwritten lab notebooks & crossed-out entries.'
                  : 'Tap "Configure Cloud" to opt in and set your Gemini Flash proxy or API key.'}
            </div>
          </div>

          {/* Capture Buttons */}
          <div className="capture-bar">
            <button
              className="btn btn-scan"
              disabled={busy}
              onClick={() => handleCapture('camera')}
            >
              <Camera size={15} /> Camera
            </button>
            <button
              className="btn"
              disabled={busy}
              onClick={() => handleCapture('gallery')}
            >
              <ImageIcon size={15} /> Photo Library
            </button>
            <button
              className="btn"
              disabled={busy}
              onClick={() => handleCapture('demo')}
              title="Run live on-device OCR on a sample lab table image"
            >
              <Sparkles size={15} /> Sample Photo
            </button>
          </div>

          {/* Progress */}
          {busy && (
            <div className="card" style={{ background: 'var(--bg-elevated)' }}>
              <div style={{ fontSize: 12.5, fontWeight: 600 }}>{statusText}</div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="guardrail-item warn">
              <div className="guardrail-title">Extraction Notice</div>
              <div className="guardrail-detail">{errorMsg}</div>
            </div>
          )}

          {/* Split-Screen Verification: Photo with Interactive Bounding Boxes + Editable CSV Table */}
          {imageUrl && !busy && (
            <>
              <div className="ocr-image-stage">
                <div className="ocr-image-wrapper">
                  <img src={imageUrl} alt="Captured lab table" />
                  {rows.map((row, ri) =>
                    row.map((cell, ci) => {
                      if (!cell.bbox) return null;
                      const isSel = selectedCell?.r === ri && selectedCell?.c === ci;
                      return (
                        <div
                          key={`box_${ri}_${ci}`}
                          className={`ocr-bbox ${cell.warning ? 'warn' : ''} ${
                            isSel ? 'selected' : ''
                          }`}
                          style={{
                            left: `${cell.bbox.x0 * 100}%`,
                            top: `${cell.bbox.y0 * 100}%`,
                            width: `${(cell.bbox.x1 - cell.bbox.x0) * 100}%`,
                            height: `${(cell.bbox.y1 - cell.bbox.y0) * 100}%`,
                          }}
                        />
                      );
                    })
                  )}
                </div>
              </div>

              {ocrResult && (
                <div className="guardrail-item" style={{ marginBottom: 10 }}>
                  <div className="guardrail-title">
                    Parsed in {ocrResult.elapsedMs} ms ({ocrResult.engine})
                  </div>
                  <div className="guardrail-detail">{ocrResult.notes.join(' ')}</div>
                </div>
              )}

              {ocrResult && rows.length > 0 && (
                <div className="guardrail-item info scan-mode-hint" style={{ marginBottom: 10 }}>
                  <div className="guardrail-title">
                    The table looks like {MODE_LABELS[ocrResult.suggestedMode]} data. Is that right?
                  </div>
                  <div className="guardrail-detail">
                    {ocrResult.modeReason}
                    <label className="scan-mode-pick">
                      <span>Analyse as</span>
                      <select
                        className="select-input"
                        value={chosenMode ?? ocrResult.suggestedMode}
                        onChange={(e) => setChosenMode(e.target.value as AnalysisMode)}
                      >
                        {(Object.keys(MODE_LABELS) as AnalysisMode[])
                          .filter((m) => m !== 'power')
                          .map((m) => (
                            <option key={m} value={m}>
                              {MODE_LABELS[m]}
                              {m === ocrResult.suggestedMode ? ' (suggested)' : ''}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                </div>
              )}

              {rows.length > 0 && (
                <>
                  <div
                    className="divider-row"
                    style={{ justifyContent: 'space-between', marginBottom: 8 }}
                  >
                    <label
                      className="helper-text"
                      style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                    >
                      <input
                        type="checkbox"
                        checked={hasHeader}
                        onChange={(e) => setHasHeader(e.target.checked)}
                      />
                      First row is column headers
                    </label>
                    <div className="divider-row">
                      <button className="btn btn-sm" onClick={handleTranspose}>
                        <ArrowLeftRight size={13} /> Transpose
                      </button>
                      <button className="btn btn-sm" onClick={handleDownloadCsv}>
                        <Download size={13} /> Save CSV
                      </button>
                    </div>
                  </div>

                  <div className="grid-scroll">
                    <table className="data-table">
                      <tbody>
                        {rows.map((row, ri) => (
                          <tr key={ri}>
                            <td className="row-idx-cell">
                              {hasHeader && ri === 0 ? 'H' : hasHeader ? ri : ri + 1}
                            </td>
                            {row.map((cell, ci) => (
                              <td key={`${ri}_${ci}`}>
                                <div className="cell-wrap">
                                  <input
                                    id={`ocr-cell-${ri}-${ci}`}
                                    name={`ocrCell_${ri}_${ci}`}
                                    className={`cell-input ${
                                      cell.warning ? 'flagged-warn' : ''
                                    }`}
                                    style={{
                                      fontWeight: hasHeader && ri === 0 ? 700 : 400,
                                      minHeight: 36,
                                    }}
                                    value={cell.value}
                                    title={cell.warning}
                                    onFocus={() => setSelectedCell({ r: ri, c: ci })}
                                    onChange={(e) => handleEditCell(ri, ci, e.target.value)}
                                  />
                                  {cell.warning && (
                                    <span
                                      className="cell-action-btn active"
                                      title={cell.warning}
                                    >
                                      <AlertTriangle size={12} />
                                    </span>
                                  )}
                                </div>
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={rows.length === 0 || busy}
            onClick={handleCommit}
          >
            <Check size={15} /> Load Verified Table & Analyze
          </button>
        </div>
      </div>
    </div>
  );
};
