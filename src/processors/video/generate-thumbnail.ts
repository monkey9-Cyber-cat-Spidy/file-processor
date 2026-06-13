import ffmpeg from 'fluent-ffmpeg';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import { extractVideoMetadata } from './extract-metadata';

export async function generateVideoThumbnail(buffer: Buffer): Promise<{ buffer: Buffer; width?: number; height?: number }> {
  const tempDir = os.tmpdir();
  const id = crypto.randomUUID();
  const tempPath = path.join(tempDir, `video_${id}.mp4`);
  const outputPath = path.join(tempDir, `thumb_${id}.jpg`);

  await fs.writeFile(tempPath, buffer);

  try {
    // Probing duration
    const metadata = await extractVideoMetadata(buffer).catch(() => ({ duration: 0, width: 800, height: 600 }));
    const duration = metadata.duration || 10; // Default to 10 seconds if parsing fails
    const time = duration * 0.10; // 10% of duration

    await new Promise<void>((resolve, reject) => {
      ffmpeg(tempPath)
        .seekInput(time)
        .frames(1)
        .output(outputPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run();
    });

    const thumbnailBuffer = await fs.readFile(outputPath);
    return {
      buffer: thumbnailBuffer,
      width: metadata.width,
      height: metadata.height
    };
  } finally {
    // Cleanup temporary files
    await fs.unlink(tempPath).catch(() => {});
    await fs.unlink(outputPath).catch(() => {});
  }
}
