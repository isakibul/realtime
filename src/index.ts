import cors from 'cors';
import express from 'express';
import http from 'http';
import { env } from './config/env.js';
import { initDb } from './db/pool.js';
import { initRedis } from './db/redis.js';
import adminRoutes from './routes/admin.js';
import authRoutes from './routes/auth.js';
import roomRoutes from './routes/rooms.js';
import userRoutes from './routes/users.js';
import { createSocketServer } from './socket/index.js';

const app = express();
const server = http.createServer(app);

app.use(
  cors({
    origin: env.clientOrigin.split(',').map((o) => o.trim()),
    credentials: true,
  })
);
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'pulsechat-backend' });
});

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/rooms', roomRoutes);
app.use('/api/admin', adminRoutes);

createSocketServer(server);

async function bootstrap() {
  try {
    await initDb();
    await initRedis();

    server.listen(env.port, () => {
      console.log(`PulseChat backend running at http://localhost:${env.port}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

bootstrap();
