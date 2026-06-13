import { Job } from 'bullmq';
import { BaseWorker } from './base-worker';
import { db } from '../db/client';
import { files, outputs } from '../db/schema';
import { eq, and } from 'drizzle-orm';
import { storage } from '../storage/storage-client';
import { compressPdf } from '../processors/document/pdf-compress';
import { extractPdfText } from '../processors/document/extract-text';
import { convertPdfToImages } from '../processors/document/pdf-to-images';
import path from 'path';

export class DocumentWorker extends BaseWorker {
  constructor() {
    super('document-processing', 2); // Concurrency 2 (CPU-heavy)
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
      case 'pdf_compress': {
        const compressedBuffer = await compressPdf(buffer);
        if (!compressedBuffer) {
          return { compressed: false, reason: 'Compressed size is not smaller than original or compression failed' };
        }

        const compKey = `${parentFolderKey}/compressed_${path.basename(fileRecord.storageKey)}`;
        
        await storage.uploadFile(compKey, compressedBuffer, 'application/pdf');

        // Delete existing compressed output
        await db.delete(outputs).where(
          and(
            eq(outputs.fileId, fileRecord.id),
            eq(outputs.outputType, 'compressed')
          )
        );

        // Save output record
        const [saved] = await db.insert(outputs).values({
          jobId: job.id!,
          fileId: fileRecord.id,
          outputType: 'compressed',
          storageKey: compKey,
          fileSize: compressedBuffer.length,
          mimeType: 'application/pdf'
        }).returning();

        return { outputs: [saved] };
      }

      case 'extract_text': {
        const result = await extractPdfText(buffer);

        // Fetch current metadata to merge
        const currentMetadata = fileRecord.metadata || {};
        const updatedMetadata = {
          ...currentMetadata,
          text_preview: result.text_preview,
          pages: result.pages
        };

        // Update database
        await db
          .update(files)
          .set({
            metadata: updatedMetadata,
            updatedAt: new Date()
          })
          .where(eq(files.id, fileRecord.id));

        return result;
      }

      case 'pdf_to_images': {
        const pages = job.data.pages || 'all';
        const format = job.data.format || 'png';
        const dpi = job.data.dpi || 150;

        const imgResults = await convertPdfToImages(buffer, pages, format, dpi);
        const savedOutputs = [];

        for (const img of imgResults) {
          const imgKey = `${parentFolderKey}/page_${img.pageNumber}.${format}`;
          
          await storage.uploadFile(imgKey, img.buffer, img.mimeType);

          // Clean up any existing record for this specific page number
          const pageType = `page_${img.pageNumber}`;
          await db.delete(outputs).where(
            and(
              eq(outputs.fileId, fileRecord.id),
              eq(outputs.outputType, pageType)
            )
          );

          const [saved] = await db.insert(outputs).values({
            jobId: job.id!,
            fileId: fileRecord.id,
            outputType: pageType,
            storageKey: imgKey,
            fileSize: img.buffer.length,
            mimeType: img.mimeType
          }).returning();

          savedOutputs.push(saved);
        }

        return { outputs: savedOutputs };
      }

      default:
        throw new Error(`Unsupported document-processing job type: ${job.name}`);
    }
  }
}
