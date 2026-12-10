import React, { useCallback, useEffect, useState } from 'react';
import { X, Sliders, Shield, Plus, Trash2, Save, Lock } from 'lucide-react';
import type {
  Book,
  BookCustomField,
  BookFieldSettings,
  BookMemberPermissionRow,
  BookRole,
} from '../types';
import { apiFetch } from '../lib/api';

interface Props {
  open: boolean;
  businessId: string;
  book: Book;
  onClose: () => void;
  onUpdated: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const DEFAULT_FIELDS: BookFieldSettings = {
  party: { enabled: true, required: false, label: 'Party' },
  category: { enabled: true, required: false, label: 'Category' },
  paymentMode: { enabled: true, required: false, label: 'Payment Mode' },
  remark: { enabled: true, required: false },
  attachments: { enabled: true },
};

export function BookSettingsModal({
  open,
  businessId,
  book,
  onClose,
  onUpdated,
  onNotify,
}: Props) {
  const [tab, setTab] = useState<'fields' | 'permissions'>('fields');
  const [saving, setSaving] = useState(false);

  // Field Settings & Custom Fields
  const [requireApproval, setRequireApproval] = useState(book.require_approval);
  const [backdatedHours, setBackdatedHours] = useState<string>(
    book.backdated_edit_hours === null || book.backdated_edit_hours === undefined
      ? ''
      : String(book.backdated_edit_hours)
  );
  const [fieldSettings, setFieldSettings] = useState<BookFieldSettings>(DEFAULT_FIELDS);
  const [customFields, setCustomFields] = useState<BookCustomField[]>([]);

  // New custom field builder
  const [cfName, setCfName] = useState('');
  const [cfType, setCfType] = useState<'text' | 'number' | 'select'>('text');
  const [cfRequired, setCfRequired] = useState(false);
  const [cfOptions, setCfOptions] = useState('');

  // Permissions state
  const [memberPerms, setMemberPerms] = useState<BookMemberPermissionRow[]>([]);
  const [loadingPerms, setLoadingPerms] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRequireApproval(book.require_approval);
    setBackdatedHours(
      book.backdated_edit_hours === null || book.backdated_edit_hours === undefined
        ? ''
        : String(book.backdated_edit_hours)
    );
    setFieldSettings({
      party: { ...DEFAULT_FIELDS.party!, ...(book.field_settings?.party || {}) },
      category: { ...DEFAULT_FIELDS.category!, ...(book.field_settings?.category || {}) },
      paymentMode: { ...DEFAULT_FIELDS.paymentMode!, ...(book.field_settings?.paymentMode || {}) },
      remark: { ...DEFAULT_FIELDS.remark!, ...(book.field_settings?.remark || {}) },
      attachments: { ...DEFAULT_FIELDS.attachments!, ...(book.field_settings?.attachments || {}) },
    });
    setCustomFields(Array.isArray(book.custom_fields) ? book.custom_fields : []);
  }, [open, book]);

  const loadPermissions = useCallback(async () => {
    setLoadingPerms(true);
    try {
      const res = await apiFetch<{ permissions: BookMemberPermissionRow[] }>(
        `/api/businesses/${businessId}/books/${book.id}/permissions`
      );
      setMemberPerms(res.permissions);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load permissions', 'error');
    } finally {
      setLoadingPerms(false);
    }
  }, [businessId, book.id, onNotify]);

  useEffect(() => {
    if (open && tab === 'permissions') {
      void loadPermissions();
    }
  }, [open, tab, loadPermissions]);

  if (!open) return null;

  function addCustomField() {
    const trimmed = cfName.trim();
    if (!trimmed) return;
    const id = `cf_${Date.now()}_${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 20)}`;
    const options =
      cfType === 'select'
        ? cfOptions
            .split(',')
            .map((o) => o.trim())
            .filter(Boolean)
        : [];
    setCustomFields((prev) => [
      ...prev,
      { id, name: trimmed, type: cfType, required: cfRequired, options },
    ]);
    setCfName('');
    setCfType('text');
    setCfRequired(false);
    setCfOptions('');
  }

  async function saveFieldSettings() {
    setSaving(true);
    try {
      await apiFetch(`/api/businesses/${businessId}/books/${book.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          requireApproval,
          backdatedEditHours: backdatedHours === '' ? null : Number(backdatedHours),
          fieldSettings,
          customFields,
        }),
      });
      onNotify('Book settings & custom fields saved');
      onUpdated();
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save book settings', 'error');
    } finally {
      setSaving(false);
    }
  }

  function updateLocalPerm(memberId: string, patch: Partial<BookMemberPermissionRow>) {
    setMemberPerms((prev) =>
      prev.map((row) => (row.member_id === memberId ? { ...row, ...patch } : row))
    );
  }

  function applyRolePreset(memberId: string, role: BookRole) {
    if (role === 'admin') {
      updateLocalPerm(memberId, {
        book_role: 'admin',
        can_view_balance: true,
        can_view_others_entries: true,
        can_edit_entries: true,
        can_delete_entries: true,
        can_export: true,
      });
    } else if (role === 'operator') {
      updateLocalPerm(memberId, {
        book_role: 'operator',
        can_view_balance: false,
        can_view_others_entries: false,
        can_edit_entries: true,
        can_delete_entries: false,
        can_export: false,
      });
    } else if (role === 'viewer') {
      updateLocalPerm(memberId, {
        book_role: 'viewer',
        can_view_balance: true,
        can_view_others_entries: true,
        can_edit_entries: false,
        can_delete_entries: false,
        can_export: true,
      });
    } else {
      updateLocalPerm(memberId, {
        book_role: 'none',
        can_view_balance: false,
        can_view_others_entries: false,
        can_edit_entries: false,
        can_delete_entries: false,
        can_export: false,
      });
    }
  }

  async function saveMemberPerm(row: BookMemberPermissionRow) {
    try {
      await apiFetch(`/api/businesses/${businessId}/books/${book.id}/permissions/${row.member_id}`, {
        method: 'PUT',
        body: JSON.stringify({
          bookRole: row.book_role,
          canViewBalance: row.can_view_balance,
          canViewOthersEntries: row.can_view_others_entries,
          canEditEntries: row.can_edit_entries,
          canDeleteEntries: row.can_delete_entries,
          canExport: row.can_export,
        }),
      });
      onNotify(`Saved permissions for ${row.name}`);
      void loadPermissions();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save permission', 'error');
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-slate-900">Book Settings — {book.name}</h3>
            <p className="text-xs text-slate-500">
              Configure entry fields, custom fields, backdated edit locks, and granular team permissions.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 flex gap-2">
          <button
            type="button"
            onClick={() => setTab('fields')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 transition ${
              tab === 'fields'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Sliders className="w-4 h-4" /> Entry Fields & Custom Fields
          </button>
          <button
            type="button"
            onClick={() => setTab('permissions')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 transition ${
              tab === 'permissions'
                ? 'border-indigo-600 text-indigo-600'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Shield className="w-4 h-4" /> Member Permissions
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {tab === 'fields' ? (
            <>
              {/* Workflow & Backdated Lock */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="flex items-start gap-3 p-4 rounded-xl bg-amber-50/70 border border-amber-200/70 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireApproval}
                    onChange={(e) => setRequireApproval(e.target.checked)}
                    className="mt-0.5 rounded text-indigo-600"
                  />
                  <div>
                    <span className="block text-xs font-bold text-slate-900">Require Approval for Operators</span>
                    <span className="block text-[11px] text-slate-600 mt-0.5">
                      Staff/Operator entries wait in the Approvals queue before impacting book balance.
                    </span>
                  </div>
                </label>

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5 mb-1.5">
                    <Lock className="w-3.5 h-3.5 text-indigo-600" /> Backdated Edit / Delete Lock
                  </label>
                  <select
                    value={backdatedHours}
                    onChange={(e) => setBackdatedHours(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="">Unlimited (No time lock)</option>
                    <option value="24">Lock after 24 Hours (Same day)</option>
                    <option value="48">Lock after 48 Hours</option>
                    <option value="168">Lock after 7 Days</option>
                    <option value="0">Strict — Operators cannot edit saved entries</option>
                  </select>
                </div>
              </div>

              {/* Built-in Entry Field Toggles */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                  Built-in Entry Fields
                </h4>
                <div className="space-y-2.5">
                  {(['party', 'category', 'paymentMode'] as const).map((key) => {
                    const cfg = fieldSettings[key] || { enabled: true, required: false, label: key };
                    return (
                      <div
                        key={key}
                        className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={cfg.enabled}
                            onChange={(e) =>
                              setFieldSettings((prev) => ({
                                ...prev,
                                [key]: { ...cfg, enabled: e.target.checked },
                              }))
                            }
                            className="rounded text-indigo-600"
                          />
                          <input
                            value={cfg.label || ''}
                            onChange={(e) =>
                              setFieldSettings((prev) => ({
                                ...prev,
                                [key]: { ...cfg, label: e.target.value },
                              }))
                            }
                            disabled={!cfg.enabled}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-semibold w-44 disabled:opacity-50"
                          />
                        </div>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                          <input
                            type="checkbox"
                            disabled={!cfg.enabled}
                            checked={Boolean(cfg.required)}
                            onChange={(e) =>
                              setFieldSettings((prev) => ({
                                ...prev,
                                [key]: { ...cfg, required: e.target.checked },
                              }))
                            }
                            className="rounded text-indigo-600"
                          />
                          Required
                        </label>
                      </div>
                    );
                  })}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={fieldSettings.remark?.enabled !== false}
                          onChange={(e) =>
                            setFieldSettings((prev) => ({
                              ...prev,
                              remark: { ...(prev.remark || { enabled: true }), enabled: e.target.checked },
                            }))
                          }
                          className="rounded text-indigo-600"
                        />
                        Remark / Description
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                        <input
                          type="checkbox"
                          checked={Boolean(fieldSettings.remark?.required)}
                          onChange={(e) =>
                            setFieldSettings((prev) => ({
                              ...prev,
                              remark: { ...(prev.remark || { enabled: true }), required: e.target.checked },
                            }))
                          }
                          className="rounded text-indigo-600"
                        />
                        Required
                      </label>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between">
                      <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          checked={fieldSettings.attachments?.enabled !== false}
                          onChange={(e) =>
                            setFieldSettings((prev) => ({
                              ...prev,
                              attachments: { enabled: e.target.checked },
                            }))
                          }
                          className="rounded text-indigo-600"
                        />
                        Bill / Receipt Attachments (up to 4)
                      </label>
                    </div>
                  </div>
                </div>
              </div>

              {/* Custom Fields */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                  Custom Fields ({customFields.length})
                </h4>

                {customFields.length > 0 && (
                  <div className="space-y-2 mb-4">
                    {customFields.map((cf) => (
                      <div
                        key={cf.id}
                        className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <span className="font-bold text-slate-800">{cf.name}</span>
                          <span className="ml-2 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold uppercase text-[10px]">
                            {cf.type}
                          </span>
                          {cf.required && (
                            <span className="ml-1.5 px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-semibold text-[10px]">
                              Required
                            </span>
                          )}
                          {cf.type === 'select' && cf.options && cf.options.length > 0 && (
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              Options: {cf.options.join(', ')}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setCustomFields((prev) => prev.filter((x) => x.id !== cf.id))}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="p-4 rounded-xl border border-dashed border-slate-300 space-y-3">
                  <p className="text-xs font-semibold text-slate-700">Add a Custom Entry Field</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      value={cfName}
                      onChange={(e) => setCfName(e.target.value)}
                      placeholder="Field name (e.g. Invoice #, Vehicle #)"
                      className="px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                    <select
                      value={cfType}
                      onChange={(e) => setCfType(e.target.value as 'text' | 'number' | 'select')}
                      className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                    >
                      <option value="text">Text</option>
                      <option value="number">Number</option>
                      <option value="select">Dropdown Select</option>
                    </select>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 px-2">
                      <input
                        type="checkbox"
                        checked={cfRequired}
                        onChange={(e) => setCfRequired(e.target.checked)}
                        className="rounded text-indigo-600"
                      />
                      Required field
                    </label>
                  </div>
                  {cfType === 'select' && (
                    <input
                      value={cfOptions}
                      onChange={(e) => setCfOptions(e.target.value)}
                      placeholder="Dropdown options separated by commas (e.g. Branch A, Branch B, Online)"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                    />
                  )}
                  <button
                    type="button"
                    onClick={addCustomField}
                    className="px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Custom Field
                  </button>
                </div>
              </div>
            </>
          ) : (
            /* Member Permissions Tab */
            <div className="space-y-3">
              <p className="text-xs text-slate-500">
                Fine-tune what each team member can see or do inside <strong>{book.name}</strong>. For example,
                set a staff member as <strong>Data Operator</strong> with <em>View Balance</em> and{' '}
                <em>View Others&apos; Entries</em> turned off.
              </p>

              {loadingPerms ? (
                <p className="py-10 text-center text-sm text-slate-400">Loading team permissions...</p>
              ) : (
                memberPerms.map((row) => (
                  <div
                    key={row.member_id}
                    className="p-4 rounded-xl border border-slate-200 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          {row.name}{' '}
                          <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-600 ml-1">
                            {row.business_role}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500">{row.email}</p>
                      </div>

                      {row.business_role === 'owner' ? (
                        <span className="text-xs font-bold text-indigo-600 bg-indigo-50 px-3 py-1 rounded-lg">
                          Full Admin (Owner)
                        </span>
                      ) : (
                        <div className="flex items-center gap-2">
                          <select
                            value={row.book_role}
                            onChange={(e) => applyRolePreset(row.member_id, e.target.value as BookRole)}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                          >
                            <option value="admin">Book Admin</option>
                            <option value="operator">Data Operator</option>
                            <option value="viewer">Viewer (Read-Only)</option>
                            <option value="none">No Access to Book</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => saveMemberPerm(row)}
                            className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1"
                          >
                            <Save className="w-3.5 h-3.5" /> Save
                          </button>
                        </div>
                      )}
                    </div>

                    {row.business_role !== 'owner' && row.book_role !== 'none' && (
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-slate-100 text-xs">
                        <label className="inline-flex items-center gap-1.5 text-slate-700">
                          <input
                            type="checkbox"
                            disabled={row.book_role === 'admin'}
                            checked={row.can_view_balance}
                            onChange={(e) =>
                              updateLocalPerm(row.member_id, { can_view_balance: e.target.checked })
                            }
                            className="rounded text-indigo-600"
                          />
                          View Balance
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-slate-700">
                          <input
                            type="checkbox"
                            disabled={row.book_role === 'admin'}
                            checked={row.can_view_others_entries}
                            onChange={(e) =>
                              updateLocalPerm(row.member_id, { can_view_others_entries: e.target.checked })
                            }
                            className="rounded text-indigo-600"
                          />
                          Others&apos; Entries
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-slate-700">
                          <input
                            type="checkbox"
                            disabled={row.book_role !== 'operator'}
                            checked={row.can_edit_entries}
                            onChange={(e) =>
                              updateLocalPerm(row.member_id, { can_edit_entries: e.target.checked })
                            }
                            className="rounded text-indigo-600"
                          />
                          Edit Entries
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-slate-700">
                          <input
                            type="checkbox"
                            disabled={row.book_role !== 'operator'}
                            checked={row.can_delete_entries}
                            onChange={(e) =>
                              updateLocalPerm(row.member_id, { can_delete_entries: e.target.checked })
                            }
                            className="rounded text-indigo-600"
                          />
                          Delete Entries
                        </label>
                        <label className="inline-flex items-center gap-1.5 text-slate-700">
                          <input
                            type="checkbox"
                            disabled={row.book_role === 'admin'}
                            checked={row.can_export}
                            onChange={(e) =>
                              updateLocalPerm(row.member_id, { can_export: e.target.checked })
                            }
                            className="rounded text-indigo-600"
                          />
                          Export PDF/XLS
                        </label>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {tab === 'fields' && (
          <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={saveFieldSettings}
              className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save Book Settings'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
