import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Users,
  BarChart3,
  ShieldCheck,
  Settings,
  Building2,
  Plus,
  LogOut,
  Lock,
  Menu,
  X,
  CheckCircle2,
  AlertCircle,
  Moon,
  Sun,
} from 'lucide-react';
import type { Book, Business, Category, Party, PaymentMode, User } from './types';
import { apiFetch, getStoredToken, setStoredToken } from './lib/api';
import { AuthScreen } from './components/AuthScreen';
import { PinLockScreen } from './components/PinLockScreen';
import { BooksDashboard } from './components/BooksDashboard';
import { BookLedgerView } from './components/BookLedgerView';
import { PartiesView } from './components/PartiesView';
import { ReportsView } from './components/ReportsView';
import { TeamApprovalsView } from './components/TeamApprovalsView';
import { SettingsView } from './components/SettingsView';

type NavTab = 'books' | 'parties' | 'reports' | 'team' | 'settings';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [locked, setLocked] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem('cashbook_dark_mode') === 'true');

  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [activeBusinessId, setActiveBusinessId] = useState<string>('');
  const [books, setBooks] = useState<Book[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [activeBook, setActiveBook] = useState<Book | null>(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [paymentModes, setPaymentModes] = useState<PaymentMode[]>([]);
  const [parties, setParties] = useState<Party[]>([]);

  const [nav, setNav] = useState<NavTab>('books');
  const [mobileMenu, setMobileMenu] = useState(false);

  // Create new business modal
  const [bizModal, setBizModal] = useState(false);
  const [newBizName, setNewBizName] = useState('');
  const [newBizCategory, setNewBizCategory] = useState('Retail');
  const [newBizCurrency, setNewBizCurrency] = useState('INR');

  // Toast
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('cashbook_dark_mode', String(darkMode));
  }, [darkMode]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Restore session on mount
  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    apiFetch<{ user: User }>('/api/auth/me')
      .then((res) => {
        setUser(res.user);
        if (res.user.hasPin) setLocked(true);
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setBooting(false));
  }, []);

  const loadBusinesses = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ businesses: Business[] }>('/api/businesses');
      setBusinesses(res.businesses);
      setActiveBusinessId((prev) => {
        if (prev && res.businesses.some((b) => b.id === prev)) return prev;
        return res.businesses[0]?.id || '';
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load businesses', 'error');
    }
  }, [user, notify]);

  useEffect(() => {
    void loadBusinesses();
  }, [loadBusinesses]);

  const loadBusinessBooks = useCallback(async () => {
    if (!activeBusinessId) return;
    try {
      const res = await apiFetch<{ books: Book[] }>(
        `/api/businesses/${activeBusinessId}/books?includeArchived=${includeArchived}`
      );
      setBooks(res.books);
      setActiveBook((prev) => (prev ? res.books.find((b) => b.id === prev.id) || null : null));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load cashbooks', 'error');
    }
  }, [activeBusinessId, includeArchived, notify]);

  const loadBusinessMeta = useCallback(async () => {
    if (!activeBusinessId) return;
    try {
      const [cRes, pmRes, pRes] = await Promise.all([
        apiFetch<{ categories: Category[] }>(`/api/businesses/${activeBusinessId}/categories`),
        apiFetch<{ paymentModes: PaymentMode[] }>(`/api/businesses/${activeBusinessId}/payment-modes`),
        apiFetch<{ parties: Party[] }>(`/api/businesses/${activeBusinessId}/parties`),
      ]);
      setCategories(cRes.categories);
      setPaymentModes(pmRes.paymentModes);
      setParties(pRes.parties);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load workspace metadata', 'error');
    }
  }, [activeBusinessId, notify]);

  useEffect(() => {
    void loadBusinessBooks();
    void loadBusinessMeta();
  }, [loadBusinessBooks, loadBusinessMeta]);

  async function createBusiness(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await apiFetch<{ business: Business }>('/api/businesses', {
        method: 'POST',
        body: JSON.stringify({ name: newBizName, category: newBizCategory, currency: newBizCurrency }),
      });
      setBizModal(false);
      setNewBizName('');
      await loadBusinesses();
      setActiveBusinessId(res.business.id);
      setActiveBook(null);
      setNav('books');
      notify(`Created business "${res.business.name}"`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create business', 'error');
    }
  }

  function handleLogout() {
    setStoredToken(null);
    setUser(null);
    setBusinesses([]);
    setBooks([]);
    setActiveBook(null);
    setLocked(false);
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 text-sm">
        Connecting to CashBook Neon PostgreSQL...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(u) => {
          setUser(u);
          setLocked(false);
        }}
      />
    );
  }

  const activeBusiness = businesses.find((b) => b.id === activeBusinessId) || businesses[0] || null;
  const totalPendingApprovals = books.reduce((s, b) => s + Number(b.pending_count || 0), 0);

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'books', label: 'Cashbooks', icon: BookOpen },
    { id: 'parties', label: 'Party Ledger', icon: Users },
    { id: 'reports', label: 'Reports & Export', icon: BarChart3 },
    { id: 'team', label: 'Team & Approvals', icon: ShieldCheck, badge: totalPendingApprovals },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const pageTitle =
    nav === 'books' && activeBook
      ? activeBook.name
      : navItems.find((n) => n.id === nav)?.label || 'CashBook';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {locked && (
        <PinLockScreen
          userName={user.name}
          onUnlock={() => setLocked(false)}
          onLogout={handleLogout}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 w-64 bg-slate-950 text-slate-200 flex flex-col transform transition-transform lg:translate-x-0 lg:static ${
          mobileMenu ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="px-5 py-4 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center">
              <BookOpen className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h1 className="font-bold text-white leading-none">CashBook</h1>
              <span className="text-[10px] text-emerald-400 font-semibold tracking-wide">
                NEON CLOUD LEDGER
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenu(false)}
            className="lg:hidden p-1 text-slate-400"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Business Switcher */}
        <div className="p-4 border-b border-white/10">
          <label className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1 mb-1.5">
            <Building2 className="w-3 h-3" /> Active Business
          </label>
          <select
            value={activeBusinessId}
            onChange={(e) => {
              setActiveBusinessId(e.target.value);
              setActiveBook(null);
            }}
            className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/10 text-xs font-semibold text-white focus:outline-none focus:ring-2 focus:ring-indigo-400"
          >
            {businesses.map((b) => (
              <option key={b.id} value={b.id} className="text-slate-900">
                {b.name} ({b.currency})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setBizModal(true)}
            className="mt-2 w-full py-1.5 px-2.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-indigo-300 flex items-center justify-center gap-1 transition"
          >
            <Plus className="w-3.5 h-3.5" /> Add Another Business
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = nav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setNav(item.id);
                  if (item.id === 'books') setActiveBook(null);
                  setMobileMenu(false);
                }}
                className={`w-full px-3.5 py-2.5 rounded-xl text-sm font-semibold flex items-center justify-between transition ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {item.badge && item.badge > 0 ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-slate-950">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* User Profile Footer */}
        <div className="p-4 border-t border-white/10 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">{user.name}</p>
              <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
            </div>
            {activeBusiness && (
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-white/10 text-indigo-300">
                {activeBusiness.role}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {user.hasPin && (
              <button
                type="button"
                onClick={() => setLocked(true)}
                className="flex-1 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-slate-200 flex items-center justify-center gap-1.5"
              >
                <Lock className="w-3.5 h-3.5" /> Lock
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="flex-1 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-xs font-semibold text-rose-300 flex items-center justify-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-20 bg-white/90 backdrop-blur-md border-b border-slate-200 px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenu(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 text-slate-600"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">{pageTitle}</h2>
              {activeBusiness && (
                <p className="text-[11px] text-slate-500 truncate">
                  {activeBusiness.name} • {activeBusiness.category}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              title={darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 transition"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
            </button>
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-semibold px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              Neon DB Synced
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {!activeBusiness ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center">
              <p className="font-semibold text-slate-700 mb-3">Create your first business workspace</p>
              <button
                type="button"
                onClick={() => setBizModal(true)}
                className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold"
              >
                Create Business
              </button>
            </div>
          ) : nav === 'books' && activeBook ? (
            <BookLedgerView
              business={activeBusiness}
              book={activeBook}
              allBooks={books}
              categories={categories}
              paymentModes={paymentModes}
              parties={parties}
              onBack={() => setActiveBook(null)}
              onMetaUpdated={() => void loadBusinessMeta()}
              onBooksChanged={() => {
                void loadBusinessBooks();
                void loadBusinesses();
              }}
              onNotify={notify}
            />
          ) : nav === 'books' ? (
            <BooksDashboard
              business={activeBusiness}
              books={books}
              includeArchived={includeArchived}
              onToggleArchived={() => setIncludeArchived((v) => !v)}
              onOpenBook={(bk) => setActiveBook(bk)}
              onRefresh={() => {
                void loadBusinessBooks();
                void loadBusinesses();
              }}
              onNotify={notify}
            />
          ) : nav === 'parties' ? (
            <PartiesView
              business={activeBusiness}
              parties={parties}
              books={books}
              paymentModes={paymentModes}
              onRefreshParties={() => void loadBusinessMeta()}
              onBooksChanged={() => {
                void loadBusinessBooks();
                void loadBusinesses();
              }}
              onNotify={notify}
            />
          ) : nav === 'reports' ? (
            <ReportsView business={activeBusiness} books={books} onNotify={notify} />
          ) : nav === 'team' ? (
            <TeamApprovalsView
              business={activeBusiness}
              onBooksChanged={() => {
                void loadBusinessBooks();
                void loadBusinesses();
              }}
              onNotify={notify}
            />
          ) : (
            <SettingsView
              user={user}
              business={activeBusiness}
              categories={categories}
              paymentModes={paymentModes}
              darkMode={darkMode}
              onToggleDarkMode={() => setDarkMode((d) => !d)}
              onUserUpdated={setUser}
              onBusinessUpdated={() => void loadBusinesses()}
              onMetaUpdated={() => void loadBusinessMeta()}
              onBooksChanged={() => {
                void loadBusinessBooks();
                void loadBusinesses();
              }}
              onLockNow={() => setLocked(true)}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Create Business Modal */}
      {bizModal && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">Create New Business</h3>
              <button type="button" onClick={() => setBizModal(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={createBusiness} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Business Name *</label>
                <input
                  required
                  autoFocus
                  value={newBizName}
                  onChange={(e) => setNewBizName(e.target.value)}
                  placeholder="e.g. City Cafe, Wholesale Mart, Personal"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                  <input
                    value={newBizCategory}
                    onChange={(e) => setNewBizCategory(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Currency</label>
                  <select
                    value={newBizCurrency}
                    onChange={(e) => setNewBizCurrency(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm bg-white"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="AED">AED</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBizModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-indigo-600 text-white text-sm font-semibold"
                >
                  Create Business
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-xl flex items-center gap-2.5 text-sm font-semibold text-white transition ${
            toast.type === 'error' ? 'bg-rose-600' : 'bg-slate-900'
          }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-200" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          )}
          {toast.msg}
        </div>
      )}
    </div>
  );
}
