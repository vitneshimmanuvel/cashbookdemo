import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';

export type BusinessRole = 'owner' | 'partner' | 'staff' | 'viewer';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
  businessRole?: BusinessRole;
}

const JWT_SECRET = process.env.JWT_SECRET || 'cashbook_local_dev_secret_change_in_prod';

export function signToken(user: AuthUser): string {
  return jwt.sign(user, JWT_SECRET, { expiresIn: '14d' });
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : queryToken;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
    req.user = { id: decoded.id, email: decoded.email, name: decoded.name };
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired session token' });
  }
}

export function requireBusinessRole(allowedRoles: BusinessRole[]) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const businessId = req.params.businessId || req.body?.businessId;
    if (!businessId || !req.user) {
      return res.status(400).json({ error: 'Missing business context' });
    }

    try {
      const result = await pool.query<{ role: BusinessRole }>(
        `SELECT role FROM business_members
         WHERE business_id = $1 AND (user_id = $2 OR LOWER(invited_email) = LOWER($3))
         LIMIT 1`,
        [businessId, req.user.id, req.user.email]
      );

      if (result.rowCount === 0) {
        return res.status(403).json({ error: 'You do not have access to this business' });
      }

      const role = result.rows[0].role;
      if (!allowedRoles.includes(role)) {
        return res.status(403).json({
          error: `This action requires one of these roles: ${allowedRoles.join(', ')}`,
        });
      }

      req.businessRole = role;
      return next();
    } catch (err) {
      console.error('Role check error:', err);
      return res.status(500).json({ error: 'Failed to verify business permissions' });
    }
  };
}
