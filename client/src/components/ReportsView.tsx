import React, { useCallback, useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import {
  Sparkles,
  FileText,
  FileSpreadsheet,
  Download,
  TrendingUp,
  AlertCircle,
  Info,
  CheckCircle2,
  Table2,
} from 'lucide-react';
import type { AnalyticsResponse, Book, Business, ReportType } from '../types';
import { apiFetch, downloadExportFile } from '../lib/api';
import { formatMoney, formatReadableDate, getDatePreset } from '../lib/format';

interface Props {
  business: Business;
  books: Book[];
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

const REPORT_MODES: Array<{ id: ReportType; label: string }> = [
  { id: 'all', label: 'All Entries' },
  { id: 'day', label: 'Day-wise' },
  { id: 'category', label: 'Category-wise' },
  { id: 'party', label: 'Party-wise' },
  { id: 'mode', label: 'Payment Mode-wise' },
  { id: 'member', label: 'Member-wise' },
];

export function ReportsView({ business, books, onNotify }: Props) {
  const [bookId, setBookId] = useState('');
  const [preset, setPreset] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reportType, setReportType] = useState<ReportType>('day');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (bookId) qs.set('bookId', bookId);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      const res = await apiFetch<AnalyticsResponse>(
        `/api/businesses/${business.id}/reports/analytics?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load analytics', 'error');
    } finally {
      setLoading(false);
    }
  }, [business.id, bookId, startDate, endDate, onNotify]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  function onPresetChange(next: string) {
    setPreset(next);
    const range = getDatePreset(next);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
  }

  async function doExport(format: 'pdf' | 'xlsx' | 'csv') {
    setExporting(true);
    try {
      await downloadExportFile(
        business.id,
        {
          bookId: bookId || undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          reportType,
        },
        format
      );
      const modeName = REPORT_MODES.find((m) => m.id === reportType)?.label || reportType;
      onNotify(`Exported ${modeName} (${format.toUpperCase()})`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export failed', 'error');
    } finally {
      setExporting(false);
    }
  }

  const expenseCategories = (data?.categories || []).filter((c) => c.total_out > 0);

  return (
    <div className="space-y-6">
      {/* Filter, Report Mode & Export Header */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={bookId}
              onChange={(e) => setBookId(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
            >
              <option value="">All Cashbooks</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>

            <select
              value={preset}
              onChange={(e) => onPresetChange(e.target.value)}
              className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold bg-white"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="week">Last 7 Days</option>
              <option value="month">This Month</option>
              <option value="lastMonth">Last Month</option>
            </select>

            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting}
              onClick={() => doExport('pdf')}
              className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" /> Export PDF
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => doExport('xlsx')}
              className="px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => doExport('csv')}
              className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          </div>
        </div>

        {/* Multi-Mode Report Selector */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            Report Type:
          </span>
          {REPORT_MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => setReportType(m.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                reportType === m.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {loading || !data ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-16 text-center text-slate-400">
          Compiling financial reports...
        </div>
      ) : (
        <>
          {/* Summary KPI Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-semibold uppercase text-slate-500">Cash In ({data.totals.in_count})</p>
              <p className="text-2xl font-extrabold text-emerald-600 mt-1">
                {formatMoney(data.totals.total_in, business.currency)}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-semibold uppercase text-slate-500">Cash Out ({data.totals.out_count})</p>
              <p className="text-2xl font-extrabold text-rose-600 mt-1">
                {formatMoney(data.totals.total_out, business.currency)}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-semibold uppercase text-slate-500">Net Cashflow</p>
              <p
                className={`text-2xl font-extrabold mt-1 ${
                  data.totals.net_balance >= 0 ? 'text-slate-900' : 'text-rose-600'
                }`}
              >
                {formatMoney(data.totals.net_balance, business.currency)}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs font-semibold uppercase text-slate-500">Cash Margin Rate</p>
              <p className="text-2xl font-extrabold text-indigo-600 mt-1">{data.totals.savings_rate}%</p>
            </div>
          </div>

          {/* Interactive Multi-Mode Summary Table Preview */}
          {reportType !== 'all' && (
            <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
                <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
                  <Table2 className="w-4 h-4 text-indigo-600" />
                  {REPORT_MODES.find((m) => m.id === reportType)?.label} Summary Preview
                </h3>
                <span className="text-[11px] text-slate-400">
                  Exports above match this exact summary mode
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 uppercase font-bold border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4">
                        {reportType === 'day'
                          ? 'Date'
                          : reportType === 'category'
                          ? 'Category'
                          : reportType === 'party'
                          ? 'Party'
                          : reportType === 'mode'
                          ? 'Payment Mode'
                          : 'Team Member'}
                      </th>
                      <th className="py-3 px-4 text-right">Entries</th>
                      <th className="py-3 px-4 text-right">Cash In</th>
                      <th className="py-3 px-4 text-right">Cash Out</th>
                      <th className="py-3 px-4 text-right">
                        {reportType === 'day' ? 'Closing Balance' : 'Net'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {reportType === 'day' &&
                      (data.daySummary || []).map((r) => (
                        <tr key={r.date} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-semibold text-slate-800">{formatReadableDate(r.date)}</td>
                          <td className="py-2.5 px-4 text-right text-slate-500">{r.count}</td>
                          <td className="py-2.5 px-4 text-right font-bold text-emerald-600">
                            {formatMoney(r.cash_in, business.currency)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-bold text-rose-600">
                            {formatMoney(r.cash_out, business.currency)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-bold text-slate-900">
                            {formatMoney(r.closing_balance, business.currency)}
                          </td>
                        </tr>
                      ))}
                    {reportType === 'category' &&
                      data.categories.map((r) => {
                        const net = r.total_in - r.total_out;
                        return (
                          <tr key={r.name} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-semibold text-slate-800 flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: r.color }} />
                              {r.name}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-500">{r.count ?? '-'}</td>
                            <td className="py-2.5 px-4 text-right font-bold text-emerald-600">
                              {formatMoney(r.total_in, business.currency)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-bold text-rose-600">
                              {formatMoney(r.total_out, business.currency)}
                            </td>
                            <td className={`py-2.5 px-4 text-right font-bold ${net >= 0 ? 'text-slate-900' : 'text-rose-600'}`}>
                              {formatMoney(net, business.currency)}
                            </td>
                          </tr>
                        );
                      })}
                    {reportType === 'party' &&
                      (data.partySummary || []).map((r) => {
                        const net = r.total_in - r.total_out;
                        return (
                          <tr key={`${r.name}-${r.party_type}`} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-semibold text-slate-800">
                              {r.name}{' '}
                              <span className="text-[10px] uppercase text-slate-400 ml-1">({r.party_type})</span>
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-500">{r.count}</td>
                            <td className="py-2.5 px-4 text-right font-bold text-emerald-600">
                              {formatMoney(r.total_in, business.currency)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-bold text-rose-600">
                              {formatMoney(r.total_out, business.currency)}
                            </td>
                            <td className={`py-2.5 px-4 text-right font-bold ${net >= 0 ? 'text-slate-900' : 'text-rose-600'}`}>
                              {formatMoney(net, business.currency)}
                            </td>
                          </tr>
                        );
                      })}
                    {reportType === 'mode' &&
                      data.paymentModes.map((r) => {
                        const net = r.total_in - r.total_out;
                        return (
                          <tr key={r.name} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-semibold text-slate-800">{r.name}</td>
                            <td className="py-2.5 px-4 text-right text-slate-500">{r.count}</td>
                            <td className="py-2.5 px-4 text-right font-bold text-emerald-600">
                              {formatMoney(r.total_in, business.currency)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-bold text-rose-600">
                              {formatMoney(r.total_out, business.currency)}
                            </td>
                            <td className={`py-2.5 px-4 text-right font-bold ${net >= 0 ? 'text-slate-900' : 'text-rose-600'}`}>
                              {formatMoney(net, business.currency)}
                            </td>
                          </tr>
                        );
                      })}
                    {reportType === 'member' &&
                      (data.memberSummary || []).map((r) => {
                        const net = r.total_in - r.total_out;
                        return (
                          <tr key={r.name} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-semibold text-slate-800">{r.name}</td>
                            <td className="py-2.5 px-4 text-right text-slate-500">{r.count}</td>
                            <td className="py-2.5 px-4 text-right font-bold text-emerald-600">
                              {formatMoney(r.total_in, business.currency)}
                            </td>
                            <td className="py-2.5 px-4 text-right font-bold text-rose-600">
                              {formatMoney(r.total_out, business.currency)}
                            </td>
                            <td className={`py-2.5 px-4 text-right font-bold ${net >= 0 ? 'text-slate-900' : 'text-rose-600'}`}>
                              {formatMoney(net, business.currency)}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Smart Business Insights */}
          {data.insights.length > 0 && (
            <div className="bg-gradient-to-r from-indigo-950 to-slate-900 rounded-2xl p-5 text-white">
              <div className="flex items-center gap-2 mb-3">
                <Sparkles className="w-5 h-5 text-amber-400" />
                <h3 className="font-bold text-base">Smart CashBook Insights</h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {data.insights.map((ins, i) => (
                  <div
                    key={i}
                    className="rounded-xl bg-white/10 border border-white/10 p-3.5 flex items-start gap-3"
                  >
                    {ins.type === 'positive' ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                    ) : ins.type === 'warning' ? (
                      <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <Info className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-semibold text-sm">{ins.title}</p>
                      <p className="text-xs text-indigo-100/80 mt-0.5">{ins.message}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-indigo-600" /> Cash In vs Cash Out Trend
                </h3>
              </div>
              {data.trend.length === 0 ? (
                <p className="py-16 text-center text-sm text-slate-400">No entries in selected date range.</p>
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.trend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip
                        formatter={(value: number) => formatMoney(Number(value), business.currency)}
                      />
                      <Bar dataKey="cash_in" name="Cash In" fill="#10b981" radius={[6, 6, 0, 0]} />
                      <Bar dataKey="cash_out" name="Cash Out" fill="#f43f5e" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-5">
              <h3 className="font-bold text-slate-900 mb-4">Expenses by Category</h3>
              {expenseCategories.length === 0 ? (
                <p className="py-16 text-center text-sm text-slate-400">No Cash-Out expenses recorded.</p>
              ) : (
                <>
                  <div className="h-52">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={expenseCategories}
                          dataKey="total_out"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius={52}
                          outerRadius={82}
                          paddingAngle={3}
                        >
                          {expenseCategories.map((c, idx) => (
                            <Cell key={idx} fill={c.color || '#6366f1'} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(v: number) => formatMoney(Number(v), business.currency)} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="space-y-2 mt-2 max-h-40 overflow-y-auto">
                    {expenseCategories.map((c) => (
                      <div key={c.name} className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-2 text-slate-700 font-medium">
                          <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                          {c.name}
                        </span>
                        <span className="font-bold text-slate-900">
                          {formatMoney(c.total_out, business.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Payment Modes & Book Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
              <h3 className="font-bold text-slate-900 mb-4">Breakdown by Payment Mode</h3>
              <div className="space-y-2.5">
                {data.paymentModes.map((pm) => (
                  <div
                    key={pm.name}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-50 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-800">{pm.name}</p>
                      <p className="text-[11px] text-slate-400">{pm.count} transactions</p>
                    </div>
                    <div className="flex items-center gap-4 text-right">
                      <div>
                        <p className="text-[10px] text-slate-400">In</p>
                        <p className="font-bold text-emerald-600">{formatMoney(pm.total_in, business.currency)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400">Out</p>
                        <p className="font-bold text-rose-600">{formatMoney(pm.total_out, business.currency)}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200/90 p-5">
              <h3 className="font-bold text-slate-900 mb-4">Book-by-Book Comparison</h3>
              <div className="space-y-2.5">
                {data.bookComparison.map((bk) => {
                  const net = bk.total_in - bk.total_out;
                  return (
                    <div
                      key={bk.id}
                      className="flex items-center justify-between p-3 rounded-xl bg-slate-50 text-xs"
                    >
                      <p className="font-bold text-slate-800">{bk.name}</p>
                      <div className="flex items-center gap-4 text-right">
                        <span className="text-emerald-600 font-semibold">
                          +{formatMoney(bk.total_in, business.currency)}
                        </span>
                        <span className="text-rose-600 font-semibold">
                          -{formatMoney(bk.total_out, business.currency)}
                        </span>
                        <span className={`font-bold ${net >= 0 ? 'text-slate-900' : 'text-rose-600'}`}>
                          {formatMoney(net, business.currency)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
