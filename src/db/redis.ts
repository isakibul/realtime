import { Redis } from 'ioredis';
import { env } from '../config/env.js';

const ONLINE_USERS_KEY = 'pulsechat:online_users';
const localOnlineCounts = new Map<string, number>();

export const redis = new Redis(env.redisUrl, {
  maxRetriesPerRequest: 2,
  lazyConnect: true,
  retryStrategy: (times: number) => Math.min(times * 500, 5000),
});

let redisReady = false;

redis.on('ready', () => {
  redisReady = true;
  console.log('Redis connected.');
});

redis.on('error', (err: Error) => {
  if (redisReady) {
    console.warn('Redis error:', err.message);
  }
  redisReady = false;
});

export async function initRedis(): Promise<void> {
  try {
    await redis.connect();
    await redis.del(ONLINE_USERS_KEY);
  } catch (err) {
    console.warn(
      'Redis not reachable yet (falling back to in-memory presence):',
      err instanceof Error ? err.message : err
    );
  }
}

export async function markUserOnline(userId: string): Promise<boolean> {
  const prev = localOnlineCounts.get(userId) || 0;
  localOnlineCounts.set(userId, prev + 1);
  if (redisReady) {
    await redis.sadd(ONLINE_USERS_KEY, userId).catch(() => {});
  }
  return prev === 0;
}

export async function markUserOffline(userId: string): Promise<boolean> {
  const prev = localOnlineCounts.get(userId) || 0;
  if (prev <= 1) {
    localOnlineCounts.delete(userId);
    if (redisReady) {
      await redis.srem(ONLINE_USERS_KEY, userId).catch(() => {});
    }
    return true;
  }
  localOnlineCounts.set(userId, prev - 1);
  return false;
}

export async function getOnlineUserIds(): Promise<Set<string>> {
  if (redisReady) {
    try {
      const members = await redis.smembers(ONLINE_USERS_KEY);
      return new Set(members);
    } catch {
      // fallback below
    }
  }
  return new Set(localOnlineCounts.keys());
}
