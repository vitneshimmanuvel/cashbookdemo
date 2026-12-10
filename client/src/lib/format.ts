const CURRENCY_CONFIG: Record<string, { symbol: string; locale: string }> = {
  INR: { symbol: '₹', locale: 'en-IN' },
  USD: { symbol: '$', locale: 'en-US' },
  EUR: { symbol: '€', locale: 'de-DE' },
  GBP: { symbol: '£', locale: 'en-GB' },
  AED: { symbol: 'AED ', locale: 'en-AE' },
  SGD: { symbol: 'S$', locale: 'en-SG' },
};

export function formatMoney(amount: number, currency = 'INR', showSign = false): string {
  const cfg = CURRENCY_CONFIG[currency] || { symbol: `${currency} `, locale: 'en-US' };
  const abs = Math.abs(Number(amount || 0));
  const formatted = abs.toLocaleString(cfg.locale, {
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  if (amount < 0) return `-${cfg.symbol}${formatted}`;
  if (showSign && amount > 0) return `+${cfg.symbol}${formatted}`;
  return `${cfg.symbol}${formatted}`;
}

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function currentTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function getDatePreset(preset: string): { startDate: string; endDate: string } {
  const now = new Date();
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  if (preset === 'today') {
    const t = fmt(now);
    return { startDate: t, endDate: t };
  }
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(y.getDate() - 1);
    const s = fmt(y);
    return { startDate: s, endDate: s };
  }
  if (preset === 'week') {
    const start = new Date(now);
    start.setDate(now.getDate() - 6);
    return { startDate: fmt(start), endDate: fmt(now) };
  }
  if (preset === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startDate: fmt(start), endDate: fmt(now) };
  }
  if (preset === 'lastMonth') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { startDate: fmt(start), endDate: fmt(end) };
  }
  return { startDate: '', endDate: '' };
}

export function formatReadableDate(isoDate: string): string {
  if (!isoDate) return '-';
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/**
 * Safely evaluates simple arithmetic expressions like "250+150*2" without eval().
 */
export function evaluateAmountExpression(expr: string): number | null {
  const cleaned = expr.replace(/,/g, '').replace(/\s+/g, '');
  if (!cleaned || !/^[0-9+\-*/().]+$/.test(cleaned)) return null;

  const tokens = cleaned.match(/(\d+(?:\.\d+)?|[+\-*/()])/g);
  if (!tokens) return null;

  let pos = 0;
  function parseExpr(): number {
    let left = parseTerm();
    while (pos < tokens!.length && (tokens![pos] === '+' || tokens![pos] === '-')) {
      const op = tokens![pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseFactor();
    while (pos < tokens!.length && (tokens![pos] === '*' || tokens![pos] === '/')) {
      const op = tokens![pos++];
      const right = parseFactor();
      if (op === '/' && right === 0) return NaN;
      left = op === '*' ? left * right : left / right;
    }
    return left;
  }

  function parseFactor(): number {
    const tok = tokens![pos];
    if (tok === '(') {
      pos++;
      const val = parseExpr();
      if (tokens![pos] === ')') pos++;
      return val;
    }
    if (tok === '-') {
      pos++;
      return -parseFactor();
    }
    pos++;
    return Number(tok);
  }

  const result = parseExpr();
  if (pos !== tokens.length || !Number.isFinite(result) || result <= 0) return null;
  return Math.round(result * 100) / 100;
}
