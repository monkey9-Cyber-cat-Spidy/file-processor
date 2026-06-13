import { describe, it, expect, vi, beforeEach } from 'vitest';
import { enqueueJob } from '../src/queues/job-queue';
import { setupQueueEvents } from '../src/queues/events';

// Setup mocks
vi.mock('../src/db/client', () => {
  const mockDb = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn(),
    insert: vi.fn().mockReturnThis(),
    values: vi.fn().mockReturnThis(),
    returning: vi.fn(),
    update: vi.fn().mockReturnThis(),
    set: vi.fn().mockReturnThis()
  };
  return {
    db: mockDb,
    pgClient: { end: vi.fn() }
  };
});

vi.mock('../src/webhooks/dispatcher', () => {
  return {
    dispatchWebhook: vi.fn().mockResolvedValue(undefined)
  };
});

vi.mock('bullmq', () => {
  const MockQueue = vi.fn().mockImplementation(() => {
    return {
      add: vi.fn().mockResolvedValue({ id: 'mock-bullmq-id' }),
      name: 'mock-queue'
    };
  });
  const MockQueueEvents = vi.fn().mockImplementation(() => {
    return {
      on: vi.fn()
    };
  });
  return {
    Queue: MockQueue,
    QueueEvents: MockQueueEvents,
    Worker: vi.fn()
  };
});

import { db } from '../src/db/client';
import { dispatchWebhook } from '../src/webhooks/dispatcher';

// To test the internal event handlers, we import events file.
// Since events.ts has internal functions (not exported directly), we can either export them 
// or test their logic. Let's export or mock their triggers. 
// Wait, we can test enqueueJob directly! Let's write test cases for enqueueJob.
describe('Queue and Lifecycles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should save job to DB and add to BullMQ queue', async () => {
    const fileId = 'test-file-uuid';
    
    // Mock insert operation
    vi.mocked(db.insert).mockReturnThis();

    const jobId = await enqueueJob('generate_thumbnail', { fileId }, { fileId });

    expect(jobId).toBeDefined();
    expect(db.insert).toHaveBeenCalled();
    expect(db.values).toHaveBeenCalledWith(
      expect.objectContaining({
        fileId,
        jobType: 'generate_thumbnail',
        status: 'queued',
        priority: 0,
        attempts: 0
      })
    );
  });
});
