import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import type { JwtPayload, UserRole } from '../types/index.js';

export interface AuthenticatedRequest extends Request {
  user?: JwtPayload;
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function verifyToken(token: string): JwtPayload {
  return jwt.verify(token, env.jwtSecret) as JwtPayload;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const token = header.slice('Bearer '.length).trim();
  try {
    const decoded = verifyToken(token);
    const result = await pool.query(
      'SELECT id, username, role, is_banned FROM users WHERE id = $1 LIMIT 1',
      [decoded.userId]
    );

    if (result.rowCount === 0) {
      res.status(401).json({ error: 'Account no longer exists' });
      return;
    }

    const row = result.rows[0];
    if (row.is_banned) {
      res.status(403).json({ error: 'Your account has been suspended by an administrator' });
      return;
    }

    req.user = {
      userId: String(row.id),
      username: String(row.username),
      role: (row.role === 'admin' ? 'admin' : 'user') as UserRole,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Administrator access required' });
    return;
  }
  next();
}
