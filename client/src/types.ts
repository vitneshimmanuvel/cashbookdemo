export type BusinessRole = 'owner' | 'partner' | 'staff' | 'viewer';
export type BookRole = 'admin' | 'operator' | 'viewer' | 'none';
export type ReportType = 'all' | 'day' | 'category' | 'party' | 'mode' | 'member';

export interface User {
  id: string;
  name: string;
  email: string;
  phone: string;
  currency: string;
  hasPin: boolean;
}

export interface Business {
  id: string;
  name: string;
  category: string;
  currency: string;
  gstin?: string;
  phone?: string;
  address?: string;
  owner_id: string;
  role: BusinessRole;
  book_count: number;
  member_count: number;
  total_in: number;
  total_out: number;
  pending_approvals: number;
  created_at: string;
}

export interface BookFieldToggle {
  enabled: boolean;
  required?: boolean;
  label?: string;
}

export interface BookFieldSettings {
  party?: BookFieldToggle;
  category?: BookFieldToggle;
  paymentMode?: BookFieldToggle;
  remark?: { enabled: boolean; required?: boolean };
  attachments?: { enabled: boolean };
}

export interface BookCustomField {
  id: string;
  name: string;
  type: 'text' | 'number' | 'select';
  required: boolean;
  options?: string[];
}

export interface EffectiveBookPermissions {
  bookRole: BookRole;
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

export interface BookMemberPermissionRow {
  member_id: string;
  name: string;
  email: string;
  business_role: BusinessRole;
  status: 'active' | 'invited';
  book_role: BookRole;
  can_view_balance: boolean;
  can_view_others_entries: boolean;
  can_edit_entries: boolean;
  can_delete_entries: boolean;
  can_export: boolean;
  has_custom_override: boolean;
}

export interface Book {
  id: string;
  business_id: string;
  name: string;
  description: string;
  require_approval: boolean;
  is_archived: boolean;
  backdated_edit_hours?: number | null;
  field_settings?: BookFieldSettings;
  custom_fields?: BookCustomField[];
  permissions?: EffectiveBookPermissions;
  total_in: number | null;
  total_out: number | null;
  net_balance: number | null;
  entry_count: number;
  pending_count: number;
  last_entry_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  business_id: string;
  name: string;
  type: 'in' | 'out' | 'both';
  color: string;
}

export interface PaymentMode {
  id: string;
  business_id: string;
  name: string;
}

export interface Party {
  id: string;
  business_id: string;
  name: string;
  phone: string;
  email: string;
  type: 'customer' | 'supplier' | 'staff' | 'other';
  opening_balance: number;
  notes: string;
  total_in: number;
  total_out: number;
  net_balance: number;
  entry_count: number;
  pending_reminders: number;
}

export interface AttachmentItem {
  url: string;
  name: string;
  size?: number;
}

export interface Entry {
  id: string;
  book_id: string;
  business_id: string;
  book_name?: string;
  type: 'in' | 'out';
  amount: number;
  entry_date: string;
  entry_time: string;
  remark: string;
  category_id: string | null;
  category_name: string | null;
  category_color: string | null;
  payment_mode_id: string | null;
  payment_mode_name: string | null;
  party_id: string | null;
  party_name: string | null;
  party_type: string | null;
  attachment_url: string | null;
  attachment_name: string | null;
  attachments?: AttachmentItem[];
  custom_values?: Record<string, string>;
  revision_count?: number;
  approval_status: 'approved' | 'pending' | 'rejected';
  created_by: string;
  created_by_name: string;
  running_balance: number | null;
  created_at: string;
  updated_at: string;
}

export interface EntryRevision {
  id: string;
  action: string;
  changes: Record<string, { before: unknown; after: unknown }>;
  snapshot: Record<string, unknown>;
  created_at: string;
  edited_by_name: string;
  edited_by_email: string;
}

export interface LedgerSummary {
  bookTotalIn: number | null;
  bookTotalOut: number | null;
  bookNetBalance: number | null;
  pendingCount: number;
  filteredIn: number | null;
  filteredOut: number | null;
  filteredNet: number | null;
  filteredCount: number;
}

export interface Reminder {
  id: string;
  business_id: string;
  party_id: string;
  party_name: string;
  party_phone: string;
  party_type: string;
  direction: 'receivable' | 'payable';
  amount: number;
  due_date: string;
  note: string;
  status: 'pending' | 'settled';
  is_overdue: boolean;
  settled_at: string | null;
}

export interface Member {
  id: string;
  business_id: string;
  user_id: string | null;
  email: string;
  name: string;
  phone?: string;
  role: BusinessRole;
  status: 'active' | 'invited';
  created_at: string;
}

export interface AuditLog {
  id: string;
  action: string;
  entity_type: string;
  details: Record<string, unknown>;
  created_at: string;
  user_name: string;
  user_email: string;
  book_name: string | null;
}

export interface AnalyticsResponse {
  totals: {
    total_in: number;
    total_out: number;
    net_balance: number;
    total_entries: number;
    in_count: number;
    out_count: number;
    avg_out: number;
    savings_rate: number;
  };
  trend: Array<{ date: string; count?: number; cash_in: number; cash_out: number }>;
  daySummary?: Array<{ date: string; count: number; cash_in: number; cash_out: number; net: number; closing_balance: number }>;
  categories: Array<{ name: string; color: string; count?: number; total_in: number; total_out: number }>;
  paymentModes: Array<{ name: string; total_in: number; total_out: number; count: number }>;
  partySummary?: Array<{ name: string; party_type: string; count: number; total_in: number; total_out: number }>;
  memberSummary?: Array<{ name: string; count: number; total_in: number; total_out: number }>;
  bookComparison: Array<{ id: string; name: string; total_in: number; total_out: number }>;
  remindersSummary: {
    overdue_receivables_count: number;
    overdue_receivables_sum: number;
    pending_payables_sum: number;
    pending_receivables_sum: number;
  };
  insights: Array<{ type: 'positive' | 'warning' | 'info'; title: string; message: string }>;
}
