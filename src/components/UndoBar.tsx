import React from 'react';
import { RotateCcw } from 'lucide-react';

/** "Deleted X. [Undo]" bar shown for a few seconds after a project is deleted */
export const UndoBar: React.FC<{ title: string; onUndo: () => void; style?: React.CSSProperties }> = ({ title, onUndo, style }) => (
  <div
    className="guardrail-item warn"
    role="status"
    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, ...style }}
  >
    <div className="guardrail-title" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      Deleted “{title}”.
    </div>
    <button className="btn btn-sm" style={{ flexShrink: 0 }} onClick={onUndo} aria-label={`Undo delete of ${title}`}>
      <RotateCcw size={13} /> Undo
    </button>
  </div>
);
