import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireBusinessRole, type AuthedRequest } from '../middleware/auth.js';
import { recordAuditLog, seedBusinessDefaults } from '../utils/defaults.js';

const router = Router();
router.use(requireAuth);

// List all businesses user belongs to, with summary stats
router.get('/', async (req: AuthedRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT
         b.id,
         b.name,
         b.category,
         b.currency,
         COALESCE(b.gstin, '') AS gstin,
         COALESCE(b.phone, '') AS phone,
         COALESCE(b.address, '') AS address,
         b.owner_id,
         b.created_at,
         bm.role,
         (SELECT COUNT(*)::int FROM books bk WHERE bk.business_id = b.id AND bk.is_archived = FALSE) AS book_count,
         (SELECT COUNT(*)::int FROM business_members m WHERE m.business_id = b.id) AS member_count,
         COALESCE((SELECT SUM(amount) FROM entries e WHERE e.business_id = b.id AND e.type = 'in' AND e.approval_status = 'approved'), 0)::float8 AS total_in,
         COALESCE((SELECT SUM(amount) FROM entries e WHERE e.business_id = b.id AND e.type = 'out' AND e.approval_status = 'approved'), 0)::float8 AS total_out,
         (SELECT COUNT(*)::int FROM entries e WHERE e.business_id = b.id AND e.approval_status = 'pending') AS pending_approvals
       FROM businesses b
       JOIN business_members bm ON bm.business_id = b.id
       WHERE bm.user_id = $1 OR LOWER(bm.invited_email) = LOWER($2)
       ORDER BY b.created_at ASC`,
      [req.user!.id, req.user!.email]
    );
    return res.json({ businesses: result.rows });
  } catch (err) {
    console.error('List businesses error:', err);
    return res.status(500).json({ error: 'Failed to load businesses' });
  }
});

// Create a new business
router.post('/', async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(150),
    category: z.string().trim().max(80).optional().default('General Business'),
    currency: z.string().trim().min(3).max(10).optional().default('INR'),
    gstin: z.string().trim().max(40).optional().default(''),
    phone: z.string().trim().max(30).optional().default(''),
    address: z.string().trim().max(500).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid business details' });
  }

  try {
    const bizRes = await pool.query(
      `INSERT INTO businesses (name, category, currency, gstin, phone, address, owner_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        parsed.data.name,
        parsed.data.category,
        parsed.data.currency,
        parsed.data.gstin,
        parsed.data.phone,
        parsed.data.address,
        req.user!.id,
      ]
    );
    const biz = bizRes.rows[0];

    await pool.query(
      `INSERT INTO business_members (business_id, user_id, invited_email, invited_name, role, status)
       VALUES ($1, $2, $3, $4, 'owner', 'active')`,
      [biz.id, req.user!.id, req.user!.email.toLowerCase(), req.user!.name]
    );
    await seedBusinessDefaults(biz.id);
    await pool.query(
      `INSERT INTO books (business_id, name, description, created_by)
       VALUES ($1, 'Main Cashbook', 'Primary ledger for daily transactions', $2)`,
      [biz.id, req.user!.id]
    );

    await recordAuditLog({
      businessId: biz.id,
      userId: req.user!.id,
      action: 'business.created',
      entityType: 'business',
      entityId: biz.id,
      details: { name: biz.name },
    });

    return res.status(201).json({
      business: {
        ...biz,
        role: 'owner',
        book_count: 1,
        member_count: 1,
        total_in: 0,
        total_out: 0,
        pending_approvals: 0,
      },
    });
  } catch (err) {
    console.error('Create business error:', err);
    return res.status(500).json({ error: 'Failed to create business' });
  }
});

// Update business settings (including GSTIN, phone, address for PDF headers)
router.put('/:businessId', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(150),
    category: z.string().trim().max(80).optional(),
    currency: z.string().trim().min(3).max(10).optional(),
    gstin: z.string().trim().max(40).optional(),
    phone: z.string().trim().max(30).optional(),
    address: z.string().trim().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid business settings' });
  }

  try {
    const result = await pool.query(
      `UPDATE businesses
       SET name = $1,
           category = COALESCE($2, category),
           currency = COALESCE($3, currency),
           gstin = COALESCE($4, gstin),
           phone = COALESCE($5, phone),
           address = COALESCE($6, address),
           updated_at = NOW()
       WHERE id = $7
       RETURNING *`,
      [
        parsed.data.name,
        parsed.data.category ?? null,
        parsed.data.currency ?? null,
        parsed.data.gstin ?? null,
        parsed.data.phone ?? null,
        parsed.data.address ?? null,
        req.params.businessId,
      ]
    );
    return res.json({ business: result.rows[0] });
  } catch (err) {
    console.error('Update business error:', err);
    return res.status(500).json({ error: 'Failed to update business' });
  }
});

// Delete business (owner only)
router.delete('/:businessId', requireBusinessRole(['owner']), async (req: AuthedRequest, res) => {
  try {
    await pool.query('DELETE FROM businesses WHERE id = $1', [req.params.businessId]);
    return res.json({ deleted: true });
  } catch (err) {
    console.error('Delete business error:', err);
    return res.status(500).json({ error: 'Failed to delete business' });
  }
});

// ---------- FULL BUSINESS JSON BACKUP & RESTORE ----------

router.get('/:businessId/backup', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const { businessId } = req.params;
  try {
    const [bizRes, catsRes, modesRes, partiesRes, booksRes, entriesRes, remindersRes] = await Promise.all([
      pool.query('SELECT id, name, category, currency, gstin, phone, address FROM businesses WHERE id = $1', [businessId]),
      pool.query('SELECT id, name, type, color FROM categories WHERE business_id = $1 ORDER BY name', [businessId]),
      pool.query('SELECT id, name FROM payment_modes WHERE business_id = $1 ORDER BY name', [businessId]),
      pool.query('SELECT id, name, phone, email, type, opening_balance::float8 AS opening_balance, notes FROM parties WHERE business_id = $1 ORDER BY name', [businessId]),
      pool.query('SELECT id, name, description, require_approval, is_archived, backdated_edit_hours, field_settings, custom_fields FROM books WHERE business_id = $1 ORDER BY created_at', [businessId]),
      pool.query(
        `SELECT id, book_id, type, amount::float8 AS amount,
                TO_CHAR(entry_date, 'YYYY-MM-DD') AS entry_date,
                TO_CHAR(entry_time, 'HH24:MI') AS entry_time,
                remark, category_id, payment_mode_id, party_id,
                attachments, custom_values, approval_status
         FROM entries WHERE business_id = $1 ORDER BY entry_date ASC, entry_time ASC, created_at ASC`,
        [businessId]
      ),
      pool.query(
        `SELECT id, party_id, direction, amount::float8 AS amount,
                TO_CHAR(due_date, 'YYYY-MM-DD') AS due_date,
                note, status
         FROM party_reminders WHERE business_id = $1 ORDER BY due_date ASC`,
        [businessId]
      ),
    ]);

    if (bizRes.rowCount === 0) return res.status(404).json({ error: 'Business not found' });

    const payload = {
      schemaVersion: '2.0',
      exportedAt: new Date().toISOString(),
      exportedBy: req.user!.email,
      business: bizRes.rows[0],
      categories: catsRes.rows,
      paymentModes: modesRes.rows,
      parties: partiesRes.rows,
      books: booksRes.rows,
      entries: entriesRes.rows,
      reminders: remindersRes.rows,
    };

    const safeName = String(bizRes.rows[0].name).replace(/[^a-zA-Z0-9_-]+/g, '_');
    const dateStamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cashbook-backup-${safeName}-${dateStamp}.json"`);
    return res.send(JSON.stringify(payload, null, 2));
  } catch (err) {
    console.error('Backup export error:', err);
    return res.status(500).json({ error: 'Failed to export business backup' });
  }
});

router.post('/:businessId/restore', requireBusinessRole(['owner']), async (req: AuthedRequest, res) => {
  const backupSchema = z.object({
    schemaVersion: z.string().optional(),
    replaceExisting: z.boolean().optional().default(false),
    categories: z.array(z.object({ id: z.string().optional(), name: z.string().min(1), type: z.enum(['in', 'out', 'both']).optional(), color: z.string().optional() })).optional().default([]),
    paymentModes: z.array(z.object({ id: z.string().optional(), name: z.string().min(1) })).optional().default([]),
    parties: z.array(z.object({
      id: z.string().optional(),
      name: z.string().min(1),
      phone: z.string().optional(),
      email: z.string().optional(),
      type: z.enum(['customer', 'supplier', 'staff', 'other']).optional(),
      opening_balance: z.coerce.number().optional(),
      notes: z.string().optional(),
    })).optional().default([]),
    books: z.array(z.object({
      id: z.string().optional(),
      name: z.string().min(1),
      description: z.string().optional(),
      require_approval: z.boolean().optional(),
      is_archived: z.boolean().optional(),
      backdated_edit_hours: z.number().int().nullable().optional(),
      field_settings: z.record(z.unknown()).optional(),
      custom_fields: z.array(z.unknown()).optional(),
    })).optional().default([]),
    entries: z.array(z.object({
      book_id: z.string().optional(),
      type: z.enum(['in', 'out']),
      amount: z.coerce.number().positive(),
      entry_date: z.string(),
      entry_time: z.string().optional(),
      remark: z.string().optional(),
      category_id: z.string().nullable().optional(),
      payment_mode_id: z.string().nullable().optional(),
      party_id: z.string().nullable().optional(),
      attachments: z.array(z.unknown()).optional(),
      custom_values: z.record(z.string()).optional(),
      approval_status: z.enum(['approved', 'pending', 'rejected']).optional(),
    })).optional().default([]),
    reminders: z.array(z.object({
      party_id: z.string().optional(),
      direction: z.enum(['receivable', 'payable']),
      amount: z.coerce.number().positive(),
      due_date: z.string(),
      note: z.string().optional(),
      status: z.enum(['pending', 'settled']).optional(),
    })).optional().default([]),
  });

  const parsed = backupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid backup JSON file' });
  }

  const { businessId } = req.params;
  const data = parsed.data;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    if (data.replaceExisting) {
      await client.query('DELETE FROM party_reminders WHERE business_id = $1', [businessId]);
      await client.query('DELETE FROM entries WHERE business_id = $1', [businessId]);
      await client.query('DELETE FROM books WHERE business_id = $1', [businessId]);
      await client.query('DELETE FROM parties WHERE business_id = $1', [businessId]);
    }

    const catMap = new Map<string, string>();
    for (const c of data.categories) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO categories (business_id, name, type, color)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (business_id, name) DO UPDATE SET color = EXCLUDED.color
         RETURNING id`,
        [businessId, c.name, c.type || 'both', c.color || '#4f46e5']
      );
      if (c.id) catMap.set(c.id, r.rows[0].id);
    }

    const modeMap = new Map<string, string>();
    for (const m of data.paymentModes) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO payment_modes (business_id, name)
         VALUES ($1, $2)
         ON CONFLICT (business_id, name) DO UPDATE SET name = EXCLUDED.name
         RETURNING id`,
        [businessId, m.name]
      );
      if (m.id) modeMap.set(m.id, r.rows[0].id);
    }

    const partyMap = new Map<string, string>();
    for (const p of data.parties) {
      const existingP = await client.query<{ id: string }>(
        'SELECT id FROM parties WHERE business_id = $1 AND LOWER(name) = LOWER($2) LIMIT 1',
        [businessId, p.name]
      );
      let newId: string;
      if (existingP.rowCount && existingP.rowCount > 0 && !data.replaceExisting) {
        newId = existingP.rows[0].id;
      } else {
        const r = await client.query<{ id: string }>(
          `INSERT INTO parties (business_id, name, phone, email, type, opening_balance, notes)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [businessId, p.name, p.phone || '', p.email || '', p.type || 'customer', p.opening_balance || 0, p.notes || '']
        );
        newId = r.rows[0].id;
      }
      if (p.id) partyMap.set(p.id, newId);
    }

    const bookMap = new Map<string, string>();
    let restoredBooks = 0;
    for (const b of data.books) {
      const name = data.replaceExisting ? b.name : `${b.name} (Restored)`;
      const r = await client.query<{ id: string }>(
        `INSERT INTO books (business_id, name, description, require_approval, is_archived, backdated_edit_hours, field_settings, custom_fields, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7::jsonb, '{"party":{"enabled":true,"required":false,"label":"Party"},"category":{"enabled":true,"required":false,"label":"Category"},"paymentMode":{"enabled":true,"required":false,"label":"Payment Mode"},"remark":{"enabled":true,"required":false},"attachments":{"enabled":true}}'::jsonb), COALESCE($8::jsonb, '[]'::jsonb), $9)
         RETURNING id`,
        [
          businessId,
          name,
          b.description || '',
          Boolean(b.require_approval),
          Boolean(b.is_archived),
          b.backdated_edit_hours ?? null,
          b.field_settings ? JSON.stringify(b.field_settings) : null,
          b.custom_fields ? JSON.stringify(b.custom_fields) : null,
          req.user!.id,
        ]
      );
      restoredBooks++;
      if (b.id) bookMap.set(b.id, r.rows[0].id);
    }

    let restoredEntries = 0;
    for (const e of data.entries) {
      const targetBookId = e.book_id ? bookMap.get(e.book_id) : Array.from(bookMap.values())[0];
      if (!targetBookId) continue;
      const atts = Array.isArray(e.attachments) ? e.attachments.slice(0, 4) : [];
      const firstAtt = atts[0] as { url?: string; name?: string } | undefined;
      await client.query(
        `INSERT INTO entries (
           book_id, business_id, type, amount, entry_date, entry_time, remark,
           category_id, payment_mode_id, party_id, attachment_url, attachment_name,
           attachments, custom_values, approval_status, approved_by, approved_at, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16,$17,$18)`,
        [
          targetBookId,
          businessId,
          e.type,
          e.amount,
          e.entry_date,
          e.entry_time || '12:00',
          e.remark || '',
          e.category_id ? catMap.get(e.category_id) ?? null : null,
          e.payment_mode_id ? modeMap.get(e.payment_mode_id) ?? null : null,
          e.party_id ? partyMap.get(e.party_id) ?? null : null,
          firstAtt?.url ?? null,
          firstAtt?.name ?? null,
          JSON.stringify(atts),
          JSON.stringify(e.custom_values || {}),
          e.approval_status || 'approved',
          (e.approval_status || 'approved') === 'approved' ? req.user!.id : null,
          (e.approval_status || 'approved') === 'approved' ? new Date() : null,
          req.user!.id,
        ]
      );
      restoredEntries++;
    }

    let restoredReminders = 0;
    for (const r of data.reminders) {
      const targetPartyId = r.party_id ? partyMap.get(r.party_id) : undefined;
      if (!targetPartyId) continue;
      await client.query(
        `INSERT INTO party_reminders (business_id, party_id, direction, amount, due_date, note, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [businessId, targetPartyId, r.direction, r.amount, r.due_date, r.note || '', r.status || 'pending', req.user!.id]
      );
      restoredReminders++;
    }

    await client.query('COMMIT');

    await recordAuditLog({
      businessId,
      userId: req.user!.id,
      action: 'business.restored',
      entityType: 'business',
      entityId: businessId,
      details: { restoredBooks, restoredEntries, restoredReminders, replaceExisting: data.replaceExisting },
    });

    return res.json({ restored: { books: restoredBooks, entries: restoredEntries, reminders: restoredReminders } });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Restore backup error:', err);
    return res.status(500).json({ error: 'Failed to restore business backup' });
  } finally {
    client.release();
  }
});

// ---------- TEAM MEMBERS & ROLES ----------

router.get('/:businessId/members', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT bm.id, bm.business_id, bm.user_id, bm.invited_email AS email,
              COALESCE(u.name, bm.invited_name) AS name, u.phone, bm.role, bm.status, bm.created_at
       FROM business_members bm
       LEFT JOIN users u ON u.id = bm.user_id
       WHERE bm.business_id = $1
       ORDER BY CASE bm.role WHEN 'owner' THEN 1 WHEN 'partner' THEN 2 WHEN 'staff' THEN 3 ELSE 4 END, bm.created_at ASC`,
      [req.params.businessId]
    );
    return res.json({ members: result.rows });
  } catch (err) {
    console.error('List members error:', err);
    return res.status(500).json({ error: 'Failed to load team members' });
  }
});

router.post('/:businessId/members', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email(),
    role: z.enum(['partner', 'staff', 'viewer']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid member details' });
  }

  const email = parsed.data.email.toLowerCase();
  try {
    const userRes = await pool.query<{ id: string; name: string }>(
      'SELECT id, name FROM users WHERE LOWER(email) = $1 LIMIT 1',
      [email]
    );
    const existingUser = userRes.rows[0];

    const result = await pool.query(
      `INSERT INTO business_members (business_id, user_id, invited_email, invited_name, role, status)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (business_id, invited_email)
       DO UPDATE SET role = EXCLUDED.role, invited_name = EXCLUDED.invited_name
       RETURNING id, business_id, user_id, invited_email AS email, invited_name AS name, role, status, created_at`,
      [
        req.params.businessId,
        existingUser?.id ?? null,
        email,
        existingUser?.name ?? parsed.data.name,
        parsed.data.role,
        existingUser ? 'active' : 'invited',
      ]
    );

    await recordAuditLog({
      businessId: req.params.businessId,
      userId: req.user!.id,
      action: 'member.invited',
      entityType: 'member',
      entityId: result.rows[0].id,
      details: { email, role: parsed.data.role },
    });

    return res.status(201).json({ member: result.rows[0] });
  } catch (err) {
    console.error('Invite member error:', err);
    return res.status(500).json({ error: 'Failed to add team member' });
  }
});

router.put('/:businessId/members/:memberId', requireBusinessRole(['owner']), async (req: AuthedRequest, res) => {
  const schema = z.object({ role: z.enum(['partner', 'staff', 'viewer']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid role' });
  }

  try {
    const check = await pool.query<{ role: string }>(
      'SELECT role FROM business_members WHERE id = $1 AND business_id = $2',
      [req.params.memberId, req.params.businessId]
    );
    if (check.rowCount === 0) return res.status(404).json({ error: 'Member not found' });
    if (check.rows[0].role === 'owner') {
      return res.status(400).json({ error: 'Cannot downgrade the primary owner role' });
    }

    const result = await pool.query(
      `UPDATE business_members SET role = $1 WHERE id = $2 AND business_id = $3
       RETURNING id, business_id, user_id, invited_email AS email, invited_name AS name, role, status, created_at`,
      [parsed.data.role, req.params.memberId, req.params.businessId]
    );
    return res.json({ member: result.rows[0] });
  } catch (err) {
    console.error('Update member role error:', err);
    return res.status(500).json({ error: 'Failed to update role' });
  }
});

router.delete('/:businessId/members/:memberId', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  try {
    const check = await pool.query<{ role: string }>(
      'SELECT role FROM business_members WHERE id = $1 AND business_id = $2',
      [req.params.memberId, req.params.businessId]
    );
    if (check.rowCount === 0) return res.status(404).json({ error: 'Member not found' });
    if (check.rows[0].role === 'owner') {
      return res.status(400).json({ error: 'Cannot remove business owner' });
    }

    await pool.query('DELETE FROM business_members WHERE id = $1 AND business_id = $2', [
      req.params.memberId,
      req.params.businessId,
    ]);
    return res.json({ deleted: true });
  } catch (err) {
    console.error('Remove member error:', err);
    return res.status(500).json({ error: 'Failed to remove member' });
  }
});

// ---------- CATEGORIES ----------

router.get('/:businessId/categories', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM categories WHERE business_id = $1 ORDER BY name ASC',
      [req.params.businessId]
    );
    return res.json({ categories: result.rows });
  } catch (err) {
    console.error('List categories error:', err);
    return res.status(500).json({ error: 'Failed to load categories' });
  }
});

router.post('/:businessId/categories', requireBusinessRole(['owner', 'partner', 'staff']), async (req, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(80),
    type: z.enum(['in', 'out', 'both']).optional().default('both'),
    color: z.string().trim().max(20).optional().default('#4f46e5'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid category' });

  try {
    const result = await pool.query(
      `INSERT INTO categories (business_id, name, type, color)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (business_id, name) DO UPDATE SET type = EXCLUDED.type, color = EXCLUDED.color
       RETURNING *`,
      [req.params.businessId, parsed.data.name, parsed.data.type, parsed.data.color]
    );
    return res.status(201).json({ category: result.rows[0] });
  } catch (err) {
    console.error('Create category error:', err);
    return res.status(500).json({ error: 'Failed to create category' });
  }
});

router.delete('/:businessId/categories/:categoryId', requireBusinessRole(['owner', 'partner']), async (req, res) => {
  try {
    await pool.query('DELETE FROM categories WHERE id = $1 AND business_id = $2', [
      req.params.categoryId,
      req.params.businessId,
    ]);
    return res.json({ deleted: true });
  } catch (err) {
    console.error('Delete category error:', err);
    return res.status(500).json({ error: 'Failed to delete category' });
  }
});

// ---------- PAYMENT MODES ----------

router.get('/:businessId/payment-modes', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM payment_modes WHERE business_id = $1 ORDER BY name ASC',
      [req.params.businessId]
    );
    return res.json({ paymentModes: result.rows });
  } catch (err) {
    console.error('List payment modes error:', err);
    return res.status(500).json({ error: 'Failed to load payment modes' });
  }
});

router.post('/:businessId/payment-modes', requireBusinessRole(['owner', 'partner', 'staff']), async (req, res) => {
  const schema = z.object({ name: z.string().trim().min(1).max(80) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid payment mode' });

  try {
    const result = await pool.query(
      `INSERT INTO payment_modes (business_id, name)
       VALUES ($1, $2)
       ON CONFLICT (business_id, name) DO UPDATE SET name = EXCLUDED.name
       RETURNING *`,
      [req.params.businessId, parsed.data.name]
    );
    return res.status(201).json({ paymentMode: result.rows[0] });
  } catch (err) {
    console.error('Create payment mode error:', err);
    return res.status(500).json({ error: 'Failed to create payment mode' });
  }
});

router.delete('/:businessId/payment-modes/:modeId', requireBusinessRole(['owner', 'partner']), async (req, res) => {
  try {
    await pool.query('DELETE FROM payment_modes WHERE id = $1 AND business_id = $2', [
      req.params.modeId,
      req.params.businessId,
    ]);
    return res.json({ deleted: true });
  } catch (err) {
    console.error('Delete payment mode error:', err);
    return res.status(500).json({ error: 'Failed to delete payment mode' });
  }
});

// ---------- AUDIT LOGS ----------

router.get('/:businessId/audit-logs', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT al.id, al.action, al.entity_type, al.entity_id, al.details, al.created_at,
              u.name AS user_name, u.email AS user_email, bk.name AS book_name
       FROM audit_logs al
       JOIN users u ON u.id = al.user_id
       LEFT JOIN books bk ON bk.id = al.book_id
       WHERE al.business_id = $1
       ORDER BY al.created_at DESC
       LIMIT 60`,
      [req.params.businessId]
    );
    return res.json({ logs: result.rows });
  } catch (err) {
    console.error('Audit logs error:', err);
    return res.status(500).json({ error: 'Failed to load activity log' });
  }
});

export default router;
