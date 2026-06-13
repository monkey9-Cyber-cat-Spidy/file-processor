import { StorageInterface } from './storage-interface';
import { S3Storage } from './s3-client';
import { LocalStorage } from './local-storage';

let storageInstance: StorageInterface;

export function getStorageProvider(): StorageInterface {
  if (!storageInstance) {
    const isS3Enabled = process.env.S3_ENABLED === 'true';
    if (isS3Enabled) {
      storageInstance = new S3Storage();
    } else {
      storageInstance = new LocalStorage();
    }
  }
  return storageInstance;
}

export const storage = getStorageProvider();
export * from './storage-interface';
