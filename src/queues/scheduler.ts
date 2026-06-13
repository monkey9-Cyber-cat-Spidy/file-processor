import { cleanupQueue } from './job-queue';
import pino from 'pino';

const logger = pino({ name: 'scheduler' });

export async function setupScheduler() {
  try {
    // BullMQ supports repeatable jobs using cron pattern
    // Run cleanup hourly: '0 * * * *'
    // For testing and local development, we can run it every 5 minutes if needed, 
    // but the prompt specifies "runs every hour via BullMQ scheduler".
    await cleanupQueue.add(
      'cleanup',
      {},
      {
        repeat: {
          pattern: '0 * * * *'
        },
        jobId: 'cleanup-recurring'
      }
    );

    logger.info('Hourly cleanup job successfully scheduled');
  } catch (error) {
    logger.error({ err: error }, 'Failed to schedule recurring cleanup job');
  }
}
