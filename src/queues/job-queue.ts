import { Queue, QueueOptions } from 'bullmq';
import IORedis from 'ioredis';
import { db } from '../db/client';
import { jobs } from '../db/schema';
import { JobType, JobPayload } from '../types';
import crypto from 'crypto';
import pino from 'pino';

const logger = pino({ name: 'job-queue' });

const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';

// Shared Redis connection for queues (maxRetriesPerRequest must be null for BullMQ)
export const redisConnection = new IORedis(redisUrl, {
  maxRetriesPerRequest: null,
  connectTimeout: 10000
});

const defaultJobOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 2000
  },
  removeOnComplete: { count: 100 },
  removeOnFail: { count: 500 }
};

export const imageQueue = new Queue('image-processing', {
  connection: redisConnection as any,
  defaultJobOptions
});

export const documentQueue = new Queue('document-processing', {
  connection: redisConnection as any,
  defaultJobOptions
});

export const videoQueue = new Queue('video-processing', {
  connection: redisConnection as any,
  defaultJobOptions
});

export const cleanupQueue = new Queue('cleanup', {
  connection: redisConnection as any,
  defaultJobOptions
});

export const queues = {
  'image-processing': imageQueue,
  'document-processing': documentQueue,
  'video-processing': videoQueue,
  cleanup: cleanupQueue
};

export function getQueueForJobType(jobType: JobType): Queue {
  if (jobType.startsWith('image_') || jobType === 'generate_thumbnail') {
    // Note: generate_thumbnail is shared but mostly used for images or videos. 
    // If it is queued on a video, we send it to videoQueue, if image, imageQueue.
    // Let's decide based on jobType, but we can also specify the target queue explicitly.
    return imageQueue;
  }
  if (jobType.startsWith('pdf_') || jobType === 'extract_text') {
    return documentQueue;
  }
  if (jobType === 'extract_metadata') {
    // Default fallback
    return imageQueue;
  }
  if (jobType === 'cleanup') {
    return cleanupQueue;
  }
  return imageQueue;
}

interface EnqueueOptions {
  fileId?: string;
  priority?: number;
  targetQueueName?: 'image-processing' | 'document-processing' | 'video-processing' | 'cleanup';
}

export async function enqueueJob(
  jobType: JobType,
  payload: JobPayload,
  opts?: EnqueueOptions
): Promise<string> {
  const jobId = crypto.randomUUID();
  const fileId = opts?.fileId || null;
  const priority = opts?.priority || 0;

  // Resolve target queue
  let queue: Queue = imageQueue;
  if (opts?.targetQueueName) {
    queue = queues[opts.targetQueueName];
  } else {
    if (jobType.startsWith('image_')) {
      queue = imageQueue;
    } else if (jobType.startsWith('pdf_') || jobType === 'extract_text') {
      queue = documentQueue;
    } else if (jobType === 'extract_metadata') {
      // In the context of video or image, we route to the appropriate queue
      // Let's check payload or default
      queue = imageQueue;
    } else if (jobType === 'cleanup') {
      queue = cleanupQueue;
    }
  }

  logger.info({ jobId, jobType, fileId, queueName: queue.name }, 'Enqueueing job');

  // 1. Save job to database with status 'queued'
  await db.insert(jobs).values({
    id: jobId,
    fileId,
    jobType,
    status: 'queued',
    priority,
    attempts: 0,
    maxAttempts: defaultJobOptions.attempts,
    payload: payload as Record<string, any>
  });

  // 2. Dispatch to BullMQ using the same pre-generated UUID as jobId
  await queue.add(jobType, payload, {
    jobId,
    priority: priority > 0 ? priority : undefined
  });

  return jobId;
}
