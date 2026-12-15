import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { getOnlineUserIds, markUserOffline, markUserOnline } from '../db/redis.js';
import { verifyToken } from '../middleware/auth.js';
import type { ChatMessageDTO } from '../types/index.js';

interface ServerToClientEvents {
  'receive-message': (message: ChatMessageDTO) => void;
  'user-typing': (data: { roomId: string; userId: string; displayName: string }) => void;
  'user-stop-typing': (data: { roomId: string; userId: string }) => void;
  'presence-update': (data: { onlineUserIds: string[] }) => void;
  'room-created': (data: { roomId: string }) => void;
  'socket-error': (data: { message: string }) => void;
}

interface ClientToServerEvents {
  'join-room': (payload: { roomId: string }) => void;
  'leave-room': (payload: { roomId: string }) => void;
  'send-message': (payload: { roomId: string; text: string }) => void;
  typing: (payload: { roomId: string }) => void;
  'stop-typing': (payload: { roomId: string }) => void;
}

interface InterServerEvents {}

interface SocketData {
  userId: string;
  username: string;
  displayName: string;
  avatarColor: string;
  currentRoomId: string | null;
}

let ioInstance: Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
> | null = null;

export function disconnectUserSockets(userId: string): void {
  if (!ioInstance) return;
  for (const [, socket] of ioInstance.sockets.sockets) {
    if (socket.data.userId === userId) {
      socket.emit('socket-error', {
        message: 'Your session was terminated by an administrator',
      });
      socket.disconnect(true);
    }
  }
}

export function createSocketServer(httpServer: HttpServer) {
  const io = new Server<
    ClientToServerEvents,
    ServerToClientEvents,
    InterServerEvents,
    SocketData
  >(httpServer, {
    cors: {
      origin: env.clientOrigin.split(',').map((o) => o.trim()),
      methods: ['GET', 'POST'],
      credentials: true,
    },
  });

  ioInstance = io;

  // Authenticate every socket connection via JWT
  io.use(async (socket, next) => {
    const rawToken =
      typeof socket.handshake.auth?.token === 'string'
        ? socket.handshake.auth.token
        : typeof socket.handshake.headers.authorization === 'string' &&
            socket.handshake.headers.authorization.startsWith('Bearer ')
          ? socket.handshake.headers.authorization.slice('Bearer '.length)
          : '';

    if (!rawToken) {
      next(new Error('Authentication token required'));
      return;
    }

    try {
      const payload = verifyToken(rawToken);
      const userRes = await pool.query(
        'SELECT id, username, display_name, avatar_color, is_banned FROM users WHERE id = $1',
        [payload.userId]
      );

      if (userRes.rowCount === 0) {
        next(new Error('User not found'));
        return;
      }

      const row = userRes.rows[0];
      if (row.is_banned) {
        next(new Error('Account suspended'));
        return;
      }
      socket.data.userId = String(row.id);
      socket.data.username = String(row.username);
      socket.data.displayName = String(row.display_name);
      socket.data.avatarColor = String(row.avatar_color ?? '#6366f1');
      socket.data.currentRoomId = null;
      next();
    } catch {
      next(new Error('Invalid or expired authentication token'));
    }
  });

  async function broadcastPresence() {
    const ids = await getOnlineUserIds();
    io.emit('presence-update', { onlineUserIds: Array.from(ids) });
  }

  io.on('connection', async (socket) => {
    const { userId, displayName } = socket.data;
    console.log(`Socket connected: ${displayName} (${socket.id})`);

    await markUserOnline(userId);
    await broadcastPresence();

    socket.on('join-room', async ({ roomId }) => {
      if (!roomId) return;

      try {
        const roomRes = await pool.query('SELECT id, is_direct FROM rooms WHERE id = $1', [roomId]);
        if (roomRes.rowCount === 0) {
          socket.emit('socket-error', { message: 'Room not found' });
          return;
        }

        if (roomRes.rows[0].is_direct) {
          const memberRes = await pool.query(
            'SELECT 1 FROM room_members WHERE room_id = $1 AND user_id = $2',
            [roomId, userId]
          );
          if (memberRes.rowCount === 0) {
            socket.emit('socket-error', { message: 'Not authorized for this conversation' });
            return;
          }
        } else {
          await pool.query(
            'INSERT INTO room_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [roomId, userId]
          );
        }

        if (socket.data.currentRoomId && socket.data.currentRoomId !== roomId) {
          socket.leave(socket.data.currentRoomId);
          socket.to(socket.data.currentRoomId).emit('user-stop-typing', {
            roomId: socket.data.currentRoomId,
            userId,
          });
        }

        socket.join(roomId);
        socket.data.currentRoomId = roomId;
      } catch (err) {
        console.error('join-room error:', err);
      }
    });

    socket.on('leave-room', ({ roomId }) => {
      if (!roomId) return;
      socket.leave(roomId);
      if (socket.data.currentRoomId === roomId) {
        socket.data.currentRoomId = null;
      }
    });

    socket.on('send-message', async ({ roomId, text }) => {
      const cleanText = typeof text === 'string' ? text.trim() : '';
      if (!roomId || !cleanText || cleanText.length > 4000) return;

      try {
        // Refresh display name & avatar color in case the user updated their profile
        const userRes = await pool.query(
          'SELECT display_name, username, avatar_color FROM users WHERE id = $1',
          [userId]
        );
        const userRow = userRes.rows[0];
        const senderName = userRow ? String(userRow.display_name) : socket.data.displayName;
        const senderUsername = userRow ? String(userRow.username) : socket.data.username;
        const senderColor = userRow ? String(userRow.avatar_color) : socket.data.avatarColor;

        const insertRes = await pool.query(
          `
            INSERT INTO messages (room_id, sender_id, text)
            VALUES ($1, $2, $3)
            RETURNING id, room_id, sender_id, text, created_at
          `,
          [roomId, userId, cleanText]
        );

        const row = insertRes.rows[0];
        const message: ChatMessageDTO = {
          id: String(row.id),
          roomId: String(row.room_id),
          senderId: String(row.sender_id),
          senderName,
          senderUsername,
          senderColor,
          text: String(row.text),
          createdAt: new Date(String(row.created_at)).toISOString(),
        };

        io.to(roomId).emit('receive-message', message);
      } catch (err) {
        console.error('send-message error:', err);
        socket.emit('socket-error', { message: 'Failed to send message' });
      }
    });

    socket.on('typing', ({ roomId }) => {
      if (!roomId) return;
      socket.to(roomId).emit('user-typing', {
        roomId,
        userId,
        displayName: socket.data.displayName,
      });
    });

    socket.on('stop-typing', ({ roomId }) => {
      if (!roomId) return;
      socket.to(roomId).emit('user-stop-typing', { roomId, userId });
    });

    socket.on('disconnect', async () => {
      console.log(`Socket disconnected: ${displayName} (${socket.id})`);
      if (socket.data.currentRoomId) {
        socket.to(socket.data.currentRoomId).emit('user-stop-typing', {
          roomId: socket.data.currentRoomId,
          userId,
        });
      }
      await markUserOffline(userId);
      await broadcastPresence();
    });
  });

  return io;
}
