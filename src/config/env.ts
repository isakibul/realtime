import dotenv from 'dotenv';

dotenv.config();

export const env = {
  port: Number(process.env.PORT) || 4000,
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:3000',
  jwtSecret: process.env.JWT_SECRET || 'pulsechat-dev-secret-key',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://pulsechat:pulsechat_secret@localhost:5432/pulsechat',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
};
