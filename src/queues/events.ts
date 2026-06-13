import { QueueEvents } from 'bullmq';
import { redisConnection } from './job-queue';
import { db } from '../db/client';
import { jobs, files } from '../db/schema';
import { eq, sql } from 'drizzle-orm';
import { dispatchWebhook } from '../webhooks/dispatcher';
import pino from 'pino';

const logger = pino({ name: 'queue-events' });

// In-memory registry for SSE client connections: fileId -> array of Express Response objects
export const sseClients = new Map<string, any[]>();

export function sendSSEUpdate(fileId: string, eventData: any) {
  const clients = sseClients.get(fileId);
  if (clients && clients.length > 0) {
    logger.debug({ fileId, clientsCount: clients.length }, 'Sending SSE update');
    const message = `event: job_update\ndata: ${JSON.stringify(eventData)}\n\n`;
    clients.forEach(res => res.write(message));
  }
}

async function handleJobActive(jobId: string, prevStatus?: string) {
  try {
    const startedAt = new Date();
    await db
      .update(jobs)
      .set({
        status: 'active',
        startedAt
      })
      .where(eq(jobs.id, jobId));

    const [jobRecord] = await db
      .select({ fileId: jobs.fileId, jobType: jobs.jobType })
      .from(jobs)
      .where(eq(jobs.id, jobId));

    if (jobRecord && jobRecord.fileId) {
      // Update file status to processing if it's currently pending
      await db
        .update(files)
        .set({ status: 'processing', updatedAt: new Date() })
        .where(eq(files.id, jobRecord.fileId));

      sendSSEUpdate(jobRecord.fileId, {
        jobId,
        jobType: jobRecord.jobType,
        status: 'active'
      });
    }
  } catch (error) {
    logger.error({ err: error, jobId }, 'Error handling job active event');
  }
}

async function handleJobCompleted(jobId: string, returnvalue: string) {
  try {
    const completedAt = new Date();
    let result: any = null;
    try {
      result = JSON.parse(returnvalue);
    } catch {
      result = { raw: returnvalue };
    }

    const [existingJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.id, jobId));

    if (!existingJob) return;

    const durationMs = existingJob.startedAt
      ? completedAt.getTime() - existingJob.startedAt.getTime()
      : null;

    // Update job status in DB
    await db
      .update(jobs)
      .set({
        status: 'completed',
        completedAt,
        durationMs,
        result
      })
      .where(eq(jobs.id, jobId));

    if (existingJob.fileId) {
      // Check if all jobs for this file are completed/failed
      const siblingJobs = await db
        .select({ status: jobs.status })
        .from(jobs)
        .where(eq(jobs.fileId, existingJob.fileId));

      const allFinished = siblingJobs.every(
        j => j.status === 'completed' || j.status === 'failed'
      );

      const hasFailures = siblingJobs.some(j => j.status === 'failed');

      if (allFinished) {
        await db
          .update(files)
          .set({
            status: hasFailures ? 'failed' : 'completed',
            updatedAt: new Date()
          })
          .where(eq(files.id, existingJob.fileId));
      }

      sendSSEUpdate(existingJob.fileId, {
        jobId,
        jobType: existingJob.jobType,
        status: 'completed',
        result
      });

      // Trigger webhook dispatcher
      await dispatchWebhook('job.completed', existingJob.fileId, jobId, 'completed', result);

      if (allFinished) {
        const clients = sseClients.get(existingJob.fileId);
        if (clients) {
          clients.forEach(res => res.end());
          sseClients.delete(existingJob.fileId);
        }
      }
    }
  } catch (error) {
    logger.error({ err: error, jobId }, 'Error handling job completed event');
  }
}

async function handleJobFailed(jobId: string, failedReason: string) {
  try {
    const completedAt = new Date();

    const [existingJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.id, jobId));

    if (!existingJob) return;

    const durationMs = existingJob.startedAt
      ? completedAt.getTime() - existingJob.startedAt.getTime()
      : null;

    const newAttempts = existingJob.attempts + 1;
    const isFinalFailure = newAttempts >= existingJob.maxAttempts;

    // Update job status in DB
    await db
      .update(jobs)
      .set({
        status: isFinalFailure ? 'failed' : 'retrying',
        attempts: newAttempts,
        errorMessage: failedReason,
        completedAt: isFinalFailure ? completedAt : null,
        durationMs: isFinalFailure ? durationMs : null
      })
      .where(eq(jobs.id, jobId));

    if (existingJob.fileId) {
      if (isFinalFailure) {
        // Check if all finished
        const siblingJobs = await db
          .select({ status: jobs.status })
          .from(jobs)
          .where(eq(jobs.fileId, existingJob.fileId));

        const allFinished = siblingJobs.every(
          j => j.status === 'completed' || j.status === 'failed'
        );

        if (allFinished) {
          await db
            .update(files)
            .set({
              status: 'failed',
              updatedAt: new Date()
            })
            .where(eq(files.id, existingJob.fileId));
        }

        sendSSEUpdate(existingJob.fileId, {
          jobId,
          jobType: existingJob.jobType,
          status: 'failed',
          error: failedReason
        });

        // Trigger webhook dispatcher
        await dispatchWebhook('job.failed', existingJob.fileId, jobId, 'failed', { error: failedReason });

        if (allFinished) {
          const clients = sseClients.get(existingJob.fileId);
          if (clients) {
            clients.forEach(res => res.end());
            sseClients.delete(existingJob.fileId);
          }
        }
      } else {
        // Sent retrying SSE
        sendSSEUpdate(existingJob.fileId, {
          jobId,
          jobType: existingJob.jobType,
          status: 'retrying',
          attempts: newAttempts
        });
      }
    }
  } catch (error) {
    logger.error({ err: error, jobId }, 'Error handling job failed event');
  }
}

export function setupQueueEvents() {
  const queueNames = ['image-processing', 'document-processing', 'video-processing', 'cleanup'];
  const eventListeners: QueueEvents[] = [];

  for (const qName of queueNames) {
    const qEvents = new QueueEvents(qName, { connection: redisConnection as any });
    
    qEvents.on('active', ({ jobId, prev }) => {
      logger.info({ jobId, qName }, 'Job active');
      handleJobActive(jobId, prev);
    });

    qEvents.on('completed', ({ jobId, returnvalue }) => {
      logger.info({ jobId, qName }, 'Job completed');
      handleJobCompleted(jobId, returnvalue);
    });

    qEvents.on('failed', ({ jobId, failedReason }) => {
      logger.error({ jobId, qName, failedReason }, 'Job failed');
      handleJobFailed(jobId, failedReason);
    });

    eventListeners.push(qEvents);
  }

  logger.info('BullMQ Queue event listeners successfully started');
  return eventListeners;
}
