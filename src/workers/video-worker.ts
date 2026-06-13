import { Job } from 'bullmq';
import { BaseWorker } from './base-worker';
import { db } from '../db/client';
import { files, outputs } from '../db/schema';
import { eq, and } from 'drizzle-orm';
import { storage } from '../storage/storage-client';
import { extractVideoMetadata } from '../processors/video/extract-metadata';
import { generateVideoThumbnail } from '../processors/video/generate-thumbnail';
import path from 'path';

export class VideoWorker extends BaseWorker {
  constructor() {
    super('video-processing', 1); // Concurrency 1 (Very CPU-heavy)
  }

  async processJob(job: Job): Promise<any> {
    const fileId = job.data.fileId || job.data.payload?.fileId;
    const actualFileId = fileId || job.data.fileId;
    if (!actualFileId) {
      throw new Error(`Job ${job.id} is missing fileId`);
    }

    // 1. Fetch file record
    const [fileRecord] = await db.select().from(files).where(eq(files.id, actualFileId));
    if (!fileRecord) {
      throw new Error(`File record not found for ID: ${actualFileId}`);
    }

    // 2. Download original file
    const buffer = await storage.downloadFile(fileRecord.storageKey);
    const parentFolderKey = path.dirname(fileRecord.storageKey);

    switch (job.name) {
      case 'extract_metadata': {
        const metadataResult = await extractVideoMetadata(buffer);
        
        // Merge with existing metadata
        const currentMetadata = fileRecord.metadata || {};
        const updatedMetadata = {
          ...currentMetadata,
          ...metadataResult
        };

        // Update database
        await db
          .update(files)
          .set({
            metadata: updatedMetadata,
            updatedAt: new Date()
          })
          .where(eq(files.id, fileRecord.id));

        return metadataResult;
      }

      case 'generate_thumbnail': {
        const thumbResult = await generateVideoThumbnail(buffer);
        const thumbKey = `${parentFolderKey}/thumbnail_video.jpg`;

        await storage.uploadFile(thumbKey, thumbResult.buffer, 'image/jpeg');

        // Clean up any existing thumbnail output record for this file
        await db.delete(outputs).where(
          and(
            eq(outputs.fileId, fileRecord.id),
            eq(outputs.outputType, 'thumbnail')
          )
        );

        // Save output record
        const [saved] = await db.insert(outputs).values({
          jobId: job.id!,
          fileId: fileRecord.id,
          outputType: 'thumbnail',
          storageKey: thumbKey,
          fileSize: thumbResult.buffer.length,
          mimeType: 'image/jpeg',
          width: thumbResult.width,
          height: thumbResult.height
        }).returning();

        return { outputs: [saved] };
      }

      default:
        throw new Error(`Unsupported video-processing job type: ${job.name}`);
    }
  }
}
