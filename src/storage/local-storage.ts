import { StorageInterface, StorageError } from './storage-interface';
import fs from 'fs/promises';
import path from 'path';
import jwt from 'jsonwebtoken';
import pino from 'pino';

const logger = pino({ name: 'local-storage' });

export class LocalStorage implements StorageInterface {
  private baseDir: string;
  private jwtSecret: string;
  private serverUrl: string;

  constructor() {
    this.baseDir = path.resolve(process.cwd(), 'uploads');
    this.jwtSecret = process.env.JWT_SECRET || 'super-secret-jwt-key-for-local-presigned-urls-and-auth';
    const port = process.env.PORT || '3000';
    this.serverUrl = `http://localhost:${port}`;
  }

  private getAbsolutePath(key: string): string {
    // Prevent directory traversal attacks
    const resolvedPath = path.resolve(this.baseDir, key);
    if (!resolvedPath.startsWith(this.baseDir)) {
      throw new Error('Directory traversal attempt detected');
    }
    return resolvedPath;
  }

  private wrapError(message: string, error: any): StorageError {
    logger.error({ err: error }, message);
    return new StorageError(message, error);
  }

  async uploadFile(key: string, buffer: Buffer, mimeType: string, metadata?: Record<string, string>): Promise<void> {
    const startTime = Date.now();
    try {
      const filePath = this.getAbsolutePath(key);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, buffer);
      logger.info({ key, durationMs: Date.now() - startTime }, 'Uploaded file to local disk');
    } catch (error) {
      throw this.wrapError(`Failed to save file locally: ${key}`, error);
    }
  }

  async downloadFile(key: string): Promise<Buffer> {
    const startTime = Date.now();
    try {
      const filePath = this.getAbsolutePath(key);
      const buffer = await fs.readFile(filePath);
      logger.info({ key, durationMs: Date.now() - startTime }, 'Downloaded file from local disk');
      return buffer;
    } catch (error) {
      throw this.wrapError(`Failed to read file locally: ${key}`, error);
    }
  }

  async deleteFile(key: string): Promise<void> {
    const startTime = Date.now();
    try {
      const filePath = this.getAbsolutePath(key);
      await fs.unlink(filePath);
      logger.info({ key, durationMs: Date.now() - startTime }, 'Deleted file from local disk');
    } catch (error: any) {
      if (error.code !== 'ENOENT') {
        throw this.wrapError(`Failed to delete file locally: ${key}`, error);
      }
    }
  }

  async deleteFiles(keys: string[]): Promise<void> {
    const startTime = Date.now();
    try {
      for (const key of keys) {
        await this.deleteFile(key);
      }
      logger.info({ count: keys.length, durationMs: Date.now() - startTime }, 'Deleted multiple files from local disk');
    } catch (error) {
      throw this.wrapError('Failed to delete multiple files locally', error);
    }
  }

  async getPresignedUploadUrl(key: string, mimeType: string, expiresIn: number): Promise<string> {
    // Generate a temporary JWT for upload
    const token = jwt.sign({ key, action: 'upload', mimeType }, this.jwtSecret, { expiresIn });
    return `${this.serverUrl}/api/files/upload/local?key=${encodeURIComponent(key)}&token=${token}`;
  }

  async getPresignedDownloadUrl(key: string, filename: string, expiresIn: number): Promise<string> {
    // Generate a temporary JWT for download
    const token = jwt.sign({ key, action: 'download', filename }, this.jwtSecret, { expiresIn });
    // Keep exact format requested: http://localhost:3000/files/{key}?token={signed_jwt}
    return `${this.serverUrl}/files/${key}?token=${token}`;
  }

  async listFiles(prefix: string): Promise<string[]> {
    try {
      const results: string[] = [];
      const dirToScan = path.join(this.baseDir, prefix);
      
      const exists = await fs.access(dirToScan).then(() => true).catch(() => false);
      if (!exists) return [];

      const scan = async (currentDir: string) => {
        const entries = await fs.readdir(currentDir, { withFileTypes: true });
        for (const entry of entries) {
          const fullPath = path.join(currentDir, entry.name);
          if (entry.isDirectory()) {
            await scan(fullPath);
          } else {
            // Convert back to relative key format with forward slashes
            const relPath = path.relative(this.baseDir, fullPath).replace(/\\/g, '/');
            results.push(relPath);
          }
        }
      };

      await scan(this.baseDir);
      return results.filter(k => k.startsWith(prefix));
    } catch (error) {
      throw this.wrapError(`Failed to list local files for prefix: ${prefix}`, error);
    }
  }

  async fileExists(key: string): Promise<boolean> {
    try {
      const filePath = this.getAbsolutePath(key);
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }
}
