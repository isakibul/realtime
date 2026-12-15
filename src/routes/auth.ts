import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { requireAuth, signToken, type AuthenticatedRequest } from '../middleware/auth.js';
import type { PublicUser, UserRole } from '../types/index.js';

const router = Router();

const AVATAR_COLORS = [
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#3b82f6',
];

const registerSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(24, 'Username must be at most 24 characters')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Username can only contain letters, numbers, _, ., -'),
  email: z.string().trim().email('Invalid email address').toLowerCase(),
  displayName: z.string().trim().min(1, 'Display name is required').max(48).optional(),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1, 'Email or username is required'),
  password: z.string().min(1, 'Password is required'),
});

export function mapUserRow(row: Record<string, unknown>): PublicUser {
  return {
    id: String(row.id),
    username: String(row.username),
    email: String(row.email),
    displayName: String(row.display_name),
    bio: String(row.bio ?? ''),
    avatarColor: String(row.avatar_color ?? '#6366f1'),
    role: (row.role === 'admin' ? 'admin' : 'user') as UserRole,
    isBanned: Boolean(row.is_banned ?? false),
    createdAt: new Date(String(row.created_at)).toISOString(),
  };
}

router.post('/register', async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
    return;
  }

  const { username, email, password } = parsed.data;
  const displayName = parsed.data.displayName || username;
  const avatarColor =
    parsed.data.avatarColor ||
    AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];

  try {
    const existing = await pool.query(
      'SELECT id FROM users WHERE LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($2)',
      [email, username]
    );

    if (existing.rowCount && existing.rowCount > 0) {
      res.status(409).json({ error: 'Username or email is already taken' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const result = await pool.query(
      `
        INSERT INTO users (username, email, display_name, avatar_color, role, password_hash)
        VALUES ($1, $2, $3, $4, 'user', $5)
        RETURNING id, username, email, display_name, bio, avatar_color, role, is_banned, created_at
      `,
      [username, email, displayName, avatarColor, passwordHash]
    );

    const user = mapUserRow(result.rows[0]);

    await pool.query(
      `
        INSERT INTO room_members (room_id, user_id)
        SELECT id, $1 FROM rooms WHERE is_direct = FALSE
        ON CONFLICT DO NOTHING
      `,
      [user.id]
    );

    const token = signToken({ userId: user.id, username: user.username, role: user.role });
    res.status(201).json({ token, user });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Failed to create account' });
  }
});

router.post('/login', async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid credentials' });
    return;
  }

  const { identifier, password } = parsed.data;

  try {
    const result = await pool.query(
      `
        SELECT id, username, email, display_name, bio, avatar_color, role, is_banned, password_hash, created_at
        FROM users
        WHERE LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($1)
        LIMIT 1
      `,
      [identifier]
    );

    if (result.rowCount === 0) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const row = result.rows[0];
    if (row.is_banned) {
      res.status(403).json({ error: 'Your account has been suspended by an administrator' });
      return;
    }

    const valid = await bcrypt.compare(password, String(row.password_hash));
    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials' });
      return;
    }

    const user = mapUserRow(row);
    const token = signToken({ userId: user.id, username: user.username, role: user.role });
    res.json({ token, user });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to sign in' });
  }
});

router.get('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const result = await pool.query(
      `
        SELECT id, username, email, display_name, bio, avatar_color, role, is_banned, created_at
        FROM users
        WHERE id = $1
      `,
      [req.user!.userId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ user: mapUserRow(result.rows[0]) });
  } catch (err) {
    console.error('Auth me error:', err);
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

export default router;
