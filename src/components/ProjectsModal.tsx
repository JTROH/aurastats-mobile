import React, { useState } from 'react';
import { Compass, Ellipsis, FolderOpen, Plus, Trash2, X } from 'lucide-react';
import { MAIN_MODES, MORE_MODES } from '../core/modeMenu';
import type { AnalysisMode, ExperimentProject } from '../core/types';
import { UndoBar } from './UndoBar';

const MODE_NAME: Record<AnalysisMode, string> = {
  group: 'Group Comparison',
  twoway: 'Two-Factor ANOVA',
  curve: 'Dose-Response',
  linear: 'Standard Curve',
  ddct: 'qPCR ΔΔCt',
  doe: 'Factorial Screen',
  power: 'Power & Sample Size',
  spc: 'SPC & Capability',
};

/** Short names for the "new project" buttons */
const NEW_LABEL: Record<AnalysisMode, string> = {
  group: 'Group Comparison',
  twoway: 'Two-Factor',
  curve: 'Dose-Response',
  linear: 'Std Curve',
  ddct: 'qPCR ΔΔCt',
  doe: 'Factorial',
  power: 'Sample Size',
  spc: 'SPC & Cpk',
};

interface ProjectsModalProps {
  projects: ExperimentProject[];
  activeId: string;
  onSelect: (id: string) => void;
  onCreateNew: (mode: AnalysisMode) => void;
  /** Open the Method Advisor */
  onPlan?: () => void;
  onDelete: (id: string) => void;
  /** Title of the project just deleted, while it can still be brought back */
  lastDeletedTitle?: string | null;
  onUndoDelete?: () => void;
  onClose: () => void;
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({
  projects,
  activeId,
  onSelect,
  onCreateNew,
  onPlan,
  onDelete,
  lastDeletedTitle,
  onUndoDelete,
  onClose,
}) => {
  // Delete needs a second tap: the first tap asks, the second removes the project
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Saved Lab Experiments">
      <div className="modal-sheet" style={{ maxWidth: 600 }}>
        <div className="modal-header">
          <div className="card-title">
            <FolderOpen size={17} color="var(--accent)" />
            Local Lab Projects ({projects.length})
          </div>
          <button className="btn btn-icon" onClick={onClose} aria-label="Close projects">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          {lastDeletedTitle && onUndoDelete && (
            <UndoBar title={lastDeletedTitle} onUndo={onUndoDelete} style={{ marginBottom: 12 }} />
          )}
          {onPlan && (
            <button className="btn advisor-unsure" style={{ marginTop: 0, marginBottom: 10 }} onClick={onPlan}>
              <Compass size={14} /> Not sure which analysis? Plan it with the advisor
            </button>
          )}
          <div className="divider-row" style={{ marginBottom: 14 }}>
            {[...MAIN_MODES, ...(showMore ? MORE_MODES : [])].map((m, i) => (
              <button key={m} className={`btn btn-sm ${i === 0 ? 'btn-primary' : ''}`} onClick={() => onCreateNew(m)}>
                <Plus size={14} /> {NEW_LABEL[m]}
              </button>
            ))}
            {!showMore && (
              <button className="btn btn-sm" aria-expanded={false} onClick={() => setShowMore(true)}>
                <Ellipsis size={14} /> More
              </button>
            )}
          </div>

          {projects.map((p) => {
            const isActive = p.id === activeId;
            return (
              <div
                key={p.id}
                className="card"
                style={{
                  background: isActive ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  borderColor: isActive ? 'var(--accent)' : 'var(--border)',
                  cursor: 'pointer',
                  padding: 12,
                  marginBottom: 10,
                }}
                onClick={() => {
                  onSelect(p.id);
                  onClose();
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    // While asking to confirm a delete, the buttons drop to their own line
                    flexWrap: pendingDeleteId === p.id ? 'wrap' : 'nowrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    {p.sourceImageDataUrl && (
                      <img
                        src={p.sourceImageDataUrl}
                        alt=""
                        style={{
                          width: 42,
                          height: 42,
                          objectFit: 'cover',
                          borderRadius: 8,
                          border: '1px solid var(--border)',
                          flexShrink: 0,
                        }}
                      />
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontWeight: 700,
                          fontSize: 13.5,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {p.title}
                      </div>
                      <div className="helper-text">
                        {MODE_NAME[p.mode]}{' '}
                        · {p.mode === 'power' ? 'Study Plan' : `${p.columns.length} cols`} · Updated{' '}
                        {new Date(p.updatedAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  {projects.length > 1 && pendingDeleteId !== p.id && (
                    <button
                      className="btn btn-icon btn-danger"
                      style={{ flexShrink: 0 }}
                      title="Delete project"
                      aria-label={`Delete ${p.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingDeleteId(p.id);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                  {projects.length > 1 && pendingDeleteId === p.id && (
                    <div
                      role="group"
                      aria-label={`Confirm delete of ${p.title}`}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 6, width: '100%' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span className="helper-text" style={{ whiteSpace: 'nowrap' }}>
                        Delete?
                      </span>
                      <button
                        className="btn btn-danger"
                        aria-label={`Yes, delete ${p.title}`}
                        onClick={() => {
                          setPendingDeleteId(null);
                          onDelete(p.id);
                        }}
                      >
                        Delete
                      </button>
                      <button
                        className="btn"
                        aria-label="Keep project"
                        onClick={() => setPendingDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
