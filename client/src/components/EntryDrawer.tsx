import React, { useEffect, useState } from 'react';
import { X, Calculator, Paperclip, Trash2, Plus, Loader2, FileText } from 'lucide-react';
import type { AttachmentItem, Book, Category, Entry, Party, PaymentMode } from '../types';
import { currentTimeHHMM, evaluateAmountExpression, formatMoney, todayISO } from '../lib/format';
import { apiFetch, uploadReceipt } from '../lib/api';

interface Props {
  open: boolean;
  businessId: string;
  book: Book;
  currency: string;
  initialType: 'in' | 'out';
  editingEntry: Entry | null;
  categories: Category[];
  paymentModes: PaymentMode[];
  parties: Party[];
  onClose: () => void;
  onSaved: () => void;
  onMetaUpdated: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function EntryDrawer({
  open,
  businessId,
  book,
  currency,
  initialType,
  editingEntry,
  categories,
  paymentModes,
  parties,
  onClose,
  onSaved,
  onMetaUpdated,
  onNotify,
}: Props) {
  const [type, setType] = useState<'in' | 'out'>(initialType);
  const [amountInput, setAmountInput] = useState('');
  const [entryDate, setEntryDate] = useState(todayISO());
  const [entryTime, setEntryTime] = useState(currentTimeHHMM());
  const [remark, setRemark] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paymentModeId, setPaymentModeId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const fs = book.field_settings || {};
  const partyCfg = { enabled: fs.party?.enabled !== false, required: Boolean(fs.party?.required), label: fs.party?.label || 'Party' };
  const catCfg = { enabled: fs.category?.enabled !== false, required: Boolean(fs.category?.required), label: fs.category?.label || 'Category' };
  const modeCfg = { enabled: fs.paymentMode?.enabled !== false, required: Boolean(fs.paymentMode?.required), label: fs.paymentMode?.label || 'Payment Mode' };
  const remarkCfg = { enabled: fs.remark?.enabled !== false, required: Boolean(fs.remark?.required) };
  const attachmentsEnabled = fs.attachments?.enabled !== false;
  const customFields = Array.isArray(book.custom_fields) ? book.custom_fields : [];

  useEffect(() => {
    if (!open) return;
    if (editingEntry) {
      setType(editingEntry.type);
      setAmountInput(String(editingEntry.amount));
      setEntryDate(editingEntry.entry_date);
      setEntryTime(editingEntry.entry_time || '12:00');
      setRemark(editingEntry.remark || '');
      setCategoryId(editingEntry.category_id || '');
      setPaymentModeId(editingEntry.payment_mode_id || '');
      setPartyId(editingEntry.party_id || '');
      const existingAtts =
        Array.isArray(editingEntry.attachments) && editingEntry.attachments.length > 0
          ? editingEntry.attachments
          : editingEntry.attachment_url
          ? [{ url: editingEntry.attachment_url, name: editingEntry.attachment_name || 'Receipt' }]
          : [];
      setAttachments(existingAtts);
      setCustomValues(editingEntry.custom_values || {});
    } else {
      setType(initialType);
      setAmountInput('');
      setEntryDate(todayISO());
      setEntryTime(currentTimeHHMM());
      setRemark('');
      setCategoryId('');
      setPaymentModeId(paymentModes.find((m) => m.name === 'Cash')?.id || paymentModes[0]?.id || '');
      setPartyId('');
      setAttachments([]);
      setCustomValues({});
    }
  }, [open, editingEntry, initialType, paymentModes]);

  if (!open) return null;

  const computedAmount = evaluateAmountExpression(amountInput);
  const hasMathExpression = /[+\-*/()]/.test(amountInput);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const remaining = Math.max(0, 4 - attachments.length);
    const toUpload = files.slice(0, remaining);
    if (toUpload.length === 0) {
      onNotify('Maximum 4 receipt attachments per entry', 'error');
      return;
    }

    setUploading(true);
    try {
      const uploadedItems: AttachmentItem[] = [];
      for (const file of toUpload) {
        const uploaded = await uploadReceipt(file);
        uploadedItems.push({ url: uploaded.url, name: uploaded.name, size: uploaded.size });
      }
      setAttachments((prev) => [...prev, ...uploadedItems].slice(0, 4));
      onNotify(`Attached ${uploadedItems.length} file(s)`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Receipt upload failed', 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function quickAddCategory() {
    const name = window.prompt(`New ${catCfg.label} name:`);
    if (!name?.trim()) return;
    try {
      const res = await apiFetch<{ category: Category }>(`/api/businesses/${businessId}/categories`, {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), type }),
      });
      onMetaUpdated();
      setCategoryId(res.category.id);
      onNotify(`Category "${res.category.name}" added`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add category', 'error');
    }
  }

  async function quickAddMode() {
    const name = window.prompt(`New ${modeCfg.label} (e.g. Paytm, NEFT, Petty Cash):`);
    if (!name?.trim()) return;
    try {
      const res = await apiFetch<{ paymentMode: PaymentMode }>(`/api/businesses/${businessId}/payment-modes`, {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() }),
      });
      onMetaUpdated();
      setPaymentModeId(res.paymentMode.id);
      onNotify(`Payment mode "${res.paymentMode.name}" added`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add mode', 'error');
    }
  }

  async function quickAddParty() {
    const name = window.prompt(`New ${partyCfg.label} name:`);
    if (!name?.trim()) return;
    try {
      const res = await apiFetch<{ party: Party }>(`/api/businesses/${businessId}/parties`, {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), type: type === 'in' ? 'customer' : 'supplier' }),
      });
      onMetaUpdated();
      setPartyId(res.party.id);
      onNotify(`Party "${res.party.name}" created`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add party', 'error');
    }
  }

  async function handleSave(addAnother: boolean) {
    if (!computedAmount || computedAmount <= 0) {
      onNotify('Please enter a valid positive amount (you can also use math like 250+150)', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        type,
        amount: computedAmount,
        entryDate,
        entryTime,
        remark,
        categoryId: catCfg.enabled ? categoryId || null : null,
        paymentModeId: modeCfg.enabled ? paymentModeId || null : null,
        partyId: partyCfg.enabled ? partyId || null : null,
        attachments: attachmentsEnabled ? attachments : [],
        customValues,
      };

      if (editingEntry) {
        await apiFetch(`/api/businesses/${businessId}/entries/${editingEntry.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('Entry updated');
      } else {
        await apiFetch(`/api/businesses/${businessId}/books/${book.id}/entries`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify(type === 'in' ? 'Cash In recorded' : 'Cash Out recorded');
      }

      onSaved();
      if (addAnother && !editingEntry) {
        setAmountInput('');
        setRemark('');
        setAttachments([]);
        setCustomValues({});
        setEntryTime(currentTimeHHMM());
      } else {
        onClose();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save entry', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/50 backdrop-blur-[1px]">
      <div className="w-full max-w-lg bg-white h-full shadow-2xl flex flex-col">
        {/* Header */}
        <div
          className={`px-6 py-4 flex items-center justify-between border-b ${
            type === 'in' ? 'bg-emerald-50/80 border-emerald-200/70' : 'bg-rose-50/80 border-rose-200/70'
          }`}
        >
          <div>
            <h3 className={`text-lg font-bold ${type === 'in' ? 'text-emerald-800' : 'text-rose-800'}`}>
              {editingEntry ? 'Edit Entry' : type === 'in' ? 'Add Cash In Entry' : 'Add Cash Out Entry'}
            </h3>
            <p className="text-xs text-slate-500">Supports quick math expressions (e.g. 450*3+120)</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-white/70 text-slate-500"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Type Switcher */}
          <div className="grid grid-cols-2 gap-2.5 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setType('in')}
              className={`py-2.5 rounded-lg text-sm font-bold transition ${
                type === 'in'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-emerald-700'
              }`}
            >
              + Cash In
            </button>
            <button
              type="button"
              onClick={() => setType('out')}
              className={`py-2.5 rounded-lg text-sm font-bold transition ${
                type === 'out'
                  ? 'bg-rose-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-rose-700'
              }`}
            >
              - Cash Out
            </button>
          </div>

          {/* Amount + Mini Calculator */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700">Amount *</label>
              {hasMathExpression && computedAmount !== null && (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md">
                  <Calculator className="w-3 h-3" /> = {formatMoney(computedAmount, currency)}
                </span>
              )}
            </div>
            <input
              autoFocus
              required
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="0.00 (or type 500+250)"
              className={`w-full px-4 py-3 text-xl font-bold rounded-xl border-2 focus:outline-none transition ${
                type === 'in'
                  ? 'border-emerald-200 focus:border-emerald-500 text-emerald-700'
                  : 'border-rose-200 focus:border-rose-500 text-rose-700'
              }`}
            />
          </div>

          {/* Date & Time */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Time</label>
              <input
                type="time"
                value={entryTime}
                onChange={(e) => setEntryTime(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Remark */}
          {remarkCfg.enabled && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Remark / Description {remarkCfg.required ? '*' : ''}
              </label>
              <input
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="e.g. Invoice #1092, Counter cash sales, Electricity bill"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          )}

          {/* Party */}
          {partyCfg.enabled && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700">
                  {partyCfg.label} {partyCfg.required ? '*' : ''}
                </label>
                <button
                  type="button"
                  onClick={quickAddParty}
                  className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-0.5"
                >
                  <Plus className="w-3 h-3" /> Quick Add
                </button>
              </div>
              <select
                value={partyId}
                onChange={(e) => setPartyId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">No {partyCfg.label.toLowerCase()} linked</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.type})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Category & Payment Mode */}
          {(catCfg.enabled || modeCfg.enabled) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {catCfg.enabled && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">
                      {catCfg.label} {catCfg.required ? '*' : ''}
                    </label>
                    <button
                      type="button"
                      onClick={quickAddCategory}
                      className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  </div>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">Uncategorized</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {modeCfg.enabled && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-semibold text-slate-700">
                      {modeCfg.label} {modeCfg.required ? '*' : ''}
                    </label>
                    <button
                      type="button"
                      onClick={quickAddMode}
                      className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" /> Add
                    </button>
                  </div>
                  <select
                    value={paymentModeId}
                    onChange={(e) => setPaymentModeId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">Select mode</option>
                    {paymentModes.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Custom Fields configured for this Book */}
          {customFields.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Custom Fields</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {customFields.map((cf) => (
                  <div key={cf.id}>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {cf.name} {cf.required ? '*' : ''}
                    </label>
                    {cf.type === 'select' ? (
                      <select
                        value={customValues[cf.id] || ''}
                        onChange={(e) =>
                          setCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
                        }
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                      >
                        <option value="">Select {cf.name}</option>
                        {(cf.options || []).map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type={cf.type === 'number' ? 'number' : 'text'}
                        value={customValues[cf.id] || ''}
                        onChange={(e) =>
                          setCustomValues((prev) => ({ ...prev, [cf.id]: e.target.value }))
                        }
                        placeholder={`Enter ${cf.name}`}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Multiple Bill / Receipt Attachments (up to 4) */}
          {attachmentsEnabled && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Bill / Receipt Attachments ({attachments.length}/4 — PNG, JPG, PDF, max 5MB each)
              </label>

              {attachments.length > 0 && (
                <div className="grid grid-cols-2 gap-2.5 mb-2.5">
                  {attachments.map((att, idx) => (
                    <div
                      key={`${att.url}-${idx}`}
                      className="border border-slate-200 rounded-xl p-2.5 flex items-center justify-between gap-2 bg-slate-50"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {att.url.endsWith('.pdf') ? (
                          <FileText className="w-7 h-7 text-rose-500 shrink-0" />
                        ) : (
                          <img
                            src={att.url}
                            alt={att.name}
                            className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold text-slate-800 truncate">{att.name}</p>
                          <a
                            href={att.url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[10px] text-indigo-600 hover:underline"
                          >
                            View
                          </a>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {attachments.length < 4 && (
                <label className="flex items-center justify-center gap-2 border-2 border-dashed border-slate-300 hover:border-indigo-400 rounded-xl p-3.5 cursor-pointer text-xs font-semibold text-slate-500 hover:text-indigo-600 transition">
                  {uploading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Uploading receipt(s)...
                    </>
                  ) : (
                    <>
                      <Paperclip className="w-4 h-4" /> Attach bill or invoice ({4 - attachments.length} slot
                      {4 - attachments.length > 1 ? 's' : ''} left)
                    </>
                  )}
                  <input
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp,application/pdf"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                </label>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          {!editingEntry && (
            <button
              type="button"
              disabled={saving}
              onClick={() => handleSave(true)}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold disabled:opacity-60"
            >
              Save & Add New
            </button>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => handleSave(false)}
            className={`px-6 py-2.5 rounded-xl text-white text-sm font-bold shadow-sm transition disabled:opacity-60 ${
              type === 'in' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {saving ? 'Saving...' : editingEntry ? 'Update Entry' : 'Save Entry'}
          </button>
        </div>
      </div>
    </div>
  );
}
