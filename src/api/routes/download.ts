import { Router } from 'express';
import { db } from '../../db/client';
import { files, outputs } from '../../db/schema';
import { eq, and } from 'drizzle-orm';
import { storage } from '../../storage/storage-client';
import pino from 'pino';

const logger = pino({ name: 'download-routes' });
const router = Router();

// Helper function to extract base name from path
function pathBasename(key: string): string {
  const parts = key.split('/');
  return parts[parts.length - 1] || 'download';
}

// 1. GET /api/files/:fileId/download - Download original file
router.get('/:fileId/download', async (req, res) => {
  try {
    const { fileId } = req.params;

    const [fileRecord] = await db.select().from(files).where(eq(files.id, fileId));
    if (!fileRecord) {
      return res.status(404).json({ error: 'File not found' });
    }

    if (fileRecord.status === 'expired') {
      return res.status(410).json({ error: 'File has expired and is no longer available' });
    }

    const expiresAtMs = 3600; // 1 hour expiration
    const downloadUrl = await storage.getPresignedDownloadUrl(
      fileRecord.storageKey,
      fileRecord.originalName,
      expiresAtMs
    );

    logger.info({ fileId, originalName: fileRecord.originalName }, 'Logged download event for original file');

    return res.status(200).json({
      downloadUrl,
      expiresAt: new Date(Date.now() + expiresAtMs * 1000).toISOString(),
      filename: fileRecord.originalName
    });
  } catch (error: any) {
    logger.error({ err: error }, 'Error generating download URL for original');
    return res.status(500).json({ error: error.message });
  }
});

// 2. GET /api/files/:fileId/outputs/:outputType/download - Download processed output
router.get('/:fileId/outputs/:outputType/download', async (req, res) => {
  try {
    const { fileId, outputType } = req.params;

    // Fetch the specific output from database
    const [outputRecord] = await db
      .select()
      .from(outputs)
      .where(
        and(
          eq(outputs.fileId, fileId),
          eq(outputs.outputType, outputType)
        )
      );

    if (!outputRecord) {
      return res.status(404).json({ error: `Output of type "${outputType}" not found for this file.` });
    }

    const filename = pathBasename(outputRecord.storageKey);
    const expiresAtMs = 3600; // 1 hour
    const downloadUrl = await storage.getPresignedDownloadUrl(
      outputRecord.storageKey,
      filename,
      expiresAtMs
    );

    logger.info({ fileId, outputType }, 'Logged download event for output file');

    return res.status(200).json({
      downloadUrl,
      expiresAt: new Date(Date.now() + expiresAtMs * 1000).toISOString(),
      filename
    });
  } catch (error: any) {
    logger.error({ err: error }, 'Error generating download URL for output');
    return res.status(500).json({ error: error.message });
  }
});

export default router;
