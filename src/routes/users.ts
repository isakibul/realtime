import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { getOnlineUserIds } from '../db/redis.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { mapUserRow } from './auth.js';

const router = Router();

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required').max(48).optional(),
  bio: z.string().trim().max(160, 'Bio must be at most 160 characters').optional(),
  avatarColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Invalid color')
    .optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(6, 'New password must be at least 6 characters').max(128),
});

router.get('/', requireAuth, async (req: AuthenticatedRequest, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  try {
    const onlineIds = await getOnlineUserIds();
    const result = search
      ? await pool.query(
          `
            SELECT id, username, email, display_name, bio, avatar_color, role, is_banned, created_at
            FROM users
            WHERE is_banned = FALSE
              AND (LOWER(username) LIKE LOWER($1) OR LOWER(display_name) LIKE LOWER($1))
            ORDER BY display_name ASC
            LIMIT 50
          `,
          [`%${search}%`]
        )
      : await pool.query(
          `
            SELECT id, username, email, display_name, bio, avatar_color, role, is_banned, created_at
            FROM users
            WHERE is_banned = FALSE
            ORDER BY display_name ASC
            LIMIT 50
          `
        );

    const users = result.rows.map((row) => {
      const user = mapUserRow(row);
      return {
        ...user,
        isOnline: onlineIds.has(user.id),
      };
    });

    res.json({ users });
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ error: 'Failed to load users' });
  }
});

router.patch('/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile data' });
    return;
  }

  const { displayName, bio, avatarColor } = parsed.data;

  try {
    const result = await pool.query(
      `
        UPDATE users
        SET
          display_name = COALESCE($1, display_name),
          bio = COALESCE($2, bio),
          avatar_color = COALESCE($3, avatar_color),
          updated_at = NOW()
        WHERE id = $4
        RETURNING id, username, email, display_name, bio, avatar_color, role, is_banned, created_at
      `,
      [displayName ?? null, bio ?? null, avatarColor ?? null, req.user!.userId]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({ user: mapUserRow(result.rows[0]) });
  } catch (err) {
    console.error('Update profile error:', err);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

router.patch('/me/password', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password input' });
    return;
  }

  const { currentPassword, newPassword } = parsed.data;

  try {
    const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [
      req.user!.userId,
    ]);

    if (result.rowCount === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const valid = await bcrypt.compare(currentPassword, String(result.rows[0].password_hash));
    if (!valid) {
      res.status(400).json({ error: 'Current password is incorrect' });
      return;
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2', [
      newHash,
      req.user!.userId,
    ]);

    res.json({ message: 'Password updated successfully' });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ error: 'Failed to update password' });
  }
});

export default router;
