import { pool } from '../db/pool.js';
import type { BusinessRole } from './auth.js';

export interface EffectiveBookPermissions {
  bookRole: 'admin' | 'operator' | 'viewer' | 'none';
  hasAccess: boolean;
  canAddEntries: boolean;
  canViewBalance: boolean;
  canViewOthersEntries: boolean;
  canEditEntries: boolean;
  canDeleteEntries: boolean;
  canExport: boolean;
  canBulkOrApprove: boolean;
  canManageBook: boolean;
}

export async function resolveBookPermissions(params: {
  businessId: string;
  bookId: string;
  userId: string;
  email: string;
  businessRole: BusinessRole;
}): Promise<EffectiveBookPermissions> {
  const { businessId, bookId, userId, email, businessRole } = params;

  if (businessRole === 'owner') {
    return {
      bookRole: 'admin',
      hasAccess: true,
      canAddEntries: true,
      canViewBalance: true,
      canViewOthersEntries: true,
      canEditEntries: true,
      canDeleteEntries: true,
      canExport: true,
      canBulkOrApprove: true,
      canManageBook: true,
    };
  }

  const permRes = await pool.query<{
    book_role: 'admin' | 'operator' | 'viewer' | 'none';
    can_view_balance: boolean;
    can_view_others_entries: boolean;
    can_edit_entries: boolean;
    can_delete_entries: boolean;
    can_export: boolean;
  }>(
    `SELECT bp.book_role, bp.can_view_balance, bp.can_view_others_entries,
            bp.can_edit_entries, bp.can_delete_entries, bp.can_export
     FROM book_permissions bp
     JOIN business_members bm ON bm.id = bp.member_id
     WHERE bp.book_id = $1
       AND bm.business_id = $2
       AND (bm.user_id = $3 OR LOWER(bm.invited_email) = LOWER($4))
     LIMIT 1`,
    [bookId, businessId, userId, email]
  );

  if (permRes.rowCount && permRes.rowCount > 0) {
    const p = permRes.rows[0];
    if (p.book_role === 'none') {
      return {
        bookRole: 'none',
        hasAccess: false,
        canAddEntries: false,
        canViewBalance: false,
        canViewOthersEntries: false,
        canEditEntries: false,
        canDeleteEntries: false,
        canExport: false,
        canBulkOrApprove: false,
        canManageBook: false,
      };
    }
    if (p.book_role === 'admin') {
      return {
        bookRole: 'admin',
        hasAccess: true,
        canAddEntries: true,
        canViewBalance: true,
        canViewOthersEntries: true,
        canEditEntries: true,
        canDeleteEntries: true,
        canExport: true,
        canBulkOrApprove: true,
        canManageBook: true,
      };
    }
    if (p.book_role === 'viewer') {
      return {
        bookRole: 'viewer',
        hasAccess: true,
        canAddEntries: false,
        canViewBalance: p.can_view_balance,
        canViewOthersEntries: p.can_view_others_entries,
        canEditEntries: false,
        canDeleteEntries: false,
        canExport: p.can_export,
        canBulkOrApprove: false,
        canManageBook: false,
      };
    }
    // operator
    return {
      bookRole: 'operator',
      hasAccess: true,
      canAddEntries: true,
      canViewBalance: p.can_view_balance,
      canViewOthersEntries: p.can_view_others_entries,
      canEditEntries: p.can_edit_entries,
      canDeleteEntries: p.can_delete_entries,
      canExport: p.can_export,
      canBulkOrApprove: false,
      canManageBook: false,
    };
  }

  // Fallback defaults based on business role
  if (businessRole === 'partner') {
    return {
      bookRole: 'admin',
      hasAccess: true,
      canAddEntries: true,
      canViewBalance: true,
      canViewOthersEntries: true,
      canEditEntries: true,
      canDeleteEntries: true,
      canExport: true,
      canBulkOrApprove: true,
      canManageBook: true,
    };
  }

  if (businessRole === 'staff') {
    return {
      bookRole: 'operator',
      hasAccess: true,
      canAddEntries: true,
      canViewBalance: true,
      canViewOthersEntries: true,
      canEditEntries: true,
      canDeleteEntries: false,
      canExport: true,
      canBulkOrApprove: false,
      canManageBook: false,
    };
  }

  // viewer
  return {
    bookRole: 'viewer',
    hasAccess: true,
    canAddEntries: false,
    canViewBalance: true,
    canViewOthersEntries: true,
    canEditEntries: false,
    canDeleteEntries: false,
    canExport: true,
    canBulkOrApprove: false,
    canManageBook: false,
  };
}
