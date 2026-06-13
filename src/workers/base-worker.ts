import { Worker, Job } from 'bullmq';
import { redisConnection } from '../queues/job-queue';
import pino from 'pino';

export abstract class BaseWorker {
  protected worker: Worker;
  protected logger: pino.Logger;

  constructor(public readonly queueName: string, concurrency: number) {
    this.logger = pino({ name: `worker-${queueName}` });
    
    this.worker = new Worker(
      queueName,
      async (job: Job) => {
        const startTime = Date.now();
        this.logger.info({ jobId: job.id, name: job.name }, 'Job processing started');
        try {
          const result = await this.processJob(job);
          this.logger.info(
            { jobId: job.id, name: job.name, durationMs: Date.now() - startTime },
            'Job processing completed successfully'
          );
          return result;
        } catch (error: any) {
          this.logger.error(
            { jobId: job.id, name: job.name, err: error.message, durationMs: Date.now() - startTime },
            'Job processing failed'
          );
          throw error;
        }
      },
      {
        connection: redisConnection as any,
        concurrency,
        autorun: true
      }
    );

    this.worker.on('error', (err) => {
      this.logger.error({ err }, 'BullMQ worker encountered an error');
    });
  }

  abstract processJob(job: Job): Promise<any>;

  async close(): Promise<void> {
    await this.worker.close();
    this.logger.info(`Worker for queue ${this.queueName} closed`);
  }
}
