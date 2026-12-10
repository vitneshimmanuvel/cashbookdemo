import React, { useEffect, useState } from 'react';
import {
  Building2,
  Tag,
  CreditCard,
  Lock,
  Plus,
  Trash2,
  Shield,
  DatabaseBackup,
  Download,
  Upload,
  Moon,
  Sun,
  Loader2,
} from 'lucide-react';
import type { Business, Category, PaymentMode, User } from '../types';
import { apiFetch, downloadBusinessBackup } from '../lib/api';

interface Props {
  user: User;
  business: Business;
  categories: Category[];
  paymentModes: PaymentMode[];
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onUserUpdated: (user: User) => void;
  onBusinessUpdated: () => void;
  onMetaUpdated: () => void;
  onBooksChanged: () => void;
  onLockNow: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function SettingsView({
  user,
  business,
  categories,
  paymentModes,
  darkMode,
  onToggleDarkMode,
  onUserUpdated,
  onBusinessUpdated,
  onMetaUpdated,
  onBooksChanged,
  onLockNow,
  onNotify,
}: Props) {
  const [bizName, setBizName] = useState(business.name);
  const [bizCategory, setBizCategory] = useState(business.category);
  const [bizCurrency, setBizCurrency] = useState(business.currency);
  const [bizGstin, setBizGstin] = useState(business.gstin || '');
  const [bizPhone, setBizPhone] = useState(business.phone || '');
  const [bizAddress, setBizAddress] = useState(business.address || '');

  const [newCatName, setNewCatName] = useState('');
  const [newCatType, setNewCatType] = useState<'in' | 'out' | 'both'>('both');
  const [newCatColor, setNewCatColor] = useState('#4f46e5');

  const [newModeName, setNewModeName] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [replaceOnRestore, setReplaceOnRestore] = useState(false);

  useEffect(() => {
    setBizName(business.name);
    setBizCategory(business.category);
    setBizCurrency(business.currency);
    setBizGstin(business.gstin || '');
    setBizPhone(business.phone || '');
    setBizAddress(business.address || '');
  }, [business]);

  const canManage = business.role === 'owner' || business.role === 'partner';

  async function saveBusiness(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/businesses/${business.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: bizName,
          category: bizCategory,
          currency: bizCurrency,
          gstin: bizGstin,
          phone: bizPhone,
          address: bizAddress,
        }),
      });
      onNotify('Business profile & PDF header details saved');
      onBusinessUpdated();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update business', 'error');
    }
  }

  async function handleBackupDownload() {
    try {
      await downloadBusinessBackup(business.id);
      onNotify('Full JSON business backup downloaded');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Backup download failed', 'error');
    }
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (
      replaceOnRestore &&
      !window.confirm(
        'Replace Existing is ON — this will wipe current books, entries, parties, and reminders in this business and replace them with the backup. Continue?'
      )
    ) {
      e.target.value = '';
      return;
    }

    setRestoring(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await apiFetch<{ restored: { books: number; entries: number; reminders: number } }>(
        `/api/businesses/${business.id}/restore`,
        {
          method: 'POST',
          body: JSON.stringify({ ...parsed, replaceExisting: replaceOnRestore }),
        }
      );
      onNotify(
        `Restored ${res.restored.books} book(s), ${res.restored.entries} entries, and ${res.restored.reminders} reminder(s)`
      );
      onMetaUpdated();
      onBooksChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid backup JSON file', 'error');
    } finally {
      setRestoring(false);
      e.target.value = '';
    }
  }

  async function addCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!newCatName.trim()) return;
    try {
      await apiFetch(`/api/businesses/${business.id}/categories`, {
        method: 'POST',
        body: JSON.stringify({ name: newCatName.trim(), type: newCatType, color: newCatColor }),
      });
      setNewCatName('');
      onMetaUpdated();
      onNotify('Category added');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add category', 'error');
    }
  }

  async function deleteCategory(id: string) {
    try {
      await apiFetch(`/api/businesses/${business.id}/categories/${id}`, { method: 'DELETE' });
      onMetaUpdated();
      onNotify('Category deleted');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete category', 'error');
    }
  }

  async function addPaymentMode(e: React.FormEvent) {
    e.preventDefault();
    if (!newModeName.trim()) return;
    try {
      await apiFetch(`/api/businesses/${business.id}/payment-modes`, {
        method: 'POST',
        body: JSON.stringify({ name: newModeName.trim() }),
      });
      setNewModeName('');
      onMetaUpdated();
      onNotify('Payment mode added');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add payment mode', 'error');
    }
  }

  async function deletePaymentMode(id: string) {
    try {
      await apiFetch(`/api/businesses/${business.id}/payment-modes/${id}`, { method: 'DELETE' });
      onMetaUpdated();
      onNotify('Payment mode deleted');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete payment mode', 'error');
    }
  }

  async function handleSavePin(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{4}$/.test(pinInput)) {
      onNotify('App Lock PIN must be exactly 4 digits', 'error');
      return;
    }
    try {
      const res = await apiFetch<{ hasPin: boolean }>('/api/auth/pin', {
        method: 'POST',
        body: JSON.stringify({ pin: pinInput }),
      });
      setPinInput('');
      onUserUpdated({ ...user, hasPin: res.hasPin });
      onNotify('4-digit App Lock PIN enabled');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to set PIN', 'error');
    }
  }

  async function handleClearPin() {
    try {
      await apiFetch('/api/auth/pin', { method: 'POST', body: JSON.stringify({ pin: null }) });
      onUserUpdated({ ...user, hasPin: false });
      onNotify('App Lock PIN removed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove PIN', 'error');
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Business Profile + PDF Header Details */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
        <h3 className="font-bold text-slate-900 flex items-center gap-2 mb-4">
          <Building2 className="w-5 h-5 text-indigo-600" /> Business Profile & Statement Header
        </h3>
        <form onSubmit={saveBusiness} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Business Name</label>
            <input
              required
              disabled={!canManage}
              value={bizName}
              onChange={(e) => setBizName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm disabled:opacity-60"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Industry / Category</label>
              <input
                disabled={!canManage}
                value={bizCategory}
                onChange={(e) => setBizCategory(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Currency</label>
              <select
                disabled={!canManage}
                value={bizCurrency}
                onChange={(e) => setBizCurrency(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white disabled:opacity-60"
              >
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
                <option value="EUR">EUR (€)</option>
                <option value="GBP">GBP (£)</option>
                <option value="AED">AED</option>
                <option value="SGD">SGD (S$)</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">GSTIN / Tax ID (PDF Header)</label>
              <input
                disabled={!canManage}
                value={bizGstin}
                onChange={(e) => setBizGstin(e.target.value)}
                placeholder="e.g. 27AABCU9603R1ZM"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs disabled:opacity-60"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Business Phone</label>
              <input
                disabled={!canManage}
                value={bizPhone}
                onChange={(e) => setBizPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs disabled:opacity-60"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Business Address (PDF Header)</label>
            <input
              disabled={!canManage}
              value={bizAddress}
              onChange={(e) => setBizAddress(e.target.value)}
              placeholder="Shop #12, MG Road, Bengaluru"
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-xs disabled:opacity-60"
            />
          </div>
          {canManage && (
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold"
            >
              Save Business Details
            </button>
          )}
        </form>
      </div>

      {/* Security (PIN) + Appearance + Full Backup & Restore */}
      <div className="space-y-6">
        {/* Appearance & App Lock PIN */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-4">
          <div className="flex items-center justify-between pb-4 border-b border-slate-100">
            <div>
              <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
                {darkMode ? <Moon className="w-4 h-4 text-indigo-400" /> : <Sun className="w-4 h-4 text-amber-500" />}
                Appearance Theme
              </h3>
              <p className="text-xs text-slate-500">Switch between Light and Dark mode across all screens.</p>
            </div>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? 'Light Mode' : 'Dark Mode'}
            </button>
          </div>

          <div>
            <h3 className="font-bold text-slate-900 flex items-center gap-2 mb-1 text-sm">
              <Lock className="w-4 h-4 text-indigo-600" /> App Lock Security (4-Digit PIN)
            </h3>
            <p className="text-xs text-slate-500 mb-3">
              Protect sensitive financial books when stepping away from your counter.
            </p>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <Shield className={`w-5 h-5 ${user.hasPin ? 'text-emerald-600' : 'text-slate-400'}`} />
                <div>
                  <p className="text-xs font-bold text-slate-800">
                    {user.hasPin ? 'App PIN Lock is Active' : 'No PIN Configured'}
                  </p>
                  <p className="text-[11px] text-slate-500">Account: {user.email}</p>
                </div>
              </div>
              {user.hasPin && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onLockNow}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold"
                  >
                    Lock Now
                  </button>
                  <button
                    type="button"
                    onClick={handleClearPin}
                    className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 text-xs font-bold"
                  >
                    Disable
                  </button>
                </div>
              )}
            </div>
            <form onSubmit={handleSavePin} className="flex items-center gap-2.5">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder={user.hasPin ? 'Enter new 4-digit PIN' : 'Set 4-digit PIN'}
                className="flex-1 px-3.5 py-2 rounded-xl border border-slate-300 text-sm tracking-widest"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                {user.hasPin ? 'Change PIN' : 'Enable PIN'}
              </button>
            </form>
          </div>
        </div>

        {/* Full JSON Backup & Restore */}
        {canManage && (
          <div className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-3">
            <h3 className="font-bold text-slate-900 flex items-center gap-2 text-sm">
              <DatabaseBackup className="w-5 h-5 text-emerald-600" /> Full Business Backup & Restore (JSON)
            </h3>
            <p className="text-xs text-slate-500">
              Download a complete portable JSON archive of all books, custom fields, entries, categories, payment modes,
              parties, and reminders — or restore a previous backup into Neon PostgreSQL.
            </p>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleBackupDownload}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" /> Download Full Backup (.json)
              </button>

              {business.role === 'owner' && (
                <label className="px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                  {restoring ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                  {restoring ? 'Restoring...' : 'Restore from JSON'}
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    disabled={restoring}
                    onChange={handleRestoreFile}
                  />
                </label>
              )}
            </div>

            {business.role === 'owner' && (
              <label className="inline-flex items-center gap-2 text-[11px] text-slate-500 pt-1">
                <input
                  type="checkbox"
                  checked={replaceOnRestore}
                  onChange={(e) => setReplaceOnRestore(e.target.checked)}
                  className="rounded text-rose-600"
                />
                Replace existing books & entries on restore (leave unchecked to safely restore alongside existing books)
              </label>
            )}
          </div>
        )}
      </div>

      {/* Custom Categories */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
        <h3 className="font-bold text-slate-900 flex items-center gap-2 mb-4">
          <Tag className="w-5 h-5 text-indigo-600" /> Categories ({categories.length})
        </h3>
        <form onSubmit={addCategory} className="flex flex-wrap items-center gap-2 mb-4">
          <input
            value={newCatName}
            onChange={(e) => setNewCatName(e.target.value)}
            placeholder="Add category (e.g. Packaging)"
            className="flex-1 min-w-[160px] px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
          <select
            value={newCatType}
            onChange={(e) => setNewCatType(e.target.value as 'in' | 'out' | 'both')}
            className="px-2.5 py-2 rounded-xl border border-slate-300 text-xs bg-white"
          >
            <option value="both">Both</option>
            <option value="in">Cash In</option>
            <option value="out">Cash Out</option>
          </select>
          <input
            type="color"
            value={newCatColor}
            onChange={(e) => setNewCatColor(e.target.value)}
            className="w-9 h-9 rounded-lg border border-slate-200 cursor-pointer"
          />
          <button
            type="submit"
            className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </form>

        <div className="flex flex-wrap gap-2 max-h-60 overflow-y-auto">
          {categories.map((c) => (
            <span
              key={c.id}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
            >
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
              {c.name}
              {canManage && (
                <button
                  type="button"
                  onClick={() => deleteCategory(c.id)}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      </div>

      {/* Payment Modes */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
        <h3 className="font-bold text-slate-900 flex items-center gap-2 mb-4">
          <CreditCard className="w-5 h-5 text-indigo-600" /> Payment Modes ({paymentModes.length})
        </h3>
        <form onSubmit={addPaymentMode} className="flex items-center gap-2 mb-4">
          <input
            value={newModeName}
            onChange={(e) => setNewModeName(e.target.value)}
            placeholder="Add payment mode (e.g. Paytm, NEFT, Razorpay)"
            className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs"
          />
          <button
            type="submit"
            className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </form>
        <div className="flex flex-wrap gap-2">
          {paymentModes.map((m) => (
            <span
              key={m.id}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700"
            >
              {m.name}
              {canManage && (
                <button
                  type="button"
                  onClick={() => deletePaymentMode(m.id)}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
