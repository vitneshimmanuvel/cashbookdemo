import React, { useState } from 'react';
import { X, Upload, FileSpreadsheet, Download, CheckCircle2, Loader2, AlertTriangle } from 'lucide-react';
import type { Book } from '../types';
import { apiFetch, downloadImportTemplate } from '../lib/api';

interface Props {
  open: boolean;
  businessId: string;
  book: Book;
  onClose: () => void;
  onImported: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface PreviewResponse {
  headers: string[];
  totalRows: number;
  previewRows: Record<string, string>[];
  suggestedMapping: Record<string, string>;
}

export function ImportEntriesModal({
  open,
  businessId,
  book,
  onClose,
  onImported,
  onNotify,
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [autoCreateMeta, setAutoCreateMeta] = useState(true);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ imported: number; skipped: number; errors: string[] } | null>(null);

  if (!open) return null;

  function reset() {
    setFile(null);
    setPreview(null);
    setMapping({});
    setResult(null);
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    if (!selected) return;
    setFile(selected);
    setResult(null);
    setLoading(true);
    try {
      const form = new FormData();
      form.append('file', selected);
      const data = await apiFetch<PreviewResponse>(
        `/api/businesses/${businessId}/books/${book.id}/import/preview`,
        { method: 'POST', body: form }
      );
      setPreview(data);
      setMapping(data.suggestedMapping || {});
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not preview file', 'error');
      setFile(null);
    } finally {
      setLoading(false);
    }
  }

  async function handleCommit() {
    if (!file) return;
    setLoading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('mapping', JSON.stringify(mapping));
      form.append('autoCreateMeta', String(autoCreateMeta));
      const data = await apiFetch<{ imported: number; skipped: number; errors: string[] }>(
        `/api/businesses/${businessId}/books/${book.id}/import/commit`,
        { method: 'POST', body: form }
      );
      setResult(data);
      onNotify(`Imported ${data.imported} entries into ${book.name}`);
      onImported();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setLoading(false);
    }
  }

  const customFields = Array.isArray(book.custom_fields) ? book.custom_fields : [];
  const mappingFields: Array<{ key: string; label: string; hint?: string }> = [
    { key: 'date', label: 'Date Column', hint: 'YYYY-MM-DD or DD/MM/YYYY' },
    { key: 'time', label: 'Time Column (optional)' },
    { key: 'cashIn', label: 'Cash In Column', hint: 'Use Cash In/Out OR Type + Amount' },
    { key: 'cashOut', label: 'Cash Out Column' },
    { key: 'type', label: 'Entry Type Column (in / out)' },
    { key: 'amount', label: 'Amount Column' },
    { key: 'remark', label: 'Remark / Description' },
    { key: 'category', label: 'Category' },
    { key: 'paymentMode', label: 'Payment Mode' },
    { key: 'party', label: 'Party / Contact' },
    ...customFields.map((cf) => ({ key: `custom:${cf.id}`, label: `Custom: ${cf.name}` })),
  ];

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
              Bulk Import Entries — {book.name}
            </h3>
            <p className="text-xs text-slate-500">
              Upload a CSV or Excel (.xlsx) spreadsheet and map columns directly into Neon PostgreSQL.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              reset();
              onClose();
            }}
            className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {result ? (
            <div className="p-6 rounded-2xl bg-emerald-50 border border-emerald-200 text-center space-y-3">
              <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
              <h4 className="text-lg font-bold text-emerald-900">Import Complete!</h4>
              <p className="text-sm text-emerald-800">
                Successfully imported <strong>{result.imported}</strong> entries
                {result.skipped > 0 ? ` (${result.skipped} rows skipped)` : ''}.
              </p>
              {result.errors.length > 0 && (
                <div className="text-left bg-white rounded-xl p-3 border border-amber-200 text-xs text-amber-800 space-y-1 max-h-32 overflow-y-auto">
                  <p className="font-bold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Skipped Rows:
                  </p>
                  {result.errors.map((err, i) => (
                    <p key={i}>{err}</p>
                  ))}
                </div>
              )}
              <div className="pt-2 flex justify-center gap-2">
                <button
                  type="button"
                  onClick={reset}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
                >
                  Import Another File
                </button>
                <button
                  type="button"
                  onClick={() => {
                    reset();
                    onClose();
                  }}
                  className="px-5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                >
                  Done
                </button>
              </div>
            </div>
          ) : !preview ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div>
                  <p className="text-xs font-bold text-slate-800">Need a ready-to-use spreadsheet format?</p>
                  <p className="text-[11px] text-slate-500">
                    Download the sample CSV template pre-configured with this book&apos;s columns.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => downloadImportTemplate(businessId, book.id)}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-xs font-bold text-indigo-600 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Download Template
                </button>
              </div>

              <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-2xl p-12 cursor-pointer transition text-center">
                {loading ? (
                  <>
                    <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mb-2" />
                    <p className="text-sm font-semibold text-slate-700">Reading spreadsheet...</p>
                  </>
                ) : (
                  <>
                    <Upload className="w-9 h-9 text-indigo-500 mb-3" />
                    <p className="text-sm font-bold text-slate-800">Click to select a .CSV or .XLSX file</p>
                    <p className="text-xs text-slate-500 mt-1">Supports bank exports, CashBook sheets, or custom spreadsheets</p>
                  </>
                )}
                <input
                  type="file"
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  className="hidden"
                  onChange={handleFileSelect}
                />
              </label>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-indigo-50 border border-indigo-200 text-xs">
                <span className="font-bold text-indigo-900">
                  File: {file?.name} — {preview.totalRows} row(s) detected
                </span>
                <button type="button" onClick={reset} className="font-semibold text-indigo-700 hover:underline">
                  Choose different file
                </button>
              </div>

              {/* Column Mapping Grid */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5">
                  Map Spreadsheet Columns
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {mappingFields.map((f) => (
                    <div key={f.key}>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        {f.label}
                        {f.hint && <span className="text-[10px] font-normal text-slate-400 ml-1">({f.hint})</span>}
                      </label>
                      <select
                        value={mapping[f.key] || ''}
                        onChange={(e) => setMapping((prev) => ({ ...prev, [f.key]: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                      >
                        <option value="">-- Skip / Not mapped --</option>
                        {preview.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={autoCreateMeta}
                  onChange={(e) => setAutoCreateMeta(e.target.checked)}
                  className="rounded text-indigo-600"
                />
                Automatically create missing Categories, Payment Modes, and Parties found in the file
              </label>

              {/* Sample Data Preview */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                  Preview (First {preview.previewRows.length} rows)
                </h4>
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 border-b border-slate-200">
                      <tr>
                        {preview.headers.map((h) => (
                          <th key={h} className="py-2 px-3 font-bold text-slate-600 whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {preview.previewRows.map((row, idx) => (
                        <tr key={idx}>
                          {preview.headers.map((h) => (
                            <td key={h} className="py-1.5 px-3 text-slate-700 whitespace-nowrap max-w-[180px] truncate">
                              {row[h] || '-'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {preview && !result && (
          <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
            <button
              type="button"
              onClick={reset}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
            >
              Back
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handleCommit}
              className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Import {preview.totalRows} Rows
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
