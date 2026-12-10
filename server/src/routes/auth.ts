import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, signToken, type AuthedRequest } from '../middleware/auth.js';
import { seedBusinessDefaults } from '../utils/defaults.js';
import { runSeed } from '../db/seed.js';

const router = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(255),
  phone: z.string().trim().max(30).optional().default(''),
  password: z.string().min(6).max(100),
  currency: z.string().trim().min(3).max(10).optional().default('INR'),
  businessName: z.string().trim().min(2).max(150).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

router.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data' });
  }

  const { name, email, phone, password, currency, businessName } = parsed.data;
  const normalizedEmail = email.toLowerCase();

  try {
    const existing = await pool.query('SELECT id FROM users WHERE LOWER(email) = $1', [normalizedEmail]);
    if (existing.rowCount && existing.rowCount > 0) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const userRes = await pool.query<{
      id: string;
      name: string;
      email: string;
      phone: string;
      currency: string;
    }>(
      `INSERT INTO users (name, email, phone, password_hash, currency)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, email, phone, currency`,
      [name, normalizedEmail, phone, passwordHash, currency]
    );
    const user = userRes.rows[0];

    // Activate any pending team invitations matching this email
    await pool.query(
      `UPDATE business_members SET user_id = $1, status = 'active'
       WHERE LOWER(invited_email) = $2 AND user_id IS NULL`,
      [user.id, normalizedEmail]
    );

    // Create default starter business + book so new users have an immediate ledger
    const bizRes = await pool.query<{ id: string }>(
      `INSERT INTO businesses (name, category, currency, owner_id)
       VALUES ($1, 'General Business', $2, $3) RETURNING id`,
      [businessName || `${name}'s Business`, currency, user.id]
    );
    const bizId = bizRes.rows[0].id;

    await pool.query(
      `INSERT INTO business_members (business_id, user_id, invited_email, invited_name, role, status)
       VALUES ($1, $2, $3, $4, 'owner', 'active')`,
      [bizId, user.id, normalizedEmail, name]
    );
    await seedBusinessDefaults(bizId);

    await pool.query(
      `INSERT INTO books (business_id, name, description, created_by)
       VALUES ($1, 'Main Cashbook', 'Primary daily cash-in and cash-out ledger', $2)`,
      [bizId, user.id]
    );

    const token = signToken({ id: user.id, email: user.email, name: user.name });
    return res.status(201).json({
      token,
      user: { ...user, hasPin: false },
    });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Failed to create account' });
  }
});

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please enter a valid email and password' });
  }

  const email = parsed.data.email.toLowerCase();
  try {
    const result = await pool.query<{
      id: string;
      name: string;
      email: string;
      phone: string;
      currency: string;
      password_hash: string;
      app_pin_hash: string | null;
    }>(
      `SELECT id, name, email, phone, currency, password_hash, app_pin_hash
       FROM users WHERE LOWER(email) = $1 LIMIT 1`,
      [email]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const row = result.rows[0];
    const valid = await bcrypt.compare(parsed.data.password, row.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    // Link any pending invites
    await pool.query(
      `UPDATE business_members SET user_id = $1, status = 'active'
       WHERE LOWER(invited_email) = $2 AND user_id IS NULL`,
      [row.id, email]
    );

    const token = signToken({ id: row.id, email: row.email, name: row.name });
    return res.json({
      token,
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        phone: row.phone,
        currency: row.currency,
        hasPin: Boolean(row.app_pin_hash),
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Login failed' });
  }
});

router.post('/demo', async (_req, res) => {
  try {
    let result = await pool.query<{
      id: string;
      name: string;
      email: string;
      phone: string;
      currency: string;
      app_pin_hash: string | null;
    }>(
      `SELECT id, name, email, phone, currency, app_pin_hash
       FROM users WHERE email = 'demo@cashbook.app' LIMIT 1`
    ).catch(() => ({ rowCount: 0, rows: [] }));

    if (!result.rowCount) {
      await runSeed();
      result = await pool.query<{
        id: string;
        name: string;
        email: string;
        phone: string;
        currency: string;
        app_pin_hash: string | null;
      }>(
        `SELECT id, name, email, phone, currency, app_pin_hash
         FROM users WHERE email = 'demo@cashbook.app' LIMIT 1`
      );
    }

    if (result.rowCount === 0) {
      return res.status(500).json({ error: 'Failed to initialize demo account' });
    }

    const row = result.rows[0];
    const token = signToken({ id: row.id, email: row.email, name: row.name });
    return res.json({
      token,
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        phone: row.phone,
        currency: row.currency,
        hasPin: Boolean(row.app_pin_hash),
      },
    });
  } catch (err) {
    console.error('Demo login error:', err);
    return res.status(500).json({ error: 'Failed to sign into demo workspace' });
  }
});

router.get('/me', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const result = await pool.query<{
      id: string;
      name: string;
      email: string;
      phone: string;
      currency: string;
      app_pin_hash: string | null;
    }>(
      'SELECT id, name, email, phone, currency, app_pin_hash FROM users WHERE id = $1',
      [req.user!.id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const u = result.rows[0];
    return res.json({
      user: {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        currency: u.currency,
        hasPin: Boolean(u.app_pin_hash),
      },
    });
  } catch (err) {
    console.error('Get me error:', err);
    return res.status(500).json({ error: 'Failed to load profile' });
  }
});

router.put('/profile', requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(120),
    phone: z.string().trim().max(30).optional().default(''),
    currency: z.string().trim().min(3).max(10).optional().default('INR'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid profile details' });
  }

  try {
    const result = await pool.query(
      `UPDATE users SET name = $1, phone = $2, currency = $3, updated_at = NOW()
       WHERE id = $4 RETURNING id, name, email, phone, currency, (app_pin_hash IS NOT NULL) AS "hasPin"`,
      [parsed.data.name, parsed.data.phone, parsed.data.currency, req.user!.id]
    );
    return res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('Profile update error:', err);
    return res.status(500).json({ error: 'Failed to update profile' });
  }
});

router.post('/pin', requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({
    pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits').nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid PIN' });
  }

  try {
    const hash = parsed.data.pin ? await bcrypt.hash(parsed.data.pin, 10) : null;
    await pool.query('UPDATE users SET app_pin_hash = $1, updated_at = NOW() WHERE id = $2', [
      hash,
      req.user!.id,
    ]);
    return res.json({ hasPin: Boolean(hash) });
  } catch (err) {
    console.error('Set PIN error:', err);
    return res.status(500).json({ error: 'Failed to update App Lock PIN' });
  }
});

router.post('/pin/verify', requireAuth, async (req: AuthedRequest, res) => {
  const schema = z.object({ pin: z.string().regex(/^\d{4}$/) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ valid: false, error: 'PIN must be 4 digits' });
  }

  try {
    const result = await pool.query<{ app_pin_hash: string | null }>(
      'SELECT app_pin_hash FROM users WHERE id = $1',
      [req.user!.id]
    );
    const hash = result.rows[0]?.app_pin_hash;
    if (!hash) {
      return res.json({ valid: true });
    }
    const valid = await bcrypt.compare(parsed.data.pin, hash);
    if (!valid) {
      return res.status(401).json({ valid: false, error: 'Incorrect PIN' });
    }
    return res.json({ valid: true });
  } catch (err) {
    console.error('Verify PIN error:', err);
    return res.status(500).json({ valid: false, error: 'PIN verification failed' });
  }
});

export default router;
