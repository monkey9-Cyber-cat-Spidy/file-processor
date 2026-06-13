import { Router } from 'express';
import { db } from '../../db/client';
import { files, jobs, outputs } from '../../db/schema';
import { eq, and } from 'drizzle-orm';
import { storage } from '../../storage/storage-client';
import { sseClients } from '../../queues/events';
import pino from 'pino';

const logger = pino({ name: 'status-routes' });
const router = Router();

// 1. GET /api/files/:fileId - Get file status, jobs and completed outputs
router.get('/files/:fileId', async (req, res) => {
  try {
    const { fileId } = req.params;
    
    // Fetch file record
    const [fileRecord] = await db.select().from(files).where(eq(files.id, fileId));
    if (!fileRecord) {
      return res.status(404).json({ error: 'File not found' });
    }

    // Fetch jobs for file
    const fileJobs = await db.select().from(jobs).where(eq(jobs.fileId, fileId));

    // Fetch outputs for file
    const fileOutputs = await db.select().from(outputs).where(eq(outputs.fileId, fileId));

    // Generate presigned URLs for completed outputs (1 hour expiry)
    const outputsWithUrls = await Promise.all(
      fileOutputs.map(async (out) => {
        let downloadUrl = '';
        try {
          // Resolve file download name
          const filename = pathBasename(out.storageKey);
          downloadUrl = await storage.getPresignedDownloadUrl(out.storageKey, filename, 3600);
        } catch (err) {
          logger.error({ err, key: out.storageKey }, 'Failed to generate presigned download URL for output');
        }
        return {
          outputType: out.outputType,
          downloadUrl,
          fileSize: out.fileSize,
          mimeType: out.mimeType,
          width: out.width,
          height: out.height
        };
      })
    );

    return res.status(200).json({
      fileId: fileRecord.id,
      originalName: fileRecord.originalName,
      mimeType: fileRecord.mimeType,
      fileSize: fileRecord.fileSize,
      status: fileRecord.status,
      jobs: fileJobs.map(j => ({
        jobId: j.id,
        jobType: j.jobType,
        status: j.status,
        attempts: j.attempts,
        startedAt: j.startedAt,
        completedAt: j.completedAt,
        durationMs: j.durationMs,
        error: j.errorMessage || undefined
      })),
      outputs: outputsWithUrls,
      metadata: fileRecord.metadata
    });
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching file status');
    return res.status(500).json({ error: error.message });
  }
});

// Helper function to extract base name from path (avoid node path import collision if needed)
function pathBasename(key: string): string {
  const parts = key.split('/');
  return parts[parts.length - 1] || 'download';
}

// 2. GET /api/files/:fileId/stream - SSE Endpoint for real-time updates
router.get('/files/:fileId/stream', async (req, res) => {
  const { fileId } = req.params;

  // Set headers for EventStream
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  // Query database for current state
  const [fileRecord] = await db.select().from(files).where(eq(files.id, fileId));
  if (!fileRecord) {
    res.write(`event: error\ndata: ${JSON.stringify({ error: 'File not found' })}\n\n`);
    res.end();
    return;
  }

  // Send initial state
  res.write(`event: initial_state\ndata: ${JSON.stringify({ fileId, status: fileRecord.status })}\n\n`);

  // If already finished, close right away
  if (fileRecord.status === 'completed' || fileRecord.status === 'failed' || fileRecord.status === 'expired') {
    res.end();
    return;
  }

  // Register client
  const clients = sseClients.get(fileId) || [];
  clients.push(res);
  sseClients.set(fileId, clients);

  // Remove client on close
  req.on('close', () => {
    const currentClients = sseClients.get(fileId) || [];
    const remaining = currentClients.filter(c => c !== res);
    if (remaining.length > 0) {
      sseClients.set(fileId, remaining);
    } else {
      sseClients.delete(fileId);
    }
    logger.debug({ fileId }, 'SSE connection closed by client');
  });
});

// 3. GET /api/jobs/:jobId - Return single job details + progress
router.get('/jobs/:jobId', async (req, res) => {
  try {
    const { jobId } = req.params;
    const [jobRecord] = await db.select().from(jobs).where(eq(jobs.id, jobId));
    
    if (!jobRecord) {
      return res.status(404).json({ error: 'Job not found' });
    }

    return res.status(200).json(jobRecord);
  } catch (error: any) {
    logger.error({ err: error }, 'Error fetching job status');
    return res.status(500).json({ error: error.message });
  }
});

export default router;
