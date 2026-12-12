import React, { useState } from 'react';
import { ChevronDown, ChevronUp, History } from 'lucide-react';
import { describeEvent } from '../core/stepLogView';
import type { ExperimentProject } from '../core/types';

const when = (at: number) =>
  new Date(at).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * Timeline of the project's step log, oldest first. The first look at results is a divider;
 * every event after it is highlighted, because those are the changes a reviewer asks about.
 */
export const StepLogCard: React.FC<{ project: ExperimentProject }> = ({ project }) => {
  const [open, setOpen] = useState(false);
  const log = project.log ?? [];
  const after = log.filter((e) => e.afterFirstLook).length;

  return (
    <div className="card step-log-card">
      <div className="card-header">
        <div className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <History size={15} /> Step log
          <span className="step-log-count">
            {log.length} {log.length === 1 ? 'step' : 'steps'}
            {after > 0 ? ` · ${after} after first look` : ''}
          </span>
        </div>
        <button
          className="btn btn-sm"
          aria-expanded={open}
          aria-controls={`step-log-${project.id}`}
          aria-label={open ? 'Hide step log' : 'Show step log'}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      {open && (
        <ol className="step-log-list" id={`step-log-${project.id}`}>
          {log.map((e) => {
            const t = describeEvent(e);
            if (e.kind === 'first_look') {
              return (
                <li key={e.id} className="step-log-divider">
                  <div className="step-log-divider-title">
                    {t.title} · {when(e.at)}
                  </div>
                  {t.lines.map((l, i) => (
                    <div key={i} className="step-log-line">
                      {l}
                    </div>
                  ))}
                </li>
              );
            }
            return (
              <li key={e.id} className={`step-log-item ${e.afterFirstLook ? 'after-look' : ''}`}>
                <div className="step-log-head">
                  <span className="step-log-title">{t.title}</span>
                  <time className="step-log-time">{when(e.at)}</time>
                </div>
                {t.lines.map((l, i) => (
                  <div key={i} className="step-log-line">
                    {l}
                  </div>
                ))}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};
