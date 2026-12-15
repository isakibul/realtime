import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { getOnlineUserIds } from '../db/redis.js';
import {
  requireAdmin,
  requireAuth,
  type AuthenticatedRequest,
} from '../middleware/auth.js';
import { disconnectUserSockets } from '../socket/index.js';
import { mapUserRow } from './auth.js';

const router = Router();

router.use(requireAuth, requireAdmin);

const createUserSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(24, 'Username must be at most 24 characters')
    .regex(/^[a-zA-Z0-9_.-]+$/, 'Invalid username characters'),
  email: z.string().trim().email('Invalid email address').toLowerCase(),
  displayName: z.string().trim().min(1).max(48).optional(),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  role: z.enum(['admin', 'user']).default('user'),
  avatarColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

const updateUserSchema = z.object({
  displayName: z.string().trim().min(1).max(48).optional(),
  role: z.enum(['admin', 'user']).optional(),
  isBanned: z.boolean().optional(),
  newPassword: z.string().min(6, 'Password must be at least 6 characters').max(128).optional(),
});

router.get('/stats', async (_req, res) => {
  try {
    const [usersRes, roomsRes, msgsRes, onlineIds] = await Promise.all([
      pool.query(`
        SELECT
          COUNT(*)::int AS total_users,
          COUNT(*) FILTER (WHERE role = 'admin')::int AS admin_count,
          COUNT(*) FILTER (WHERE is_banned = TRUE)::int AS banned_count
        FROM users
      `),
      pool.query(`
        SELECT
          COUNT(*)::int AS total_rooms,
          COUNT(*) FILTER (WHERE is_direct = FALSE)::int AS public_rooms,
          COUNT(*) FILTER (WHERE is_direct = TRUE)::int AS direct_rooms
        FROM rooms
      `),
      pool.query(`
        SELECT
          COUNT(*)::int AS total_messages,
          COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS messages_24h
        FROM messages
      `),
      getOnlineUserIds(),
    ]);

    res.json({
      stats: {
        totalUsers: usersRes.rows[0].total_users,
        adminCount: usersRes.rows[0].admin_count,
        bannedCount: usersRes.rows[0].banned_count,
        onlineUsers: onlineIds.size,
        totalRooms: roomsRes.rows[0].total_rooms,
        publicRooms: roomsRes.rows[0].public_rooms,
        directRooms: roomsRes.rows[0].direct_rooms,
        totalMessages: msgsRes.rows[0].total_messages,
        messages24h: msgsRes.rows[0].messages_24h,
      },
    });
  } catch (err) {
    console.error('Admin stats error:', err);
    res.status(500).json({ error: 'Failed to load admin stats' });
  }
});

router.get('/users', async (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

  try {
    const onlineIds = await getOnlineUserIds();
    const result = search
      ? await pool.query(
          `
            SELECT
              u.id, u.username, u.email, u.display_name, u.bio, u.avatar_color,
              u.role, u.is_banned, u.created_at,
              (SELECT COUNT(*)::int FROM messages m WHERE m.sender_id = u.id) AS message_count
            FROM users u
            WHERE LOWER(u.username) LIKE LOWER($1)
               OR LOWER(u.email) LIKE LOWER($1)
               OR LOWER(u.display_name) LIKE LOWER($1)
            ORDER BY u.created_at DESC
          `,
          [`%${search}%`]
        )
      : await pool.query(`
          SELECT
            u.id, u.username, u.email, u.display_name, u.bio, u.avatar_color,
            u.role, u.is_banned, u.created_at,
            (SELECT COUNT(*)::int FROM messages m WHERE m.sender_id = u.id) AS message_count
          FROM users u
          ORDER BY u.created_at DESC
        `);

    const users = result.rows.map((row) => ({
      ...mapUserRow(row),
      isOnline: onlineIds.has(String(row.id)),
      messageCount: Number(row.message_count ?? 0),
    }));

    res.json({ users });
  } catch (err) {
    console.error('Admin list users error:', err);
    res.status(500).json({ error: 'Failed to load users' });
  }
});

router.post('/users', async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user data' });
    return;
  }

  const { username, email, password, role } = parsed.data;
  const displayName = parsed.data.displayName || username;
  const avatarColor = parsed.data.avatarColor || '#6366f1';

  try {
    const existing = await pool.query(
      'SELECT id FROM users WHERE LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($2)',
      [email, username]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      res.status(409).json({ error: 'Username or email already exists' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `
        INSERT INTO users (username, email, display_name, avatar_color, role, password_hash)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING id, username, email, display_name, bio, avatar_color, role, is_banned, created_at
      `,
      [username, email, displayName, avatarColor, role, passwordHash]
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

    res.status(201).json({
      user: { ...user, isOnline: false, messageCount: 0 },
    });
  } catch (err) {
    console.error('Admin create user error:', err);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

router.patch('/users/:id', async (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid update data' });
    return;
  }

  const { displayName, role, isBanned, newPassword } = parsed.data;

  if (id === req.user!.userId) {
    if (isBanned === true) {
      res.status(400).json({ error: 'You cannot suspend your own admin account' });
      return;
    }
    if (role === 'user') {
      res.status(400).json({ error: 'You cannot demote your own admin account' });
      return;
    }
  }

  try {
    const newHash = newPassword ? await bcrypt.hash(newPassword, 10) : null;

    const result = await pool.query(
      `
        UPDATE users
        SET
          display_name = COALESCE($1, display_name),
          role = COALESCE($2, role),
          is_banned = COALESCE($3, is_banned),
          password_hash = COALESCE($4, password_hash),
          updated_at = NOW()
        WHERE id = $5
        RETURNING id, username, email, display_name, bio, avatar_color, role, is_banned, created_at
      `,
      [displayName ?? null, role ?? null, isBanned ?? null, newHash, id]
    );

    if (result.rowCount === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    if (isBanned === true) {
      disconnectUserSockets(id);
    }

    const onlineIds = await getOnlineUserIds();
    const user = mapUserRow(result.rows[0]);
    res.json({
      user: {
        ...user,
        isOnline: onlineIds.has(user.id),
      },
    });
  } catch (err) {
    console.error('Admin update user error:', err);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

router.delete('/users/:id', async (req: AuthenticatedRequest, res) => {
  const id = String(req.params.id);

  if (id === req.user!.userId) {
    res.status(400).json({ error: 'You cannot delete your own account' });
    return;
  }

  try {
    const result = await pool.query('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    disconnectUserSockets(id);
    res.json({ deleted: true, id });
  } catch (err) {
    console.error('Admin delete user error:', err);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

router.get('/rooms', async (_req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        r.id,
        r.name,
        r.description,
        r.is_direct,
        r.created_at,
        u.username AS creator_username,
        (SELECT COUNT(*)::int FROM room_members rm WHERE rm.room_id = r.id) AS member_count,
        (SELECT COUNT(*)::int FROM messages m WHERE m.room_id = r.id) AS message_count
      FROM rooms r
      LEFT JOIN users u ON u.id = r.created_by
      ORDER BY r.is_direct ASC, r.created_at DESC
    `);

    const rooms = result.rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ''),
      isDirect: Boolean(row.is_direct),
      creatorUsername: row.creator_username ? String(row.creator_username) : null,
      memberCount: Number(row.member_count ?? 0),
      messageCount: Number(row.message_count ?? 0),
      createdAt: new Date(String(row.created_at)).toISOString(),
    }));

    res.json({ rooms });
  } catch (err) {
    console.error('Admin list rooms error:', err);
    res.status(500).json({ error: 'Failed to load rooms' });
  }
});

router.delete('/rooms/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const result = await pool.query('DELETE FROM rooms WHERE id = $1 RETURNING id', [id]);
    if (result.rowCount === 0) {
      res.status(404).json({ error: 'Room not found' });
      return;
    }

    res.json({ deleted: true, id });
  } catch (err) {
    console.error('Admin delete room error:', err);
    res.status(500).json({ error: 'Failed to delete room' });
  }
});

export default router;
