import React, { useCallback, useEffect, useState } from 'react';
import {
  UserPlus,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Trash2,
  History,
  Paperclip,
  X,
} from 'lucide-react';
import type { AuditLog, Business, BusinessRole, Entry, Member } from '../types';
import { apiFetch } from '../lib/api';
import { formatMoney, formatReadableDate } from '../lib/format';

interface Props {
  business: Business;
  onBooksChanged: () => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const ROLE_DESC: Record<BusinessRole, string> = {
  owner: 'Full control over business, team, books, entries & deletion',
  partner: 'Manage books, entries, parties, categories & approve staff entries',
  staff: 'Add Cash-In/Out entries & edit own entries (subject to book approvals)',
  viewer: 'Read-only access to books, analytics & report exports',
};

export function TeamApprovalsView({ business, onBooksChanged, onNotify }: Props) {
  const [members, setMembers] = useState<Member[]>([]);
  const [approvals, setApprovals] = useState<Entry[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invName, setInvName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invRole, setInvRole] = useState<'partner' | 'staff' | 'viewer'>('staff');

  const canManageTeam = business.role === 'owner' || business.role === 'partner';

  const loadAll = useCallback(async () => {
    try {
      const [mRes, aRes, lRes] = await Promise.all([
        apiFetch<{ members: Member[] }>(`/api/businesses/${business.id}/members`),
        apiFetch<{ approvals: Entry[] }>(`/api/businesses/${business.id}/approvals`),
        apiFetch<{ logs: AuditLog[] }>(`/api/businesses/${business.id}/audit-logs`),
      ]);
      setMembers(mRes.members);
      setApprovals(aRes.approvals);
      setLogs(lRes.logs);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load team data', 'error');
    }
  }, [business.id, onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch(`/api/businesses/${business.id}/members`, {
        method: 'POST',
        body: JSON.stringify({ name: invName, email: invEmail, role: invRole }),
      });
      setInviteOpen(false);
      setInvName('');
      setInvEmail('');
      onNotify('Team member added');
      void loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add member', 'error');
    }
  }

  async function handleRoleChange(memberId: string, role: 'partner' | 'staff' | 'viewer') {
    try {
      await apiFetch(`/api/businesses/${business.id}/members/${memberId}`, {
        method: 'PUT',
        body: JSON.stringify({ role }),
      });
      onNotify('Member role updated');
      void loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update role', 'error');
    }
  }

  async function handleRemoveMember(member: Member) {
    if (!window.confirm(`Remove ${member.name} from ${business.name}?`)) return;
    try {
      await apiFetch(`/api/businesses/${business.id}/members/${member.id}`, { method: 'DELETE' });
      onNotify('Member removed');
      void loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove member', 'error');
    }
  }

  async function handleDecision(entryId: string, decision: 'approved' | 'rejected') {
    try {
      await apiFetch(`/api/businesses/${business.id}/entries/${entryId}/approval`, {
        method: 'POST',
        body: JSON.stringify({ decision }),
      });
      onNotify(decision === 'approved' ? 'Entry approved and posted to balance' : 'Entry rejected');
      void loadAll();
      onBooksChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Approval action failed', 'error');
    }
  }

  return (
    <div className="space-y-6">
      {/* Pending Approvals Queue */}
      <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-amber-500" />
              Pending Entry Approvals ({approvals.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Entries submitted by staff in Approval-Mode books await Owner or Partner sign-off.
            </p>
          </div>
        </div>

        {approvals.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-400">
            All caught up! No pending staff entries awaiting approval.
          </p>
        ) : (
          <div className="divide-y divide-slate-100">
            {approvals.map((item) => (
              <div
                key={item.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50"
              >
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700">
                      {item.book_name}
                    </span>
                    <span className="font-bold text-sm text-slate-900">{item.remark || 'No remark'}</span>
                    {item.attachment_url && (
                      <a
                        href={item.attachment_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-sky-600 hover:underline"
                      >
                        <Paperclip className="w-3.5 h-3.5" /> Receipt
                      </a>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Submitted by <span className="font-semibold text-slate-700">{item.created_by_name}</span> on{' '}
                    {formatReadableDate(item.entry_date)} at {item.entry_time}
                    {item.category_name ? ` • ${item.category_name}` : ''}
                    {item.payment_mode_name ? ` • ${item.payment_mode_name}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-3 self-end sm:self-center">
                  <span
                    className={`text-base font-extrabold ${
                      item.type === 'in' ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {item.type === 'in' ? '+' : '-'} {formatMoney(item.amount, business.currency)}
                  </span>
                  {canManageTeam && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleDecision(item.id, 'approved')}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDecision(item.id, 'rejected')}
                        className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Team Members & RBAC */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-slate-900">Team Members ({members.length})</h3>
              <p className="text-xs text-slate-500">Control who can add, edit, approve, or export entries.</p>
            </div>
            {canManageTeam && (
              <button
                type="button"
                onClick={() => setInviteOpen(true)}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-4 h-4" /> Add Staff / Partner
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {members.map((m) => (
              <div key={m.id} className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-bold text-sm text-slate-900 truncate">{m.name}</p>
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                        m.status === 'active'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {m.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 truncate">{m.email}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{ROLE_DESC[m.role]}</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {m.role === 'owner' ? (
                    <span className="px-3 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold uppercase">
                      Owner
                    </span>
                  ) : business.role === 'owner' ? (
                    <select
                      value={m.role}
                      onChange={(e) =>
                        handleRoleChange(m.id, e.target.value as 'partner' | 'staff' | 'viewer')
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold bg-white capitalize"
                    >
                      <option value="partner">Partner</option>
                      <option value="staff">Staff</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  ) : (
                    <span className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold uppercase">
                      {m.role}
                    </span>
                  )}

                  {canManageTeam && m.role !== 'owner' && (
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(m)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Audit / Activity Feed */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h3 className="font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-indigo-600" /> Recent Activity Log
            </h3>
          </div>
          <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
            {logs.length === 0 ? (
              <p className="p-8 text-center text-xs text-slate-400">No activity logged yet.</p>
            ) : (
              logs.map((log) => (
                <div key={log.id} className="p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">{log.user_name}</span>
                    <span className="text-[10px] text-slate-400">
                      {new Date(log.created_at).toLocaleString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-slate-600 mt-0.5">
                    <span className="font-mono text-[11px] bg-slate-100 px-1.5 py-0.5 rounded text-indigo-700">
                      {log.action}
                    </span>
                    {log.book_name ? ` in ${log.book_name}` : ''}
                  </p>
                  {log.details && Object.keys(log.details).length > 0 && (
                    <p className="text-[11px] text-slate-400 mt-1 truncate">
                      {Object.entries(log.details)
                        .map(([k, v]) => `${k}: ${String(v)}`)
                        .join(' • ')}
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Invite Member Modal */}
      {inviteOpen && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">Add Team Member</h3>
              <button type="button" onClick={() => setInviteOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleInvite} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name *</label>
                <input
                  required
                  value={invName}
                  onChange={(e) => setInvName(e.target.value)}
                  placeholder="e.g. Neha Kulkarni"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address *</label>
                <input
                  required
                  type="email"
                  value={invEmail}
                  onChange={(e) => setInvEmail(e.target.value)}
                  placeholder="neha@company.com"
                  className="w-full px-3.5 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
                <select
                  value={invRole}
                  onChange={(e) => setInvRole(e.target.value as 'partner' | 'staff' | 'viewer')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="partner">Partner — Manage books & approve entries</option>
                  <option value="staff">Staff — Add & edit own entries</option>
                  <option value="viewer">Viewer — Read-only & export reports</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInviteOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold"
                >
                  Add Member
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
