import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { pool } from './pool.js';
import { runSchemaSetup } from './setup.js';
import { seedBusinessDefaults } from '../utils/defaults.js';

function getSafeFilename(): string {
  try {
    if (import.meta.url) return fileURLToPath(import.meta.url);
  } catch {}
  return '';
}

function daysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function runSeed() {
  await runSchemaSetup();

  const demoEmail = 'demo@cashbook.app';
  const existing = await pool.query<{ id: string }>(
    'SELECT id FROM users WHERE email = $1',
    [demoEmail]
  );

  if (existing.rowCount && existing.rowCount > 0) {
    console.log('Demo user already seeded — skipping duplicate seed.');
    return existing.rows[0].id;
  }

  console.log('Seeding CashBook demo workspace on Neon PostgreSQL...');
  const passwordHash = await bcrypt.hash('demo1234', 10);
  const staffPasswordHash = await bcrypt.hash('staff1234', 10);

  const ownerRes = await pool.query<{ id: string }>(
    `INSERT INTO users (name, email, phone, password_hash, currency)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    ['Aarav Sharma', demoEmail, '+91 98765 43210', passwordHash, 'INR']
  );
  const ownerId = ownerRes.rows[0].id;

  const staffRes = await pool.query<{ id: string }>(
    `INSERT INTO users (name, email, phone, password_hash, currency)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
    ['Priya Patel', 'priya@cashbook.app', '+91 98111 22334', staffPasswordHash, 'INR']
  );
  const staffId = staffRes.rows[0].id;

  // Business 1: Apex Retail & Electronics
  const bizRes = await pool.query<{ id: string }>(
    `INSERT INTO businesses (name, category, currency, owner_id)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    ['Apex Retail & Electronics', 'Retail & Distribution', 'INR', ownerId]
  );
  const bizId = bizRes.rows[0].id;

  await pool.query(
    `INSERT INTO business_members (business_id, user_id, invited_email, invited_name, role, status)
     VALUES
       ($1, $2, $3, 'Aarav Sharma', 'owner', 'active'),
       ($1, $4, 'priya@cashbook.app', 'Priya Patel', 'staff', 'active'),
       ($1, NULL, 'rohan.partner@apexretail.in', 'Rohan Verma', 'partner', 'invited')`,
    [bizId, ownerId, demoEmail, staffId]
  );

  await seedBusinessDefaults(bizId);

  // Business 2: Personal Finances
  const personalRes = await pool.query<{ id: string }>(
    `INSERT INTO businesses (name, category, currency, owner_id)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    ['Personal Finances', 'Personal', 'INR', ownerId]
  );
  const personalBizId = personalRes.rows[0].id;
  await pool.query(
    `INSERT INTO business_members (business_id, user_id, invited_email, invited_name, role, status)
     VALUES ($1, $2, $3, 'Aarav Sharma', 'owner', 'active')`,
    [personalBizId, ownerId, demoEmail]
  );
  await seedBusinessDefaults(personalBizId);

  const personalBookRes = await pool.query<{ id: string }>(
    `INSERT INTO books (business_id, name, description, created_by)
     VALUES ($1, 'Monthly Household Ledger', 'Personal income, bills, and daily spending', $2)
     RETURNING id`,
    [personalBizId, ownerId]
  );
  const pCats = await pool.query<{ id: string; name: string }>(
    'SELECT id, name FROM categories WHERE business_id = $1',
    [personalBizId]
  );
  const pModes = await pool.query<{ id: string; name: string }>(
    'SELECT id, name FROM payment_modes WHERE business_id = $1',
    [personalBizId]
  );
  const pCatMap = new Map(pCats.rows.map((r) => [r.name, r.id]));
  const pModeMap = new Map(pModes.rows.map((r) => [r.name, r.id]));

  await pool.query(
    `INSERT INTO entries (book_id, business_id, type, amount, entry_date, entry_time, remark, category_id, payment_mode_id, created_by)
     VALUES
       ($1, $2, 'in', 85000, $3, '09:30', 'Monthly owner draw', $4, $5, $6),
       ($1, $2, 'out', 18000, $7, '11:00', 'Apartment rent', $8, $5, $6),
       ($1, $2, 'out', 4250, $9, '18:20', 'Groceries & household supplies', $10, $11, $6)`,
    [
      personalBookRes.rows[0].id,
      personalBizId,
      daysAgo(10),
      pCatMap.get('Salary & Wages') ?? null,
      pModeMap.get('Bank Transfer') ?? null,
      ownerId,
      daysAgo(8),
      pCatMap.get('Rent & Lease') ?? null,
      daysAgo(2),
      pCatMap.get('Food & Refreshments') ?? null,
      pModeMap.get('UPI') ?? null,
    ]
  );

  // Lookup categories & payment modes for Main Business
  const catRows = await pool.query<{ id: string; name: string }>(
    'SELECT id, name FROM categories WHERE business_id = $1',
    [bizId]
  );
  const modeRows = await pool.query<{ id: string; name: string }>(
    'SELECT id, name FROM payment_modes WHERE business_id = $1',
    [bizId]
  );
  const cat = new Map(catRows.rows.map((r) => [r.name, r.id]));
  const mode = new Map(modeRows.rows.map((r) => [r.name, r.id]));

  // Create Cashbooks
  const book1Res = await pool.query<{ id: string }>(
    `INSERT INTO books (business_id, name, description, require_approval, created_by)
     VALUES ($1, 'Main Store Register', 'Daily counter sales, supplier payouts, and cash drawer', FALSE, $2)
     RETURNING id`,
    [bizId, ownerId]
  );
  const book2Res = await pool.query<{ id: string }>(
    `INSERT INTO books (business_id, name, description, require_approval, created_by)
     VALUES ($1, 'Petty Cash & Staff Expenses', 'Day-to-day store expenses with owner approval workflow', TRUE, $2)
     RETURNING id`,
    [bizId, ownerId]
  );
  const book3Res = await pool.query<{ id: string }>(
    `INSERT INTO books (business_id, name, description, require_approval, created_by)
     VALUES ($1, 'Online & UPI Collections', 'Digital storefront orders, Razorpay & UPI settlements', FALSE, $2)
     RETURNING id`,
    [bizId, ownerId]
  );

  const mainBookId = book1Res.rows[0].id;
  const pettyBookId = book2Res.rows[0].id;
  const onlineBookId = book3Res.rows[0].id;

  // Create Parties (Customers, Suppliers, Staff)
  const partiesInput = [
    ['Metro Tech Wholesale', '+91 98200 11223', 'orders@metrotech.in', 'supplier', -15000, 'Primary electronics hardware distributor'],
    ['Sunrise Enterprises', '+91 98450 66778', 'billing@sunriseent.in', 'customer', 12500, 'Bulk corporate buyer (Net-15 terms)'],
    ['Kiran Traders', '+91 98901 44556', 'kiran@traders.in', 'customer', 0, 'Regular retail partner'],
    ['Shree Logistics & Couriers', '+91 97654 33210', 'dispatch@shreelogistics.in', 'supplier', 0, 'Last-mile delivery partner'],
    ['Priya Patel (Store Manager)', '+91 98111 22334', 'priya@cashbook.app', 'staff', 0, 'Monthly salary & petty cash custodian'],
    ['Vikram Singh (Technician)', '+91 98711 99887', 'vikram@apexretail.in', 'staff', 0, 'Installation & field support'],
  ] as const;

  const partyMap = new Map<string, string>();
  for (const [name, phone, email, type, openingBalance, notes] of partiesInput) {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO parties (business_id, name, phone, email, type, opening_balance, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [bizId, name, phone, email, type, openingBalance, notes]
    );
    partyMap.set(name, res.rows[0].id);
  }

  // Seed rich, realistic entries across all 3 books
  const entriesData: Array<{
    bookId: string;
    type: 'in' | 'out';
    amount: number;
    date: string;
    time: string;
    remark: string;
    category: string;
    paymentMode: string;
    party?: string;
    approvalStatus?: 'approved' | 'pending';
    createdBy?: string;
  }> = [
    // Main Store Register
    { bookId: mainBookId, type: 'in', amount: 120000, date: daysAgo(25), time: '09:00', remark: 'Opening cash float & counter capital', category: 'Sales', paymentMode: 'Cash' },
    { bookId: mainBookId, type: 'out', amount: 42000, date: daysAgo(23), time: '11:30', remark: 'LED monitors & accessories stock purchase', category: 'Inventory & Stock', paymentMode: 'Bank Transfer', party: 'Metro Tech Wholesale' },
    { bookId: mainBookId, type: 'in', amount: 28500, date: daysAgo(21), time: '16:45', remark: 'Invoice #1042 — 5 desktop bundles', category: 'Sales', paymentMode: 'UPI', party: 'Sunrise Enterprises' },
    { bookId: mainBookId, type: 'out', amount: 22000, date: daysAgo(19), time: '10:15', remark: 'Monthly shop rent — Ground Floor', category: 'Rent & Lease', paymentMode: 'Bank Transfer' },
    { bookId: mainBookId, type: 'in', amount: 19400, date: daysAgo(16), time: '19:10', remark: 'Walk-in retail counter sales', category: 'Sales', paymentMode: 'Cash' },
    { bookId: mainBookId, type: 'out', amount: 18500, date: daysAgo(14), time: '12:00', remark: 'Staff salary payout — Priya Patel', category: 'Salary & Wages', paymentMode: 'Bank Transfer', party: 'Priya Patel (Store Manager)' },
    { bookId: mainBookId, type: 'out', amount: 14000, date: daysAgo(14), time: '12:15', remark: 'Staff salary payout — Vikram Singh', category: 'Salary & Wages', paymentMode: 'UPI', party: 'Vikram Singh (Technician)' },
    { bookId: mainBookId, type: 'in', amount: 34800, date: daysAgo(11), time: '15:20', remark: 'Wholesale router & CCTV order', category: 'Client Payment', paymentMode: 'Bank Transfer', party: 'Kiran Traders' },
    { bookId: mainBookId, type: 'out', amount: 6450, date: daysAgo(9), time: '14:10', remark: 'Electricity & fiber broadband bill', category: 'Utilities & Bills', paymentMode: 'UPI' },
    { bookId: mainBookId, type: 'in', amount: 24900, date: daysAgo(6), time: '18:30', remark: 'Weekend counter sales settlement', category: 'Sales', paymentMode: 'Cash' },
    { bookId: mainBookId, type: 'out', amount: 29500, date: daysAgo(4), time: '11:45', remark: 'Restock SSDs, keyboards & cables', category: 'Inventory & Stock', paymentMode: 'Cheque', party: 'Metro Tech Wholesale' },
    { bookId: mainBookId, type: 'in', amount: 41200, date: daysAgo(2), time: '17:05', remark: 'Invoice #1089 — Office IT setup', category: 'Client Payment', paymentMode: 'Bank Transfer', party: 'Sunrise Enterprises' },
    { bookId: mainBookId, type: 'out', amount: 3800, date: daysAgo(1), time: '13:40', remark: 'Express freight & courier batch', category: 'Transport & Fuel', paymentMode: 'UPI', party: 'Shree Logistics & Couriers' },
    { bookId: mainBookId, type: 'in', amount: 16850, date: daysAgo(0), time: '11:25', remark: 'Morning walk-in POS sales', category: 'Sales', paymentMode: 'Cash' },
    { bookId: mainBookId, type: 'in', amount: 12400, date: daysAgo(0), time: '13:50', remark: 'Customer UPI counter payment', category: 'Sales', paymentMode: 'UPI', party: 'Kiran Traders' },

    // Petty Cash & Staff Expenses (includes 2 pending approval entries!)
    { bookId: pettyBookId, type: 'in', amount: 15000, date: daysAgo(15), time: '09:30', remark: 'Monthly petty cash float top-up', category: 'Miscellaneous', paymentMode: 'Cash', party: 'Priya Patel (Store Manager)' },
    { bookId: pettyBookId, type: 'out', amount: 1450, date: daysAgo(10), time: '14:20', remark: 'Team lunch & client tea/coffee', category: 'Food & Refreshments', paymentMode: 'Cash', createdBy: staffId },
    { bookId: pettyBookId, type: 'out', amount: 2100, date: daysAgo(5), time: '16:15', remark: 'Delivery van fuel & parking', category: 'Transport & Fuel', paymentMode: 'UPI', createdBy: staffId },
    { bookId: pettyBookId, type: 'out', amount: 1850, date: daysAgo(1), time: '17:30', remark: 'AC filter cleaning & store maintenance', category: 'Maintenance', paymentMode: 'Cash', approvalStatus: 'pending', createdBy: staffId },
    { bookId: pettyBookId, type: 'out', amount: 3200, date: daysAgo(0), time: '12:10', remark: 'Instagram local promo boost & flyers', category: 'Marketing & Ads', paymentMode: 'Debit Card', approvalStatus: 'pending', createdBy: staffId },

    // Online & UPI Collections
    { bookId: onlineBookId, type: 'in', amount: 38500, date: daysAgo(12), time: '10:00', remark: 'Razorpay weekly payout #RP-882', category: 'Sales', paymentMode: 'Bank Transfer' },
    { bookId: onlineBookId, type: 'out', amount: 4500, date: daysAgo(8), time: '15:30', remark: 'Google Ads campaign renewal', category: 'Marketing & Ads', paymentMode: 'Credit Card' },
    { bookId: onlineBookId, type: 'in', amount: 52300, date: daysAgo(3), time: '10:15', remark: 'Razorpay weekly payout #RP-901', category: 'Sales', paymentMode: 'Bank Transfer' },
    { bookId: onlineBookId, type: 'out', amount: 2950, date: daysAgo(1), time: '16:00', remark: 'E-commerce packaging boxes & bubble wrap', category: 'Inventory & Stock', paymentMode: 'UPI', party: 'Shree Logistics & Couriers' },
  ];

  for (const e of entriesData) {
    await pool.query(
      `INSERT INTO entries (
         book_id, business_id, type, amount, entry_date, entry_time, remark,
         category_id, payment_mode_id, party_id, approval_status, approved_by, approved_at, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        e.bookId,
        bizId,
        e.type,
        e.amount,
        e.date,
        e.time,
        e.remark,
        cat.get(e.category) ?? null,
        mode.get(e.paymentMode) ?? null,
        e.party ? partyMap.get(e.party) ?? null : null,
        e.approvalStatus ?? 'approved',
        (e.approvalStatus ?? 'approved') === 'approved' ? ownerId : null,
        (e.approvalStatus ?? 'approved') === 'approved' ? new Date() : null,
        e.createdBy ?? ownerId,
      ]
    );
  }

  // Seed Payment Reminders (Receivables & Payables)
  await pool.query(
    `INSERT INTO party_reminders (business_id, party_id, direction, amount, due_date, note, status, created_by)
     VALUES
       ($1, $2, 'receivable', 18500, $3, 'Balance due on Invoice #1089 (Net-15)', 'pending', $4),
       ($1, $5, 'payable', 25000, $6, 'Pending batch payment for Q4 inventory', 'pending', $4),
       ($1, $7, 'receivable', 9200, $8, 'Follow-up on retail accessory credit note', 'pending', $4),
       ($1, $9, 'payable', 4200, $10, 'Monthly courier settlement due', 'pending', $4)`,
    [
      bizId,
      partyMap.get('Sunrise Enterprises'),
      daysAgo(2), // overdue!
      ownerId,
      partyMap.get('Metro Tech Wholesale'),
      daysFromNow(3),
      partyMap.get('Kiran Traders'),
      daysFromNow(7),
      partyMap.get('Shree Logistics & Couriers'),
      daysFromNow(1),
    ]
  );

  // Seed sample Audit Logs
  await pool.query(
    `INSERT INTO audit_logs (business_id, book_id, user_id, action, entity_type, details)
     VALUES
       ($1, $2, $3, 'book.created', 'book', '{"name":"Main Store Register"}'::jsonb),
       ($1, $4, $5, 'entry.submitted_for_approval', 'entry', '{"amount":3200,"remark":"Instagram local promo boost & flyers"}'::jsonb),
       ($1, $2, $3, 'entry.created', 'entry', '{"type":"in","amount":16850,"remark":"Morning walk-in POS sales"}'::jsonb)`,
    [bizId, mainBookId, ownerId, pettyBookId, staffId]
  );

  console.log('Seed completed successfully! Demo login: demo@cashbook.app / demo1234');
  return ownerId;
}

const currentSeedFile = getSafeFilename();
if (!process.env.VERCEL && currentSeedFile && process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentSeedFile)) {
  runSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
