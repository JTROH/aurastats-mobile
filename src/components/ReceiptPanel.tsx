import React, { useRef, useState } from 'react';
import { CheckCircle2, FileCheck2, FileText, ShieldCheck, XCircle } from 'lucide-react';
import { buildReceipt, MAX_RECEIPT_BYTES, parseReceipt, receiptMarkdown, verifyReceipt, type VerifyReport } from '../core/receipt';
import type { ExperimentProject } from '../core/types';
import { exportTextFile } from '../storage/nativeBridge';

interface ReceiptPanelProps {
  project: ExperimentProject;
  /** Called after a receipt is exported, so the step log can record it */
  onExported: (detail: Record<string, unknown>) => void;
}

/** Full precision, so two values that differ never look the same in the mismatch table */
const fmt = (v: unknown) => (v === undefined ? '(missing)' : v === null ? 'NA' : String(v));

/** The native share sheet rejects when the user closes it; that is not an error */
const isShareCancel = (err: unknown) => err instanceof Error && /cancel/i.test(err.message);

/**
 * Analysis receipt: export one JSON file that holds the data, settings, step log, results and
 * scripts, or open someone's receipt and re-run it to check every number.
 */
export const ReceiptPanel: React.FC<ReceiptPanelProps> = ({ project, onExported }) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<(VerifyReport & { title: string; file: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  const slug =
    project.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'aurastats-analysis';

  const exportReceipt = async (kind: 'json' | 'md') => {
    setBusy(true);
    setError(null);
    try {
      const r = await buildReceipt(project);
      if (kind === 'json') {
        await exportTextFile(`${slug}.aurastats-receipt.json`, JSON.stringify(r, null, 2), 'application/json;charset=utf-8');
      } else {
        await exportTextFile(`${slug}-receipt.md`, receiptMarkdown(r), 'text/markdown;charset=utf-8');
      }
      onExported({ what: kind === 'json' ? 'receipt' : 'receipt_summary', dataSha256: r.dataSha256 });
    } catch (err) {
      if (isShareCancel(err)) return;
      setError(err instanceof Error ? err.message : 'Could not export the receipt.');
    } finally {
      setBusy(false);
    }
  };

  const onVerifyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_RECEIPT_BYTES) {
      setReport(null);
      setError(`This file is too large to be a receipt (limit ${MAX_RECEIPT_BYTES / 1024 / 1024} MB).`);
      return;
    }
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const parsed = parseReceipt(await file.text());
      if (!parsed.receipt) {
        setError(parsed.error ?? 'This file is not a receipt.');
        return;
      }
      const rep = await verifyReceipt(parsed.receipt);
      setReport({ ...rep, title: parsed.receipt.project.title, file: file.name });
    } catch {
      setError('Could not re-run this receipt. The data or settings in the file may be damaged.');
    } finally {
      setBusy(false);
    }
  };

  const mismatched = report?.rows.filter((r) => !r.match) ?? [];

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-title">
          <ShieldCheck size={16} color="var(--accent)" />
          Analysis receipt
        </div>
      </div>
      <div className="helper-text" style={{ marginBottom: 10 }}>
        One file with the data, exclusions and reasons, settings, step log, results and scripts. Anyone can open it here
        and re-run it to check every number. It is a record from this device, not tamper-proof.
      </div>

      <div className="divider-row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => exportReceipt('json')}>
          <FileCheck2 size={13} /> Export receipt (.json)
        </button>
        <button className="btn btn-sm" disabled={busy} onClick={() => exportReceipt('md')}>
          <FileText size={13} /> Summary (.md)
        </button>
        <button className="btn btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}>
          <ShieldCheck size={13} /> Verify a receipt…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          aria-label="Choose a receipt file to verify"
          onChange={onVerifyFile}
        />
      </div>

      {error && (
        <div className="guardrail-item warn" role="alert" style={{ marginTop: 10 }}>
          <div className="guardrail-title">{error}</div>
        </div>
      )}

      {report && (
        <div className={`guardrail-item ${report.ok ? 'pass' : 'warn'}`} role="status" style={{ marginTop: 10 }}>
          <div className="guardrail-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {report.ok ? <CheckCircle2 size={15} color="var(--success)" /> : <XCircle size={15} color="var(--warn)" />}
            {report.ok ? 'Match' : 'Different'}: {report.title}
          </div>
          <div className="guardrail-detail">
            <div>
              {report.rows.length - report.mismatches} of {report.rows.length} numbers match when the analysis is re-run.
            </div>
            <div>
              Data fingerprint:{' '}
              {report.dataMatch === null ? 'could not be checked here' : report.dataMatch ? 'matches' : 'does NOT match the data in the file'}
            </div>
            {!report.sameEngine && (
              <div>
                Made with engine {report.receiptEngine ?? 'unknown'}; this app runs a different engine, so small differences can be expected.
              </div>
            )}
            {mismatched.length > 0 && (
              <table className="receipt-table">
                <thead>
                  <tr>
                    <th>Number</th>
                    <th>In receipt</th>
                    <th>Re-run</th>
                  </tr>
                </thead>
                <tbody>
                  {mismatched.map((r) => (
                    <tr key={r.key}>
                      <td>{r.key}</td>
                      <td>{fmt(r.expected)}</td>
                      <td>{fmt(r.actual)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="helper-text" style={{ marginTop: 4 }}>
              File: {report.file}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
