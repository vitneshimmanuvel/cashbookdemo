import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { pool } from '../db/pool.js';
import { requireAuth, requireBusinessRole, type AuthedRequest } from '../middleware/auth.js';
import { resolveBookPermissions } from '../middleware/bookAccess.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);

type ReportType = 'all' | 'day' | 'category' | 'party' | 'mode' | 'member';

function formatCurrencyPlain(amount: number, currency: string): string {
  const symbol = currency === 'INR' ? 'INR ' : currency === 'USD' ? '$' : currency === 'EUR' ? 'EUR ' : `${currency} `;
  return `${symbol}${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Business Analytics + Multi-Mode Summaries + Deterministic Smart Insights
router.get('/analytics', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  const { businessId } = req.params;
  const { bookId, startDate, endDate } = req.query as Record<string, string | undefined>;

  try {
    const conditions = [`e.business_id = $1`, `e.approval_status = 'approved'`];
    const params: unknown[] = [businessId];

    if (bookId) {
      params.push(bookId);
      conditions.push(`e.book_id = $${params.length}`);
    }
    if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      params.push(startDate);
      conditions.push(`e.entry_date >= $${params.length}::date`);
    }
    if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      params.push(endDate);
      conditions.push(`e.entry_date <= $${params.length}::date`);
    }
    const where = conditions.join(' AND ');

    const [totalsRes, trendRes, categoryRes, modeRes, partyRes, memberRes, bookCompRes, overdueRes, recentOutRes] = await Promise.all([
      pool.query(
        `SELECT
           COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS total_in,
           COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS total_out,
           COUNT(*)::int AS total_entries,
           COUNT(*) FILTER (WHERE e.type = 'in')::int AS in_count,
           COUNT(*) FILTER (WHERE e.type = 'out')::int AS out_count,
           COALESCE(AVG(e.amount) FILTER (WHERE e.type = 'out'), 0)::float8 AS avg_out
         FROM entries e WHERE ${where}`,
        params
      ),
      pool.query(
        `SELECT
           TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS date,
           COUNT(*)::int AS count,
           COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS cash_in,
           COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS cash_out
         FROM entries e
         WHERE ${where}
         GROUP BY e.entry_date
         ORDER BY e.entry_date ASC`,
        params
      ),
      pool.query(
        `SELECT
           COALESCE(c.name, 'Uncategorized') AS name,
           COALESCE(c.color, '#94a3b8') AS color,
           COUNT(*)::int AS count,
           COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS total_in,
           COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS total_out
         FROM entries e
         LEFT JOIN categories c ON c.id = e.category_id
         WHERE ${where}
         GROUP BY c.name, c.color
         ORDER BY total_out DESC, total_in DESC`,
        params
      ),
      pool.query(
        `SELECT
           COALESCE(pm.name, 'Unspecified') AS name,
           COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS total_in,
           COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS total_out,
           COUNT(*)::int AS count
         FROM entries e
         LEFT JOIN payment_modes pm ON pm.id = e.payment_mode_id
         WHERE ${where}
         GROUP BY pm.name
         ORDER BY (SUM(e.amount)) DESC`,
        params
      ),
      pool.query(
        `SELECT
           COALESCE(p.name, 'No Party Linked') AS name,
           COALESCE(p.type, 'other') AS party_type,
           COUNT(*)::int AS count,
           COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS total_in,
           COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS total_out
         FROM entries e
         LEFT JOIN parties p ON p.id = e.party_id
         WHERE ${where}
         GROUP BY p.name, p.type
         ORDER BY (SUM(e.amount)) DESC`,
        params
      ),
      pool.query(
        `SELECT
           COALESCE(u.name, 'Unknown') AS name,
           COUNT(*)::int AS count,
           COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS total_in,
           COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS total_out
         FROM entries e
         LEFT JOIN users u ON u.id = e.created_by
         WHERE ${where}
         GROUP BY u.name
         ORDER BY (SUM(e.amount)) DESC`,
        params
      ),
      pool.query(
        `SELECT
           bk.id, bk.name,
           COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS total_in,
           COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS total_out
         FROM books bk
         LEFT JOIN entries e ON e.book_id = bk.id AND e.approval_status = 'approved'
         WHERE bk.business_id = $1 AND bk.is_archived = FALSE
         GROUP BY bk.id
         ORDER BY bk.name ASC`,
        [businessId]
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE direction = 'receivable' AND due_date < CURRENT_DATE)::int AS overdue_receivables_count,
           COALESCE(SUM(amount) FILTER (WHERE direction = 'receivable' AND due_date < CURRENT_DATE), 0)::float8 AS overdue_receivables_sum,
           COALESCE(SUM(amount) FILTER (WHERE direction = 'payable'), 0)::float8 AS pending_payables_sum,
           COALESCE(SUM(amount) FILTER (WHERE direction = 'receivable'), 0)::float8 AS pending_receivables_sum
         FROM party_reminders
         WHERE business_id = $1 AND status = 'pending'`,
        [businessId]
      ),
      pool.query(
        `SELECT e.amount::float8 AS amount, e.remark, TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS entry_date
         FROM entries e
         WHERE ${where} AND e.type = 'out'
         ORDER BY e.amount DESC
         LIMIT 3`,
        params
      ),
    ]);

    const totals = totalsRes.rows[0];
    const netBalance = totals.total_in - totals.total_out;
    const savingsRate = totals.total_in > 0 ? (netBalance / totals.total_in) * 100 : 0;

    let runningDayBal = 0;
    const daySummary = trendRes.rows.map((d) => {
      const net = Number(d.cash_in) - Number(d.cash_out);
      runningDayBal += net;
      return { ...d, net, closing_balance: runningDayBal };
    });

    // Generate Smart Financial Insights
    const insights: Array<{ type: 'positive' | 'warning' | 'info'; title: string; message: string }> = [];

    if (totals.total_in > 0) {
      if (savingsRate >= 25) {
        insights.push({
          type: 'positive',
          title: 'Healthy Cash Margin',
          message: `You are retaining ${savingsRate.toFixed(1)}% of total cash inflows as net positive balance across the selected period.`,
        });
      } else if (savingsRate < 0) {
        insights.push({
          type: 'warning',
          title: 'Cash Outflow Exceeds Inflow',
          message: `Outflows exceed inflows by ${Math.abs(netBalance).toLocaleString('en-IN', { maximumFractionDigits: 0 })}. Review top expense categories or follow up on receivables.`,
        });
      } else {
        insights.push({
          type: 'info',
          title: 'Tight Cash Cushion',
          message: `Current net retention is ${savingsRate.toFixed(1)}%. Keeping a 20%+ operating buffer helps cover unexpected bills.`,
        });
      }
    }

    const topExpenseCat = categoryRes.rows.find((c) => c.total_out > 0);
    if (topExpenseCat && totals.total_out > 0) {
      const share = (topExpenseCat.total_out / totals.total_out) * 100;
      insights.push({
        type: share > 45 ? 'warning' : 'info',
        title: `Top Spend Driver: ${topExpenseCat.name}`,
        message: `${topExpenseCat.name} accounts for ${share.toFixed(1)}% of all Cash-Out transactions.`,
      });
    }

    const od = overdueRes.rows[0];
    if (od.overdue_receivables_count > 0) {
      insights.push({
        type: 'warning',
        title: `${od.overdue_receivables_count} Overdue Receivable${od.overdue_receivables_count > 1 ? 's' : ''}`,
        message: `${od.overdue_receivables_sum.toLocaleString('en-IN', { maximumFractionDigits: 0 })} is past its due date. Visit Party Ledger to follow up and settle.`,
      });
    }

    const topOut = recentOutRes.rows[0];
    if (topOut && totals.avg_out > 0 && topOut.amount > totals.avg_out * 2.2) {
      insights.push({
        type: 'info',
        title: 'Large Expense Detected',
        message: `"${topOut.remark || 'Expense'}" on ${topOut.entry_date} (${topOut.amount.toLocaleString('en-IN')}) is ${(topOut.amount / totals.avg_out).toFixed(1)}x your average outflow.`,
      });
    }

    return res.json({
      totals: {
        ...totals,
        net_balance: netBalance,
        savings_rate: Number(savingsRate.toFixed(1)),
      },
      trend: trendRes.rows,
      daySummary,
      categories: categoryRes.rows,
      paymentModes: modeRes.rows,
      partySummary: partyRes.rows,
      memberSummary: memberRes.rows,
      bookComparison: bookCompRes.rows,
      remindersSummary: od,
      insights,
    });
  } catch (err) {
    console.error('Analytics error:', err);
    return res.status(500).json({ error: 'Failed to generate analytics' });
  }
});

// Multi-Mode Export: All Entries, Day-wise, Category-wise, Party-wise, Mode-wise, Member-wise (PDF, XLSX, CSV)
router.get('/export', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  const { businessId } = req.params;
  const {
    format = 'pdf',
    reportType = 'all',
    bookId,
    startDate,
    endDate,
    type,
    categoryId,
    paymentModeId,
    partyId,
  } = req.query as Record<string, string | undefined>;

  const validType: ReportType = (['all', 'day', 'category', 'party', 'mode', 'member'].includes(reportType || '')
    ? reportType
    : 'all') as ReportType;

  try {
    if (bookId) {
      const perms = await resolveBookPermissions({
        businessId,
        bookId,
        userId: req.user!.id,
        email: req.user!.email,
        businessRole: req.businessRole!,
      });
      if (!perms.hasAccess || !perms.canExport) {
        return res.status(403).json({ error: 'You do not have permission to export reports for this cashbook' });
      }
    }

    const bizRes = await pool.query<{ name: string; currency: string; gstin: string; phone: string; address: string }>(
      `SELECT name, currency, COALESCE(gstin, '') AS gstin, COALESCE(phone, '') AS phone, COALESCE(address, '') AS address
       FROM businesses WHERE id = $1`,
      [businessId]
    );
    if (bizRes.rowCount === 0) return res.status(404).json({ error: 'Business not found' });
    const business = bizRes.rows[0];

    let bookName = 'All Cashbooks';
    if (bookId) {
      const bRes = await pool.query<{ name: string }>(
        'SELECT name FROM books WHERE id = $1 AND business_id = $2',
        [bookId, businessId]
      );
      if (bRes.rowCount) bookName = bRes.rows[0].name;
    }

    const conditions = [`e.business_id = $1`, `e.approval_status = 'approved'`];
    const params: unknown[] = [businessId];

    if (bookId) {
      params.push(bookId);
      conditions.push(`e.book_id = $${params.length}`);
    }
    if (type === 'in' || type === 'out') {
      params.push(type);
      conditions.push(`e.type = $${params.length}`);
    }
    if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      params.push(startDate);
      conditions.push(`e.entry_date >= $${params.length}::date`);
    }
    if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      params.push(endDate);
      conditions.push(`e.entry_date <= $${params.length}::date`);
    }
    if (categoryId) {
      params.push(categoryId);
      conditions.push(`e.category_id = $${params.length}`);
    }
    if (paymentModeId) {
      params.push(paymentModeId);
      conditions.push(`e.payment_mode_id = $${params.length}`);
    }
    if (partyId) {
      params.push(partyId);
      conditions.push(`e.party_id = $${params.length}`);
    }

    const whereSql = conditions.join(' AND ');
    const reportTitles: Record<ReportType, string> = {
      all: 'All Entries Statement',
      day: 'Day-wise Cash Summary',
      category: 'Category-wise Summary',
      party: 'Party-wise Summary',
      mode: 'Payment Mode-wise Summary',
      member: 'Member-wise Summary',
    };
    const safeFilename = `${business.name}-${bookName}-${validType}`.replace(/[^a-zA-Z0-9_-]+/g, '_');

    // Summary Mode Exports (Day / Category / Party / Mode / Member)
    if (validType !== 'all') {
      let groupSql = '';
      let labelHeader = 'Group';
      if (validType === 'day') {
        labelHeader = 'Date';
        groupSql = `
          SELECT TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS label,
                 COUNT(*)::int AS count,
                 COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS cash_in,
                 COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS cash_out
          FROM entries e WHERE ${whereSql}
          GROUP BY e.entry_date ORDER BY e.entry_date ASC`;
      } else if (validType === 'category') {
        labelHeader = 'Category';
        groupSql = `
          SELECT COALESCE(c.name, 'Uncategorized') AS label,
                 COUNT(*)::int AS count,
                 COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS cash_in,
                 COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS cash_out
          FROM entries e LEFT JOIN categories c ON c.id = e.category_id
          WHERE ${whereSql}
          GROUP BY c.name ORDER BY cash_out DESC, cash_in DESC`;
      } else if (validType === 'party') {
        labelHeader = 'Party';
        groupSql = `
          SELECT COALESCE(p.name, 'No Party Linked') AS label,
                 COUNT(*)::int AS count,
                 COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS cash_in,
                 COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS cash_out
          FROM entries e LEFT JOIN parties p ON p.id = e.party_id
          WHERE ${whereSql}
          GROUP BY p.name ORDER BY (SUM(e.amount)) DESC`;
      } else if (validType === 'mode') {
        labelHeader = 'Payment Mode';
        groupSql = `
          SELECT COALESCE(pm.name, 'Unspecified') AS label,
                 COUNT(*)::int AS count,
                 COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS cash_in,
                 COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS cash_out
          FROM entries e LEFT JOIN payment_modes pm ON pm.id = e.payment_mode_id
          WHERE ${whereSql}
          GROUP BY pm.name ORDER BY (SUM(e.amount)) DESC`;
      } else {
        labelHeader = 'Team Member';
        groupSql = `
          SELECT COALESCE(u.name, 'Unknown') AS label,
                 COUNT(*)::int AS count,
                 COALESCE(SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE 0 END), 0)::float8 AS cash_in,
                 COALESCE(SUM(CASE WHEN e.type = 'out' THEN e.amount ELSE 0 END), 0)::float8 AS cash_out
          FROM entries e LEFT JOIN users u ON u.id = e.created_by
          WHERE ${whereSql}
          GROUP BY u.name ORDER BY (SUM(e.amount)) DESC`;
      }

      const grpRes = await pool.query(groupSql, params);
      let cumulative = 0;
      const summaryRows = grpRes.rows.map((r) => {
        const net = Number(r.cash_in) - Number(r.cash_out);
        cumulative += net;
        return { ...r, net, closing: cumulative };
      });
      const totalIn = summaryRows.reduce((s, r) => s + Number(r.cash_in), 0);
      const totalOut = summaryRows.reduce((s, r) => s + Number(r.cash_out), 0);
      const netBalance = totalIn - totalOut;

      if (format === 'csv') {
        const headers = validType === 'day'
          ? [labelHeader, 'Entries', 'Cash In', 'Cash Out', 'Net Day Flow', 'Closing Balance']
          : [labelHeader, 'Entries', 'Cash In', 'Cash Out', 'Net Balance'];
        const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [
          headers.join(','),
          ...summaryRows.map((r) =>
            (validType === 'day'
              ? [r.label, r.count, r.cash_in, r.cash_out, r.net, r.closing]
              : [r.label, r.count, r.cash_in, r.cash_out, r.net]
            )
              .map(esc)
              .join(',')
          ),
        ];
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.csv"`);
        return res.send(lines.join('\n'));
      }

      if (format === 'xlsx') {
        const wb = new ExcelJS.Workbook();
        wb.creator = 'CashBook Ledger';
        const sh = wb.addWorksheet(reportTitles[validType].slice(0, 31));
        sh.columns = [
          { header: labelHeader, key: 'label', width: 28 },
          { header: 'Entries', key: 'count', width: 12 },
          { header: 'Cash In', key: 'cash_in', width: 16 },
          { header: 'Cash Out', key: 'cash_out', width: 16 },
          { header: 'Net', key: 'net', width: 16 },
          ...(validType === 'day' ? [{ header: 'Closing Balance', key: 'closing', width: 18 }] : []),
        ];
        sh.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        sh.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4338CA' } };
        summaryRows.forEach((r) => sh.addRow(r));
        sh.addRow({ label: 'TOTAL', count: summaryRows.reduce((s, r) => s + r.count, 0), cash_in: totalIn, cash_out: totalOut, net: netBalance });
        sh.lastRow!.font = { bold: true };

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.xlsx"`);
        await wb.xlsx.write(res);
        return res.end();
      }

      // Summary PDF
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.pdf"`);
      const doc = new PDFDocument({ margin: 36, size: 'A4' });
      doc.pipe(res);

      doc.fontSize(18).fillColor('#1e1b4b').text(business.name);
      const subParts = [business.gstin ? `GSTIN: ${business.gstin}` : '', business.phone, business.address].filter(Boolean);
      if (subParts.length) doc.fontSize(8.5).fillColor('#64748b').text(subParts.join('  |  '));
      doc.fontSize(11).fillColor('#334155').text(`${reportTitles[validType]} — ${bookName}`);
      doc.fontSize(9).fillColor('#64748b').text(`Period: ${startDate || 'All Time'} to ${endDate || 'Present'}   |   Generated: ${new Date().toLocaleString()}`);
      doc.moveDown(0.7);

      const boxY = doc.y;
      doc.rect(36, boxY, 523, 46).fillAndStroke('#f8fafc', '#cbd5e1');
      doc.fillColor('#059669').fontSize(9).text('TOTAL CASH IN', 50, boxY + 9);
      doc.fontSize(12).text(formatCurrencyPlain(totalIn, business.currency), 50, boxY + 23);
      doc.fillColor('#dc2626').fontSize(9).text('TOTAL CASH OUT', 225, boxY + 9);
      doc.fontSize(12).text(formatCurrencyPlain(totalOut, business.currency), 225, boxY + 23);
      doc.fillColor('#1e293b').fontSize(9).text('NET BALANCE', 400, boxY + 9);
      doc.fontSize(12).text(formatCurrencyPlain(netBalance, business.currency), 400, boxY + 23);
      doc.y = boxY + 60;

      const drawSummaryHeader = () => {
        const y = doc.y;
        doc.rect(36, y, 523, 20).fill('#4338ca');
        doc.fillColor('#ffffff').fontSize(8.5);
        doc.text(labelHeader, 44, y + 6, { width: 190 });
        doc.text('Entries', 238, y + 6, { width: 55, align: 'right' });
        doc.text('Cash In', 298, y + 6, { width: 82, align: 'right' });
        doc.text('Cash Out', 385, y + 6, { width: 82, align: 'right' });
        doc.text(validType === 'day' ? 'Closing Bal' : 'Net', 472, y + 6, { width: 80, align: 'right' });
        doc.y = y + 24;
      };
      drawSummaryHeader();

      for (let i = 0; i < summaryRows.length; i++) {
        if (doc.y > 760) {
          doc.addPage();
          drawSummaryHeader();
        }
        const r = summaryRows[i];
        const y = doc.y;
        if (i % 2 === 1) doc.rect(36, y - 2, 523, 20).fill('#f8fafc');
        doc.fillColor('#1e293b').fontSize(8.5).text(String(r.label).slice(0, 42), 44, y, { width: 190 });
        doc.fillColor('#475569').text(String(r.count), 238, y, { width: 55, align: 'right' });
        doc.fillColor('#059669').text(Number(r.cash_in).toLocaleString('en-IN'), 298, y, { width: 82, align: 'right' });
        doc.fillColor('#dc2626').text(Number(r.cash_out).toLocaleString('en-IN'), 385, y, { width: 82, align: 'right' });
        doc.fillColor('#0f172a').text(Number(validType === 'day' ? r.closing : r.net).toLocaleString('en-IN'), 472, y, { width: 80, align: 'right' });
        doc.y = y + 21;
      }

      doc.end();
      return;
    }

    // ---------- DETAILED ALL-ENTRIES STATEMENT ----------
    const entriesRes = await pool.query(
      `SELECT
         TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS entry_date,
         TO_CHAR(e.entry_time, 'HH24:MI') AS entry_time,
         bk.name AS book_name,
         e.remark,
         COALESCE(p.name, '-') AS party_name,
         COALESCE(c.name, '-') AS category_name,
         COALESCE(pm.name, '-') AS payment_mode_name,
         e.type,
         e.amount::float8 AS amount,
         u.name AS created_by_name,
         SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE -e.amount END) OVER (
           ORDER BY e.entry_date ASC, e.entry_time ASC, e.created_at ASC, e.id ASC
         )::float8 AS running_balance
       FROM entries e
       JOIN books bk ON bk.id = e.book_id
       LEFT JOIN categories c ON c.id = e.category_id
       LEFT JOIN payment_modes pm ON pm.id = e.payment_mode_id
       LEFT JOIN parties p ON p.id = e.party_id
       LEFT JOIN users u ON u.id = e.created_by
       WHERE ${whereSql}
       ORDER BY e.entry_date ASC, e.entry_time ASC, e.created_at ASC`,
      params
    );

    const rows = entriesRes.rows;
    const totalIn = rows.filter((r) => r.type === 'in').reduce((s, r) => s + Number(r.amount), 0);
    const totalOut = rows.filter((r) => r.type === 'out').reduce((s, r) => s + Number(r.amount), 0);
    const netBalance = totalIn - totalOut;

    if (format === 'csv') {
      const headers = ['Date', 'Time', 'Book', 'Remark', 'Party', 'Category', 'Payment Mode', 'Cash In', 'Cash Out', 'Balance', 'Entry By'];
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [
        headers.join(','),
        ...rows.map((r) =>
          [
            r.entry_date,
            r.entry_time,
            r.book_name,
            r.remark,
            r.party_name,
            r.category_name,
            r.payment_mode_name,
            r.type === 'in' ? r.amount : '',
            r.type === 'out' ? r.amount : '',
            r.running_balance,
            r.created_by_name,
          ]
            .map(esc)
            .join(',')
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.csv"`);
      return res.send(lines.join('\n'));
    }

    if (format === 'xlsx') {
      const workbook = new ExcelJS.Workbook();
      workbook.creator = 'CashBook Ledger';
      workbook.created = new Date();

      const summarySheet = workbook.addWorksheet('Summary');
      summarySheet.columns = [
        { header: 'Metric', key: 'metric', width: 28 },
        { header: 'Value', key: 'value', width: 36 },
      ];
      summarySheet.addRows([
        { metric: 'Business', value: business.name },
        ...(business.gstin ? [{ metric: 'GSTIN / Tax ID', value: business.gstin }] : []),
        ...(business.phone ? [{ metric: 'Phone', value: business.phone }] : []),
        { metric: 'Cashbook', value: bookName },
        { metric: 'Date Range', value: `${startDate || 'All'} to ${endDate || 'Present'}` },
        { metric: 'Total Entries', value: rows.length },
        { metric: 'Total Cash In', value: totalIn },
        { metric: 'Total Cash Out', value: totalOut },
        { metric: 'Net Balance', value: netBalance },
      ]);
      summarySheet.getRow(1).font = { bold: true };

      const sheet = workbook.addWorksheet('Transactions');
      sheet.columns = [
        { header: 'Date', key: 'entry_date', width: 13 },
        { header: 'Time', key: 'entry_time', width: 8 },
        { header: 'Book', key: 'book_name', width: 22 },
        { header: 'Remark', key: 'remark', width: 34 },
        { header: 'Party', key: 'party_name', width: 22 },
        { header: 'Category', key: 'category_name', width: 18 },
        { header: 'Mode', key: 'payment_mode_name', width: 15 },
        { header: 'Cash In', key: 'cash_in', width: 14 },
        { header: 'Cash Out', key: 'cash_out', width: 14 },
        { header: 'Running Balance', key: 'running_balance', width: 16 },
        { header: 'By', key: 'created_by_name', width: 16 },
      ];
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4338CA' } };

      for (const r of rows) {
        sheet.addRow({
          ...r,
          cash_in: r.type === 'in' ? Number(r.amount) : null,
          cash_out: r.type === 'out' ? Number(r.amount) : null,
        });
      }

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.xlsx"`);
      await workbook.xlsx.write(res);
      return res.end();
    }

    // PDF Statement Export with Business GSTIN / Phone / Address Header
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.pdf"`);

    const doc = new PDFDocument({ margin: 36, size: 'A4' });
    doc.pipe(res);

    doc.fontSize(18).fillColor('#1e1b4b').text(business.name);
    const metaParts = [business.gstin ? `GSTIN: ${business.gstin}` : '', business.phone, business.address].filter(Boolean);
    if (metaParts.length > 0) {
      doc.fontSize(8.5).fillColor('#64748b').text(metaParts.join('  |  '));
    }
    doc.fontSize(11).fillColor('#475569').text(`CashBook Statement — ${bookName}`);
    doc.fontSize(9).fillColor('#64748b').text(
      `Period: ${startDate || 'All Time'} to ${endDate || 'Present'}   |   Generated: ${new Date().toLocaleString()}`
    );
    doc.moveDown(0.7);

    const boxY = doc.y;
    doc.rect(36, boxY, 523, 48).fillAndStroke('#f8fafc', '#cbd5e1');
    doc.fillColor('#059669').fontSize(9).text('TOTAL CASH IN', 50, boxY + 10);
    doc.fontSize(12).text(formatCurrencyPlain(totalIn, business.currency), 50, boxY + 24);

    doc.fillColor('#dc2626').fontSize(9).text('TOTAL CASH OUT', 225, boxY + 10);
    doc.fontSize(12).text(formatCurrencyPlain(totalOut, business.currency), 225, boxY + 24);

    doc.fillColor('#1e293b').fontSize(9).text('NET BALANCE', 400, boxY + 10);
    doc.fontSize(12).text(formatCurrencyPlain(netBalance, business.currency), 400, boxY + 24);

    doc.y = boxY + 62;

    const drawHeader = () => {
      const y = doc.y;
      doc.rect(36, y, 523, 20).fill('#4338ca');
      doc.fillColor('#ffffff').fontSize(8.5);
      doc.text('Date', 42, y + 6, { width: 58 });
      doc.text('Remark / Party', 102, y + 6, { width: 165 });
      doc.text('Category / Mode', 270, y + 6, { width: 100 });
      doc.text('Cash In', 372, y + 6, { width: 58, align: 'right' });
      doc.text('Cash Out', 432, y + 6, { width: 58, align: 'right' });
      doc.text('Balance', 492, y + 6, { width: 62, align: 'right' });
      doc.y = y + 24;
    };

    drawHeader();

    for (let i = 0; i < rows.length; i++) {
      if (doc.y > 760) {
        doc.addPage();
        drawHeader();
      }
      const r = rows[i];
      const y = doc.y;
      if (i % 2 === 1) {
        doc.rect(36, y - 2, 523, 22).fill('#f8fafc');
      }
      doc.fillColor('#1e293b').fontSize(8);
      doc.text(`${r.entry_date}\n${r.entry_time}`, 42, y, { width: 58 });
      const remarkLine = `${r.remark || '-'}${r.party_name !== '-' ? ` (${r.party_name})` : ''}`;
      doc.text(remarkLine.slice(0, 65), 102, y, { width: 165 });
      doc.fillColor('#475569').text(`${r.category_name} / ${r.payment_mode_name}`.slice(0, 32), 270, y, { width: 100 });

      doc.fillColor('#059669').text(r.type === 'in' ? Number(r.amount).toLocaleString('en-IN') : '-', 372, y, { width: 58, align: 'right' });
      doc.fillColor('#dc2626').text(r.type === 'out' ? Number(r.amount).toLocaleString('en-IN') : '-', 432, y, { width: 58, align: 'right' });
      doc.fillColor('#0f172a').text(Number(r.running_balance).toLocaleString('en-IN'), 492, y, { width: 62, align: 'right' });
      doc.y = y + 23;
    }

    if (rows.length === 0) {
      doc.moveDown(1).fillColor('#64748b').fontSize(10).text('No transactions matched the selected filters.', { align: 'center' });
    }

    doc.end();
    return;
  } catch (err) {
    console.error('Export error:', err);
    return res.status(500).json({ error: 'Failed to export report' });
  }
});

export default router;
