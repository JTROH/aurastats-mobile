import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  FlaskConical,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { describe, grubbsOutliers } from '../core/assumptions';
import {
  generateSerialDilution,
  makeCell,
  makeColumnId,
  parseDelimitedText,
} from '../core/csv';
import type { AnalysisMode, DataColumn } from '../core/types';

interface DataGridProps {
  mode: AnalysisMode;
  columns: DataColumn[];
  onChange: (cols: DataColumn[]) => void;
}

export const DataGrid: React.FC<DataGridProps> = ({ mode, columns, onChange }) => {
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [showDilution, setShowDilution] = useState(false);
  const [topConc, setTopConc] = useState('100');
  const [dilutionFactor, setDilutionFactor] = useState('3');
  const [dilutionSteps, setDilutionSteps] = useState('8');
  const [ascending, setAscending] = useState(true);

  const numRows = columns.length > 0 ? Math.max(...columns.map((c) => c.cells.length)) : 0;

  // Per-column quick QC stats (n, CV%, Grubbs outlier row indices)
  const colQC = useMemo(() => {
    return columns.map((col, colIdx) => {
      const includedPairs: { row: number; val: number }[] = [];
      col.cells.forEach((cell, r) => {
        if (cell.excluded) return;
        const v = Number(cell.value);
        if (cell.value.trim() !== '' && Number.isFinite(v)) {
          includedPairs.push({ row: r, val: v });
        }
      });
      const vals = includedPairs.map((p) => p.val);
      const desc = describe(vals);
      const skipOutlier = colIdx === 0 && (mode === 'curve' || mode === 'linear');
      const flags = skipOutlier ? [] : grubbsOutliers(vals, 0.05);
      const outlierRows = new Set(flags.map((f) => includedPairs[f.index]?.row));
      return { desc, outlierRows };
    });
  }, [columns, mode]);

  const updateCell = (colIdx: number, rowIdx: number, value: string) => {
    const next = columns.map((c, ci) => {
      if (ci !== colIdx) return c;
      const cells = [...c.cells];
      cells[rowIdx] = {
        ...cells[rowIdx],
        value,
        warning: undefined, // Clear OCR warning once user manually verifies/edits
      };
      return { ...c, cells };
    });
    onChange(next);
  };

  const toggleExclude = (colIdx: number, rowIdx: number) => {
    const next = columns.map((c, ci) => {
      if (ci !== colIdx) return c;
      const cells = [...c.cells];
      const cur = cells[rowIdx];
      if (!cur || cur.value.trim() === '') return c;
      cells[rowIdx] = { ...cur, excluded: !cur.excluded };
      return { ...c, cells };
    });
    onChange(next);
  };

  const updateHeader = (colIdx: number, header: string) => {
    const next = columns.map((c, ci) => (ci === colIdx ? { ...c, header } : c));
    onChange(next);
  };

  const addColumn = () => {
    const newHeader =
      mode === 'group'
        ? `Group ${columns.length + 1}`
        : mode === 'spc'
          ? `Meas ${columns.length + 1}`
          : `Rep ${columns.length}`;
    onChange([
      ...columns,
      {
        id: makeColumnId(),
        header: newHeader,
        cells: Array.from({ length: Math.max(8, numRows) }, () => makeCell('')),
      },
    ]);
  };

  const removeColumn = (colIdx: number) => {
    const minCols = mode === 'spc' ? 1 : 2;
    if (columns.length <= minCols) return;
    onChange(columns.filter((_, ci) => ci !== colIdx));
  };

  const addRows = (count = 5) => {
    onChange(
      columns.map((c) => ({
        ...c,
        cells: [
          ...c.cells,
          ...Array.from({ length: count }, () => makeCell('')),
        ],
      }))
    );
  };

  const handlePaste = (
    e: React.ClipboardEvent<HTMLInputElement>,
    startRow: number,
    startCol: number
  ) => {
    const text = e.clipboardData.getData('text');
    if (!text.includes('\n') && !text.includes('\t') && !text.includes(',')) {
      return; // Single-cell paste: let browser handle natively
    }
    e.preventDefault();
    const matrix = parseDelimitedText(text);
    if (matrix.length === 0) return;

    const maxPasteCols = Math.max(...matrix.map((r) => r.length));
    const neededCols = startCol + maxPasteCols;
    const neededRows = Math.max(numRows, startRow + matrix.length);

    const nextCols: DataColumn[] = columns.map((c) => ({
      ...c,
      cells: Array.from({ length: neededRows }, (_, r) => c.cells[r] ?? makeCell('')),
    }));

    while (nextCols.length < neededCols) {
      nextCols.push({
        id: makeColumnId(),
        header:
          mode === 'group'
            ? `Group ${nextCols.length + 1}`
            : `Rep ${nextCols.length}`,
        cells: Array.from({ length: neededRows }, () => makeCell('')),
      });
    }

    matrix.forEach((rowVals, rOff) => {
      rowVals.forEach((val, cOff) => {
        nextCols[startCol + cOff].cells[startRow + rOff] = makeCell(val);
      });
    });

    onChange(nextCols);
  };

  const handleKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    rowIdx: number,
    colIdx: number
  ) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // Auto-advance down column; at bottom, wrap to top of next column
      if (rowIdx + 1 < numRows) {
        inputRefs.current[`${rowIdx + 1}:${colIdx}`]?.focus();
      } else if (colIdx + 1 < columns.length) {
        inputRefs.current[`0:${colIdx + 1}`]?.focus();
      }
    }
  };

  const applySerialDilution = () => {
    const conc = Number(topConc);
    const factor = Number(dilutionFactor);
    const steps = Math.max(2, Math.min(24, Math.round(Number(dilutionSteps))));
    const series = generateSerialDilution(conc, factor, steps, ascending);
    if (series.length === 0 || columns.length === 0) return;

    const neededRows = Math.max(numRows, series.length);
    const next = columns.map((col, ci) => {
      const cells = Array.from({ length: neededRows }, (_, r) => {
        if (ci === 0) return makeCell(series[r] ?? '');
        return col.cells[r] ?? makeCell('');
      });
      return { ...col, cells };
    });
    onChange(next);
    setShowDilution(false);
  };

  return (
    <div>
      {/* Quick toolbar for manual bench entry */}
      <div className="divider-row" style={{ marginBottom: 10, justifyContent: 'space-between' }}>
        <div className="divider-row">
          <button className="btn btn-sm" onClick={addColumn}>
            <Plus size={14} />{' '}
            {mode === 'group' ? 'Add Group' : mode === 'spc' ? 'Add Sample Col' : 'Add Replicate'}
          </button>
          <button className="btn btn-sm" onClick={() => addRows(5)}>
            +5 Rows
          </button>
          {mode === 'curve' && (
            <button
              className="btn btn-sm"
              style={{ borderColor: 'var(--accent)', color: 'var(--accent)' }}
              onClick={() => setShowDilution((s) => !s)}
            >
              <FlaskConical size={14} /> Serial Dilution
            </button>
          )}
        </div>
        <span className="helper-text">
          {mode === 'spc'
            ? 'Each row = 1 subgroup (1 col = I-MR, 2–10 cols = X̄-R)'
            : 'Enter advances down · Tap ⊘ to exclude outlier'}
        </span>
      </div>

      {/* Serial Dilution Auto-Fill Popover */}
      {showDilution && mode === 'curve' && (
        <div
          className="card"
          style={{
            background: 'var(--bg-elevated)',
            borderColor: 'var(--accent)',
            padding: 12,
            marginBottom: 12,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>
            Auto-Fill Concentration Column (Serial Dilution)
          </div>
          <div className="metrics-grid">
            <label>
              <div className="metric-label">Top Conc</div>
              <input
                className="text-input"
                style={{ width: '100%', marginTop: 4 }}
                inputMode="decimal"
                value={topConc}
                onChange={(e) => setTopConc(e.target.value)}
              />
            </label>
            <label>
              <div className="metric-label">Dilution Factor (1:X)</div>
              <input
                className="text-input"
                style={{ width: '100%', marginTop: 4 }}
                inputMode="decimal"
                value={dilutionFactor}
                onChange={(e) => setDilutionFactor(e.target.value)}
              />
            </label>
            <label>
              <div className="metric-label">Steps</div>
              <input
                className="text-input"
                style={{ width: '100%', marginTop: 4 }}
                inputMode="numeric"
                value={dilutionSteps}
                onChange={(e) => setDilutionSteps(e.target.value)}
              />
            </label>
          </div>
          <div className="divider-row" style={{ justifyContent: 'space-between', marginTop: 6 }}>
            <label className="helper-text" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input
                type="checkbox"
                checked={ascending}
                onChange={(e) => setAscending(e.target.checked)}
              />
              Lowest → Highest order
            </label>
            <div className="divider-row">
              <button className="btn btn-sm" onClick={() => setShowDilution(false)}>
                Cancel
              </button>
              <button className="btn btn-sm btn-primary" onClick={applySerialDilution}>
                Fill X Column
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Editable Table */}
      <div className="grid-scroll">
        <table className="data-table">
          <thead>
            <tr>
              <th className="row-idx-cell">#</th>
              {columns.map((col, colIdx) => {
                const qc = colQC[colIdx];
                const highCv =
                  mode === 'group' &&
                  qc?.desc &&
                  Number.isFinite(qc.desc.cvPercent) &&
                  qc.desc.cvPercent > 20;
                return (
                  <th key={col.id}>
                    <div className="col-header-row">
                      <input
                        id={`col-header-${colIdx}`}
                        name={`colHeader_${colIdx}`}
                        className="col-header-input"
                        value={col.header}
                        aria-label={`Column ${colIdx + 1} header`}
                        onChange={(e) => updateHeader(colIdx, e.target.value)}
                      />
                      {(mode === 'spc' ? columns.length > 1 : columns.length > 2 && !(colIdx === 0 && mode !== 'group')) && (
                        <button
                          className="btn btn-icon"
                          style={{ padding: 3, border: 'none', background: 'transparent' }}
                          title="Delete column"
                          onClick={() => removeColumn(colIdx)}
                        >
                          <Trash2 size={13} color="var(--text-muted)" />
                        </button>
                      )}
                    </div>
                    <div className="col-meta-pills">
                      <span className="mini-pill">n={qc?.desc?.n ?? 0}</span>
                      {mode === 'group' && qc?.desc && Number.isFinite(qc.desc.cvPercent) && (
                        <span className={`mini-pill ${highCv ? 'warn' : 'ok'}`}>
                          CV {qc.desc.cvPercent.toFixed(1)}%
                        </span>
                      )}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: numRows }, (_, rowIdx) => (
              <tr key={rowIdx}>
                <td className="row-idx-cell">{rowIdx + 1}</td>
                {columns.map((col, colIdx) => {
                  const cell = col.cells[rowIdx] ?? makeCell('');
                  const isGrubbs = colQC[colIdx]?.outlierRows.has(rowIdx);
                  const hasWarning = Boolean(cell.warning) || isGrubbs;
                  const tooltip =
                    cell.warning ||
                    (isGrubbs ? "Potential outlier (Grubbs' test p < 0.05)" : undefined);

                  return (
                    <td key={`${col.id}_${rowIdx}`}>
                      <div className="cell-wrap">
                        <input
                          id={`cell-r${rowIdx}-c${colIdx}`}
                          name={`cell_${rowIdx}_${colIdx}`}
                          ref={(el) => {
                            inputRefs.current[`${rowIdx}:${colIdx}`] = el;
                          }}
                          className={`cell-input ${cell.excluded ? 'excluded' : ''} ${
                            hasWarning && !cell.excluded ? 'flagged-warn' : ''
                          }`}
                          type="text"
                          inputMode="decimal"
                          enterKeyHint="next"
                          value={cell.value}
                          title={tooltip}
                          placeholder="—"
                          onChange={(e) => updateCell(colIdx, rowIdx, e.target.value)}
                          onPaste={(e) => handlePaste(e, rowIdx, colIdx)}
                          onKeyDown={(e) => handleKeyDown(e, rowIdx, colIdx)}
                        />
                        {cell.value.trim() !== '' && (
                          <button
                            type="button"
                            className={`cell-action-btn ${
                              cell.excluded ? 'excluded' : hasWarning ? 'active' : ''
                            }`}
                            title={
                              cell.excluded
                                ? 'Restore value to analysis'
                                : tooltip
                                  ? `${tooltip} — Tap to exclude`
                                  : 'Exclude outlier (non-destructive)'
                            }
                            onClick={() => toggleExclude(colIdx, rowIdx)}
                          >
                            {cell.excluded ? (
                              <RotateCcw size={12} />
                            ) : hasWarning ? (
                              <AlertTriangle size={12} />
                            ) : (
                              <Ban size={11} />
                            )}
                          </button>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
