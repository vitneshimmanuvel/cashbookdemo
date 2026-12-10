import { Router } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, requireBusinessRole, type AuthedRequest } from '../middleware/auth.js';
import { resolveBookPermissions } from '../middleware/bookAccess.js';
import { recordAuditLog } from '../utils/defaults.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

const attachmentItemSchema = z.object({
  url: z.string().min(1).max(1000),
  name: z.string().min(1).max(255),
  size: z.number().optional(),
});

const entryPayloadSchema = z.object({
  type: z.enum(['in', 'out']),
  amount: z.coerce.number().positive('Amount must be greater than zero'),
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format (YYYY-MM-DD)'),
  entryTime: z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Invalid time format').optional().default('12:00'),
  remark: z.string().trim().max(1000).optional().default(''),
  categoryId: z.string().uuid().nullable().optional(),
  paymentModeId: z.string().uuid().nullable().optional(),
  partyId: z.string().uuid().nullable().optional(),
  attachmentUrl: z.string().max(1000).nullable().optional(),
  attachmentName: z.string().max(255).nullable().optional(),
  attachments: z.array(attachmentItemSchema).max(4, 'Maximum 4 attachments allowed per entry').optional(),
  customValues: z.record(z.string().max(500)).optional().default({}),
});

interface BookFieldConfig {
  field_settings?: {
    party?: { enabled?: boolean; required?: boolean; label?: string };
    category?: { enabled?: boolean; required?: boolean; label?: string };
    paymentMode?: { enabled?: boolean; required?: boolean; label?: string };
    remark?: { enabled?: boolean; required?: boolean };
    attachments?: { enabled?: boolean };
  };
  custom_fields?: Array<{
    id: string;
    name: string;
    type: 'text' | 'number' | 'select';
    required?: boolean;
    options?: string[];
  }>;
}

function validateBookFieldRules(
  book: BookFieldConfig,
  data: z.infer<typeof entryPayloadSchema>
): string | null {
  const fs = book.field_settings || {};
  if (fs.remark?.enabled !== false && fs.remark?.required && !data.remark.trim()) {
    return 'Remark is required in this cashbook';
  }
  if (fs.party?.enabled !== false && fs.party?.required && !data.partyId) {
    return `${fs.party.label || 'Party'} is required in this cashbook`;
  }
  if (fs.category?.enabled !== false && fs.category?.required && !data.categoryId) {
    return `${fs.category.label || 'Category'} is required in this cashbook`;
  }
  if (fs.paymentMode?.enabled !== false && fs.paymentMode?.required && !data.paymentModeId) {
    return `${fs.paymentMode.label || 'Payment Mode'} is required in this cashbook`;
  }
  const customFields = Array.isArray(book.custom_fields) ? book.custom_fields : [];
  for (const cf of customFields) {
    if (cf.required) {
      const val = (data.customValues?.[cf.id] ?? '').trim();
      if (!val) return `${cf.name} is required in this cashbook`;
    }
  }
  return null;
}

function normalizeAttachments(data: z.infer<typeof entryPayloadSchema>) {
  if (Array.isArray(data.attachments)) {
    return data.attachments.slice(0, 4);
  }
  if (data.attachmentUrl) {
    return [{ url: data.attachmentUrl, name: data.attachmentName || 'Receipt' }];
  }
  return [];
}

function checkBackdatedLock(
  backdatedEditHours: number | null,
  isBookAdmin: boolean,
  entryDate: string,
  entryTime: string,
  createdAt: Date | string
): string | null {
  if (isBookAdmin || backdatedEditHours === null || backdatedEditHours === undefined) return null;
  if (backdatedEditHours === 0) {
    return 'Editing or deleting saved entries is locked for operators in this cashbook';
  }
  const entryTs = new Date(`${entryDate}T${(entryTime || '00:00').slice(0, 5)}:00`).getTime();
  const createdTs = new Date(createdAt).getTime();
  const refTs = Number.isFinite(entryTs) ? Math.min(entryTs, createdTs) : createdTs;
  const ageHours = (Date.now() - refTs) / (1000 * 60 * 60);
  if (ageHours > backdatedEditHours) {
    return `Backdated lock: entries older than ${backdatedEditHours}h can only be modified by a book admin`;
  }
  return null;
}

async function recordEntryRevision(params: {
  entryId: string;
  businessId: string;
  editedBy: string;
  action: string;
  changes: Record<string, { before: unknown; after: unknown }>;
  snapshot: Record<string, unknown>;
}) {
  try {
    await pool.query(
      `INSERT INTO entry_revisions (entry_id, business_id, edited_by, action, changes, snapshot)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [
        params.entryId,
        params.businessId,
        params.editedBy,
        params.action,
        JSON.stringify(params.changes),
        JSON.stringify(params.snapshot),
      ]
    );
  } catch (err) {
    console.error('Failed to write entry revision:', err);
  }
}

// ---------- RFC-4180 CSV & XLSX SPREADSHEET PARSER FOR IMPORT ----------

function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

async function parseUploadedSheet(file: Express.Multer.File): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const lower = file.originalname.toLowerCase();
  if (lower.endsWith('.csv') || file.mimetype === 'text/csv' || file.mimetype === 'text/plain') {
    const matrix = parseCsvText(file.buffer.toString('utf-8'));
    if (matrix.length === 0) return { headers: [], rows: [] };
    const headers = matrix[0].map((h, i) => h || `Column ${i + 1}`);
    const rows = matrix.slice(1).map((cells) => {
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = cells[i] ?? '';
      });
      return obj;
    });
    return { headers, rows };
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(file.buffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return { headers: [], rows: [] };

  const headers: string[] = [];
  const rows: Record<string, string>[] = [];

  sheet.eachRow((row, rowNumber) => {
    const values: string[] = [];
    const colCount = Math.max(row.cellCount, headers.length);
    for (let c = 1; c <= colCount; c++) {
      const cell = row.getCell(c);
      const val = cell.value;
      if (val === null || val === undefined) values.push('');
      else if (val instanceof Date) values.push(val.toISOString().slice(0, 10));
      else if (typeof val === 'object' && 'result' in val && val.result !== undefined) values.push(String(val.result));
      else if (typeof val === 'object' && 'text' in val && val.text !== undefined) values.push(String(val.text));
      else values.push(String(val).trim());
    }
    if (rowNumber === 1) {
      values.forEach((h, i) => headers.push(h || `Column ${i + 1}`));
    } else if (values.some((v) => v !== '')) {
      const obj: Record<string, string> = {};
      headers.forEach((h, i) => {
        obj[h] = values[i] ?? '';
      });
      rows.push(obj);
    }
  });

  return { headers, rows };
}

function suggestImportMapping(headers: string[]) {
  const find = (patterns: RegExp[]) => headers.find((h) => patterns.some((re) => re.test(h.toLowerCase()))) || '';
  return {
    date: find([/^date$/, /entry.?date/, /txn.?date/, /date/]),
    time: find([/^time$/, /entry.?time/]),
    type: find([/^type$/, /in.?out/, /txn.?type/, /entry.?type/]),
    amount: find([/^amount$/, /^value$/, /total/]),
    cashIn: find([/cash.?in/, /credit/, /^in$/]),
    cashOut: find([/cash.?out/, /debit/, /^out$/]),
    remark: find([/remark/, /desc/, /note/, /narration/, /particular/]),
    category: find([/category/, /head/, /group/]),
    paymentMode: find([/payment.?mode/, /^mode$/, /method/, /via/]),
    party: find([/party/, /contact/, /customer/, /supplier/, /vendor/]),
  };
}

function parseFlexibleDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, d, m, y] = dmy;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function parseFlexibleAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^0-9.-]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? Math.abs(num) : 0;
}

// ---------- LEDGER ENTRIES LIST ----------

router.get('/books/:bookId/entries', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  const { businessId, bookId } = req.params;
  const {
    type,
    search,
    startDate,
    endDate,
    categoryId,
    paymentModeId,
    partyId,
    approvalStatus,
    createdBy,
    sort = 'desc',
  } = req.query as Record<string, string | undefined>;

  try {
    const bookCheck = await pool.query(
      'SELECT * FROM books WHERE id = $1 AND business_id = $2',
      [bookId, businessId]
    );
    if (bookCheck.rowCount === 0) {
      return res.status(404).json({ error: 'Cashbook not found' });
    }

    const perms = await resolveBookPermissions({
      businessId,
      bookId,
      userId: req.user!.id,
      email: req.user!.email,
      businessRole: req.businessRole!,
    });
    if (!perms.hasAccess) {
      return res.status(403).json({ error: 'You do not have access to this cashbook' });
    }

    const conditions: string[] = [];
    const params: unknown[] = [bookId, businessId];

    if (!perms.canViewOthersEntries) {
      params.push(req.user!.id);
      conditions.push(`r.created_by = $${params.length}`);
    }
    if (type === 'in' || type === 'out') {
      params.push(type);
      conditions.push(`r.type = $${params.length}`);
    }
    if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      params.push(startDate);
      conditions.push(`r.entry_date >= $${params.length}::date`);
    }
    if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      params.push(endDate);
      conditions.push(`r.entry_date <= $${params.length}::date`);
    }
    if (categoryId) {
      params.push(categoryId);
      conditions.push(`r.category_id = $${params.length}`);
    }
    if (paymentModeId) {
      params.push(paymentModeId);
      conditions.push(`r.payment_mode_id = $${params.length}`);
    }
    if (partyId) {
      params.push(partyId);
      conditions.push(`r.party_id = $${params.length}`);
    }
    if (createdBy && perms.canViewOthersEntries) {
      params.push(createdBy);
      conditions.push(`r.created_by = $${params.length}`);
    }
    if (approvalStatus && ['approved', 'pending', 'rejected'].includes(approvalStatus)) {
      params.push(approvalStatus);
      conditions.push(`r.approval_status = $${params.length}`);
    }
    if (search && search.trim()) {
      params.push(`%${search.trim().toLowerCase()}%`);
      const p = `$${params.length}`;
      conditions.push(
        `(LOWER(r.remark) LIKE ${p} OR LOWER(COALESCE(r.party_name, '')) LIKE ${p} OR LOWER(COALESCE(r.category_name, '')) LIKE ${p} OR LOWER(COALESCE(r.custom_values::text, '')) LIKE ${p} OR CAST(r.amount AS TEXT) LIKE ${p})`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderDirection = sort === 'asc' ? 'ASC' : 'DESC';

    const entriesSql = `
      WITH ranked AS (
        SELECT
          e.id,
          e.book_id,
          e.business_id,
          e.type,
          e.amount::float8 AS amount,
          TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS entry_date,
          TO_CHAR(e.entry_time, 'HH24:MI') AS entry_time,
          e.remark,
          e.category_id,
          c.name AS category_name,
          c.color AS category_color,
          e.payment_mode_id,
          pm.name AS payment_mode_name,
          e.party_id,
          p.name AS party_name,
          p.type AS party_type,
          e.attachment_url,
          e.attachment_name,
          COALESCE(e.attachments, '[]'::jsonb) AS attachments,
          COALESCE(e.custom_values, '{}'::jsonb) AS custom_values,
          e.approval_status,
          e.approved_by,
          e.approved_at,
          e.created_by,
          u.name AS created_by_name,
          e.created_at,
          e.updated_at,
          (SELECT COUNT(*)::int FROM entry_revisions er WHERE er.entry_id = e.id) AS revision_count,
          SUM(
            CASE
              WHEN e.approval_status = 'approved' THEN (CASE WHEN e.type = 'in' THEN e.amount ELSE -e.amount END)
              ELSE 0
            END
          ) OVER (
            ORDER BY e.entry_date ASC, e.entry_time ASC, e.created_at ASC, e.id ASC
          )::float8 AS running_balance
        FROM entries e
        LEFT JOIN categories c ON c.id = e.category_id
        LEFT JOIN payment_modes pm ON pm.id = e.payment_mode_id
        LEFT JOIN parties p ON p.id = e.party_id
        LEFT JOIN users u ON u.id = e.created_by
        WHERE e.book_id = $1 AND e.business_id = $2
      )
      SELECT * FROM ranked r
      ${whereClause}
      ORDER BY r.entry_date ${orderDirection}, r.entry_time ${orderDirection}, r.created_at ${orderDirection}, r.id ${orderDirection}
    `;

    const entriesRes = await pool.query(entriesSql, params);

    const bookTotalsRes = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'in' AND approval_status = 'approved' THEN amount ELSE 0 END), 0)::float8 AS total_in,
         COALESCE(SUM(CASE WHEN type = 'out' AND approval_status = 'approved' THEN amount ELSE 0 END), 0)::float8 AS total_out,
         COUNT(*) FILTER (WHERE approval_status = 'pending')::int AS pending_count
       FROM entries WHERE book_id = $1 AND business_id = $2`,
      [bookId, businessId]
    );

    let filteredIn = 0;
    let filteredOut = 0;
    const maskedEntries = entriesRes.rows.map((row) => {
      if (row.approval_status !== 'rejected') {
        if (row.type === 'in') filteredIn += Number(row.amount);
        else filteredOut += Number(row.amount);
      }
      return perms.canViewBalance ? row : { ...row, running_balance: null };
    });

    const bt = bookTotalsRes.rows[0];
    return res.json({
      book: bookCheck.rows[0],
      permissions: perms,
      entries: maskedEntries,
      summary: {
        bookTotalIn: perms.canViewBalance ? bt.total_in : null,
        bookTotalOut: perms.canViewBalance ? bt.total_out : null,
        bookNetBalance: perms.canViewBalance ? bt.total_in - bt.total_out : null,
        pendingCount: bt.pending_count,
        filteredIn: perms.canViewBalance ? filteredIn : null,
        filteredOut: perms.canViewBalance ? filteredOut : null,
        filteredNet: perms.canViewBalance ? filteredIn - filteredOut : null,
        filteredCount: maskedEntries.length,
      },
    });
  } catch (err) {
    console.error('List entries error:', err);
    return res.status(500).json({ error: 'Failed to load ledger entries' });
  }
});

// Create a new Cash-In / Cash-Out entry
router.post('/books/:bookId/entries', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  const parsed = entryPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid entry payload' });
  }

  const { businessId, bookId } = req.params;
  const data = parsed.data;

  try {
    const bookRes = await pool.query(
      'SELECT require_approval, name, field_settings, custom_fields FROM books WHERE id = $1 AND business_id = $2',
      [bookId, businessId]
    );
    if (bookRes.rowCount === 0) return res.status(404).json({ error: 'Cashbook not found' });

    const perms = await resolveBookPermissions({
      businessId,
      bookId,
      userId: req.user!.id,
      email: req.user!.email,
      businessRole: req.businessRole!,
    });
    if (!perms.hasAccess || !perms.canAddEntries) {
      return res.status(403).json({ error: 'You do not have permission to add entries in this cashbook' });
    }

    const fieldError = validateBookFieldRules(bookRes.rows[0], data);
    if (fieldError) return res.status(400).json({ error: fieldError });

    const needsApproval = bookRes.rows[0].require_approval && !perms.canBulkOrApprove;
    const approvalStatus = needsApproval ? 'pending' : 'approved';
    const attachments = normalizeAttachments(data);
    const firstAtt = attachments[0] || null;

    const insertRes = await pool.query(
      `INSERT INTO entries (
         book_id, business_id, type, amount, entry_date, entry_time, remark,
         category_id, payment_mode_id, party_id, attachment_url, attachment_name,
         attachments, custom_values, approval_status, approved_by, approved_at, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15,$16,$17,$18)
       RETURNING *`,
      [
        bookId,
        businessId,
        data.type,
        data.amount,
        data.entryDate,
        data.entryTime,
        data.remark,
        data.categoryId ?? null,
        data.paymentModeId ?? null,
        data.partyId ?? null,
        firstAtt?.url ?? null,
        firstAtt?.name ?? null,
        JSON.stringify(attachments),
        JSON.stringify(data.customValues || {}),
        approvalStatus,
        needsApproval ? null : req.user!.id,
        needsApproval ? null : new Date(),
        req.user!.id,
      ]
    );

    const created = insertRes.rows[0];
    await pool.query('UPDATE books SET updated_at = NOW() WHERE id = $1', [bookId]);

    await recordEntryRevision({
      entryId: created.id,
      businessId,
      editedBy: req.user!.id,
      action: 'created',
      changes: {
        type: { before: null, after: data.type },
        amount: { before: null, after: data.amount },
        remark: { before: null, after: data.remark || '(none)' },
      },
      snapshot: {
        type: data.type,
        amount: data.amount,
        entryDate: data.entryDate,
        remark: data.remark,
        attachmentsCount: attachments.length,
      },
    });

    await recordAuditLog({
      businessId,
      bookId,
      userId: req.user!.id,
      action: needsApproval ? 'entry.submitted_for_approval' : 'entry.created',
      entityType: 'entry',
      entityId: created.id,
      details: { type: data.type, amount: data.amount, remark: data.remark },
    });

    return res.status(201).json({ entry: created });
  } catch (err) {
    console.error('Create entry error:', err);
    return res.status(500).json({ error: 'Failed to save entry' });
  }
});

// Edit an existing entry (enforces permissions, backdated edit lock, required fields & records revision diff)
router.put('/entries/:entryId', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  const parsed = entryPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid entry payload' });
  }

  const { businessId, entryId } = req.params;
  const data = parsed.data;

  try {
    const existingRes = await pool.query(
      `SELECT e.*, TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS entry_date_str,
              TO_CHAR(e.entry_time, 'HH24:MI') AS entry_time_str,
              c.name AS category_name, pm.name AS payment_mode_name, p.name AS party_name,
              bk.backdated_edit_hours, bk.field_settings, bk.custom_fields
       FROM entries e
       JOIN books bk ON bk.id = e.book_id
       LEFT JOIN categories c ON c.id = e.category_id
       LEFT JOIN payment_modes pm ON pm.id = e.payment_mode_id
       LEFT JOIN parties p ON p.id = e.party_id
       WHERE e.id = $1 AND e.business_id = $2`,
      [entryId, businessId]
    );
    if (existingRes.rowCount === 0) return res.status(404).json({ error: 'Entry not found' });
    const old = existingRes.rows[0];

    const perms = await resolveBookPermissions({
      businessId,
      bookId: old.book_id,
      userId: req.user!.id,
      email: req.user!.email,
      businessRole: req.businessRole!,
    });
    if (!perms.hasAccess || !perms.canEditEntries) {
      return res.status(403).json({ error: 'You do not have permission to edit entries in this cashbook' });
    }
    if (perms.bookRole !== 'admin' && old.created_by !== req.user!.id) {
      return res.status(403).json({ error: 'Operators can only edit their own entries' });
    }

    const lockError = checkBackdatedLock(
      old.backdated_edit_hours,
      perms.bookRole === 'admin',
      old.entry_date_str,
      old.entry_time_str,
      old.created_at
    );
    if (lockError) return res.status(403).json({ error: lockError });

    const fieldError = validateBookFieldRules(old, data);
    if (fieldError) return res.status(400).json({ error: fieldError });

    const attachments = normalizeAttachments(data);
    const firstAtt = attachments[0] || null;

    const updated = await pool.query(
      `UPDATE entries
       SET type = $1,
           amount = $2,
           entry_date = $3,
           entry_time = $4,
           remark = $5,
           category_id = $6,
           payment_mode_id = $7,
           party_id = $8,
           attachment_url = $9,
           attachment_name = $10,
           attachments = $11::jsonb,
           custom_values = $12::jsonb,
           updated_by = $13,
           updated_at = NOW()
       WHERE id = $14 AND business_id = $15
       RETURNING *`,
      [
        data.type,
        data.amount,
        data.entryDate,
        data.entryTime,
        data.remark,
        data.categoryId ?? null,
        data.paymentModeId ?? null,
        data.partyId ?? null,
        firstAtt?.url ?? null,
        firstAtt?.name ?? null,
        JSON.stringify(attachments),
        JSON.stringify(data.customValues || {}),
        req.user!.id,
        entryId,
        businessId,
      ]
    );

    // Build human-readable diff for entry_revisions
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    if (old.type !== data.type) changes.type = { before: old.type, after: data.type };
    if (Number(old.amount) !== Number(data.amount)) changes.amount = { before: Number(old.amount), after: Number(data.amount) };
    if (old.entry_date_str !== data.entryDate) changes.date = { before: old.entry_date_str, after: data.entryDate };
    if ((old.remark || '') !== (data.remark || '')) changes.remark = { before: old.remark || '', after: data.remark || '' };
    if ((old.category_id || null) !== (data.categoryId ?? null)) {
      const nextCat = data.categoryId
        ? (await pool.query<{ name: string }>('SELECT name FROM categories WHERE id = $1', [data.categoryId])).rows[0]?.name
        : 'Uncategorized';
      changes.category = { before: old.category_name || 'Uncategorized', after: nextCat || 'Uncategorized' };
    }
    if ((old.payment_mode_id || null) !== (data.paymentModeId ?? null)) {
      const nextMode = data.paymentModeId
        ? (await pool.query<{ name: string }>('SELECT name FROM payment_modes WHERE id = $1', [data.paymentModeId])).rows[0]?.name
        : 'None';
      changes.paymentMode = { before: old.payment_mode_name || 'None', after: nextMode || 'None' };
    }
    if ((old.party_id || null) !== (data.partyId ?? null)) {
      const nextParty = data.partyId
        ? (await pool.query<{ name: string }>('SELECT name FROM parties WHERE id = $1', [data.partyId])).rows[0]?.name
        : 'None';
      changes.party = { before: old.party_name || 'None', after: nextParty || 'None' };
    }
    const oldAttCount = Array.isArray(old.attachments) ? old.attachments.length : 0;
    if (oldAttCount !== attachments.length) {
      changes.attachments = { before: `${oldAttCount} file(s)`, after: `${attachments.length} file(s)` };
    }
    if (JSON.stringify(old.custom_values || {}) !== JSON.stringify(data.customValues || {})) {
      changes.customFields = { before: old.custom_values || {}, after: data.customValues || {} };
    }

    await recordEntryRevision({
      entryId,
      businessId,
      editedBy: req.user!.id,
      action: 'updated',
      changes,
      snapshot: { type: data.type, amount: data.amount, entryDate: data.entryDate, remark: data.remark },
    });

    await recordAuditLog({
      businessId,
      bookId: old.book_id,
      userId: req.user!.id,
      action: 'entry.updated',
      entityType: 'entry',
      entityId: entryId,
      details: { type: data.type, amount: data.amount, remark: data.remark },
    });

    return res.json({ entry: updated.rows[0] });
  } catch (err) {
    console.error('Update entry error:', err);
    return res.status(500).json({ error: 'Failed to update entry' });
  }
});

// Entry Edit History / Revisions Timeline
router.get('/entries/:entryId/history', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  try {
    const entryCheck = await pool.query<{ book_id: string; created_by: string }>(
      'SELECT book_id, created_by FROM entries WHERE id = $1 AND business_id = $2',
      [req.params.entryId, req.params.businessId]
    );
    if (entryCheck.rowCount === 0) return res.status(404).json({ error: 'Entry not found' });

    const perms = await resolveBookPermissions({
      businessId: req.params.businessId,
      bookId: entryCheck.rows[0].book_id,
      userId: req.user!.id,
      email: req.user!.email,
      businessRole: req.businessRole!,
    });
    if (!perms.hasAccess) return res.status(403).json({ error: 'No access to this cashbook' });
    if (!perms.canViewOthersEntries && entryCheck.rows[0].created_by !== req.user!.id) {
      return res.status(403).json({ error: 'Cannot view another member’s entry history' });
    }

    const revRes = await pool.query(
      `SELECT er.id, er.action, er.changes, er.snapshot, er.created_at,
              u.name AS edited_by_name, u.email AS edited_by_email
       FROM entry_revisions er
       JOIN users u ON u.id = er.edited_by
       WHERE er.entry_id = $1 AND er.business_id = $2
       ORDER BY er.created_at DESC`,
      [req.params.entryId, req.params.businessId]
    );
    return res.json({ revisions: revRes.rows });
  } catch (err) {
    console.error('Entry history error:', err);
    return res.status(500).json({ error: 'Failed to load entry history' });
  }
});

// Delete entry (enforces permissions & backdated edit lock)
router.delete('/entries/:entryId', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  const { businessId, entryId } = req.params;
  try {
    const existing = await pool.query(
      `SELECT e.created_by, e.book_id, e.amount, e.remark, e.created_at,
              TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS entry_date_str,
              TO_CHAR(e.entry_time, 'HH24:MI') AS entry_time_str,
              bk.backdated_edit_hours
       FROM entries e
       JOIN books bk ON bk.id = e.book_id
       WHERE e.id = $1 AND e.business_id = $2`,
      [entryId, businessId]
    );
    if (existing.rowCount === 0) return res.status(404).json({ error: 'Entry not found' });
    const row = existing.rows[0];

    const perms = await resolveBookPermissions({
      businessId,
      bookId: row.book_id,
      userId: req.user!.id,
      email: req.user!.email,
      businessRole: req.businessRole!,
    });
    if (!perms.hasAccess || !perms.canDeleteEntries) {
      return res.status(403).json({ error: 'You do not have permission to delete entries in this cashbook' });
    }
    if (perms.bookRole !== 'admin' && row.created_by !== req.user!.id) {
      return res.status(403).json({ error: 'Operators can only delete their own entries' });
    }

    const lockError = checkBackdatedLock(
      row.backdated_edit_hours,
      perms.bookRole === 'admin',
      row.entry_date_str,
      row.entry_time_str,
      row.created_at
    );
    if (lockError) return res.status(403).json({ error: lockError });

    await pool.query('DELETE FROM entries WHERE id = $1 AND business_id = $2', [entryId, businessId]);

    await recordAuditLog({
      businessId,
      bookId: row.book_id,
      userId: req.user!.id,
      action: 'entry.deleted',
      entityType: 'entry',
      entityId: entryId,
      details: { amount: Number(row.amount), remark: row.remark },
    });

    return res.json({ deleted: true });
  } catch (err) {
    console.error('Delete entry error:', err);
    return res.status(500).json({ error: 'Failed to delete entry' });
  }
});

// List pending approvals across the entire business
router.get('/approvals', requireBusinessRole(['owner', 'partner', 'staff', 'viewer']), async (req: AuthedRequest, res) => {
  try {
    const result = await pool.query(
      `SELECT e.id, e.book_id, bk.name AS book_name, e.type, e.amount::float8 AS amount,
              TO_CHAR(e.entry_date, 'YYYY-MM-DD') AS entry_date,
              TO_CHAR(e.entry_time, 'HH24:MI') AS entry_time,
              e.remark, c.name AS category_name, pm.name AS payment_mode_name,
              p.name AS party_name, e.attachment_url, e.attachment_name,
              COALESCE(e.attachments, '[]'::jsonb) AS attachments,
              e.approval_status, u.name AS created_by_name, e.created_at
       FROM entries e
       JOIN books bk ON bk.id = e.book_id
       LEFT JOIN categories c ON c.id = e.category_id
       LEFT JOIN payment_modes pm ON pm.id = e.payment_mode_id
       LEFT JOIN parties p ON p.id = e.party_id
       LEFT JOIN users u ON u.id = e.created_by
       WHERE e.business_id = $1 AND e.approval_status = 'pending'
       ORDER BY e.created_at DESC`,
      [req.params.businessId]
    );
    return res.json({ approvals: result.rows });
  } catch (err) {
    console.error('List approvals error:', err);
    return res.status(500).json({ error: 'Failed to load pending approvals' });
  }
});

// Approve or reject a pending entry
router.post('/entries/:entryId/approval', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const schema = z.object({ decision: z.enum(['approved', 'rejected']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Decision must be approved or rejected' });

  try {
    const result = await pool.query(
      `UPDATE entries
       SET approval_status = $1, approved_by = $2, approved_at = NOW(), updated_at = NOW()
       WHERE id = $3 AND business_id = $4
       RETURNING *`,
      [parsed.data.decision, req.user!.id, req.params.entryId, req.params.businessId]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Entry not found' });

    await recordEntryRevision({
      entryId: req.params.entryId,
      businessId: req.params.businessId,
      editedBy: req.user!.id,
      action: parsed.data.decision,
      changes: { approval_status: { before: 'pending', after: parsed.data.decision } },
      snapshot: { amount: Number(result.rows[0].amount), remark: result.rows[0].remark },
    });

    await recordAuditLog({
      businessId: req.params.businessId,
      bookId: result.rows[0].book_id,
      userId: req.user!.id,
      action: `entry.${parsed.data.decision}`,
      entityType: 'entry',
      entityId: req.params.entryId,
      details: { amount: Number(result.rows[0].amount), remark: result.rows[0].remark },
    });

    return res.json({ entry: result.rows[0] });
  } catch (err) {
    console.error('Approval error:', err);
    return res.status(500).json({ error: 'Failed to process approval' });
  }
});

// Bulk Actions: Move, Copy, Delete, Approve, Update Category, Update Payment Mode, Update Party
router.post('/entries/bulk', requireBusinessRole(['owner', 'partner']), async (req: AuthedRequest, res) => {
  const schema = z.object({
    entryIds: z.array(z.string().uuid()).min(1),
    action: z.enum(['move', 'copy', 'delete', 'approve', 'updateCategory', 'updatePaymentMode', 'updateParty']),
    targetBookId: z.string().uuid().optional(),
    categoryId: z.string().uuid().nullable().optional(),
    paymentModeId: z.string().uuid().nullable().optional(),
    partyId: z.string().uuid().nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid bulk request' });
  }

  const { businessId } = req.params;
  const { entryIds, action, targetBookId, categoryId, paymentModeId, partyId } = parsed.data;

  try {
    if (action === 'delete') {
      const del = await pool.query(
        'DELETE FROM entries WHERE business_id = $1 AND id = ANY($2::uuid[])',
        [businessId, entryIds]
      );
      await recordAuditLog({
        businessId,
        userId: req.user!.id,
        action: 'entry.bulk_deleted',
        entityType: 'entry',
        details: { count: del.rowCount },
      });
      return res.json({ affected: del.rowCount });
    }

    if (action === 'approve') {
      const upd = await pool.query(
        `UPDATE entries SET approval_status = 'approved', approved_by = $1, approved_at = NOW(), updated_at = NOW()
         WHERE business_id = $2 AND id = ANY($3::uuid[])`,
        [req.user!.id, businessId, entryIds]
      );
      return res.json({ affected: upd.rowCount });
    }

    if (action === 'updateCategory') {
      const upd = await pool.query(
        `UPDATE entries SET category_id = $1, updated_by = $2, updated_at = NOW()
         WHERE business_id = $3 AND id = ANY($4::uuid[])`,
        [categoryId ?? null, req.user!.id, businessId, entryIds]
      );
      await recordAuditLog({
        businessId,
        userId: req.user!.id,
        action: 'entry.bulk_category_updated',
        entityType: 'entry',
        details: { count: upd.rowCount, categoryId: categoryId ?? null },
      });
      return res.json({ affected: upd.rowCount });
    }

    if (action === 'updatePaymentMode') {
      const upd = await pool.query(
        `UPDATE entries SET payment_mode_id = $1, updated_by = $2, updated_at = NOW()
         WHERE business_id = $3 AND id = ANY($4::uuid[])`,
        [paymentModeId ?? null, req.user!.id, businessId, entryIds]
      );
      await recordAuditLog({
        businessId,
        userId: req.user!.id,
        action: 'entry.bulk_mode_updated',
        entityType: 'entry',
        details: { count: upd.rowCount, paymentModeId: paymentModeId ?? null },
      });
      return res.json({ affected: upd.rowCount });
    }

    if (action === 'updateParty') {
      const upd = await pool.query(
        `UPDATE entries SET party_id = $1, updated_by = $2, updated_at = NOW()
         WHERE business_id = $3 AND id = ANY($4::uuid[])`,
        [partyId ?? null, req.user!.id, businessId, entryIds]
      );
      await recordAuditLog({
        businessId,
        userId: req.user!.id,
        action: 'entry.bulk_party_updated',
        entityType: 'entry',
        details: { count: upd.rowCount, partyId: partyId ?? null },
      });
      return res.json({ affected: upd.rowCount });
    }

    if (action === 'move' || action === 'copy') {
      if (!targetBookId) {
        return res.status(400).json({ error: 'targetBookId is required for move/copy' });
      }
      const bookCheck = await pool.query<{ id: string; name: string }>(
        'SELECT id, name FROM books WHERE id = $1 AND business_id = $2',
        [targetBookId, businessId]
      );
      if (bookCheck.rowCount === 0) {
        return res.status(404).json({ error: 'Target cashbook not found' });
      }

      if (action === 'move') {
        const upd = await pool.query(
          `UPDATE entries SET book_id = $1, updated_by = $2, updated_at = NOW()
           WHERE business_id = $3 AND id = ANY($4::uuid[])`,
          [targetBookId, req.user!.id, businessId, entryIds]
        );
        for (const eid of entryIds) {
          await recordEntryRevision({
            entryId: eid,
            businessId,
            editedBy: req.user!.id,
            action: 'moved',
            changes: { book: { before: 'Previous book', after: bookCheck.rows[0].name } },
            snapshot: { targetBookId },
          });
        }
        await recordAuditLog({
          businessId,
          bookId: targetBookId,
          userId: req.user!.id,
          action: 'entry.bulk_moved',
          entityType: 'entry',
          details: { count: upd.rowCount, targetBook: bookCheck.rows[0].name },
        });
        return res.json({ affected: upd.rowCount });
      }

      const copied = await pool.query(
        `INSERT INTO entries (
           book_id, business_id, type, amount, entry_date, entry_time, remark,
           category_id, payment_mode_id, party_id, attachment_url, attachment_name,
           attachments, custom_values, approval_status, approved_by, approved_at, created_by
         )
         SELECT
           $1, business_id, type, amount, entry_date, entry_time, remark,
           category_id, payment_mode_id, party_id, attachment_url, attachment_name,
           attachments, custom_values, 'approved', $2, NOW(), $2
         FROM entries WHERE business_id = $3 AND id = ANY($4::uuid[])`,
        [targetBookId, req.user!.id, businessId, entryIds]
      );
      return res.json({ affected: copied.rowCount });
    }

    return res.status(400).json({ error: 'Unsupported bulk action' });
  } catch (err) {
    console.error('Bulk action error:', err);
    return res.status(500).json({ error: 'Bulk action failed' });
  }
});

// ---------- CSV / EXCEL BULK IMPORT ----------

router.get('/books/:bookId/import/template', requireBusinessRole(['owner', 'partner', 'staff']), async (req: AuthedRequest, res) => {
  try {
    const bookRes = await pool.query<{ name: string; custom_fields: Array<{ name: string }> }>(
      'SELECT name, custom_fields FROM books WHERE id = $1 AND business_id = $2',
      [req.params.bookId, req.params.businessId]
    );
    if (bookRes.rowCount === 0) return res.status(404).json({ error: 'Cashbook not found' });

    const customNames = Array.isArray(bookRes.rows[0].custom_fields)
      ? bookRes.rows[0].custom_fields.map((f) => f.name)
      : [];
    const headers = ['Date', 'Time', 'Type', 'Amount', 'Cash In', 'Cash Out', 'Remark', 'Category', 'Payment Mode', 'Party', ...customNames];
    const today = new Date().toISOString().slice(0, 10);
    const sample1 = [today, '10:30', 'in', '12500', '', '', 'Counter retail sales', 'Sales', 'UPI', 'Sunrise Enterprises', ...customNames.map(() => '')];
    const sample2 = [today, '14:15', 'out', '3200', '', '', 'Office electricity bill', 'Utilities & Bills', 'Bank Transfer', '', ...customNames.map(() => '')];

    const csv = [headers, sample1, sample2].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="cashbook-import-template.csv"`);
    return res.send(csv);
  } catch (err) {
    console.error('Import template error:', err);
    return res.status(500).json({ error: 'Failed to generate template' });
  }
});

router.post(
  '/books/:bookId/import/preview',
  requireBusinessRole(['owner', 'partner', 'staff']),
  importUpload.single('file'),
  async (req: AuthedRequest, res) => {
    if (!req.file) return res.status(400).json({ error: 'Please upload a .csv or .xlsx file' });
    try {
      const { headers, rows } = await parseUploadedSheet(req.file);
      if (headers.length === 0) {
        return res.status(400).json({ error: 'Uploaded file appears to be empty' });
      }
      return res.json({
        headers,
        totalRows: rows.length,
        previewRows: rows.slice(0, 10),
        suggestedMapping: suggestImportMapping(headers),
      });
    } catch (err) {
      console.error('Import preview error:', err);
      return res.status(400).json({ error: 'Could not read spreadsheet. Ensure it is a valid .csv or .xlsx file.' });
    }
  }
);

router.post(
  '/books/:bookId/import/commit',
  requireBusinessRole(['owner', 'partner', 'staff']),
  importUpload.single('file'),
  async (req: AuthedRequest, res) => {
    if (!req.file) return res.status(400).json({ error: 'Please upload a .csv or .xlsx file' });

    const { businessId, bookId } = req.params;
    let mapping: Record<string, string> = {};
    try {
      mapping = JSON.parse(req.body.mapping || '{}');
    } catch {
      return res.status(400).json({ error: 'Invalid column mapping payload' });
    }
    const autoCreateMeta = req.body.autoCreateMeta !== 'false';

    const perms = await resolveBookPermissions({
      businessId,
      bookId,
      userId: req.user!.id,
      email: req.user!.email,
      businessRole: req.businessRole!,
    });
    if (!perms.hasAccess || !perms.canAddEntries) {
      return res.status(403).json({ error: 'You do not have permission to import entries into this book' });
    }

    const client = await pool.connect();
    try {
      const { rows } = await parseUploadedSheet(req.file);
      const bookRes = await client.query<{ require_approval: boolean; custom_fields: Array<{ id: string; name: string }> }>(
        'SELECT require_approval, custom_fields FROM books WHERE id = $1 AND business_id = $2',
        [bookId, businessId]
      );
      if (bookRes.rowCount === 0) return res.status(404).json({ error: 'Cashbook not found' });

      const needsApproval = bookRes.rows[0].require_approval && !perms.canBulkOrApprove;
      const customFields = Array.isArray(bookRes.rows[0].custom_fields) ? bookRes.rows[0].custom_fields : [];

      const [catsRes, modesRes, partiesRes] = await Promise.all([
        pool.query<{ id: string; name: string }>('SELECT id, name FROM categories WHERE business_id = $1', [businessId]),
        pool.query<{ id: string; name: string }>('SELECT id, name FROM payment_modes WHERE business_id = $1', [businessId]),
        pool.query<{ id: string; name: string }>('SELECT id, name FROM parties WHERE business_id = $1', [businessId]),
      ]);

      const catMap = new Map(catsRes.rows.map((r) => [r.name.toLowerCase(), r.id]));
      const modeMap = new Map(modesRes.rows.map((r) => [r.name.toLowerCase(), r.id]));
      const partyMap = new Map(partiesRes.rows.map((r) => [r.name.toLowerCase(), r.id]));

      await client.query('BEGIN');

      let imported = 0;
      let skipped = 0;
      const errors: string[] = [];

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const rowNum = i + 2;

        // Determine type & amount from either (Cash In / Cash Out) columns OR (Type + Amount) columns
        const cashInVal = mapping.cashIn ? parseFlexibleAmount(row[mapping.cashIn]) : 0;
        const cashOutVal = mapping.cashOut ? parseFlexibleAmount(row[mapping.cashOut]) : 0;

        let entryType: 'in' | 'out' | null = null;
        let amount = 0;

        if (cashInVal > 0 && cashOutVal === 0) {
          entryType = 'in';
          amount = cashInVal;
        } else if (cashOutVal > 0 && cashInVal === 0) {
          entryType = 'out';
          amount = cashOutVal;
        } else if (mapping.amount) {
          const rawAmt = row[mapping.amount] || '';
          const parsedAmt = parseFlexibleAmount(rawAmt);
          const rawType = (mapping.type ? row[mapping.type] : '').toLowerCase();
          if (parsedAmt > 0) {
            amount = parsedAmt;
            if (rawType.includes('out') || rawType.includes('debit') || rawType.includes('dr') || rawType.includes('exp') || rawAmt.trim().startsWith('-')) {
              entryType = 'out';
            } else {
              entryType = 'in';
            }
          }
        }

        if (!entryType || amount <= 0) {
          skipped++;
          if (errors.length < 10) errors.push(`Row ${rowNum}: missing valid positive amount`);
          continue;
        }

        const entryDate = mapping.date && row[mapping.date] ? parseFlexibleDate(row[mapping.date]) : new Date().toISOString().slice(0, 10);
        const rawTime = mapping.time ? (row[mapping.time] || '').trim() : '';
        const entryTime = /^\d{1,2}:\d{2}/.test(rawTime) ? rawTime.slice(0, 5).padStart(5, '0') : '12:00';
        const remark = mapping.remark ? (row[mapping.remark] || '').trim() : '';

        let categoryId: string | null = null;
        const catName = mapping.category ? (row[mapping.category] || '').trim() : '';
        if (catName) {
          const existingId = catMap.get(catName.toLowerCase());
          if (existingId) categoryId = existingId;
          else if (autoCreateMeta) {
            const ins = await client.query<{ id: string }>(
              `INSERT INTO categories (business_id, name, type, color) VALUES ($1, $2, 'both', '#6366f1')
               ON CONFLICT (business_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
              [businessId, catName.slice(0, 80)]
            );
            categoryId = ins.rows[0].id;
            catMap.set(catName.toLowerCase(), categoryId);
          }
        }

        let paymentModeId: string | null = null;
        const modeName = mapping.paymentMode ? (row[mapping.paymentMode] || '').trim() : '';
        if (modeName) {
          const existingId = modeMap.get(modeName.toLowerCase());
          if (existingId) paymentModeId = existingId;
          else if (autoCreateMeta) {
            const ins = await client.query<{ id: string }>(
              `INSERT INTO payment_modes (business_id, name) VALUES ($1, $2)
               ON CONFLICT (business_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
              [businessId, modeName.slice(0, 80)]
            );
            paymentModeId = ins.rows[0].id;
            modeMap.set(modeName.toLowerCase(), paymentModeId);
          }
        }

        let partyId: string | null = null;
        const partyName = mapping.party ? (row[mapping.party] || '').trim() : '';
        if (partyName) {
          const existingId = partyMap.get(partyName.toLowerCase());
          if (existingId) partyId = existingId;
          else if (autoCreateMeta) {
            const ins = await client.query<{ id: string }>(
              `INSERT INTO parties (business_id, name, type) VALUES ($1, $2, $3) RETURNING id`,
              [businessId, partyName.slice(0, 150), entryType === 'in' ? 'customer' : 'supplier']
            );
            partyId = ins.rows[0].id;
            partyMap.set(partyName.toLowerCase(), partyId);
          }
        }

        const customValues: Record<string, string> = {};
        for (const cf of customFields) {
          const col = mapping[`custom:${cf.id}`];
          if (col && row[col]) customValues[cf.id] = row[col].trim();
        }

        await client.query(
          `INSERT INTO entries (
             book_id, business_id, type, amount, entry_date, entry_time, remark,
             category_id, payment_mode_id, party_id, custom_values,
             approval_status, approved_by, approved_at, created_by
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15)`,
          [
            bookId,
            businessId,
            entryType,
            amount,
            entryDate,
            entryTime,
            remark,
            categoryId,
            paymentModeId,
            partyId,
            JSON.stringify(customValues),
            needsApproval ? 'pending' : 'approved',
            needsApproval ? null : req.user!.id,
            needsApproval ? null : new Date(),
            req.user!.id,
          ]
        );
        imported++;
      }

      await client.query('UPDATE books SET updated_at = NOW() WHERE id = $1', [bookId]);
      await client.query('COMMIT');

      await recordAuditLog({
        businessId,
        bookId,
        userId: req.user!.id,
        action: 'entry.bulk_imported',
        entityType: 'entry',
        details: { filename: req.file.originalname, imported, skipped },
      });

      return res.json({ imported, skipped, errors });
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('Import commit error:', err);
      return res.status(500).json({ error: 'Failed to import entries' });
    } finally {
      client.release();
    }
  }
);

export default router;
