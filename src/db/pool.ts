import bcrypt from 'bcryptjs';
import { Pool } from 'pg';
import { env } from '../config/env.js';

export const pool = new Pool({
  connectionString: env.databaseUrl,
});

const DEFAULT_ROOMS = [
  { name: 'general', description: 'General hangout and announcements' },
  { name: 'study-group', description: 'Study together, share notes and questions' },
  { name: 'coding', description: 'Code reviews, debugging, and tech talk' },
  { name: 'hangout', description: 'Off-topic chat and chill' },
];

const DEFAULT_ADMIN = {
  username: process.env.DEFAULT_ADMIN_USERNAME || 'isakibul',
  email: process.env.DEFAULT_ADMIN_EMAIL || 'isakibul108@gmail.com',
  password: process.env.DEFAULT_ADMIN_PASSWORD || 'pass1234',
  displayName: 'isakibul',
  avatarColor: '#6366f1',
};

export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE EXTENSION IF NOT EXISTS pgcrypto;

    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      username VARCHAR(32) UNIQUE NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      display_name VARCHAR(64) NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      avatar_color VARCHAR(16) NOT NULL DEFAULT '#6366f1',
      role VARCHAR(16) NOT NULL DEFAULT 'user',
      is_banned BOOLEAN NOT NULL DEFAULT FALSE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(16) NOT NULL DEFAULT 'user';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS is_banned BOOLEAN NOT NULL DEFAULT FALSE;

    CREATE TABLE IF NOT EXISTS rooms (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name VARCHAR(64) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_direct BOOLEAN NOT NULL DEFAULT FALSE,
      direct_key VARCHAR(128) UNIQUE,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS rooms_public_name_idx
      ON rooms (LOWER(name))
      WHERE is_direct = FALSE;

    CREATE TABLE IF NOT EXISTS room_members (
      room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (room_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
      sender_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS messages_room_created_idx
      ON messages (room_id, created_at DESC);
  `);

  for (const room of DEFAULT_ROOMS) {
    await pool.query(
      `
        INSERT INTO rooms (name, description, is_direct)
        SELECT $1::varchar, $2::text, FALSE
        WHERE NOT EXISTS (
          SELECT 1 FROM rooms WHERE is_direct = FALSE AND LOWER(name) = LOWER($1::text)
        )
      `,
      [room.name, room.description]
    );
  }

  // Seed default admin account if not present, or ensure admin role if it already exists
  const existingAdmin = await pool.query(
    'SELECT id FROM users WHERE LOWER(username) = LOWER($1::text) OR LOWER(email) = LOWER($2::text) LIMIT 1',
    [DEFAULT_ADMIN.username, DEFAULT_ADMIN.email]
  );

  let adminId: string;
  if (existingAdmin.rowCount === 0) {
    const passwordHash = await bcrypt.hash(DEFAULT_ADMIN.password, 10);
    const created = await pool.query(
      `
        INSERT INTO users (username, email, display_name, avatar_color, role, password_hash)
        VALUES ($1, $2, $3, $4, 'admin', $5)
        RETURNING id
      `,
      [
        DEFAULT_ADMIN.username,
        DEFAULT_ADMIN.email,
        DEFAULT_ADMIN.displayName,
        DEFAULT_ADMIN.avatarColor,
        passwordHash,
      ]
    );
    adminId = String(created.rows[0].id);
    console.log(`Default admin account seeded: ${DEFAULT_ADMIN.username} (${DEFAULT_ADMIN.email})`);
  } else {
    adminId = String(existingAdmin.rows[0].id);
    await pool.query(
      "UPDATE users SET role = 'admin', is_banned = FALSE WHERE id = $1",
      [adminId]
    );
  }

  await pool.query(
    `
      INSERT INTO room_members (room_id, user_id)
      SELECT id, $1 FROM rooms WHERE is_direct = FALSE
      ON CONFLICT DO NOTHING
    `,
    [adminId]
  );

  console.log('PostgreSQL tables ready.');
}
