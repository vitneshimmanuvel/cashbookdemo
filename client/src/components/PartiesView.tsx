import React, { useCallback, useEffect, useState } from 'react';
import {
  Users,
  Plus,
  BellRing,
  Phone,
  Mail,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  X,
  ArrowRightLeft,
} from 'lucide-react';
import type { Book, Business, Entry, Party, PaymentMode, Reminder } from '../types';
import { apiFetch } from '../lib/api';
import { formatMoney, formatReadableDate, todayISO } from '../lib/format';

interface Props {
  business: Business;
  parties: Party[];
  books: Book[];
  paymentModes: PaymentMode[];
  onRefreshParties: () => void;
  onBooksChanged: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export function PartiesView({
  business,
  parties,
  books,
  paymentModes,
  onRefreshParties,
  onBooksChanged,
  onNotify,
}: Props) {
  const [tab, setTab] = useState<'parties' | 'reminders'>('parties');
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [typeFilter, setTypeFilter] = useState('all');

  // Selected party statement
  const [selectedParty, setSelectedParty] = useState<Party | null>(null);
  const [statementEntries, setStatementEntries] = useState<Entry[]>([]);
  const [loadingStmt, setLoadingStmt] = useState(false);

  // Add party modal
  const [partyModal, setPartyModal] = useState(false);
  const [pName, setPName] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pEmail, setPEmail] = useState('');
  const [pType, setPType] = useState<'customer' | 'supplier' | 'staff' | 'other'>('customer');
  const [pOpening, setPOpening] = useState('0');
  const [pNotes, setPNotes] = useState('');

  // Add reminder modal
  const [reminderModal, setReminderModal] = useState(false);
  const [rPartyId, setRPartyId] = useState('');
  const [rDirection, setRDirection] = useState<'receivable' | 'payable'>('receivable');
  const [rAmount, setRAmount] = useState('');
  const [rDueDate, setRDueDate] = useState(todayISO());
  const [rNote, setRNote] = useState('');

  // Settle modal
  const [settlingReminder, setSettlingReminder] = useState<Reminder | null>(null);
  const [settleBookId, setSettleBookId] = useState('');
  const [settleModeId, setSettleModeId] = useState('');

  const canWrite = business.role !== 'viewer';

  const loadReminders = useCallback(async () => {
    try {
      const res = await apiFetch<{ reminders: Reminder[] }>(`/api/businesses/${business.id}/reminders`);
      setReminders(res.reminders);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load reminders', 'error');
    }
  }, [business.id, onNotify]);

  useEffect(() => {
    void loadReminders();
  }, [loadReminders]);

  async function openPartyStatement(party: Party) {
    setSelectedParty(party);
    setLoadingStmt(true);
    try {
      const data = await apiFetch<{ entries: Entry[] }>(
        `/api/businesses/${business.id}/parties/${party.id}/statement`
      );
      setStatementEntries(data.entries);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load party statement', 'error');
    } finally {
      setLoadingStmt(false);
    }
  }

  async function createParty(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/businesses/${business.id}/parties`, {
        method: 'POST',
        body: JSON.stringify({
          name: pName,
          phone: pPhone,
          email: pEmail,
          type: pType,
          openingBalance: Number(pOpening || 0),
          notes: pNotes,
        }),
      });
      setPartyModal(false);
      setPName('');
      setPPhone('');
      setPEmail('');
      setPOpening('0');
      setPNotes('');
      onNotify('Party added to ledger');
      onRefreshParties();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add party', 'error');
    }
  }

  async function deleteParty(party: Party, e: React.MouseEvent) {
    e.stopPropagation();
    if (!window.confirm(`Delete party "${party.name}"? Existing cashbook entries will remain intact.`)) return;
    try {
      await apiFetch(`/api/businesses/${business.id}/parties/${party.id}`, { method: 'DELETE' });
      if (selectedParty?.id === party.id) setSelectedParty(null);
      onNotify('Party removed');
      onRefreshParties();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete party', 'error');
    }
  }

  async function createReminder(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/businesses/${business.id}/reminders`, {
        method: 'POST',
        body: JSON.stringify({
          partyId: rPartyId,
          direction: rDirection,
          amount: Number(rAmount),
          dueDate: rDueDate,
          note: rNote,
        }),
      });
      setReminderModal(false);
      setRAmount('');
      setRNote('');
      onNotify('Payment reminder scheduled');
      void loadReminders();
      onRefreshParties();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create reminder', 'error');
    }
  }

  async function confirmSettle(e: React.FormEvent) {
    e.preventDefault();
    if (!settlingReminder) return;
    try {
      await apiFetch(`/api/businesses/${business.id}/reminders/${settlingReminder.id}/settle`, {
        method: 'POST',
        body: JSON.stringify({
          bookId: settleBookId || undefined,
          paymentModeId: settleModeId || null,
        }),
      });
      setSettlingReminder(null);
      onNotify(settleBookId ? 'Settled & logged in Cashbook!' : 'Reminder marked as settled');
      void loadReminders();
      onRefreshParties();
      onBooksChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to settle reminder', 'error');
    }
  }

  const pendingReminders = reminders.filter((r) => r.status === 'pending');
  const totalReceivable = pendingReminders
    .filter((r) => r.direction === 'receivable')
    .reduce((s, r) => s + r.amount, 0);
  const totalPayable = pendingReminders
    .filter((r) => r.direction === 'payable')
    .reduce((s, r) => s + r.amount, 0);
  const overdueCount = pendingReminders.filter((r) => r.is_overdue).length;

  const filteredParties = typeFilter === 'all' ? parties : parties.filter((p) => p.type === typeFilter);
  const activeBooks = books.filter((b) => !b.is_archived);

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
          <p className="text-xs font-semibold uppercase text-slate-500">To Collect (Receivables)</p>
          <p className="text-2xl font-bold text-emerald-600 mt-1">{formatMoney(totalReceivable, business.currency)}</p>
          <p className="text-xs text-slate-400 mt-1">Pending customer dues</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
          <p className="text-xs font-semibold uppercase text-slate-500">To Pay (Payables)</p>
          <p className="text-2xl font-bold text-rose-600 mt-1">{formatMoney(totalPayable, business.currency)}</p>
          <p className="text-xs text-slate-400 mt-1">Pending supplier & staff dues</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
          <p className="text-xs font-semibold uppercase text-slate-500">Overdue Reminders</p>
          <p className={`text-2xl font-bold mt-1 ${overdueCount > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
            {overdueCount}
          </p>
          <p className="text-xs text-slate-400 mt-1">Past scheduled due date</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
          <p className="text-xs font-semibold uppercase text-slate-500">Active Parties</p>
          <p className="text-2xl font-bold text-indigo-700 mt-1">{parties.length}</p>
          <p className="text-xs text-slate-400 mt-1">Customers, suppliers & staff</p>
        </div>
      </div>

      {/* Tabs + Action Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex bg-white border border-slate-200 rounded-xl p-1">
          <button
            type="button"
            onClick={() => setTab('parties')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition ${
              tab === 'parties' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-4 h-4" /> Party Directory ({parties.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('reminders')}
            className={`px-4 py-2 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition ${
              tab === 'reminders' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BellRing className="w-4 h-4" /> Payment Reminders ({pendingReminders.length})
          </button>
        </div>

        {canWrite && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setRPartyId(parties[0]?.id || '');
                setReminderModal(true);
              }}
              disabled={parties.length === 0}
              className="px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <BellRing className="w-4 h-4" /> Add Reminder
            </button>
            <button
              type="button"
              onClick={() => setPartyModal(true)}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 shadow-sm"
            >
              <Plus className="w-4 h-4" /> Add Party
            </button>
          </div>
        )}
      </div>

      {tab === 'parties' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Party List */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
            <div className="p-3.5 border-b border-slate-100 flex items-center gap-1.5 overflow-x-auto">
              {(['all', 'customer', 'supplier', 'staff'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition ${
                    typeFilter === t ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {filteredParties.length === 0 ? (
                <p className="p-8 text-center text-sm text-slate-400">No parties in this category yet.</p>
              ) : (
                filteredParties.map((party) => (
                  <div
                    key={party.id}
                    onClick={() => openPartyStatement(party)}
                    className={`p-4 cursor-pointer flex items-center justify-between gap-3 hover:bg-slate-50 transition ${
                      selectedParty?.id === party.id ? 'bg-indigo-50/70 border-l-4 border-indigo-600' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-sm text-slate-900 truncate">{party.name}</p>
                        <span className="text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {party.type}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {party.phone || party.email || `${party.entry_count} entries`}
                      </p>
                    </div>
                    <div className="text-right shrink-0 flex items-center gap-2">
                      <div>
                        <p
                          className={`text-sm font-bold ${
                            party.net_balance >= 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {formatMoney(party.net_balance, business.currency, true)}
                        </p>
                        <p className="text-[10px] text-slate-400">{party.entry_count} txns</p>
                      </div>
                      {(business.role === 'owner' || business.role === 'partner') && (
                        <button
                          type="button"
                          onClick={(e) => deleteParty(party, e)}
                          className="p-1.5 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Selected Party Statement */}
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-5">
            {!selectedParty ? (
              <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center text-slate-400">
                <ArrowRightLeft className="w-10 h-10 text-slate-200 mb-3" />
                <p className="font-semibold text-slate-600">Select a party to view their complete statement</p>
                <p className="text-xs mt-1">
                  See all Cash-In & Cash-Out entries linked to this customer, supplier, or staff member across every book.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                  <div>
                    <h3 className="text-lg font-bold text-slate-900">{selectedParty.name}</h3>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                      {selectedParty.phone && (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5" /> {selectedParty.phone}
                        </span>
                      )}
                      {selectedParty.email && (
                        <span className="inline-flex items-center gap-1">
                          <Mail className="w-3.5 h-3.5" /> {selectedParty.email}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] uppercase font-semibold text-slate-400">Net Position</p>
                    <p
                      className={`text-xl font-extrabold ${
                        selectedParty.net_balance >= 0 ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {formatMoney(selectedParty.net_balance, business.currency, true)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 bg-slate-50 rounded-xl p-3 text-xs">
                  <div>
                    <span className="text-slate-400">Opening Balance</span>
                    <p className="font-bold text-slate-800 mt-0.5">
                      {formatMoney(selectedParty.opening_balance, business.currency)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Total Received (In)</span>
                    <p className="font-bold text-emerald-600 mt-0.5">
                      {formatMoney(selectedParty.total_in, business.currency)}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-400">Total Paid (Out)</span>
                    <p className="font-bold text-rose-600 mt-0.5">
                      {formatMoney(selectedParty.total_out, business.currency)}
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500 uppercase">
                      <tr>
                        <th className="py-2.5 px-3">Date</th>
                        <th className="py-2.5 px-3">Book & Remark</th>
                        <th className="py-2.5 px-3 text-right">Amount</th>
                        <th className="py-2.5 px-3 text-right">Running Bal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {loadingStmt ? (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-slate-400">
                            Loading statement...
                          </td>
                        </tr>
                      ) : statementEntries.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-slate-400">
                            No cashbook entries linked to this party yet.
                          </td>
                        </tr>
                      ) : (
                        statementEntries.map((e) => (
                          <tr key={e.id}>
                            <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                              {formatReadableDate(e.entry_date)}
                            </td>
                            <td className="py-2.5 px-3">
                              <p className="font-medium text-slate-800">{e.remark || '-'}</p>
                              <p className="text-[10px] text-slate-400">{e.book_name}</p>
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-bold whitespace-nowrap ${
                                e.type === 'in' ? 'text-emerald-600' : 'text-rose-600'
                              }`}
                            >
                              {e.type === 'in' ? '+' : '-'} {formatMoney(e.amount, business.currency)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-semibold text-slate-700 whitespace-nowrap">
                              {e.running_balance !== null ? formatMoney(e.running_balance, business.currency) : '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Reminders Tab */
        <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
          <div className="divide-y divide-slate-100">
            {reminders.length === 0 ? (
              <div className="p-12 text-center text-slate-400 text-sm">
                No payment reminders scheduled yet. Track upcoming customer collections or supplier due dates here.
              </div>
            ) : (
              reminders.map((r) => (
                <div
                  key={r.id}
                  className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    r.status === 'settled' ? 'bg-slate-50/70 opacity-70' : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        r.status === 'settled'
                          ? 'bg-slate-200 text-slate-500'
                          : r.is_overdue
                          ? 'bg-amber-100 text-amber-700'
                          : r.direction === 'receivable'
                          ? 'bg-emerald-50 text-emerald-600'
                          : 'bg-rose-50 text-rose-600'
                      }`}
                    >
                      {r.status === 'settled' ? (
                        <CheckCircle2 className="w-5 h-5" />
                      ) : r.is_overdue ? (
                        <AlertTriangle className="w-5 h-5" />
                      ) : (
                        <BellRing className="w-5 h-5" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-sm text-slate-900">{r.party_name}</p>
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            r.direction === 'receivable'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {r.direction === 'receivable' ? 'To Collect' : 'To Pay'}
                        </span>
                        {r.is_overdue && (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                            Overdue
                          </span>
                        )}
                        {r.status === 'settled' && (
                          <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">
                            Settled
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{r.note || 'Payment follow-up'}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">Due: {formatReadableDate(r.due_date)}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 self-end sm:self-center">
                    <span
                      className={`text-base font-extrabold ${
                        r.direction === 'receivable' ? 'text-emerald-600' : 'text-rose-600'
                      }`}
                    >
                      {formatMoney(r.amount, business.currency)}
                    </span>
                    {r.status === 'pending' && canWrite && (
                      <button
                        type="button"
                        onClick={() => {
                          setSettlingReminder(r);
                          setSettleBookId(activeBooks[0]?.id || '');
                          setSettleModeId(paymentModes[0]?.id || '');
                        }}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                      >
                        Mark Settled
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Create Party Modal */}
      {partyModal && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">Add Party to Ledger</h3>
              <button type="button" onClick={() => setPartyModal(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={createParty} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Party Name *</label>
                <input
                  required
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="e.g. Sunrise Enterprises"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
                  <select
                    value={pType}
                    onChange={(e) => setPType(e.target.value as 'customer' | 'supplier' | 'staff' | 'other')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    <option value="customer">Customer</option>
                    <option value="supplier">Supplier</option>
                    <option value="staff">Staff</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Opening Balance</label>
                  <input
                    type="number"
                    step="0.01"
                    value={pOpening}
                    onChange={(e) => setPOpening(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    value={pPhone}
                    onChange={(e) => setPPhone(e.target.value)}
                    placeholder="+91 98..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={pEmail}
                    onChange={(e) => setPEmail(e.target.value)}
                    placeholder="billing@party.com"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                <input
                  value={pNotes}
                  onChange={(e) => setPNotes(e.target.value)}
                  placeholder="Credit terms, GST number, address..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPartyModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold"
                >
                  Save Party
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Reminder Modal */}
      {reminderModal && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">Schedule Payment Reminder</h3>
              <button type="button" onClick={() => setReminderModal(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={createReminder} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Party *</label>
                <select
                  required
                  value={rPartyId}
                  onChange={(e) => setRPartyId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  {parties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.type})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Direction</label>
                  <select
                    value={rDirection}
                    onChange={(e) => setRDirection(e.target.value as 'receivable' | 'payable')}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    <option value="receivable">Receivable (To Collect)</option>
                    <option value="payable">Payable (To Pay)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Amount *</label>
                  <input
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={rAmount}
                    onChange={(e) => setRAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Due Date *</label>
                <input
                  required
                  type="date"
                  value={rDueDate}
                  onChange={(e) => setRDueDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Note</label>
                <input
                  value={rNote}
                  onChange={(e) => setRNote(e.target.value)}
                  placeholder="Invoice reference or payment note"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReminderModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold"
                >
                  Create Reminder
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Settle Reminder Modal */}
      {settlingReminder && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900 mb-1">Settle Payment Reminder</h3>
            <p className="text-xs text-slate-500 mb-4">
              {settlingReminder.party_name} —{' '}
              <span className="font-bold text-slate-800">
                {formatMoney(settlingReminder.amount, business.currency)}
              </span>{' '}
              ({settlingReminder.direction === 'receivable' ? 'Cash In' : 'Cash Out'})
            </p>
            <form onSubmit={confirmSettle} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Also record entry in Cashbook (optional)
                </label>
                <select
                  value={settleBookId}
                  onChange={(e) => setSettleBookId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="">Just mark settled (don't create ledger entry)</option>
                  {activeBooks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              {settleBookId && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Mode</label>
                  <select
                    value={settleModeId}
                    onChange={(e) => setSettleModeId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    {paymentModes.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSettlingReminder(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold"
                >
                  Confirm Settlement
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
