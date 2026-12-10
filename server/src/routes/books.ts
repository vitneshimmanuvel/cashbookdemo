import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireBusinessRole, type AuthedRequest } from '../middleware/auth.js';
import { resolveBookPermissions } from '../middleware/bookAccess.js';
import { recordAuditLog } from '../utils/defaults.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);

const fieldToggleSchema = z.object({
  enabled: z.boolean(),
  required: z.boolean().optional().default(false),
  label: z.string().trim().min(1).max(40).optional(),
});

const fieldSettingsSchema = z.object({
  party: fieldToggleSchema.optional(),
  category: fieldToggleSchema.optional(),
  paymentMode: fieldToggleSchema.optional(),
  remark: z.object({ enabled: z.boolean(), required: z.boolean().optional().default(false) }).optional(),
  attachments: z.object({ enabled: z.boolean() }).optional(),
});

const customFieldSchema = z.object({
  id: z.string().trim().min(1).max(60),
  name: z.string().trim().min(1).max(60),
  type: z.enum(['text', 'number', 'select']).default('text'),
  required: z.boolean().default(false),
  options: z.array(z.string().trim().min(1)).optional().default([]),
});

// List all cashbooks in a business with live totals, field settings & caller's resolved permissions
router.get('/', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  const includeArchived = req.query.includeArchived === 'true';
  try {
    const result = await pool.query(
      `SELECT
         b.id,
         b.business_id,
         b.name,
         b.description,
         b.require_approval,
         b.is_archived,
         b.backdated_edit_hours,
         b.field_settings,
         b.custom_fields,
         b.created_at,
         b.updated_at,
         COALESCE(SUM(CASE WHEN e.type = 'in' AND e.approval_status = 'approved' THEN e.amount ELSE 0 END), 0)::float8 AS total_in,
         COALESCE(SUM(CASE WHEN e.type = 'out' AND e.approval_status = 'approved' THEN e.amount ELSE 0 END), 0)::float8 AS total_out,
         COALESCE(SUM(CASE WHEN e.approval_status = 'approved' THEN (CASE WHEN e.type = 'in' THEN e.amount ELSE -e.amount END) ELSE 0 END), 0)::float8 AS net_balance,
         COUNT(e.id) FILTER (WHERE e.approval_status = 'approved')::int AS entry_count,
         COUNT(e.id) FILTER (WHERE e.approval_status = 'pending')::int AS pending_count,
         MAX(e.updated_at) AS last_entry_at
       FROM books b
       LEFT JOIN entries e ON e.book_id = b.id
       WHERE b.business_id = $1 AND ($2::boolean = TRUE OR b.is_archived = FALSE)
       GROUP BY b.id
       ORDER BY b.is_archived ASC, COALESCE(MAX(e.updated_at), b.updated_at) DESC`,
      [req.params.businessId, includeArchived]
    );

    const visibleBooks = [];
    for (const row of result.rows) {
      const perms = await resolveBookPermissions({
        businessId: req.params.businessId,
        bookId: row.id,
        userId: req.user!.id,
        email: req.user!.email,
        businessRole: req.businessRole!,
      });
      if (!perms.hasAccess) continue;
      visibleBooks.push({
        ...row,
        total_in: perms.canViewBalance ? row.total_in : null,
        total_out: perms.canViewBalance ? row.total_out : null,
        net_balance: perms.canViewBalance ? row.net_balance : null,
        permissions: perms,
      });
    }

    return res.json({ books: visibleBooks });
  } catch (err) {
    console.error('List books error:', err);
    return res.status(500).json({ error: 'Failed to load cashbooks' });
  }
});

// Create a new cashbook
router.post('/', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(150),
    description: z.string().trim().max(500).optional().default(''),
    requireApproval: z.boolean().optional().default(false),
    backdatedEditHours: z.number().int().min(0).max(8760).nullable().optional().default(null),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid book details' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO books (business_id, name, description, require_approval, backdated_edit_hours, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        req.params.businessId,
        parsed.data.name,
        parsed.data.description,
        parsed.data.requireApproval,
        parsed.data.backdatedEditHours,
        req.user!.id,
      ]
    );
    const book = result.rows[0];
    await recordAuditLog({
      businessId: req.params.businessId,
      bookId: book.id,
      userId: req.user!.id,
      action: 'book.created',
      entityType: 'book',
      entityId: book.id,
      details: { name: book.name },
    });

    return res.status(201).json({
      book: {
        ...book,
        total_in: 0,
        total_out: 0,
        net_balance: 0,
        entry_count: 0,
        pending_count: 0,
        last_entry_at: null,
      },
    });
  } catch (err) {
    console.error('Create book error:', err);
    return res.status(500).json({ error: 'Failed to create cashbook' });
  }
});

// Update book (name, description, approval, archive, field settings, custom fields, backdated lock)
router.put('/:bookId', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(150).optional(),
    description: z.string().trim().max(500).optional(),
    requireApproval: z.boolean().optional(),
    isArchived: z.boolean().optional(),
    backdatedEditHours: z.number().int().min(0).max(8760).nullable().optional(),
    fieldSettings: fieldSettingsSchema.optional(),
    customFields: z.array(customFieldSchema).max(15).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid book update' });
  }

  try {
    const hasBackdated = Object.prototype.hasOwnProperty.call(req.body, 'backdatedEditHours');
    const result = await pool.query(
      `UPDATE books
       SET name = COALESCE($1, name),
           description = COALESCE($2, description),
           require_approval = COALESCE($3, require_approval),
           is_archived = COALESCE($4, is_archived),
           backdated_edit_hours = CASE WHEN $5::boolean THEN $6::int ELSE backdated_edit_hours END,
           field_settings = COALESCE($7::jsonb, field_settings),
           custom_fields = COALESCE($8::jsonb, custom_fields),
           updated_at = NOW()
       WHERE id = $9 AND business_id = $10
       RETURNING *`,
      [
        parsed.data.name ?? null,
        parsed.data.description ?? null,
        parsed.data.requireApproval ?? null,
        parsed.data.isArchived ?? null,
        hasBackdated,
        parsed.data.backdatedEditHours ?? null,
        parsed.data.fieldSettings ? JSON.stringify(parsed.data.fieldSettings) : null,
        parsed.data.customFields ? JSON.stringify(parsed.data.customFields) : null,
        req.params.bookId,
        req.params.businessId,
      ]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Book not found' });

    await recordAuditLog({
      businessId: req.params.businessId,
      bookId: req.params.bookId,
      userId: req.user!.id,
      action: 'book.updated',
      entityType: 'book',
      entityId: req.params.bookId,
      details: { name: result.rows[0].name, updatedFields: Object.keys(parsed.data) },
    });

    return res.json({ book: result.rows[0] });
  } catch (err) {
    console.error('Update book error:', err);
    return res.status(500).json({ error: 'Failed to update cashbook' });
  }
});

// ---------- GRANULAR PER-BOOK MEMBER PERMISSIONS ----------

router.get('/:bookId/permissions', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const { businessId, bookId } = req.params;
  try {
    const result = await pool.query(
      `SELECT
         bm.id AS member_id,
         COALESCE(u.name, bm.invited_name) AS name,
         bm.invited_email AS email,
         bm.role AS business_role,
         bm.status,
         COALESCE(
           bp.book_role,
           CASE bm.role
             WHEN 'owner' THEN 'admin'
             WHEN 'partner' THEN 'admin'
             WHEN 'staff' THEN 'operator'
             ELSE 'viewer'
           END
         ) AS book_role,
         COALESCE(bp.can_view_balance, TRUE) AS can_view_balance,
         COALESCE(bp.can_view_others_entries, TRUE) AS can_view_others_entries,
         COALESCE(bp.can_edit_entries, bm.role IN ('owner', 'partner', 'staff')) AS can_edit_entries,
         COALESCE(bp.can_delete_entries, bm.role IN ('owner', 'partner')) AS can_delete_entries,
         COALESCE(bp.can_export, TRUE) AS can_export,
         (bp.id IS NOT NULL) AS has_custom_override
       FROM business_members bm
       LEFT JOIN users u ON u.id = bm.user_id
       LEFT JOIN book_permissions bp ON bp.member_id = bm.id AND bp.book_id = $2
       WHERE bm.business_id = $1
       ORDER BY CASE bm.role WHEN 'owner' THEN 1 WHEN 'partner' THEN 2 WHEN 'staff' THEN 3 ELSE 4 END, bm.created_at ASC`,
      [businessId, bookId]
    );
    return res.json({ permissions: result.rows });
  } catch (err) {
    console.error('List book permissions error:', err);
    return res.status(500).json({ error: 'Failed to load book permissions' });
  }
});

router.put('/:bookId/permissions/:memberId', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    bookRole: z.enum(['admin', 'operator', 'viewer', 'none']),
    canViewBalance: z.boolean(),
    canViewOthersEntries: z.boolean(),
    canEditEntries: z.boolean(),
    canDeleteEntries: z.boolean(),
    canExport: z.boolean(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid permission payload' });

  const { businessId, bookId, memberId } = req.params;
  try {
    const memberCheck = await pool.query<{ role: string; invited_email: string }>(
      'SELECT role, invited_email FROM business_members WHERE id = $1 AND business_id = $2',
      [memberId, businessId]
    );
    if (memberCheck.rowCount === 0) return res.status(404).json({ error: 'Member not found' });
    if (memberCheck.rows[0].role === 'owner') {
      return res.status(400).json({ error: 'Business owner always has full admin access' });
    }

    const p = parsed.data;
    const upsert = await pool.query(
      `INSERT INTO book_permissions (
         book_id, member_id, book_role, can_view_balance, can_view_others_entries,
         can_edit_entries, can_delete_entries, can_export, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
       ON CONFLICT (book_id, member_id) DO UPDATE SET
         book_role = EXCLUDED.book_role,
         can_view_balance = EXCLUDED.can_view_balance,
         can_view_others_entries = EXCLUDED.can_view_others_entries,
         can_edit_entries = EXCLUDED.can_edit_entries,
         can_delete_entries = EXCLUDED.can_delete_entries,
         can_export = EXCLUDED.can_export,
         updated_at = NOW()
       RETURNING *`,
      [
        bookId,
        memberId,
        p.bookRole,
        p.canViewBalance,
        p.canViewOthersEntries,
        p.canEditEntries,
        p.canDeleteEntries,
        p.canExport,
      ]
    );

    await recordAuditLog({
      businessId,
      bookId,
      userId: req.user!.id,
      action: 'book.permissions_updated',
      entityType: 'book',
      entityId: bookId,
      details: { memberEmail: memberCheck.rows[0].invited_email, bookRole: p.bookRole },
    });

    return res.json({ permission: upsert.rows[0] });
  } catch (err) {
    console.error('Update book permission error:', err);
    return res.status(500).json({ error: 'Failed to save member permissions' });
  }
});

// Duplicate book (settings + custom fields + optionally entries)
router.post('/:bookId/duplicate', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(150),
    copyEntries: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please provide a name for the duplicated book' });

  try {
    const src = await pool.query(
      'SELECT * FROM books WHERE id = $1 AND business_id = $2',
      [req.params.bookId, req.params.businessId]
    );
    if (src.rowCount === 0) return res.status(404).json({ error: 'Source book not found' });

    const s = src.rows[0];
    const created = await pool.query(
      `INSERT INTO books (business_id, name, description, require_approval, backdated_edit_hours, field_settings, custom_fields, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8) RETURNING *`,
      [
        req.params.businessId,
        parsed.data.name,
        s.description,
        s.require_approval,
        s.backdated_edit_hours,
        JSON.stringify(s.field_settings),
        JSON.stringify(s.custom_fields),
        req.user!.id,
      ]
    );
    const newBook = created.rows[0];

    if (parsed.data.copyEntries) {
      await pool.query(
        `INSERT INTO entries (
           book_id, business_id, type, amount, entry_date, entry_time, remark,
           category_id, payment_mode_id, party_id, attachment_url, attachment_name,
           attachments, custom_values, approval_status, approved_by, approved_at, created_by
         )
         SELECT
           $1, business_id, type, amount, entry_date, entry_time, remark,
           category_id, payment_mode_id, party_id, attachment_url, attachment_name,
           attachments, custom_values, approval_status, approved_by, approved_at, $2
         FROM entries WHERE book_id = $3`,
        [newBook.id, req.user!.id, req.params.bookId]
      );
    }

    return res.status(201).json({ book: newBook });
  } catch (err) {
    console.error('Duplicate book error:', err);
    return res.status(500).json({ error: 'Failed to duplicate book' });
  }
});

// Delete book
router.delete('/:bookId', requireBusinessRole(['owner']), async (req: AuthedRequest, res) => {
  try {
    const deleted = await pool.query(
      'DELETE FROM books WHERE id = $1 AND business_id = $2 RETURNING name',
      [req.params.bookId, req.params.businessId]
    );
    if (deleted.rowCount === 0) return res.status(404).json({ error: 'Book not found' });

    await recordAuditLog({
      businessId: req.params.businessId,
      userId: req.user!.id,
      action: 'book.deleted',
      entityType: 'book',
      entityId: req.params.bookId,
      details: { name: deleted.rows[0].name },
    });

    return res.json({ deleted: true });
  } catch (err) {
    console.error('Delete book error:', err);
    return res.status(500).json({ error: 'Failed to delete cashbook' });
  }
});

export default router;
