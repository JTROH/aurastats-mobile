import React from 'react';
import { ChevronDown, ChevronUp, Ellipsis, FlaskConical, Gauge, Lock } from 'lucide-react';
import type { AnalysisMode } from '../core/types';

const MORE_ANALYSES: { mode: AnalysisMode; label: string; help: string; Icon: React.ComponentType<{ size?: number }> }[] = [
  { mode: 'doe', label: 'Factorial Screen (DoE)', help: 'Find which of several factors matter', Icon: FlaskConical },
  { mode: 'spc', label: 'SPC & Cpk', help: 'Monitor a process against spec limits', Icon: Gauge },
];

interface MoreToolsProps {
  /** Wide screens only: the section is folded until it is opened. Phones show it as its own tab. */
  open: boolean;
  onToggle: () => void;
  activeMode: AnalysisMode;
  onPickMode: (mode: AnalysisMode) => void;
  /** A locked plan is shown at the top of the data page, not here */
  planLocked: boolean;
  /** Plan lock, step log and receipt cards */
  children: React.ReactNode;
}

/** The less-used parts of the app, in one place */
export const MoreTools: React.FC<MoreToolsProps> = ({ open, onToggle, activeMode, onPickMode, planLocked, children }) => (
  <>
    <button type="button" className="more-toggle" aria-expanded={open} aria-controls="more-body" onClick={onToggle}>
      <Ellipsis size={16} />
      <span className="more-toggle-title">More</span>
      <span className="helper-text">Factorial Screen, SPC & Cpk, plan lock, step log, receipt</span>
      {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
    </button>
    <div id="more-body" className={`more-body ${open ? '' : 'closed'}`}>
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <FlaskConical size={16} color="var(--accent)" />
            More analyses
          </div>
        </div>
        <div className="advisor-choices" style={{ marginTop: 0 }}>
          {MORE_ANALYSES.map(({ mode, label, help, Icon }) => (
            <button
              key={mode}
              type="button"
              className={`advisor-choice ${activeMode === mode ? 'selected' : ''}`}
              aria-pressed={activeMode === mode}
              onClick={() => onPickMode(mode)}
            >
              <span className="advisor-choice-label">
                <Icon size={14} /> {label}
              </span>
              <span className="advisor-choice-help">{help}</span>
            </button>
          ))}
        </div>
      </div>
      {planLocked && (
        <div className="card">
          <div className="helper-text more-note">
            <Lock size={14} />
            <span>Your analysis plan is locked. It is at the top of the data page.</span>
          </div>
        </div>
      )}
      {children}
    </div>
  </>
);
