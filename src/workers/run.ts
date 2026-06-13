import { ImageWorker } from './image-worker';
import { DocumentWorker } from './document-worker';
import { VideoWorker } from './video-worker';
import { CleanupWorker } from './cleanup-worker';
import { setupQueueEvents } from '../queues/events';
import pino from 'pino';
import dotenv from 'dotenv';

dotenv.config();

const logger = pino({ name: 'workers-runner' });

async function run() {
  logger.info('Starting all File Processing Workers...');
  
  // Start queue event listeners (this updates DB and sends SSE alerts)
  setupQueueEvents();

  const imageWorker = new ImageWorker();
  const documentWorker = new DocumentWorker();
  const videoWorker = new VideoWorker();
  const cleanupWorker = new CleanupWorker();

  logger.info('Image, Document, Video, and Cleanup workers are active');

  const shutdown = async () => {
    logger.info('Shutting down workers...');
    await Promise.all([
      imageWorker.close(),
      documentWorker.close(),
      videoWorker.close(),
      cleanupWorker.close()
    ]);
    logger.info('All workers shutdown successfully. Exiting.');
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

run().catch((err) => {
  logger.error({ err }, 'Failed to bootstrap workers');
  process.exit(1);
});
