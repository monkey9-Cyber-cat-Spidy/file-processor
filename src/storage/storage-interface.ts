export class StorageError extends Error {
  constructor(message: string, public readonly originalError?: any) {
    super(message);
    this.name = 'StorageError';
    Object.setPrototypeOf(this, StorageError.prototype);
  }
}

export interface StorageInterface {
  uploadFile(key: string, buffer: Buffer, mimeType: string, metadata?: Record<string, string>): Promise<void>;
  downloadFile(key: string): Promise<Buffer>;
  deleteFile(key: string): Promise<void>;
  deleteFiles(keys: string[]): Promise<void>;
  getPresignedUploadUrl(key: string, mimeType: string, expiresIn: number): Promise<string>;
  getPresignedDownloadUrl(key: string, filename: string, expiresIn: number): Promise<string>;
  listFiles(prefix: string): Promise<string[]>;
  fileExists(key: string): Promise<boolean>;
}
