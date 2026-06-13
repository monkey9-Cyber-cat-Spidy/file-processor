import sharp from 'sharp';

interface CompressResult {
  buffer: Buffer;
  mimeType: string;
  width: number;
  height: number;
}

export async function compressImage(buffer: Buffer, originalMime: string): Promise<CompressResult | null> {
  const image = sharp(buffer);
  const metadata = await image.metadata();
  const format = metadata.format;

  let pipeline = sharp(buffer);
  let targetMime = originalMime;

  if (format === 'jpeg' || format === 'jpg') {
    pipeline = pipeline.jpeg({ quality: 85, progressive: true });
    targetMime = 'image/jpeg';
  } else if (format === 'png') {
    pipeline = pipeline.png({ quality: 85, compressionLevel: 8 });
    targetMime = 'image/png';
  } else if (format === 'webp') {
    pipeline = pipeline.webp({ quality: 85 });
    targetMime = 'image/webp';
  } else if (format === 'avif') {
    pipeline = pipeline.avif({ quality: 85 });
    targetMime = 'image/avif';
  } else {
    // Fallback to webp compression
    pipeline = pipeline.webp({ quality: 85 });
    targetMime = 'image/webp';
  }

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });

  // Only return if compressed buffer is smaller than original
  if (data.length < buffer.length) {
    return {
      buffer: data,
      mimeType: targetMime,
      width: info.width,
      height: info.height
    };
  }

  return null;
}
