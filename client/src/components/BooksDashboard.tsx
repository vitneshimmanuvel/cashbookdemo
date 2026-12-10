import React, { useState } from 'react';
import {
  Plus,
  BookOpen,
  ArrowUpRight,
  ArrowDownRight,
  Wallet,
  Search,
  Copy,
  Archive,
  Trash2,
  ShieldAlert,
  Pencil,
  Clock,
  Sliders,
  X,
} from 'lucide-react';
import type { Book, Business } from '../types';
import { formatMoney } from '../lib/format';
import { apiFetch } from '../lib/api';
import { BookSettingsModal } from './BookSettingsModal';

interface Props {
  business: Business;
  books: Book[];
  includeArchived: boolean;
  onToggleArchived: () => void;
  onOpenBook: (book: Book) => void;
  onRefresh: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function BooksDashboard({
  business,
  books,
  includeArchived,
  onToggleArchived,
  onOpenBook,
  onRefresh,
  onNotify,
}: Props) {
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [settingsBook, setSettingsBook] = useState<Book | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [requireApproval, setRequireApproval] = useState(false);
  const [saving, setSaving] = useState(false);

  const canManage = business.role === 'owner' || business.role === 'partner';

  const activeBooks = books.filter((b) => !b.is_archived);
  const totalIn = activeBooks.reduce((s, b) => s + Number(b.total_in ?? 0), 0);
  const totalOut = activeBooks.reduce((s, b) => s + Number(b.total_out ?? 0), 0);
  const netBalance = totalIn - totalOut;
  const totalPending = activeBooks.reduce((s, b) => s + Number(b.pending_count), 0);

  const filtered = books.filter(
    (b) =>
      b.name.toLowerCase().includes(search.toLowerCase()) ||
      (b.description || '').toLowerCase().includes(search.toLowerCase())
  );

  function openCreate() {
    setEditingBook(null);
    setName('');
    setDescription('');
    setRequireApproval(false);
    setModalOpen(true);
  }

  function openEdit(book: Book, e: React.MouseEvent) {
    e.stopPropagation();
    setEditingBook(book);
    setName(book.name);
    setDescription(book.description || '');
    setRequireApproval(book.require_approval);
    setModalOpen(true);
  }

  async function saveBook(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingBook) {
        await apiFetch(`/api/businesses/${business.id}/books/${editingBook.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name, description, requireApproval }),
        });
        onNotify('Cashbook updated');
      } else {
        await apiFetch(`/api/businesses/${business.id}/books`, {
          method: 'POST',
          body: JSON.stringify({ name, description, requireApproval }),
        });
        onNotify('New cashbook created');
      }
      setModalOpen(false);
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save book', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDuplicate(book: Book, e: React.MouseEvent) {
    e.stopPropagation();
    const copyName = window.prompt('Enter name for duplicated cashbook:', `${book.name} (Copy)`);
    if (!copyName) return;
    const copyEntries = window.confirm('Also copy all existing entries into the new book?');
    try {
      await apiFetch(`/api/businesses/${business.id}/books/${book.id}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({ name: copyName, copyEntries }),
      });
      onNotify('Cashbook duplicated');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to duplicate book', 'error');
    }
  }

  async function handleArchive(book: Book, e: React.MouseEvent) {
    e.stopPropagation();
    try {
      await apiFetch(`/api/businesses/${business.id}/books/${book.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isArchived: !book.is_archived }),
      });
      onNotify(book.is_archived ? 'Cashbook restored' : 'Cashbook archived');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update archive state', 'error');
    }
  }

  async function handleDelete(book: Book, e: React.MouseEvent) {
    e.stopPropagation();
    if (!window.confirm(`Permanently delete "${book.name}" and all of its entries?`)) return;
    try {
      await apiFetch(`/api/businesses/${business.id}/books/${book.id}`, { method: 'DELETE' });
      onNotify('Cashbook deleted');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete book', 'error');
    }
  }

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Cash In</span>
            <span className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <ArrowDownRight className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl font-bold text-emerald-600">{formatMoney(totalIn, business.currency)}</p>
          <p className="text-xs text-slate-400 mt-1">Across {activeBooks.length} active cashbooks</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Total Cash Out</span>
            <span className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center">
              <ArrowUpRight className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl font-bold text-rose-600">{formatMoney(totalOut, business.currency)}</p>
          <p className="text-xs text-slate-400 mt-1">Approved business expenses</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Net Balance</span>
            <span className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </span>
          </div>
          <p className={`text-2xl font-bold ${netBalance >= 0 ? 'text-slate-900' : 'text-rose-600'}`}>
            {formatMoney(netBalance, business.currency)}
          </p>
          <p className="text-xs text-slate-400 mt-1">Real-time consolidated balance</p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-sm">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">Pending Approvals</span>
            <span className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
              <ShieldAlert className="w-4 h-4" />
            </span>
          </div>
          <p className="text-2xl font-bold text-amber-600">{totalPending}</p>
          <p className="text-xs text-slate-400 mt-1">Staff entries waiting review</p>
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search cashbooks by name or description..."
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleArchived}
            className={`px-3.5 py-2.5 rounded-xl text-xs font-semibold border transition ${
              includeArchived
                ? 'bg-slate-800 text-white border-slate-800'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {includeArchived ? 'Showing Archived' : 'Show Archived'}
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold flex items-center gap-2 shadow-sm transition"
            >
              <Plus className="w-4 h-4" />
              Add New Book
            </button>
          )}
        </div>
      </div>

      {/* Cashbook Grid */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-12 text-center">
          <BookOpen className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h3 className="font-semibold text-slate-700">No cashbooks found</h3>
          <p className="text-sm text-slate-500 mt-1 mb-4">
            Create your first cashbook to start tracking daily Cash In & Cash Out.
          </p>
          {canManage && (
            <button
              type="button"
              onClick={openCreate}
              className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
            >
              Create Cashbook
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((book) => (
            <div
              key={book.id}
              onClick={() => onOpenBook(book)}
              className={`group cursor-pointer bg-white rounded-2xl border p-5 transition hover:shadow-md hover:border-indigo-300 flex flex-col justify-between ${
                book.is_archived ? 'opacity-70 border-slate-200 bg-slate-50/70' : 'border-slate-200/90'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition">
                      <BookOpen className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-bold text-slate-900 truncate">{book.name}</h3>
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span className="text-[11px] text-slate-400">{book.entry_count} entries</span>
                        {book.require_approval && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                            Approval
                          </span>
                        )}
                        {Array.isArray(book.custom_fields) && book.custom_fields.length > 0 && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700">
                            +{book.custom_fields.length} custom
                          </span>
                        )}
                        {book.pending_count > 0 && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                            {book.pending_count} pending
                          </span>
                        )}
                        {book.is_archived && (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">
                            Archived
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {book.description && (
                  <p className="text-xs text-slate-500 line-clamp-2 mb-4">{book.description}</p>
                )}

                <div className="grid grid-cols-3 gap-2 bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <div>
                    <p className="text-[10px] font-medium text-slate-400 uppercase">Cash In</p>
                    <p className="text-xs font-bold text-emerald-600 mt-0.5 truncate">
                      {book.total_in !== null ? formatMoney(book.total_in, business.currency) : 'Hidden'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-medium text-slate-400 uppercase">Cash Out</p>
                    <p className="text-xs font-bold text-rose-600 mt-0.5 truncate">
                      {book.total_out !== null ? formatMoney(book.total_out, business.currency) : 'Hidden'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-medium text-slate-400 uppercase">Net</p>
                    <p
                      className={`text-xs font-bold mt-0.5 truncate ${
                        (book.net_balance ?? 0) >= 0 ? 'text-slate-900' : 'text-rose-600'
                      }`}
                    >
                      {book.net_balance !== null ? formatMoney(book.net_balance, business.currency) : 'Hidden'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  {book.last_entry_at
                    ? `Updated ${new Date(book.last_entry_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
                    : 'No entries yet'}
                </span>

                {canManage && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title="Book fields & permissions"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSettingsBook(book);
                      }}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600"
                    >
                      <Sliders className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Edit book"
                      onClick={(e) => openEdit(book, e)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Duplicate book"
                      onClick={(e) => handleDuplicate(book, e)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-indigo-600"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      title={book.is_archived ? 'Restore book' : 'Archive book'}
                      onClick={(e) => handleArchive(book, e)}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-amber-600"
                    >
                      <Archive className="w-3.5 h-3.5" />
                    </button>
                    {business.role === 'owner' && (
                      <button
                        type="button"
                        title="Delete book"
                        onClick={(e) => handleDelete(book, e)}
                        className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-500 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Book Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl shadow-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">
                {editingBook ? 'Edit Cashbook' : 'Create New Cashbook'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={saveBook} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Book Name</label>
                <input
                  required
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Store Register, Project Alpha, Branch 2"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description (optional)</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What transactions will you track in this book?"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <label className="flex items-start gap-3 p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/80 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireApproval}
                  onChange={(e) => setRequireApproval(e.target.checked)}
                  className="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="block text-xs font-bold text-amber-900">Require Approval for Staff Entries</span>
                  <span className="block text-[11px] text-amber-800/80 mt-0.5">
                    When enabled, entries added by Staff remain pending until an Owner or Partner approves them.
                  </span>
                </div>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editingBook ? 'Save Changes' : 'Create Book'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {settingsBook && (
        <BookSettingsModal
          open={Boolean(settingsBook)}
          businessId={business.id}
          book={settingsBook}
          onClose={() => setSettingsBook(null)}
          onUpdated={onRefresh}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
