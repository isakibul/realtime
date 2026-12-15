import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db/pool.js';
import { getOnlineUserIds } from '../db/redis.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import type { ChatMessageDTO, RoomSummary } from '../types/index.js';
import { mapUserRow } from './auth.js';

const router = Router();

const createRoomSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Room name must be at least 2 characters')
    .max(32, 'Room name must be at most 32 characters')
    .transform((val) => val.toLowerCase().replace(/\s+/g, '-')),
  description: z.string().trim().max(160).optional().default(''),
});

const createDmSchema = z.object({
  targetUserId: z.string().uuid('Invalid target user ID'),
});

router.get('/', requireAuth, async (req: AuthenticatedRequest, res) => {
  const userId = req.user!.userId;

  try {
    const onlineIds = await getOnlineUserIds();
    const result = await pool.query(
      `
        SELECT
          r.id,
          r.name,
          r.description,
          r.is_direct,
          r.created_by,
          r.created_at,
          (SELECT COUNT(*)::int FROM room_members rm WHERE rm.room_id = r.id) AS member_count,
          lm.text AS last_message_text,
          lm.created_at AS last_message_at,
          lmu.display_name AS last_message_sender
        FROM rooms r
        LEFT JOIN LATERAL (
          SELECT m.text, m.created_at, m.sender_id
          FROM messages m
          WHERE m.room_id = r.id
          ORDER BY m.created_at DESC
          LIMIT 1
        ) lm ON TRUE
        LEFT JOIN users lmu ON lmu.id = lm.sender_id
        WHERE r.is_direct = FALSE
           OR EXISTS (
             SELECT 1 FROM room_members rm2
             WHERE rm2.room_id = r.id AND rm2.user_id = $1
           )
        ORDER BY r.is_direct ASC, COALESCE(lm.created_at, r.created_at) DESC
      `,
      [userId]
    );

    const directRoomIds = result.rows
      .filter((r) => Boolean(r.is_direct))
      .map((r) => String(r.id));

    const otherUsersByRoom = new Map<string, ReturnType<typeof mapUserRow>>();
    if (directRoomIds.length > 0) {
      const dmPeers = await pool.query(
        `
          SELECT rm.room_id, u.id, u.username, u.email, u.display_name, u.bio, u.avatar_color, u.role, u.is_banned, u.created_at
          FROM room_members rm
          JOIN users u ON u.id = rm.user_id
          WHERE rm.room_id = ANY($1::uuid[]) AND rm.user_id <> $2
        `,
        [directRoomIds, userId]
      );

      for (const row of dmPeers.rows) {
        const mapped = mapUserRow(row);
        mapped.isOnline = onlineIds.has(mapped.id);
        otherUsersByRoom.set(String(row.room_id), mapped);
      }
    }

    const rooms: RoomSummary[] = result.rows.map((row) => {
      const id = String(row.id);
      const isDirect = Boolean(row.is_direct);
      const otherUser = isDirect ? otherUsersByRoom.get(id) ?? null : null;

      return {
        id,
        name: isDirect && otherUser ? otherUser.displayName : String(row.name),
        description: String(row.description ?? ''),
        isDirect,
        createdBy: row.created_by ? String(row.created_by) : null,
        createdAt: new Date(String(row.created_at)).toISOString(),
        memberCount: Number(row.member_count ?? 0),
        otherUser,
        lastMessage: row.last_message_text
          ? {
              text: String(row.last_message_text),
              senderName: String(row.last_message_sender ?? 'User'),
              createdAt: new Date(String(row.last_message_at)).toISOString(),
            }
          : null,
      };
    });

    res.json({ rooms });
  } catch (err) {
    console.error('List rooms error:', err);
    res.status(500).json({ error: 'Failed to load rooms' });
  }
});

router.post('/', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = createRoomSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid room data' });
    return;
  }

  const { name, description } = parsed.data;
  const userId = req.user!.userId;

  try {
    const existing = await pool.query(
      'SELECT id FROM rooms WHERE is_direct = FALSE AND LOWER(name) = LOWER($1)',
      [name]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      res.status(409).json({ error: `Room #${name} already exists` });
      return;
    }

    const result = await pool.query(
      `
        INSERT INTO rooms (name, description, is_direct, created_by)
        VALUES ($1, $2, FALSE, $3)
        RETURNING id, name, description, is_direct, created_by, created_at
      `,
      [name, description, userId]
    );

    const row = result.rows[0];
    await pool.query(
      'INSERT INTO room_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [row.id, userId]
    );

    const room: RoomSummary = {
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ''),
      isDirect: false,
      createdBy: row.created_by ? String(row.created_by) : null,
      createdAt: new Date(String(row.created_at)).toISOString(),
      memberCount: 1,
      otherUser: null,
      lastMessage: null,
    };

    res.status(201).json({ room });
  } catch (err) {
    console.error('Create room error:', err);
    res.status(500).json({ error: 'Failed to create room' });
  }
});

router.post('/dm', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = createDmSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid user' });
    return;
  }

  const userId = req.user!.userId;
  const { targetUserId } = parsed.data;

  if (userId === targetUserId) {
    res.status(400).json({ error: 'You cannot start a direct message with yourself' });
    return;
  }

  try {
    const targetRes = await pool.query(
      'SELECT id, username, email, display_name, bio, avatar_color, role, is_banned, created_at FROM users WHERE id = $1',
      [targetUserId]
    );
    if (targetRes.rowCount === 0) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const otherUser = mapUserRow(targetRes.rows[0]);
    const onlineIds = await getOnlineUserIds();
    otherUser.isOnline = onlineIds.has(otherUser.id);

    const directKey = [userId, targetUserId].sort().join(':');
    let roomRes = await pool.query(
      'SELECT id, name, description, is_direct, created_by, created_at FROM rooms WHERE direct_key = $1',
      [directKey]
    );

    if (roomRes.rowCount === 0) {
      roomRes = await pool.query(
        `
          INSERT INTO rooms (name, description, is_direct, direct_key, created_by)
          VALUES ($1, '', TRUE, $2, $3)
          RETURNING id, name, description, is_direct, created_by, created_at
        `,
        [`dm-${directKey.slice(0, 8)}`, directKey, userId]
      );

      const roomId = roomRes.rows[0].id;
      await pool.query(
        `
          INSERT INTO room_members (room_id, user_id)
          VALUES ($1, $2), ($1, $3)
          ON CONFLICT DO NOTHING
        `,
        [roomId, userId, targetUserId]
      );
    }

    const row = roomRes.rows[0];
    const room: RoomSummary = {
      id: String(row.id),
      name: otherUser.displayName,
      description: '',
      isDirect: true,
      createdBy: row.created_by ? String(row.created_by) : null,
      createdAt: new Date(String(row.created_at)).toISOString(),
      memberCount: 2,
      otherUser,
      lastMessage: null,
    };

    res.status(200).json({ room });
  } catch (err) {
    console.error('Create DM error:', err);
    res.status(500).json({ error: 'Failed to open direct message' });
  }
});

router.get('/:roomId/messages', requireAuth, async (req: AuthenticatedRequest, res) => {
  const { roomId } = req.params;
  const userId = req.user!.userId;
  const limit = Math.min(Number(req.query.limit) || 50, 100);

  try {
    const roomRes = await pool.query('SELECT id, is_direct FROM rooms WHERE id = $1', [roomId]);
    if (roomRes.rowCount === 0) {
      res.status(404).json({ error: 'Room not found' });
      return;
    }

    if (roomRes.rows[0].is_direct) {
      const memberRes = await pool.query(
        'SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2',
        [roomId, userId]
      );
      if (memberRes.rowCount === 0) {
        res.status(403).json({ error: 'Access denied to this conversation' });
        return;
      }
    }

    const result = await pool.query(
      `
        SELECT
          m.id,
          m.room_id,
          m.sender_id,
          m.text,
          m.created_at,
          u.display_name AS sender_name,
          u.username AS sender_username,
          u.avatar_color AS sender_color
        FROM messages m
        JOIN users u ON u.id = m.sender_id
        WHERE m.room_id = $1
        ORDER BY m.created_at DESC
        LIMIT $2
      `,
      [roomId, limit]
    );

    const messages: ChatMessageDTO[] = result.rows.reverse().map((row) => ({
      id: String(row.id),
      roomId: String(row.room_id),
      senderId: String(row.sender_id),
      senderName: String(row.sender_name),
      senderUsername: String(row.sender_username),
      senderColor: String(row.sender_color ?? '#6366f1'),
      text: String(row.text),
      createdAt: new Date(String(row.created_at)).toISOString(),
    }));

    res.json({ messages });
  } catch (err) {
    console.error('Get messages error:', err);
    res.status(500).json({ error: 'Failed to load messages' });
  }
});

export default router;
