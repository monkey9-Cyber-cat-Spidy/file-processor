import { Router, Response } from 'express';
import multer from 'multer';
import crypto from 'crypto';
import path from 'path';
import { db } from '../../db/client';
import { files, jobs } from '../../db/schema';
import { eq, and } from 'drizzle-orm';
import { storage } from '../../storage/storage-client';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth';
import { uploadLimiterMiddleware, getFileTypeInfo } from '../middleware/upload-limiter';
import { enqueueJob } from '../../queues/job-queue';
import { JobType } from '../../types';
import jwt from 'jsonwebtoken';

const router = Router();

// Multer in-memory storage (file size limit is enforced by uploadLimiterMiddleware)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024 // 100MB memory cap for single multipart uploads
  }
});

// Helper to calculate file expiry
function getExpiryDate(): Date {
  const days = parseInt(process.env.FILE_EXPIRY_DAYS || '7', 10);
  const expiry = new Date();
  expiry.setDate(expiry.getDate() + days);
  return expiry;
}

// Helper to determine and queue appropriate auto jobs
export async function triggerAutoJobs(
  fileId: string,
  mimeType: string,
  filename: string
): Promise<{ jobId: string; jobType: JobType; status: 'queued' }[]> {
  const fileInfo = getFileTypeInfo(mimeType, filename);
  const queuedJobs: { jobId: string; jobType: JobType; status: 'queued' }[] = [];

  const add = async (jobType: JobType, queueOverride?: 'image-processing' | 'document-processing' | 'video-processing' | 'cleanup') => {
    const jobId = await enqueueJob(
      jobType,
      { fileId },
      { fileId, targetQueueName: queueOverride }
    );
    queuedJobs.push({ jobId, jobType, status: 'queued' });
  };

  if (fileInfo?.category === 'image') {
    await add('extract_metadata', 'image-processing');
    await add('generate_thumbnail', 'image-processing');
    await add('image_compress', 'image-processing');
  } else if (fileInfo?.category === 'document') {
    await add('extract_text', 'document-processing');
    if (mimeType === 'application/pdf' || filename.toLowerCase().endsWith('.pdf')) {
      await add('pdf_compress', 'document-processing');
    }
  } else if (fileInfo?.category === 'video') {
    await add('extract_metadata', 'video-processing');
    await add('generate_thumbnail', 'video-processing');
  }

  return queuedJobs;
}

// 1. POST /api/files/upload - Single File Multipart Upload
router.post(
  '/',
  authMiddleware,
  upload.single('file'),
  uploadLimiterMiddleware,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }

      const buffer = req.file.buffer;
      const originalName = req.file.originalname;
      const mimeType = req.file.mimetype;
      const fileSize = req.file.size;

      // Compute SHA-256 hash
      const hash = crypto.createHash('sha256').update(buffer).digest('hex');

      // Check deduplication (excluding expired files)
      const [existingFile] = await db
        .select()
        .from(files)
        .where(
          and(
            eq(files.fileHash, hash),
            eq(files.status, 'completed')
          )
        );

      if (existingFile) {
        return res.status(409).json({
          message: 'File with matching hash already exists.',
          file: existingFile
        });
      }

      // Generate storage key: {year}/{month}/{uuid}/{original_filename}
      const year = new Date().getFullYear();
      const month = String(new Date().getMonth() + 1).padStart(2, '0');
      const uuid = crypto.randomUUID();
      const cleanFileName = encodeURIComponent(originalName.replace(/\s+/g, '_'));
      const storageKey = `${year}/${month}/${uuid}/${cleanFileName}`;
      const bucket = process.env.S3_BUCKET || 'file-processor';

      // Upload to Storage
      await storage.uploadFile(storageKey, buffer, mimeType);

      // Save record in DB
      const expiresAt = getExpiryDate();
      const [fileRecord] = await db
        .insert(files)
        .values({
          id: uuid,
          originalName,
          storageKey,
          storageBucket: bucket,
          mimeType,
          fileSize,
          fileHash: hash,
          uploadedBy: req.userId || 'anonymous',
          status: 'pending',
          expiresAt
        })
        .returning();

      // Trigger processing jobs
      const jobsList = await triggerAutoJobs(fileRecord.id, mimeType, originalName);

      return res.status(201).json({
        fileId: fileRecord.id,
        originalName: fileRecord.originalName,
        mimeType: fileRecord.mimeType,
        fileSize: fileRecord.fileSize,
        status: 'pending',
        jobs: jobsList,
        uploadedAt: fileRecord.createdAt
      });
    } catch (error: any) {
      console.error('Multipart upload error:', error);
      return res.status(500).json({ error: error.message || 'Internal Server Error' });
    }
  }
);

// 2. POST /api/files/upload/url - Generate Presigned PUT URL
router.post(
  '/upload/url',
  authMiddleware,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const { filename, mimeType, fileSize } = req.body;

      if (!filename || !mimeType || fileSize === undefined) {
        return res.status(400).json({ error: 'Missing required parameters: filename, mimeType, fileSize' });
      }

      const fileInfo = getFileTypeInfo(mimeType, filename);
      if (!fileInfo) {
        return res.status(415).json({ error: 'Unsupported media type' });
      }

      if (fileSize > fileInfo.maxSize) {
        return res.status(413).json({ error: `File size exceeds limit for ${fileInfo.category}` });
      }

      const year = new Date().getFullYear();
      const month = String(new Date().getMonth() + 1).padStart(2, '0');
      const uuid = crypto.randomUUID();
      const cleanFileName = encodeURIComponent(filename.replace(/\s+/g, '_'));
      const storageKey = `${year}/${month}/${uuid}/${cleanFileName}`;
      const bucket = process.env.S3_BUCKET || 'file-processor';

      // 15-minute expiry
      const expiresAtMs = 15 * 60;
      const uploadUrl = await storage.getPresignedUploadUrl(storageKey, mimeType, expiresAtMs);

      // Save record in DB
      const expiresAt = getExpiryDate();
      await db.insert(files).values({
        id: uuid,
        originalName: filename,
        storageKey,
        storageBucket: bucket,
        mimeType,
        fileSize,
        fileHash: 'TBD', // To be computed/updated upon confirm or after client upload
        uploadedBy: req.userId || 'anonymous',
        status: 'pending',
        expiresAt
      });

      return res.status(200).json({
        uploadUrl,
        fileId: uuid,
        expiresAt: new Date(Date.now() + expiresAtMs * 1000).toISOString()
      });
    } catch (error: any) {
      console.error('Presigned URL error:', error);
      return res.status(500).json({ error: error.message });
    }
  }
);

// Local upload handler for local fallback simulation
router.put(
  '/upload/local',
  async (req, res) => {
    try {
      const { key, token } = req.query;
      if (!key || !token) {
        return res.status(400).json({ error: 'Missing key or token' });
      }

      const secret = process.env.JWT_SECRET || 'super-secret-jwt-key-for-local-presigned-urls-and-auth';
      const decoded = jwt.verify(token as string, secret) as { key: string; action: string };
      
      if (decoded.action !== 'upload' || decoded.key !== key) {
        return res.status(403).json({ error: 'Invalid token action' });
      }

      // Collect raw buffer
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', async () => {
        const buffer = Buffer.concat(chunks);
        await storage.uploadFile(key as string, buffer, req.headers['content-type'] || 'application/octet-stream');
        return res.status(200).json({ success: true });
      });
    } catch (error: any) {
      return res.status(403).json({ error: 'Invalid or expired upload token' });
    }
  }
);

// 3. POST /api/files/:fileId/confirm - Confirm direct upload and trigger jobs
router.post(
  '/:fileId/confirm',
  async (req, res) => {
    try {
      const { fileId } = req.params;
      
      const [fileRecord] = await db.select().from(files).where(eq(files.id, fileId));
      if (!fileRecord) {
        return res.status(404).json({ error: 'File record not found' });
      }

      const exists = await storage.fileExists(fileRecord.storageKey);
      if (!exists) {
        return res.status(400).json({ error: 'File does not exist in storage' });
      }

      // Compute hash if local storage, or fallback to dummy since client uploads it.
      // In production, we'd trigger a job to compute the hash or read it from S3 metadata.
      // Let's download a small chunk or full file to calculate hash for deduplication
      const buffer = await storage.downloadFile(fileRecord.storageKey);
      const hash = crypto.createHash('sha256').update(buffer).digest('hex');

      // Update hash in DB
      await db
        .update(files)
        .set({ fileHash: hash })
        .where(eq(files.id, fileId));

      // Trigger jobs
      const jobsList = await triggerAutoJobs(fileId, fileRecord.mimeType, fileRecord.originalName);

      return res.status(200).json({
        fileId,
        status: 'pending',
        jobs: jobsList
      });
    } catch (error: any) {
      console.error('Confirm error:', error);
      return res.status(500).json({ error: error.message });
    }
  }
);

// 4. POST /api/files/upload/batch - Batch Upload up to 20 files
router.post(
  '/upload/batch',
  authMiddleware,
  upload.array('files', 20),
  uploadLimiterMiddleware,
  async (req: AuthenticatedRequest, res: Response) => {
    const filesUploaded = req.files as Express.Multer.File[];
    if (!filesUploaded || filesUploaded.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' });
    }

    const results = [];

    for (const file of filesUploaded) {
      try {
        const buffer = file.buffer;
        const originalName = file.originalname;
        const mimeType = file.mimetype;
        const fileSize = file.size;

        const hash = crypto.createHash('sha256').update(buffer).digest('hex');

        // Check deduplication
        const [existingFile] = await db
          .select()
          .from(files)
          .where(
            and(
              eq(files.fileHash, hash),
              eq(files.status, 'completed')
            )
          );

        if (existingFile) {
          results.push({
            status: 409,
            originalName,
            message: 'Duplicate file detected',
            file: existingFile
          });
          continue;
        }

        const year = new Date().getFullYear();
        const month = String(new Date().getMonth() + 1).padStart(2, '0');
        const uuid = crypto.randomUUID();
        const cleanFileName = encodeURIComponent(originalName.replace(/\s+/g, '_'));
        const storageKey = `${year}/${month}/${uuid}/${cleanFileName}`;
        const bucket = process.env.S3_BUCKET || 'file-processor';

        await storage.uploadFile(storageKey, buffer, mimeType);

        const expiresAt = getExpiryDate();
        const [fileRecord] = await db
          .insert(files)
          .values({
            id: uuid,
            originalName,
            storageKey,
            storageBucket: bucket,
            mimeType,
            fileSize,
            fileHash: hash,
            uploadedBy: req.userId || 'anonymous',
            status: 'pending',
            expiresAt
          })
          .returning();

        const jobsList = await triggerAutoJobs(fileRecord.id, mimeType, originalName);

        results.push({
          status: 201,
          fileId: fileRecord.id,
          originalName: fileRecord.originalName,
          mimeType: fileRecord.mimeType,
          fileSize: fileRecord.fileSize,
          jobs: jobsList
        });
      } catch (err: any) {
        results.push({
          status: 500,
          originalName: file.originalname,
          error: err.message
        });
      }
    }

    return res.status(207).json(results); // Multi-status response
  }
);

export default router;
