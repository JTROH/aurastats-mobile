import React from 'react';
import { FolderOpen, Plus, Trash2, X } from 'lucide-react';
import type { AnalysisMode, ExperimentProject } from '../core/types';

interface ProjectsModalProps {
  projects: ExperimentProject[];
  activeId: string;
  onSelect: (id: string) => void;
  onCreateNew: (mode: AnalysisMode) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({
  projects,
  activeId,
  onSelect,
  onCreateNew,
  onDelete,
  onClose,
}) => {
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
          <div className="divider-row" style={{ marginBottom: 14 }}>
            <button className="btn btn-sm btn-primary" onClick={() => onCreateNew('group')}>
              <Plus size={14} /> Group Test
            </button>
            <button className="btn btn-sm" onClick={() => onCreateNew('curve')}>
              <Plus size={14} /> 4PL / IC50
            </button>
            <button className="btn btn-sm" onClick={() => onCreateNew('linear')}>
              <Plus size={14} /> Std Curve
            </button>
            <button className="btn btn-sm" onClick={() => onCreateNew('spc')}>
              <Plus size={14} /> SPC &amp; Cpk
            </button>
            <button className="btn btn-sm" onClick={() => onCreateNew('power')}>
              <Plus size={14} /> Power Plan
            </button>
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
                    flexWrap: 'nowrap',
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
                        {p.mode === 'group'
                          ? 'Group Comparison'
                          : p.mode === 'curve'
                            ? '4PL Dose-Response'
                            : p.mode === 'spc'
                              ? 'SPC & Capability'
                              : p.mode === 'power'
                                ? 'Power & Sample Size'
                                : 'Linear Standard Curve'}{' '}
                        · {p.mode === 'power' ? 'Study Plan' : `${p.columns.length} cols`} · Updated{' '}
                        {new Date(p.updatedAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                  {projects.length > 1 && (
                    <button
                      className="btn btn-icon btn-danger"
                      style={{ flexShrink: 0 }}
                      title="Delete project"
                      aria-label={`Delete ${p.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDelete(p.id);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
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
