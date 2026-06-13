import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { app } from '../src/api/server';
import crypto from 'crypto';

// Setup Vitest mocks before imports
vi.mock('../src/db/client', () => {
  const mockDb = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn(),
    insert: vi.fn().mockReturnThis(),
    values: vi.fn().mockReturnThis(),
    returning: vi.fn()
  };
  return {
    db: mockDb,
    pgClient: { end: vi.fn() }
  };
});

vi.mock('../src/storage/storage-client', () => {
  return {
    storage: {
      uploadFile: vi.fn().mockResolvedValue(undefined),
      downloadFile: vi.fn().mockResolvedValue(Buffer.from('test')),
      fileExists: vi.fn().mockResolvedValue(true),
      getPresignedUploadUrl: vi.fn().mockResolvedValue('http://mock-presigned-upload-url'),
      getPresignedDownloadUrl: vi.fn().mockResolvedValue('http://mock-presigned-download-url'),
      listFiles: vi.fn().mockResolvedValue([]),
      deleteFile: vi.fn().mockResolvedValue(undefined)
    }
  };
});

vi.mock('../src/queues/job-queue', () => {
  return {
    enqueueJob: vi.fn().mockResolvedValue('mock-job-id'),
    imageQueue: {},
    documentQueue: {},
    videoQueue: {},
    cleanupQueue: {}
  };
});

// Import mocked entities for assertions
import { db } from '../src/db/client';
import { storage } from '../src/storage/storage-client';
import { enqueueJob } from '../src/queues/job-queue';

describe('Upload Endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should successfully upload a valid JPEG and queue processing jobs', async () => {
    const fileBuffer = Buffer.from('fake-jpeg-data');
    const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // 1. Mock DB select for deduplication (return empty array = no duplicate)
    vi.mocked(db.where).mockResolvedValueOnce([]);

    // 2. Mock DB insert
    const mockFileRecord = {
      id: 'mock-file-uuid',
      originalName: 'test.jpg',
      mimeType: 'image/jpeg',
      fileSize: fileBuffer.length,
      createdAt: new Date().toISOString()
    };
    vi.mocked(db.returning).mockResolvedValueOnce([mockFileRecord]);

    const res = await request(app)
      .post('/api/files')
      .attach('file', fileBuffer, 'test.jpg');

    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('fileId');
    expect(res.body.originalName).toBe('test.jpg');
    expect(res.body.status).toBe('pending');
    expect(res.body.jobs).toHaveLength(3); // metadata, thumbnail, compress
    
    expect(storage.uploadFile).toHaveBeenCalled();
    expect(enqueueJob).toHaveBeenCalledTimes(3);
  });

  it('should reject unsupported file extensions (415 Unsupported Media Type)', async () => {
    const fileBuffer = Buffer.from('executable-binary');
    const res = await request(app)
      .post('/api/files')
      .attach('file', fileBuffer, 'test.exe');

    expect(res.status).toBe(415);
    expect(res.body.error).toContain('Unsupported Media Type');
  });

  it('should detect duplicate uploads and return 409 Conflict', async () => {
    const fileBuffer = Buffer.from('duplicate-file-data');
    const hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');

    // Mock DB select to return an existing completed file
    const existingFile = {
      id: 'existing-uuid',
      originalName: 'original.jpg',
      mimeType: 'image/jpeg',
      fileSize: fileBuffer.length,
      fileHash: hash,
      status: 'completed'
    };
    vi.mocked(db.where).mockResolvedValueOnce([existingFile]);

    const res = await request(app)
      .post('/api/files')
      .attach('file', fileBuffer, 'duplicate.jpg');

    expect(res.status).toBe(409);
    expect(res.body.message).toContain('already exists');
    expect(res.body.file.id).toBe('existing-uuid');
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  it('should reject files exceeding the category limit (413 Payload Too Large)', async () => {
    // Generate a buffer larger than 50MB (image limit)
    const largeBuffer = Buffer.alloc(51 * 1024 * 1024);

    const res = await request(app)
      .post('/api/files')
      .attach('file', largeBuffer, 'huge-image.jpg');

    expect(res.status).toBe(413);
    expect(res.body.error).toContain('Payload Too Large');
  });
});
