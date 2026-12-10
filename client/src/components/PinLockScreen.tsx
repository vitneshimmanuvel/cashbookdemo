import React, { useState } from 'react';
import { Lock, Delete, LogOut } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface Props {
  userName: string;
  onUnlock: () => void;
  onLogout: () => void;
}

export function PinLockScreen({ userName, onUnlock, onLogout }: Props) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);

  async function submitPin(nextPin: string) {
    setVerifying(true);
    setError('');
    try {
      await apiFetch('/api/auth/pin/verify', {
        method: 'POST',
        body: JSON.stringify({ pin: nextPin }),
      });
      onUnlock();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect PIN');
      setPin('');
    } finally {
      setVerifying(false);
    }
  }

  function pressDigit(d: string) {
    if (verifying || pin.length >= 4) return;
    const next = pin + d;
    setPin(next);
    if (next.length === 4) {
      void submitPin(next);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-xs bg-white rounded-3xl p-7 shadow-2xl text-center">
        <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-4">
          <Lock className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">CashBook Locked</h2>
        <p className="text-xs text-slate-500 mt-1 mb-5">Enter your 4-digit App Lock PIN for {userName}</p>

        <div className="flex justify-center gap-3 mb-4">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`w-4 h-4 rounded-full border-2 transition ${
                pin.length > idx ? 'bg-indigo-600 border-indigo-600 scale-110' : 'border-slate-300'
              }`}
            />
          ))}
        </div>

        {error && <p className="text-xs text-rose-600 font-medium mb-3">{error}</p>}

        <div className="grid grid-cols-3 gap-2.5 mt-4">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => pressDigit(d)}
              className="h-12 rounded-xl bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 font-bold text-lg text-slate-800 transition"
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={onLogout}
            title="Sign out"
            className="h-12 rounded-xl bg-slate-50 hover:bg-rose-50 text-slate-500 hover:text-rose-600 flex items-center justify-center transition"
          >
            <LogOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => pressDigit('0')}
            className="h-12 rounded-xl bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 font-bold text-lg text-slate-800 transition"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => setPin((p) => p.slice(0, -1))}
            className="h-12 rounded-xl bg-slate-50 hover:bg-slate-200 text-slate-600 flex items-center justify-center transition"
          >
            <Delete className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
}
