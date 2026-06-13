import sharp from 'sharp';

interface ConvertResult {
  buffer: Buffer;
  mimeType: string;
  width: number;
  height: number;
}

export async function convertFormat(
  buffer: Buffer,
  targetFormat: 'webp' | 'png' | 'jpeg' | 'avif',
  quality?: number
): Promise<ConvertResult> {
  let pipeline = sharp(buffer);
  let mimeType = `image/${targetFormat}`;
  
  if (targetFormat === 'jpeg') {
    pipeline = pipeline.jpeg({ quality: quality ?? 85 });
  } else if (targetFormat === 'png') {
    pipeline = pipeline.png({ quality: quality ?? 85 });
  } else if (targetFormat === 'webp') {
    pipeline = pipeline.webp({ quality: quality ?? 85 });
  } else if (targetFormat === 'avif') {
    pipeline = pipeline.avif({ quality: quality ?? 85 });
  } else {
    throw new Error(`Unsupported convert target format: ${targetFormat}`);
  }

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });

  return {
    buffer: data,
    mimeType,
    width: info.width,
    height: info.height
  };
}
