import React from 'react';
import { ArrowLeft, Check, Plus, Table2 } from 'lucide-react';
import { MODE_LABELS } from '../core/stepLogView';
import type { AnalysisMode } from '../core/types';

/** How each mode reads the columns, so the scientist can judge if the table fits */
const LAYOUT: Record<Exclude<AnalysisMode, 'power'>, string> = {
  group: 'each column is one group',
  twoway: 'columns 1 and 2 are the two factors, and the next column is the response',
  curve: 'column 1 is the dose, and the other columns are the responses',
  linear: 'column 1 is the standard amount, and the other columns are the readings',
  ddct: 'the columns are group, biological replicate, target Ct and reference Ct',
  doe: 'each column is a factor, and the last column is the response',
  spc: 'each row is one subgroup, and each column is one measurement',
};

interface DataModeGateProps {
  mode: AnalysisMode;
  madeFor: AnalysisMode;
  onBack: () => void;
  onUseHere: () => void;
  onNewTable: () => void;
}

/** Shown in place of the table and the results when the data was made for another analysis */
export const DataModeGate: React.FC<DataModeGateProps> = ({ mode, madeFor, onBack, onUseHere, onNewTable }) => (
  <section className="card data-mode-gate" aria-label="Choose how to use this data">
    <div className="card-header">
      <div className="card-title">
        <Table2 size={16} color="var(--accent)" />
        This data is for {MODE_LABELS[madeFor]}
      </div>
    </div>
    <div className="helper-text">
      You opened {MODE_LABELS[mode]}. There is no result here, because the table was made for {MODE_LABELS[madeFor]}. Your data is safe.
      {mode !== 'power' && ` In ${MODE_LABELS[mode]}, ${LAYOUT[mode]}.`}
    </div>
    <div className="advisor-choices">
      <button type="button" className="advisor-choice selected" onClick={onBack}>
        <span className="advisor-choice-label">
          <ArrowLeft size={14} /> Go back to {MODE_LABELS[madeFor]}
        </span>
        <span className="advisor-choice-help">See the results for this data</span>
      </button>
      <button type="button" className="advisor-choice" onClick={onNewTable}>
        <span className="advisor-choice-label">
          <Plus size={14} /> Start an empty {MODE_LABELS[mode]} table
        </span>
        <span className="advisor-choice-help">Makes a new project. This data stays in its own project</span>
      </button>
      <button type="button" className="advisor-choice" onClick={onUseHere}>
        <span className="advisor-choice-label">
          <Check size={14} /> Use this data in {MODE_LABELS[mode]}
        </span>
        <span className="advisor-choice-help">Only if the columns fit. The step log records it</span>
      </button>
    </div>
  </section>
);
