import React, { useMemo, useState } from 'react';
import { Check, Code2, Copy, Download, Share2 } from 'lucide-react';
import { generatePythonCode, generateRCode } from '../core/codegen';
import { columnsToCSV } from '../core/csv';
import type {
  AnalysisMode,
  DataColumn,
  GroupAnalysisReport,
  GroupTestChoice,
  PowerConfig,
  SpcConfig,
} from '../core/types';
import { exportTextFile } from '../storage/nativeBridge';

interface CodeExportPanelProps {
  projectTitle: string;
  mode: AnalysisMode;
  columns: DataColumn[];
  testChoice: GroupTestChoice;
  groupReport: GroupAnalysisReport | null;
  spcConfig?: SpcConfig;
  powerConfig?: PowerConfig;
}

export const CodeExportPanel: React.FC<CodeExportPanelProps> = ({
  projectTitle,
  mode,
  columns,
  testChoice,
  groupReport,
  spcConfig,
  powerConfig,
}) => {
  const [lang, setLang] = useState<'python' | 'r'>('python');
  const [copied, setCopied] = useState(false);

  const code = useMemo(
    () =>
      lang === 'python'
        ? generatePythonCode(mode, columns, testChoice, groupReport, spcConfig, powerConfig)
        : generateRCode(mode, columns, testChoice, groupReport, spcConfig, powerConfig),
    [lang, mode, columns, testChoice, groupReport, spcConfig, powerConfig]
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
            Python (SciPy)
          </button>
          <button
            className={`btn btn-sm ${lang === 'r' ? 'btn-primary' : ''}`}
            onClick={() => setLang('r')}
          >
            R (stats/drc)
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

        <button
          className="btn btn-sm btn-primary"
          onClick={() =>
            exportTextFile(
              `${safeSlug}.csv`,
              columnsToCSV(columns, false),
              'text/csv;charset=utf-8'
            )
          }
        >
          <Download size={13} /> Export Clean CSV
        </button>
      </div>
    </div>
  );
};
