import { 
  S3Client, 
  PutObjectCommand, 
  GetObjectCommand, 
  DeleteObjectCommand, 
  DeleteObjectsCommand, 
  ListObjectsV2Command, 
  HeadObjectCommand 
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageInterface, StorageError } from './storage-interface';
import pino from 'pino';

const logger = pino({ name: 's3-storage' });

export class S3Storage implements StorageInterface {
  private client: S3Client;
  private bucket: string;

  constructor() {
    const endpoint = process.env.S3_ENDPOINT;
    const region = process.env.S3_REGION || 'us-east-1';
    this.bucket = process.env.S3_BUCKET || 'file-processor';

    const clientConfig: any = {
      region,
      maxAttempts: 3, // Auto-retry with backoff built-in to AWS SDK v3
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'minioadmin',
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'minioadmin'
      }
    };

    if (endpoint) {
      clientConfig.endpoint = endpoint;
      clientConfig.forcePathStyle = true; // Required for MinIO
    }

    this.client = new S3Client(clientConfig);
  }

  private wrapError(message: string, error: any): StorageError {
    logger.error({ err: error }, message);
    return new StorageError(message, error);
  }

  async uploadFile(key: string, buffer: Buffer, mimeType: string, metadata?: Record<string, string>): Promise<void> {
    const startTime = Date.now();
    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
        Metadata: metadata
      });
      await this.client.send(command);
      logger.info({ key, durationMs: Date.now() - startTime }, 'Uploaded file to S3');
    } catch (error) {
      throw this.wrapError(`Failed to upload file key: ${key}`, error);
    }
  }

  async downloadFile(key: string): Promise<Buffer> {
    const startTime = Date.now();
    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: key
      });
      const response = await this.client.send(command);
      if (!response.Body) {
        throw new Error('S3 response body is empty');
      }

      // Convert stream to Buffer
      const stream = response.Body as any;
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(chunk instanceof Buffer ? chunk : Buffer.from(chunk));
      }
      
      const buffer = Buffer.concat(chunks);
      logger.info({ key, durationMs: Date.now() - startTime }, 'Downloaded file from S3');
      return buffer;
    } catch (error) {
      throw this.wrapError(`Failed to download file key: ${key}`, error);
    }
  }

  async deleteFile(key: string): Promise<void> {
    const startTime = Date.now();
    try {
      const command = new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key
      });
      await this.client.send(command);
      logger.info({ key, durationMs: Date.now() - startTime }, 'Deleted file from S3');
    } catch (error) {
      throw this.wrapError(`Failed to delete file key: ${key}`, error);
    }
  }

  async deleteFiles(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const startTime = Date.now();
    try {
      const command = new DeleteObjectsCommand({
        Bucket: this.bucket,
        Delete: {
          Objects: keys.map(k => ({ Key: k })),
          Quiet: true
        }
      });
      await this.client.send(command);
      logger.info({ count: keys.length, durationMs: Date.now() - startTime }, 'Deleted multiple files from S3');
    } catch (error) {
      throw this.wrapError('Failed to delete files from S3', error);
    }
  }

  async getPresignedUploadUrl(key: string, mimeType: string, expiresIn: number): Promise<string> {
    try {
      const command = new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: mimeType
      });
      return await getSignedUrl(this.client, command, { expiresIn });
    } catch (error) {
      throw this.wrapError(`Failed to generate presigned upload URL for key: ${key}`, error);
    }
  }

  async getPresignedDownloadUrl(key: string, filename: string, expiresIn: number): Promise<string> {
    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${filename}"`
      });
      return await getSignedUrl(this.client, command, { expiresIn });
    } catch (error) {
      throw this.wrapError(`Failed to generate presigned download URL for key: ${key}`, error);
    }
  }

  async listFiles(prefix: string): Promise<string[]> {
    try {
      const command = new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix
      });
      const response = await this.client.send(command);
      return (response.Contents || []).map(item => item.Key).filter((k): k is string => !!k);
    } catch (error) {
      throw this.wrapError(`Failed to list files with prefix: ${prefix}`, error);
    }
  }

  async fileExists(key: string): Promise<boolean> {
    try {
      const command = new HeadObjectCommand({
        Bucket: this.bucket,
        Key: key
      });
      await this.client.send(command);
      return true;
    } catch (error: any) {
      if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) {
        return false;
      }
      throw this.wrapError(`Failed to check if file exists: ${key}`, error);
    }
  }
}
