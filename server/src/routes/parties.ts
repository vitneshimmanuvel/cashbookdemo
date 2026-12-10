import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireBusinessRole, type AuthedRequest } from '../middleware/auth.js';
import { recordAuditLog } from '../utils/defaults.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);

const partySchema = z.object({
  name: z.string().trim().min(1).max(150),
  phone: z.string().trim().max(30).optional().default(''),
  email: z.string().trim().max(255).optional().default(''),
  type: z.enum(['customer', 'supplier', 'staff', 'other']).optional().default('customer'),
  openingBalance: z.coerce.number().optional().default(0),
  notes: z.string().trim().max(500).optional().default(''),
});

// List all parties with calculated totals & reminder counts
router.get('/parties', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         p.id,
         p.business_id,
         p.name,
         p.phone,
         p.email,
         p.type,
         p.opening_balance::float8 AS opening_balance,
         p.notes,
         p.created_at,
         COALESCE(SUM(CASE WHEN e.type = 'in' AND e.approval_status = 'approved' THEN e.amount ELSE 0 END), 0)::float8 AS total_in,
         COALESCE(SUM(CASE WHEN e.type = 'out' AND e.approval_status = 'approved' THEN e.amount ELSE 0 END), 0)::float8 AS total_out,
         (p.opening_balance + COALESCE(SUM(CASE WHEN e.approval_status = 'approved' THEN (CASE WHEN e.type = 'in' THEN e.amount ELSE -e.amount END) ELSE 0 END), 0))::float8 AS net_balance,
         COUNT(e.id) FILTER (WHERE e.approval_status = 'approved')::int AS entry_count,
         (SELECT COUNT(*)::int FROM party_reminders pr WHERE pr.party_id = p.id AND pr.status = 'pending') AS pending_reminders
       FROM parties p
       LEFT JOIN entries e ON e.party_id = p.id
       WHERE p.business_id = $1
       GROUP BY p.id
       ORDER BY p.name ASC`,
      [req.params.businessId]
    );
    return res.json({ parties: result.rows });
  } catch (err) {
    console.error('List parties error:', err);
    return res.status(500).json({ error: 'Failed to load parties' });
  }
});

router.post('/parties', requireBusinessRole(['owner', 'partner', 'staff']), async (req: AuthedRequest, res) => {
  const parsed = partySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid party data' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO parties (business_id, name, phone, email, type, opening_balance, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        req.params.businessId,
        parsed.data.name,
        parsed.data.phone,
        parsed.data.email,
        parsed.data.type,
        parsed.data.openingBalance,
        parsed.data.notes,
      ]
    );

    await recordAuditLog({
      businessId: req.params.businessId,
      userId: req.user!.id,
      action: 'party.created',
      entityType: 'party',
      entityId: result.rows[0].id,
      details: { name: parsed.data.name, type: parsed.data.type },
    });

    return res.status(201).json({
      party: {
        ...result.rows[0],
        opening_balance: Number(result.rows[0].opening_balance),
        total_in: 0,
        total_out: 0,
        net_balance: Number(result.rows[0].opening_balance),
        entry_count: 0,
        pending_reminders: 0,
      },
    });
  } catch (err) {
    console.error('Create party error:', err);
    return res.status(500).json({ error: 'Failed to create party' });
  }
});

router.put('/parties/:partyId', requireBusinessRole(['owner', 'partner']), async (req, res) => {
  const parsed = partySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid party details' });

  try {
    const result = await pool.query(
      `UPDATE parties
       SET name = $1, phone = $2, email = $3, type = $4, opening_balance = $5, notes = $6, updated_at = NOW()
       WHERE id = $7 AND business_id = $8
       RETURNING *`,
      [
        parsed.data.name,
        parsed.data.phone,
        parsed.data.email,
        parsed.data.type,
        parsed.data.openingBalance,
        parsed.data.notes,
        req.params.partyId,
        req.params.businessId,
      ]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Party not found' });
    return res.json({ party: result.rows[0] });
  } catch (err) {
    console.error('Update party error:', err);
    return res.status(500).json({ error: 'Failed to update party' });
  }
});

router.delete('/parties/:partyId', requireBusinessRole(['owner', 'partner']), async (req, res) => {
  try {
    await pool.query('DELETE FROM parties WHERE id = $1 AND business_id = $2', [
      req.params.partyId,
      req.params.businessId,
    ]);
    return res.json({ deleted: true });
  } catch (err) {
    console.error('Delete party error:', err);
    return res.status(500).json({ error: 'Failed to delete party' });
  }
});

// Complete party ledger statement across all books
router.get('/parties/:partyId/statement', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req, res) => {
  try {
    const partyRes = await pool.query(
      'SELECT *, opening_balance::float8 AS opening_balance FROM parties WHERE id = $1 AND business_id = $2',
      [req.params.partyId, req.params.businessId]
    );
    if (partyRes.rowCount === 0) return res.status(404).json({ error: 'Party not found' });

    const opening = Number(partyRes.rows[0].opening_balance || 0);
    const entriesRes = await pool.query(
      `SELECT
         e.id, e.book_id, bk.name AS book_name, e.type, e.amount::float8 AS amount,
         TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS entry_date,
         TO_CHAR(e.entry_time, 'HH24:MI') AS entry_time,
         e.remark, c.name AS category_name, pm.name AS payment_mode_name,
         e.approval_status,
         ($3::numeric + SUM(CASE WHEN e.type = 'in' THEN e.amount ELSE -e.amount END) OVER (
           ORDER BY e.entry_date ASC, e.entry_time ASC, e.created_at ASC, e.id ASC
         ))::float8 AS running_balance
       FROM entries e
       JOIN books bk ON bk.id = e.book_id
       LEFT JOIN categories c ON c.id = e.category_id
       LEFT JOIN payment_modes pm ON pm.id = e.payment_mode_id
       WHERE e.party_id = $1 AND e.business_id = $2 AND e.approval_status = 'approved'
       ORDER BY e.entry_date DESC, e.entry_time DESC, e.created_at DESC`,
      [req.params.partyId, req.params.businessId, opening]
    );

    const remindersRes = await pool.query(
      `SELECT *, amount::float8 AS amount, TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date
       FROM party_reminders
       WHERE party_id = $1 AND business_id = $2
       ORDER BY status ASC, due_date ASC`,
      [req.params.partyId, req.params.businessId]
    );

    return res.json({
      party: partyRes.rows[0],
      entries: entriesRes.rows,
      reminders: remindersRes.rows,
    });
  } catch (err) {
    console.error('Party statement error:', err);
    return res.status(500).json({ error: 'Failed to load party statement' });
  }
});

// ---------- PAYMENT REMINDERS (Receivables / Payables) ----------

router.get('/reminders', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         pr.id, pr.business_id, pr.party_id, p.name AS party_name, p.phone AS party_phone, p.type AS party_type,
         pr.direction, pr.amount::float8 AS amount,
         TO_CHAR(pr.due_date, 'YYYY-MM-DD') AS due_date,
         pr.note, pr.status, pr.settled_at, pr.settled_entry_id, pr.created_at,
         (pr.status = 'pending' AND pr.due_date < CURRENT_DATE) AS is_overdue
       FROM party_reminders pr
       JOIN parties p ON p.id = pr.party_id
       WHERE pr.business_id = $1
       ORDER BY pr.status ASC, pr.due_date ASC`,
      [req.params.businessId]
    );
    return res.json({ reminders: result.rows });
  } catch (err) {
    console.error('List reminders error:', err);
    return res.status(500).json({ error: 'Failed to load payment reminders' });
  }
});

router.post('/reminders', requireBusinessRole(['owner', 'partner', 'staff']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    partyId: z.string().uuid(),
    direction: z.enum(['receivable', 'payable']),
    amount: z.coerce.number().positive(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().trim().max(500).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reminder details' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO party_reminders (business_id, party_id, direction, amount, due_date, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *, amount::float8 AS amount, TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date`,
      [
        req.params.businessId,
        parsed.data.partyId,
        parsed.data.direction,
        parsed.data.amount,
        parsed.data.dueDate,
        parsed.data.note,
        req.user!.id,
      ]
    );
    return res.status(201).json({ reminder: result.rows[0] });
  } catch (err) {
    console.error('Create reminder error:', err);
    return res.status(500).json({ error: 'Failed to create payment reminder' });
  }
});

// Settle a reminder & optionally auto-log the payment into a cashbook
router.post('/reminders/:reminderId/settle', requireBusinessRole(['owner', 'partner', 'staff']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    bookId: z.string().uuid().optional(),
    paymentModeId: z.string().uuid().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid settle options' });

  try {
    const remRes = await pool.query(
      `SELECT pr.*, p.name AS party_name
       FROM party_reminders pr
       JOIN parties p ON p.id = pr.party_id
       WHERE pr.id = $1 AND pr.business_id = $2`,
      [req.params.reminderId, req.params.businessId]
    );
    if (remRes.rowCount === 0) return res.status(404).json({ error: 'Reminder not found' });
    const rem = remRes.rows[0];
    if (rem.status === 'settled') return res.status(400).json({ error: 'Reminder is already settled' });

    let settledEntryId: string | null = null;

    if (parsed.data.bookId) {
      const entryType = rem.direction === 'receivable' ? 'in' : 'out';
      const entryRes = await pool.query<{ id: string }>(
        `INSERT INTO entries (
           book_id, business_id, type, amount, entry_date, entry_time, remark,
           payment_mode_id, party_id, approval_status, approved_by, approved_at, created_by
         ) VALUES ($1,$2,$3,$4,CURRENT_DATE,CURRENT_TIME,$5,$6,$7,'approved',$8,NOW(),$8)
         RETURNING id`,
        [
          parsed.data.bookId,
          req.params.businessId,
          entryType,
          rem.amount,
          `Settled ${rem.direction}: ${rem.party_name}${rem.note ? ` — ${rem.note}` : ''}`,
          parsed.data.paymentModeId ?? null,
          rem.party_id,
          req.user!.id,
        ]
      );
      settledEntryId = entryRes.rows[0].id;
    }

    const updated = await pool.query(
      `UPDATE party_reminders
       SET status = 'settled', settled_at = NOW(), settled_entry_id = $1
       WHERE id = $2
       RETURNING *, amount::float8 AS amount, TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date`,
      [settledEntryId, rem.id]
    );

    return res.json({ reminder: updated.rows[0], entryId: settledEntryId });
  } catch (err) {
    console.error('Settle reminder error:', err);
    return res.status(500).json({ error: 'Failed to settle reminder' });
  }
});

router.delete('/reminders/:reminderId', requireBusinessRole(['owner', 'partner']), async (req, res) => {
  try {
    await pool.query('DELETE FROM party_reminders WHERE id = $1 AND business_id = $2', [
      req.params.reminderId,
      req.params.businessId,
    ]);
    return res.json({ deleted: true });
  } catch (err) {
    console.error('Delete reminder error:', err);
    return res.status(500).json({ error: 'Failed to delete reminder' });
  }
});

export default router;
