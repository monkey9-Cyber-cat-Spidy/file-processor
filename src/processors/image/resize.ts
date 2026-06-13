import sharp from 'sharp';

interface ResizeResult {
  buffer: Buffer;
  width: number;
  height: number;
  mimeType: string;
}

export async function resizeImage(
  buffer: Buffer,
  width?: number,
  height?: number,
  fit: 'cover' | 'contain' | 'inside' | 'outside' | 'fill' = 'cover',
  originalMime: string = 'image/jpeg'
): Promise<ResizeResult> {
  if (!width && !height) {
    throw new Error('At least one of width or height must be provided for resize');
  }

  const pipeline = sharp(buffer).resize(width, height, { fit });
  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });

  return {
    buffer: data,
    width: info.width,
    height: info.height,
    mimeType: originalMime
  };
}
