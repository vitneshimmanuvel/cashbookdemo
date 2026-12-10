CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  phone VARCHAR(30),
  password_hash TEXT NOT NULL,
  app_pin_hash TEXT,
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Businesses (Multi-business workspaces)
CREATE TABLE IF NOT EXISTS businesses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(150) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'General Business',
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  gstin VARCHAR(40) DEFAULT '',
  phone VARCHAR(30) DEFAULT '',
  address TEXT DEFAULT '',
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Business Members & Team Roles (RBAC)
CREATE TABLE IF NOT EXISTS business_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  invited_email VARCHAR(255) NOT NULL,
  invited_name VARCHAR(120) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('owner', 'partner', 'staff', 'viewer')),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'invited')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, invited_email)
);

-- 4. Cashbooks (Multiple Ledgers per Business + Field Settings & Custom Fields)
CREATE TABLE IF NOT EXISTS books (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  description TEXT DEFAULT '',
  require_approval BOOLEAN NOT NULL DEFAULT FALSE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  backdated_edit_hours INTEGER DEFAULT NULL,
  field_settings JSONB NOT NULL DEFAULT '{"party":{"enabled":true,"required":false,"label":"Party"},"category":{"enabled":true,"required":false,"label":"Category"},"paymentMode":{"enabled":true,"required":false,"label":"Payment Mode"},"remark":{"enabled":true,"required":false},"attachments":{"enabled":true}}'::jsonb,
  custom_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4b. Granular Per-Book Member Permissions
CREATE TABLE IF NOT EXISTS book_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES business_members(id) ON DELETE CASCADE,
  book_role VARCHAR(20) NOT NULL DEFAULT 'operator' CHECK (book_role IN ('admin', 'operator', 'viewer', 'none')),
  can_view_balance BOOLEAN NOT NULL DEFAULT TRUE,
  can_view_others_entries BOOLEAN NOT NULL DEFAULT TRUE,
  can_edit_entries BOOLEAN NOT NULL DEFAULT TRUE,
  can_delete_entries BOOLEAN NOT NULL DEFAULT FALSE,
  can_export BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (book_id, member_id)
);

-- 5. Categories
CREATE TABLE IF NOT EXISTS categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  type VARCHAR(10) NOT NULL DEFAULT 'both' CHECK (type IN ('in', 'out', 'both')),
  color VARCHAR(20) NOT NULL DEFAULT '#4f46e5',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, name)
);

-- 6. Payment Modes
CREATE TABLE IF NOT EXISTS payment_modes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name VARCHAR(80) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, name)
);

-- 7. Parties (Customers, Suppliers, Staff)
CREATE TABLE IF NOT EXISTS parties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(30) DEFAULT '',
  email VARCHAR(255) DEFAULT '',
  type VARCHAR(20) NOT NULL DEFAULT 'customer' CHECK (type IN ('customer', 'supplier', 'staff', 'other')),
  opening_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Cashbook Entries (Cash-In & Cash-Out + Multi Attachments + Custom Values)
CREATE TABLE IF NOT EXISTS entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  type VARCHAR(10) NOT NULL CHECK (type IN ('in', 'out')),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  entry_time TIME NOT NULL DEFAULT CURRENT_TIME,
  remark TEXT NOT NULL DEFAULT '',
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  payment_mode_id UUID REFERENCES payment_modes(id) ON DELETE SET NULL,
  party_id UUID REFERENCES parties(id) ON DELETE SET NULL,
  attachment_url TEXT,
  attachment_name VARCHAR(255),
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  custom_values JSONB NOT NULL DEFAULT '{}'::jsonb,
  approval_status VARCHAR(20) NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('approved', 'pending', 'rejected')),
  approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8b. Entry Edit History / Revisions Timeline
CREATE TABLE IF NOT EXISTS entry_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id UUID NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  edited_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action VARCHAR(30) NOT NULL DEFAULT 'updated',
  changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Payment Reminders (Receivables / Payables / Udhar-Jamabandi)
CREATE TABLE IF NOT EXISTS party_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  party_id UUID NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
  direction VARCHAR(20) NOT NULL CHECK (direction IN ('receivable', 'payable')),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  due_date DATE NOT NULL,
  note TEXT DEFAULT '',
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'settled')),
  settled_at TIMESTAMPTZ,
  settled_entry_id UUID REFERENCES entries(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Audit Logs (Team Activity Feed)
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  book_id UUID REFERENCES books(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action VARCHAR(60) NOT NULL,
  entity_type VARCHAR(40) NOT NULL,
  entity_id UUID,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent Upgrade Migrations for Existing Databases
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS gstin VARCHAR(40) DEFAULT '';
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS phone VARCHAR(30) DEFAULT '';
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS address TEXT DEFAULT '';

ALTER TABLE books ADD COLUMN IF NOT EXISTS backdated_edit_hours INTEGER DEFAULT NULL;
ALTER TABLE books ADD COLUMN IF NOT EXISTS field_settings JSONB NOT NULL DEFAULT '{"party":{"enabled":true,"required":false,"label":"Party"},"category":{"enabled":true,"required":false,"label":"Category"},"paymentMode":{"enabled":true,"required":false,"label":"Payment Mode"},"remark":{"enabled":true,"required":false},"attachments":{"enabled":true}}'::jsonb;
ALTER TABLE books ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE entries ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE entries ADD COLUMN IF NOT EXISTS custom_values JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Backfill legacy single attachment_url into attachments array when empty
UPDATE entries
SET attachments = jsonb_build_array(
  jsonb_build_object('url', attachment_url, 'name', COALESCE(attachment_name, 'Receipt'))
)
WHERE attachment_url IS NOT NULL AND (attachments IS NULL OR jsonb_array_length(attachments) = 0);

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_business_members_user ON business_members(user_id);
CREATE INDEX IF NOT EXISTS idx_business_members_email ON business_members(invited_email);
CREATE INDEX IF NOT EXISTS idx_books_business ON books(business_id);
CREATE INDEX IF NOT EXISTS idx_book_permissions_book ON book_permissions(book_id);
CREATE INDEX IF NOT EXISTS idx_entries_book_chrono ON entries(book_id, entry_date ASC, entry_time ASC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_entries_business_date ON entries(business_id, entry_date DESC);
CREATE INDEX IF NOT EXISTS idx_entries_party ON entries(party_id);
CREATE INDEX IF NOT EXISTS idx_entries_category ON entries(category_id);
CREATE INDEX IF NOT EXISTS idx_entries_approval ON entries(business_id, approval_status);
CREATE INDEX IF NOT EXISTS idx_entry_revisions_entry ON entry_revisions(entry_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_parties_business ON parties(business_id);
CREATE INDEX IF NOT EXISTS idx_reminders_business_status ON party_reminders(business_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_audit_logs_business ON audit_logs(business_id, created_at DESC);
