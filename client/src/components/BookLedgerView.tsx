import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Plus,
  Minus,
  Search,
  Download,
  Paperclip,
  Pencil,
  Trash2,
  CheckCircle2,
  XCircle,
  ArrowUpDown,
  MoveRight,
  Copy,
  Filter,
  RotateCcw,
  FileSpreadsheet,
  FileText,
  Clock,
  Sliders,
  Upload,
  Share2,
  History,
  EyeOff,
  X,
  MessageCircle,
  Mail,
} from 'lucide-react';
import type {
  Book,
  Business,
  Category,
  EffectiveBookPermissions,
  Entry,
  LedgerSummary,
  Party,
  PaymentMode,
} from '../types';
import { apiFetch, downloadExportFile } from '../lib/api';
import { formatMoney, formatReadableDate, getDatePreset } from '../lib/format';
import { EntryDrawer } from './EntryDrawer';
import { BookSettingsModal } from './BookSettingsModal';
import { ImportEntriesModal } from './ImportEntriesModal';
import { EntryHistoryModal } from './EntryHistoryModal';

interface Props {
  business: Business;
  book: Book;
  allBooks: Book[];
  categories: Category[];
  paymentModes: PaymentMode[];
  parties: Party[];
  onBack: () => void;
  onMetaUpdated: () => void;
  onBooksChanged: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function BookLedgerView({
  business,
  book,
  allBooks,
  categories,
  paymentModes,
  parties,
  onBack,
  onMetaUpdated,
  onBooksChanged,
  onNotify,
}: Props) {
  const [liveBook, setLiveBook] = useState<Book>(book);
  const [perms, setPerms] = useState<EffectiveBookPermissions>({
    bookRole: business.role === 'owner' || business.role === 'partner' ? 'admin' : business.role === 'staff' ? 'operator' : 'viewer',
    hasAccess: true,
    canAddEntries: business.role !== 'viewer',
    canViewBalance: true,
    canViewOthersEntries: true,
    canEditEntries: business.role !== 'viewer',
    canDeleteEntries: business.role === 'owner' || business.role === 'partner',
    canExport: true,
    canBulkOrApprove: business.role === 'owner' || business.role === 'partner',
    canManageBook: business.role === 'owner' || business.role === 'partner',
  });
  const [entries, setEntries] = useState<Entry[]>([]);
  const [summary, setSummary] = useState<LedgerSummary>({
    bookTotalIn: book.total_in,
    bookTotalOut: book.total_out,
    bookNetBalance: book.net_balance,
    pendingCount: book.pending_count,
    filteredIn: 0,
    filteredOut: 0,
    filteredNet: 0,
    filteredCount: 0,
  });
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [datePreset, setDatePreset] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paymentModeId, setPaymentModeId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [approvalStatus, setApprovalStatus] = useState('');
  const [sort, setSort] = useState<'desc' | 'asc'>('desc');
  const [showFilters, setShowFilters] = useState(false);

  // Selection & Bulk Actions
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkTargetBookId, setBulkTargetBookId] = useState('');
  const [bulkCategoryId, setBulkCategoryId] = useState('');
  const [bulkModeId, setBulkModeId] = useState('');
  const [bulkPartyId, setBulkPartyId] = useState('');

  // Modals / Drawers
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerType, setDrawerType] = useState<'in' | 'out'>('in');
  const [editingEntry, setEditingEntry] = useState<Entry | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [historyEntry, setHistoryEntry] = useState<Entry | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ sort });
      if (search.trim()) qs.set('search', search.trim());
      if (typeFilter) qs.set('type', typeFilter);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      if (categoryId) qs.set('categoryId', categoryId);
      if (paymentModeId) qs.set('paymentModeId', paymentModeId);
      if (partyId) qs.set('partyId', partyId);
      if (approvalStatus) qs.set('approvalStatus', approvalStatus);

      const data = await apiFetch<{
        book: Book;
        permissions: EffectiveBookPermissions;
        entries: Entry[];
        summary: LedgerSummary;
      }>(`/api/businesses/${business.id}/books/${book.id}/entries?${qs.toString()}`);

      setLiveBook(data.book);
      if (data.permissions) setPerms(data.permissions);
      setEntries(data.entries);
      setSummary(data.summary);
      setSelectedIds([]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load entries', 'error');
    } finally {
      setLoading(false);
    }
  }, [
    business.id,
    book.id,
    sort,
    search,
    typeFilter,
    startDate,
    endDate,
    categoryId,
    paymentModeId,
    partyId,
    approvalStatus,
    onNotify,
  ]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadEntries();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadEntries]);

  // Keyboard shortcuts: I = Cash In, O = Cash Out
  useEffect(() => {
    if (!perms.canAddEntries) return;
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || drawerOpen || settingsOpen || importOpen) return;
      if (e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setEditingEntry(null);
        setDrawerType('in');
        setDrawerOpen(true);
      } else if (e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setEditingEntry(null);
        setDrawerType('out');
        setDrawerOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [perms.canAddEntries, drawerOpen, settingsOpen, importOpen]);

  function handlePresetChange(preset: string) {
    setDatePreset(preset);
    if (preset === 'custom') return;
    const range = getDatePreset(preset);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
  }

  function resetFilters() {
    setSearch('');
    setTypeFilter('');
    setDatePreset('all');
    setStartDate('');
    setEndDate('');
    setCategoryId('');
    setPaymentModeId('');
    setPartyId('');
    setApprovalStatus('');
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleSelectAll() {
    if (selectedIds.length === entries.length) setSelectedIds([]);
    else setSelectedIds(entries.map((e) => e.id));
  }

  async function handleDeleteEntry(entry: Entry) {
    if (!window.confirm(`Delete this ${entry.type === 'in' ? 'Cash In' : 'Cash Out'} entry of ${formatMoney(entry.amount, business.currency)}?`)) {
      return;
    }
    try {
      await apiFetch(`/api/businesses/${business.id}/entries/${entry.id}`, { method: 'DELETE' });
      onNotify('Entry deleted');
      void loadEntries();
      onBooksChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete entry', 'error');
    }
  }

  async function handleApproval(entryId: string, decision: 'approved' | 'rejected') {
    try {
      await apiFetch(`/api/businesses/${business.id}/entries/${entryId}/approval`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      onNotify(decision === 'approved' ? 'Entry approved' : 'Entry rejected');
      void loadEntries();
      onBooksChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Approval update failed', 'error');
    }
  }

  async function runBulkAction(
    action: 'move' | 'copy' | 'delete' | 'approve' | 'updateCategory' | 'updatePaymentMode' | 'updateParty'
  ) {
    if (selectedIds.length === 0) return;
    if ((action === 'move' || action === 'copy') && !bulkTargetBookId) {
      onNotify('Select a target cashbook first', 'error');
      return;
    }
    if (action === 'updateCategory' && !bulkCategoryId) {
      onNotify('Choose a category to apply', 'error');
      return;
    }
    if (action === 'updatePaymentMode' && !bulkModeId) {
      onNotify('Choose a payment mode to apply', 'error');
      return;
    }
    if (action === 'updateParty' && !bulkPartyId) {
      onNotify('Choose a party to apply', 'error');
      return;
    }
    if (action === 'delete' && !window.confirm(`Delete ${selectedIds.length} selected entries?`)) {
      return;
    }

    try {
      await apiFetch(`/api/businesses/${business.id}/entries/bulk`, {
        method: 'POST',
        body: JSON.stringify({
          entryIds: selectedIds,
          action,
          targetBookId: bulkTargetBookId || undefined,
          categoryId: action === 'updateCategory' ? (bulkCategoryId === '__clear__' ? null : bulkCategoryId) : undefined,
          paymentModeId: action === 'updatePaymentMode' ? (bulkModeId === '__clear__' ? null : bulkModeId) : undefined,
          partyId: action === 'updateParty' ? (bulkPartyId === '__clear__' ? null : bulkPartyId) : undefined,
        }),
      });
      onNotify(`Bulk update applied to ${selectedIds.length} entries`);
      setSelectedIds([]);
      setBulkCategoryId('');
      setBulkModeId('');
      setBulkPartyId('');
      void loadEntries();
      onBooksChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bulk operation failed', 'error');
    }
  }

  async function handleExport(format: 'pdf' | 'xlsx' | 'csv') {
    setExporting(true);
    try {
      await downloadExportFile(
        business.id,
        {
          bookId: liveBook.id,
          type: typeFilter || undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          categoryId: categoryId || undefined,
          paymentModeId: paymentModeId || undefined,
          partyId: partyId || undefined,
        },
        format
      );
      onNotify(`Downloaded ${format.toUpperCase()} statement`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExporting(false);
    }
  }

  const otherBooks = allBooks.filter((b) => b.id !== liveBook.id && !b.is_archived);
  const hasActiveFilters = Boolean(
    search || typeFilter || startDate || endDate || categoryId || paymentModeId || partyId || approvalStatus
  );
  const customFieldMap = new Map(
    (Array.isArray(liveBook.custom_fields) ? liveBook.custom_fields : []).map((cf) => [cf.id, cf.name])
  );

  // Formatted text for Quick Share (WhatsApp / Clipboard / Email)
  const shareText = [
    `*${business.name} — ${liveBook.name}*`,
    `Period: ${startDate || 'All Time'} to ${endDate || 'Present'}`,
    `Entries: ${entries.length}`,
    ...(perms.canViewBalance
      ? [
          `+ Cash In: ${formatMoney((hasActiveFilters ? summary.filteredIn : summary.bookTotalIn) || 0, business.currency)}`,
          `- Cash Out: ${formatMoney((hasActiveFilters ? summary.filteredOut : summary.bookTotalOut) || 0, business.currency)}`,
          `= Net Balance: ${formatMoney((hasActiveFilters ? summary.filteredNet : summary.bookNetBalance) || 0, business.currency)}`,
        ]
      : ['(Balances restricted)']),
    '',
    'Recent Entries:',
    ...entries.slice(0, 5).map(
      (e) =>
        `• ${e.entry_date} | ${e.type === 'in' ? '+' : '-'}${formatMoney(e.amount, business.currency)} | ${e.remark || e.category_name || '-'}`
    ),
  ].join('\n');

  async function copyShareText() {
    try {
      await navigator.clipboard.writeText(shareText);
      onNotify('Summary copied to clipboard');
    } catch {
      onNotify('Could not copy automatically — copy from the text box', 'error');
    }
  }

  return (
    <div className="space-y-5">
      {/* Top Book Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 truncate">{liveBook.name}</h2>
              {liveBook.require_approval && (
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                  Approval Mode
                </span>
              )}
              {liveBook.backdated_edit_hours !== null && liveBook.backdated_edit_hours !== undefined && (
                <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
                  {liveBook.backdated_edit_hours === 0
                    ? 'Edits Locked'
                    : `Backdated Lock: ${liveBook.backdated_edit_hours}h`}
                </span>
              )}
            </div>
            {liveBook.description && <p className="text-xs text-slate-500 truncate mt-0.5">{liveBook.description}</p>}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {perms.canManageBook && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Sliders className="w-3.5 h-3.5 text-indigo-600" /> Book Settings
            </button>
          )}
          {perms.canAddEntries && (
            <button
              type="button"
              onClick={() => setImportOpen(true)}
              className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5 text-emerald-600" /> Import
            </button>
          )}
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5 text-sky-600" /> Share
          </button>

          {perms.canExport && (
            <>
              <button
                type="button"
                disabled={exporting}
                onClick={() => handleExport('pdf')}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5 text-rose-500" /> PDF
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() => handleExport('xlsx')}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" /> Excel
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() => handleExport('csv')}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5 text-indigo-500" /> CSV
              </button>
            </>
          )}

          {perms.canAddEntries && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditingEntry(null);
                  setDrawerType('in');
                  setDrawerOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center gap-1.5 shadow-sm transition"
              >
                <Plus className="w-4 h-4" /> Cash In
                <kbd className="hidden sm:inline-block ml-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-700/80 font-mono">
                  I
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingEntry(null);
                  setDrawerType('out');
                  setDrawerOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold inline-flex items-center gap-1.5 shadow-sm transition"
              >
                <Minus className="w-4 h-4" /> Cash Out
                <kbd className="hidden sm:inline-block ml-1 text-[10px] px-1.5 py-0.5 rounded bg-rose-700/80 font-mono">
                  O
                </kbd>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Live Cash-In / Cash-Out / Net Balance Cards */}
      {perms.canViewBalance ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-2xl border border-emerald-200/70 p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase">
                {hasActiveFilters ? 'Filtered Cash In' : 'Total Cash In'}
              </p>
              <p className="text-2xl font-extrabold text-emerald-600 mt-1">
                {formatMoney((hasActiveFilters ? summary.filteredIn : summary.bookTotalIn) || 0, business.currency)}
              </p>
            </div>
            <div className="w-10 h-10 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold text-lg">
              +
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-rose-200/70 p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase">
                {hasActiveFilters ? 'Filtered Cash Out' : 'Total Cash Out'}
              </p>
              <p className="text-2xl font-extrabold text-rose-600 mt-1">
                {formatMoney((hasActiveFilters ? summary.filteredOut : summary.bookTotalOut) || 0, business.currency)}
              </p>
            </div>
            <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center font-bold text-lg">
              −
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-indigo-200/70 p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase">
                {hasActiveFilters ? 'Filtered Net' : 'Net Balance'}
              </p>
              <p
                className={`text-2xl font-extrabold mt-1 ${
                  ((hasActiveFilters ? summary.filteredNet : summary.bookNetBalance) || 0) >= 0
                    ? 'text-slate-900'
                    : 'text-rose-600'
                }`}
              >
                {formatMoney((hasActiveFilters ? summary.filteredNet : summary.bookNetBalance) || 0, business.currency)}
              </p>
            </div>
            <div className="w-10 h-10 rounded-full bg-indigo-50 text-indigo-600 flex items-center justify-center font-bold text-lg">
              =
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-slate-100 border border-slate-200 rounded-2xl p-4 flex items-center gap-3 text-xs text-slate-600">
          <EyeOff className="w-4 h-4 text-slate-500" />
          Net balance and running totals are hidden for your Data Operator role in this cashbook.
        </div>
      )}

      {/* Search & Filters Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by remark, amount, party, category, or custom field..."
              className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <select
            value={datePreset}
            onChange={(e) => handlePresetChange(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white text-slate-700"
          >
            <option value="all">Duration: All Time</option>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="week">Last 7 Days</option>
            <option value="month">This Month</option>
            <option value="lastMonth">Last Month</option>
            <option value="custom">Custom Range</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white text-slate-700"
          >
            <option value="">Types: All</option>
            <option value="in">Cash In Only</option>
            <option value="out">Cash Out Only</option>
          </select>

          <button
            type="button"
            onClick={() => setShowFilters((s) => !s)}
            className={`px-3 py-2 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition ${
              showFilters
                ? 'bg-indigo-50 border-indigo-200 text-indigo-700'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Filter className="w-3.5 h-3.5" /> More Filters
          </button>

          <button
            type="button"
            onClick={() => setSort((s) => (s === 'desc' ? 'asc' : 'desc'))}
            className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <ArrowUpDown className="w-3.5 h-3.5" /> {sort === 'desc' ? 'Newest' : 'Oldest'}
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-2 rounded-xl text-xs font-semibold text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>

        {(showFilters || datePreset === 'custom') && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-100">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setDatePreset('custom');
                setStartDate(e.target.value);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setDatePreset('custom');
                setEndDate(e.target.value);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={paymentModeId}
              onChange={(e) => setPaymentModeId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="">All Payment Modes</option>
              {paymentModes.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="">All Parties</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <select
              value={approvalStatus}
              onChange={(e) => setApprovalStatus(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="">All Statuses</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending Approval</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        )}
      </div>

      {/* Enhanced Bulk Actions Bar (Move, Copy, Bulk Edit Category / Payment Mode / Party, Approve, Delete) */}
      {selectedIds.length > 0 && perms.canBulkOrApprove && (
        <div className="bg-indigo-950 text-white rounded-2xl p-4 space-y-3 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold">{selectedIds.length} entries selected</span>
            <div className="flex flex-wrap items-center gap-2">
              {otherBooks.length > 0 && (
                <>
                  <select
                    value={bulkTargetBookId}
                    onChange={(e) => setBulkTargetBookId(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 text-xs text-white"
                  >
                    <option value="" className="text-slate-900">
                      Target book...
                    </option>
                    {otherBooks.map((b) => (
                      <option key={b.id} value={b.id} className="text-slate-900">
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => runBulkAction('move')}
                    className="px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <MoveRight className="w-3.5 h-3.5" /> Move
                  </button>
                  <button
                    type="button"
                    onClick={() => runBulkAction('copy')}
                    className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => runBulkAction('approve')}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold inline-flex items-center gap-1"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Approve
              </button>
              <button
                type="button"
                onClick={() => runBulkAction('delete')}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Delete
              </button>
            </div>
          </div>

          {/* Bulk Field Editors */}
          <div className="pt-2.5 border-t border-white/15 grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <div className="flex items-center gap-1.5">
              <select
                value={bulkCategoryId}
                onChange={(e) => setBulkCategoryId(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 text-xs text-white"
              >
                <option value="" className="text-slate-900">
                  Change Category...
                </option>
                <option value="__clear__" className="text-slate-900">
                  Clear Category
                </option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id} className="text-slate-900">
                    {c.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => runBulkAction('updateCategory')}
                className="px-2.5 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-xs font-bold"
              >
                Apply
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <select
                value={bulkModeId}
                onChange={(e) => setBulkModeId(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 text-xs text-white"
              >
                <option value="" className="text-slate-900">
                  Change Payment Mode...
                </option>
                <option value="__clear__" className="text-slate-900">
                  Clear Mode
                </option>
                {paymentModes.map((m) => (
                  <option key={m.id} value={m.id} className="text-slate-900">
                    {m.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => runBulkAction('updatePaymentMode')}
                className="px-2.5 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-xs font-bold"
              >
                Apply
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <select
                value={bulkPartyId}
                onChange={(e) => setBulkPartyId(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-white/10 border border-white/20 text-xs text-white"
              >
                <option value="" className="text-slate-900">
                  Change Party...
                </option>
                <option value="__clear__" className="text-slate-900">
                  Clear Party
                </option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id} className="text-slate-900">
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => runBulkAction('updateParty')}
                className="px-2.5 py-1.5 rounded-lg bg-white/20 hover:bg-white/30 text-xs font-bold"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Ledger Table */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                {perms.canBulkOrApprove && (
                  <th className="py-3.5 pl-4 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={entries.length > 0 && selectedIds.length === entries.length}
                      onChange={toggleSelectAll}
                      className="rounded text-indigo-600"
                    />
                  </th>
                )}
                <th className="py-3.5 px-4">Date & Time</th>
                <th className="py-3.5 px-4">Details / Remark</th>
                <th className="py-3.5 px-4">Category & Mode</th>
                <th className="py-3.5 px-4 text-right">Amount</th>
                {perms.canViewBalance && <th className="py-3.5 px-4 text-right">Balance</th>}
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    Loading ledger entries...
                  </td>
                </tr>
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-14 text-center">
                    <p className="font-semibold text-slate-600">No entries match your view</p>
                    <p className="text-xs text-slate-400 mt-1">
                      Click <span className="font-semibold text-emerald-600">+ Cash In</span>,{' '}
                      <span className="font-semibold text-rose-600">- Cash Out</span>, or{' '}
                      <span className="font-semibold text-indigo-600">Import</span> to add transactions.
                    </p>
                  </td>
                </tr>
              ) : (
                entries.map((entry) => {
                  const attList =
                    Array.isArray(entry.attachments) && entry.attachments.length > 0
                      ? entry.attachments
                      : entry.attachment_url
                      ? [{ url: entry.attachment_url, name: entry.attachment_name || 'Receipt' }]
                      : [];
                  const customPairs = Object.entries(entry.custom_values || {}).filter(([, v]) => v);

                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/90 transition group">
                      {perms.canBulkOrApprove && (
                        <td className="py-3.5 pl-4 pr-2 align-top">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(entry.id)}
                            onChange={() => toggleSelect(entry.id)}
                            className="rounded text-indigo-600 mt-1"
                          />
                        </td>
                      )}
                      <td className="py-3.5 px-4 whitespace-nowrap align-top">
                        <p className="font-semibold text-slate-800 text-xs">{formatReadableDate(entry.entry_date)}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {entry.entry_time}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top max-w-md">
                        <p className="font-medium text-slate-900 break-words">
                          {entry.remark || <span className="italic text-slate-400">No remark</span>}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          {entry.party_name && (
                            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700">
                              {entry.party_name}
                            </span>
                          )}
                          {customPairs.map(([k, v]) => (
                            <span
                              key={k}
                              className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-purple-50 text-purple-700"
                            >
                              {customFieldMap.get(k) || k}: {v}
                            </span>
                          ))}
                          {attList.map((att, idx) => (
                            <a
                              key={`${att.url}-${idx}`}
                              href={att.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 hover:bg-sky-100"
                            >
                              <Paperclip className="w-3 h-3" /> {att.name}
                            </a>
                          ))}
                          {entry.approval_status === 'pending' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                              Pending Approval
                            </span>
                          )}
                          {entry.approval_status === 'rejected' && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                              Rejected
                            </span>
                          )}
                          <span className="text-[11px] text-slate-400">by {entry.created_by_name}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          {entry.category_name ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: entry.category_color || '#6366f1' }}
                              />
                              {entry.category_name}
                            </span>
                          ) : (
                            <span className="text-xs text-slate-400">Uncategorized</span>
                          )}
                          {entry.payment_mode_name && (
                            <span className="inline-flex w-fit text-[11px] font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                              {entry.payment_mode_name}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap align-top">
                        <span
                          className={`font-bold text-sm ${
                            entry.type === 'in' ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {entry.type === 'in' ? '+' : '-'} {formatMoney(entry.amount, business.currency)}
                        </span>
                      </td>
                      {perms.canViewBalance && (
                        <td className="py-3.5 px-4 text-right whitespace-nowrap align-top">
                          <span
                            className={`font-semibold text-xs ${
                              (entry.running_balance ?? 0) >= 0 ? 'text-slate-700' : 'text-rose-600'
                            }`}
                          >
                            {entry.running_balance !== null
                              ? formatMoney(entry.running_balance, business.currency)
                              : '—'}
                          </span>
                        </td>
                      )}
                      <td className="py-3.5 px-4 text-right whitespace-nowrap align-top">
                        <div className="inline-flex items-center gap-1">
                          {perms.canBulkOrApprove && entry.approval_status === 'pending' && (
                            <>
                              <button
                                type="button"
                                title="Approve entry"
                                onClick={() => handleApproval(entry.id, 'approved')}
                                className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                title="Reject entry"
                                onClick={() => handleApproval(entry.id, 'rejected')}
                                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            title="View edit history"
                            onClick={() => setHistoryEntry(entry)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
                          >
                            <History className="w-4 h-4" />
                          </button>
                          {perms.canEditEntries && (
                            <button
                              type="button"
                              title="Edit entry"
                              onClick={() => {
                                setEditingEntry(entry);
                                setDrawerType(entry.type);
                                setDrawerOpen(true);
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                          )}
                          {perms.canDeleteEntries && (
                            <button
                              type="button"
                              title="Delete entry"
                              onClick={() => handleDeleteEntry(entry)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span>Showing {entries.length} entries</span>
          <span>Running balance reflects approved entries chronologically</span>
        </div>
      </div>

      {/* Modals & Drawers */}
      <EntryDrawer
        open={drawerOpen}
        businessId={business.id}
        book={liveBook}
        currency={business.currency}
        initialType={drawerType}
        editingEntry={editingEntry}
        categories={categories}
        paymentModes={paymentModes}
        parties={parties}
        onClose={() => setDrawerOpen(false)}
        onSaved={() => {
          void loadEntries();
          onBooksChanged();
        }}
        onMetaUpdated={onMetaUpdated}
        onNotify={onNotify}
      />

      <BookSettingsModal
        open={settingsOpen}
        businessId={business.id}
        book={liveBook}
        onClose={() => setSettingsOpen(false)}
        onUpdated={() => {
          void loadEntries();
          onBooksChanged();
        }}
        onNotify={onNotify}
      />

      <ImportEntriesModal
        open={importOpen}
        businessId={business.id}
        book={liveBook}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          void loadEntries();
          onMetaUpdated();
          onBooksChanged();
        }}
        onNotify={onNotify}
      />

      <EntryHistoryModal
        businessId={business.id}
        currency={business.currency}
        entry={historyEntry}
        onClose={() => setHistoryEntry(null)}
      />

      {/* Quick Share Summary Modal */}
      {shareOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Share2 className="w-4 h-4 text-sky-600" /> Quick Share Cash Summary
              </h3>
              <button type="button" onClick={() => setShareOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <textarea
              readOnly
              rows={10}
              value={shareText}
              className="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-700"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <MessageCircle className="w-4 h-4" /> WhatsApp
              </a>
              <a
                href={`mailto:?subject=${encodeURIComponent(`${business.name} - ${liveBook.name} Summary`)}&body=${encodeURIComponent(shareText)}`}
                className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Mail className="w-4 h-4" /> Email
              </a>
              <button
                type="button"
                onClick={copyShareText}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" /> Copy Text
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
