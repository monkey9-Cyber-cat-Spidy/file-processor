import { Job } from 'bullmq';
import { BaseWorker } from './base-worker';
import { db } from '../db/client';
import { files, outputs } from '../db/schema';
import { eq, and } from 'drizzle-orm';
import { storage } from '../storage/storage-client';
import { generateThumbnails } from '../processors/image/thumbnail';
import { compressImage } from '../processors/image/compress';
import { convertFormat } from '../processors/image/convert';
import { addWatermark } from '../processors/image/watermark';
import sharp from 'sharp';
import path from 'path';

export class ImageWorker extends BaseWorker {
  constructor() {
    super('image-processing', 5); // Concurrency 5
  }

  async processJob(job: Job): Promise<any> {
    const fileId = job.data.fileId || job.data.payload?.fileId; 
    // BullMQ job payload structure can vary, let's extract the fileId safely
    const actualFileId = fileId || job.data.fileId;
    if (!actualFileId) {
      throw new Error(`Job ${job.id} is missing fileId`);
    }

    // 1. Fetch file record from Database
    const [fileRecord] = await db.select().from(files).where(eq(files.id, actualFileId));
    if (!fileRecord) {
      throw new Error(`File record not found for ID: ${actualFileId}`);
    }

    // 2. Download original file buffer from storage
    const buffer = await storage.downloadFile(fileRecord.storageKey);
    const parentFolderKey = path.dirname(fileRecord.storageKey);

    switch (job.name) {
      case 'generate_thumbnail': {
        const thumbResults = await generateThumbnails(buffer);
        const savedOutputs = [];

        for (const thumb of thumbResults) {
          const thumbKey = `${parentFolderKey}/thumbnail_${thumb.size}_${path.basename(fileRecord.storageKey, path.extname(fileRecord.storageKey))}.webp`;
          
          // Upload to storage
          await storage.uploadFile(thumbKey, thumb.buffer, thumb.mimeType);

          // Idempotency: Remove existing output with same type for this file
          await db.delete(outputs).where(
            and(
              eq(outputs.fileId, fileRecord.id),
              eq(outputs.outputType, `thumbnail_${thumb.size}`)
            )
          );

          // Save output record
          const [saved] = await db.insert(outputs).values({
            jobId: job.id!,
            fileId: fileRecord.id,
            outputType: `thumbnail_${thumb.size}`,
            storageKey: thumbKey,
            fileSize: thumb.buffer.length,
            mimeType: thumb.mimeType,
            width: thumb.width,
            height: thumb.height
          }).returning();

          savedOutputs.push(saved);
        }

        return { outputs: savedOutputs };
      }

      case 'image_compress': {
        const compressResult = await compressImage(buffer, fileRecord.mimeType);
        if (!compressResult) {
          return { compressed: false, reason: 'Compressed size is not smaller than original' };
        }

        const ext = path.extname(fileRecord.storageKey);
        const compKey = `${parentFolderKey}/compressed_${path.basename(fileRecord.storageKey, ext)}${ext}`;
        
        await storage.uploadFile(compKey, compressResult.buffer, compressResult.mimeType);

        await db.delete(outputs).where(
          and(
            eq(outputs.fileId, fileRecord.id),
            eq(outputs.outputType, 'compressed')
          )
        );

        const [saved] = await db.insert(outputs).values({
          jobId: job.id!,
          fileId: fileRecord.id,
          outputType: 'compressed',
          storageKey: compKey,
          fileSize: compressResult.buffer.length,
          mimeType: compressResult.mimeType,
          width: compressResult.width,
          height: compressResult.height
        }).returning();

        return { outputs: [saved] };
      }

      case 'extract_metadata': {
        const metadata = await sharp(buffer).metadata();
        
        // Exclude binary exif data entirely to strip GPS/sensitive device tags for privacy
        const sanitizedMetadata = {
          width: metadata.width,
          height: metadata.height,
          format: metadata.format,
          space: metadata.space,
          channels: metadata.channels,
          hasAlpha: metadata.hasAlpha,
          density: metadata.density,
          exif: undefined // GPS / EXIF data stripped
        };

        // Update file metadata in DB
        await db
          .update(files)
          .set({
            metadata: sanitizedMetadata,
            updatedAt: new Date()
          })
          .where(eq(files.id, fileRecord.id));

        return sanitizedMetadata;
      }

      case 'image_convert': {
        const targetFormat = job.data.targetFormat;
        const quality = job.data.quality;
        if (!targetFormat) {
          throw new Error('Target format is required for image_convert');
        }

        const convertResult = await convertFormat(buffer, targetFormat, quality);
        const convKey = `${parentFolderKey}/converted_${path.basename(fileRecord.storageKey, path.extname(fileRecord.storageKey))}.${targetFormat}`;
        
        await storage.uploadFile(convKey, convertResult.buffer, convertResult.mimeType);

        await db.delete(outputs).where(
          and(
            eq(outputs.fileId, fileRecord.id),
            eq(outputs.outputType, `converted_${targetFormat}`)
          )
        );

        const [saved] = await db.insert(outputs).values({
          jobId: job.id!,
          fileId: fileRecord.id,
          outputType: `converted_${targetFormat}`,
          storageKey: convKey,
          fileSize: convertResult.buffer.length,
          mimeType: convertResult.mimeType,
          width: convertResult.width,
          height: convertResult.height
        }).returning();

        return { outputs: [saved] };
      }

      case 'image_watermark': {
        const text = job.data.text;
        const position = job.data.position || 'center';
        const opacity = job.data.opacity || 0.5;

        if (!text) {
          throw new Error('Watermark text is required');
        }

        const watermarkResult = await addWatermark(buffer, text, position, opacity, fileRecord.mimeType);
        
        const ext = path.extname(fileRecord.storageKey);
        const wmKey = `${parentFolderKey}/watermarked_${path.basename(fileRecord.storageKey, ext)}${ext}`;

        await storage.uploadFile(wmKey, watermarkResult.buffer, watermarkResult.mimeType);

        await db.delete(outputs).where(
          and(
            eq(outputs.fileId, fileRecord.id),
            eq(outputs.outputType, 'watermark')
          )
        );

        const [saved] = await db.insert(outputs).values({
          jobId: job.id!,
          fileId: fileRecord.id,
          outputType: 'watermark',
          storageKey: wmKey,
          fileSize: watermarkResult.buffer.length,
          mimeType: watermarkResult.mimeType,
          width: watermarkResult.width,
          height: watermarkResult.height
        }).returning();

        return { outputs: [saved] };
      }

      default:
        throw new Error(`Unsupported image-processing job type: ${job.name}`);
    }
  }
}
