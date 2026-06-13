import ffmpeg from 'fluent-ffmpeg';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

export interface VideoMetadata {
  duration?: number;
  bitrate?: number;
  codec?: string;
  width?: number;
  height?: number;
  fps?: number;
  audio_codec?: string;
}

export async function extractVideoMetadata(buffer: Buffer): Promise<VideoMetadata> {
  const tempDir = os.tmpdir();
  const id = crypto.randomUUID();
  const tempPath = path.join(tempDir, `video_${id}.mp4`);

  await fs.writeFile(tempPath, buffer);

  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(tempPath, async (err, metadata) => {
      // Clean up temp file
      await fs.unlink(tempPath).catch(() => {});

      if (err) {
        return reject(err);
      }

      const videoStream = metadata.streams.find(s => s.codec_type === 'video');
      const audioStream = metadata.streams.find(s => s.codec_type === 'audio');

      let fps: number | undefined;
      if (videoStream && videoStream.avg_frame_rate) {
        const parts = videoStream.avg_frame_rate.split('/');
        if (parts.length === 2) {
          const num = parseFloat(parts[0]);
          const den = parseFloat(parts[1]);
          if (den > 0) {
            fps = Math.round((num / den) * 100) / 100;
          }
        } else {
          fps = parseFloat(videoStream.avg_frame_rate) || undefined;
        }
      }

      const duration = metadata.format.duration ? parseFloat(metadata.format.duration.toString()) : undefined;
      const bitrate = metadata.format.bit_rate ? parseInt(metadata.format.bit_rate.toString(), 10) : undefined;

      resolve({
        duration,
        bitrate,
        codec: videoStream?.codec_name,
        width: videoStream?.width,
        height: videoStream?.height,
        fps,
        audio_codec: audioStream?.codec_name
      });
    });
  });
}
