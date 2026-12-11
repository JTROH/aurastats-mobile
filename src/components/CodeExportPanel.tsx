import React, { useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, Share2 } from 'lucide-react';
import { generatePythonCode, generateRCode, tidyCSV, wideCSV } from '../core/codegen';
import type { AnalysisBundle } from '../core/pipeline';
import type { ExperimentProject } from '../core/types';
import { exportTextFile } from '../storage/nativeBridge';

interface CodeExportPanelProps {
  project: ExperimentProject;
  bundle: AnalysisBundle;
}

export const CodeExportPanel: React.FC<CodeExportPanelProps> = ({ project, bundle }) => {
  const [lang, setLang] = useState<'python' | 'r'>('python');
  const [copied, setCopied] = useState(false);
  const projectTitle = project.title;
  const mode = project.mode;

  const code = useMemo(
    () => (lang === 'python' ? generatePythonCode(project, bundle) : generateRCode(project, bundle)),
    [lang, project, bundle]
  );

  const safeSlug =
    projectTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'aurastats-analysis';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API fallback ignored
    }
  };

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <Code2 size={16} color="var(--accent)" />
          Reproducible Script & CSV Handoff
        </div>
        <div className="divider-row">
          <button
            className={`btn btn-sm ${lang === 'python' ? 'btn-primary' : ''}`}
            onClick={() => setLang('python')}
          >
            Python
          </button>
          <button
            className={`btn btn-sm ${lang === 'r' ? 'btn-primary' : ''}`}
            onClick={() => setLang('r')}
          >
            R
          </button>
        </div>
      </div>

      <pre className="code-pre">
        <code>{code}</code>
      </pre>

      <div className="divider-row" style={{ marginTop: 10, justifyContent: 'space-between' }}>
        <div className="divider-row">
          <button className="btn btn-sm" onClick={handleCopy}>
            {copied ? <Check size={13} color="var(--success)" /> : <Copy size={13} />}
            {copied ? 'Copied!' : 'Copy Code'}
          </button>
          <button
            className="btn btn-sm"
            onClick={() =>
              exportTextFile(
                `${safeSlug}.${lang === 'python' ? 'py' : 'R'}`,
                code,
                'text/plain;charset=utf-8'
              )
            }
          >
            <Share2 size={13} /> Export .{lang === 'python' ? 'py' : 'R'}
          </button>
        </div>

        {mode !== 'power' && (
          <div className="divider-row">
            <button
              className="btn btn-sm btn-primary"
              title="One row per measurement, with design columns and excluded values flagged with their reason (JMP, Minitab, R, Python)"
              onClick={() => exportTextFile(`${safeSlug}-tidy.csv`, tidyCSV(project), 'text/csv;charset=utf-8')}
            >
              <Download size={13} /> Tidy CSV
            </button>
            <button
              className="btn btn-sm"
              title="Columns as in the grid, excluded values blank (Prism column / grouped tables)"
              onClick={() => exportTextFile(`${safeSlug}-wide.csv`, wideCSV(project), 'text/csv;charset=utf-8')}
            >
              <Download size={13} /> Wide CSV (Prism)
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
