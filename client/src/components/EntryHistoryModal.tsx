import React, { useEffect, useState } from 'react';
import { X, History, ArrowRight } from 'lucide-react';
import type { Entry, EntryRevision } from '../types';
import { apiFetch } from '../lib/api';
import { formatMoney } from '../lib/format';

interface Props {
  businessId: string;
  currency: string;
  entry: Entry | null;
  onClose: () => void;
}

export function EntryHistoryModal({ businessId, currency, entry, onClose }: Props) {
  const [revisions, setRevisions] = useState<EntryRevision[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!entry) return;
    setLoading(true);
    apiFetch<{ revisions: EntryRevision[] }>(
      `/api/businesses/${businessId}/entries/${entry.id}/history`
    )
      .then((res) => setRevisions(res.revisions))
      .catch(() => setRevisions([]))
      .finally(() => setLoading(false));
  }, [businessId, entry]);

  if (!entry) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-xl max-h-[85vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-indigo-600" /> Entry Edit History
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {entry.remark || 'Entry'} — {entry.type === 'in' ? '+' : '-'}
              {formatMoney(entry.amount, currency)}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <p className="py-10 text-center text-sm text-slate-400">Loading revision history...</p>
          ) : revisions.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              <p className="font-semibold text-slate-600">No edit revisions recorded yet</p>
              <p className="text-xs mt-1">
                Created by {entry.created_by_name} on{' '}
                {new Date(entry.created_at).toLocaleString('en-IN')}
              </p>
            </div>
          ) : (
            <div className="relative pl-5 border-l-2 border-indigo-100 space-y-5">
              {revisions.map((rev) => {
                const diffEntries = Object.entries(rev.changes || {});
                return (
                  <div key={rev.id} className="relative">
                    <span className="w-3 h-3 rounded-full bg-indigo-600 ring-4 ring-white absolute -left-[27px] top-1" />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900">{rev.edited_by_name}</span>
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">
                          {rev.action}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {new Date(rev.created_at).toLocaleString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    {diffEntries.length > 0 && (
                      <div className="mt-2 rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-xs">
                        {diffEntries.map(([field, delta]) => (
                          <div key={field} className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold capitalize text-slate-600 min-w-[85px]">
                              {field}:
                            </span>
                            {delta.before !== null && delta.before !== undefined && (
                              <>
                                <span className="line-through text-rose-500">
                                  {typeof delta.before === 'object'
                                    ? JSON.stringify(delta.before)
                                    : String(delta.before)}
                                </span>
                                <ArrowRight className="w-3 h-3 text-slate-400" />
                              </>
                            )}
                            <span className="font-semibold text-emerald-700">
                              {typeof delta.after === 'object'
                                ? JSON.stringify(delta.after)
                                : String(delta.after)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
