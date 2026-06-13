import express from 'express';
import pinoHttp from 'pino-http';
import dotenv from 'dotenv';
import path from 'path';
import jwt from 'jsonwebtoken';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';

// Import queues and events
import { imageQueue, documentQueue, videoQueue, cleanupQueue } from '../queues/job-queue';
import { setupQueueEvents } from '../queues/events';
import { setupScheduler } from '../queues/scheduler';

// Import routes
import uploadRoutes from './routes/upload';
import downloadRoutes from './routes/download';
import statusRoutes from './routes/status';
import webhookRoutes from './routes/webhooks';

dotenv.config();

const app = express();
const logger = pinoHttp({ name: 'api-server' });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(logger);

// 1. Mount Bull-board Queue Management Dashboard
const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/admin/queues');
createBullBoard({
  queues: [
    new BullMQAdapter(imageQueue) as any,
    new BullMQAdapter(documentQueue) as any,
    new BullMQAdapter(videoQueue) as any,
    new BullMQAdapter(cleanupQueue) as any
  ],
  serverAdapter
});
app.use('/admin/queues', serverAdapter.getRouter());

// 2. Dev Local Storage serving middleware with JWT verification
// Format: http://localhost:3000/files/{key}?token={signed_jwt}
app.get('/files/:year/:month/:uuid/:filename', (req, res) => {
  const { year, month, uuid, filename } = req.params;
  const token = req.query.token as string;
  const fileKey = `${year}/${month}/${uuid}/${filename}`;

  if (!token) {
    return res.status(403).json({ error: 'Forbidden: Missing download token.' });
  }

  try {
    const secret = process.env.JWT_SECRET || 'super-secret-jwt-key-for-local-presigned-urls-and-auth';
    const decoded = jwt.verify(token, secret) as { key: string; action: string };

    if (decoded.action !== 'download' || decoded.key !== fileKey) {
      return res.status(403).json({ error: 'Forbidden: Invalid token payload.' });
    }

    const filePath = path.resolve(process.cwd(), 'uploads', fileKey);
    return res.sendFile(filePath, (err) => {
      if (err) {
        if (!res.headersSent) {
          return res.status(404).json({ error: 'File not found on disk.' });
        }
      }
    });
  } catch (error) {
    return res.status(403).json({ error: 'Forbidden: Invalid or expired download token.' });
  }
});

// 3. Register REST API Routes
app.use('/api/files', uploadRoutes);
app.use('/api/files', downloadRoutes);
app.use('/api', statusRoutes); // Mounts /api/files/:fileId, /api/files/:fileId/stream, /api/jobs/:jobId
app.use('/api/webhooks', webhookRoutes);

// Catch-all 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Bootstrapping function
const PORT = process.env.PORT || 3000;

async function startServer() {
  // 1. Initialize queue events listener to track progress and update database
  setupQueueEvents();

  // 2. Schedule repeatable cron jobs (cleanup)
  await setupScheduler();

  app.listen(PORT, () => {
    console.log(`[API Server] Running at http://localhost:${PORT}`);
    console.log(`[Bull-Board UI] Available at http://localhost:${PORT}/admin/queues`);
  });
}

// Check if running directly
if (process.env.NODE_ENV !== 'test') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export { app };
export default app;
