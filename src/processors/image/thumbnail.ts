import sharp from 'sharp';

interface ThumbnailResult {
  size: 'sm' | 'md' | 'lg';
  buffer: Buffer;
  mimeType: string;
  width: number;
  height: number;
}

export async function generateThumbnails(buffer: Buffer): Promise<ThumbnailResult[]> {
  const sizes = [
    { name: 'sm' as const, width: 150, height: 150, fit: 'cover' as const },
    { name: 'md' as const, width: 400, height: 400, fit: 'cover' as const },
    { name: 'lg' as const, width: 800, height: 800, fit: 'inside' as const }
  ];

  const results: ThumbnailResult[] = [];

  for (const size of sizes) {
    let pipeline = sharp(buffer).resize(size.width, size.height, { fit: size.fit });
    
    // Convert all thumbnails to WebP for best compression/performance
    pipeline = pipeline.toFormat('webp', { quality: 80 });

    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });

    results.push({
      size: size.name,
      buffer: data,
      mimeType: 'image/webp',
      width: info.width,
      height: info.height
    });
  }

  return results;
}
