import { pool } from '../db/pool.js';

export const DEFAULT_CATEGORIES = [
  { name: 'Sales', type: 'in', color: '#10b981' },
  { name: 'Client Payment', type: 'in', color: '#059669' },
  { name: 'Commission', type: 'in', color: '#06b6d4' },
  { name: 'Inventory & Stock', type: 'out', color: '#f59e0b' },
  { name: 'Salary & Wages', type: 'out', color: '#6366f1' },
  { name: 'Rent & Lease', type: 'out', color: '#ef4444' },
  { name: 'Utilities & Bills', type: 'out', color: '#ec4899' },
  { name: 'Transport & Fuel', type: 'out', color: '#8b5cf6' },
  { name: 'Food & Refreshments', type: 'out', color: '#f97316' },
  { name: 'Marketing & Ads', type: 'out', color: '#3b82f6' },
  { name: 'Maintenance', type: 'out', color: '#64748b' },
  { name: 'Miscellaneous', type: 'both', color: '#475569' },
] as const;

export const DEFAULT_PAYMENT_MODES = [
  'Cash',
  'UPI',
  'Bank Transfer',
  'Debit Card',
  'Credit Card',
  'Cheque',
  'Wallet',
] as const;

export async function seedBusinessDefaults(businessId: string) {
  for (const cat of DEFAULT_CATEGORIES) {
    await pool.query(
      `INSERT INTO categories (business_id, name, type, color)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (business_id, name) DO NOTHING`,
      [businessId, cat.name, cat.type, cat.color]
    );
  }

  for (const mode of DEFAULT_PAYMENT_MODES) {
    await pool.query(
      `INSERT INTO payment_modes (business_id, name)
       VALUES ($1, $2)
       ON CONFLICT (business_id, name) DO NOTHING`,
      [businessId, mode]
    );
  }
}

export async function recordAuditLog(params: {
  businessId: string;
  bookId?: string | null;
  userId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
}) {
  try {
    await pool.query(
      `INSERT INTO audit_logs (business_id, book_id, user_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        params.businessId,
        params.bookId ?? null,
        params.userId,
        params.action,
        params.entityType,
        params.entityId ?? null,
        JSON.stringify(params.details ?? {}),
      ]
    );
  } catch (err) {
    console.error('Audit log insert failed:', err);
  }
}
