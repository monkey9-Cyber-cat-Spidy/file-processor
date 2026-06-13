import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import sharp from 'sharp';
import { generateThumbnails } from '../src/processors/image/thumbnail';
import { compressImage } from '../src/processors/image/compress';
import { convertFormat } from '../src/processors/image/convert';
import { addWatermark } from '../src/processors/image/watermark';

const fixtureDir = path.resolve(process.cwd(), 'tests', 'fixtures');
const testImgPath = path.join(fixtureDir, 'test.jpg');

describe('Image Processors', () => {
  beforeAll(async () => {
    await fs.mkdir(fixtureDir, { recursive: true });
    // Generate a 100x100 red JPEG for testing
    const redImage = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 255, g: 0, b: 0 }
      }
    })
      .jpeg()
      .toBuffer();
    
    await fs.writeFile(testImgPath, redImage);
  });

  afterAll(async () => {
    await fs.unlink(testImgPath).catch(() => {});
    await fs.rm(fixtureDir, { recursive: true, force: true }).catch(() => {});
  });

  it('should generate thumbnails in 3 sizes', async () => {
    const buffer = await fs.readFile(testImgPath);
    const results = await generateThumbnails(buffer);

    expect(results).toHaveLength(3);
    const sm = results.find(r => r.size === 'sm');
    const md = results.find(r => r.size === 'md');
    const lg = results.find(r => r.size === 'lg');

    expect(sm).toBeDefined();
    expect(sm?.width).toBe(150);
    expect(sm?.height).toBe(150);
    expect(sm?.mimeType).toBe('image/webp');

    expect(md).toBeDefined();
    expect(md?.width).toBe(400);
    expect(md?.height).toBe(400);

    expect(lg).toBeDefined();
    expect(lg?.width).toBe(800); // Because Sharp scales up to the inside boundary of 800x800
  });

  it('should convert formats successfully', async () => {
    const buffer = await fs.readFile(testImgPath);
    const result = await convertFormat(buffer, 'png');

    expect(result.mimeType).toBe('image/png');
    expect(result.width).toBe(100);
    expect(result.height).toBe(100);

    // Verify it is actually a PNG
    const meta = await sharp(result.buffer).metadata();
    expect(meta.format).toBe('png');
  });

  it('should apply text watermark', async () => {
    const buffer = await fs.readFile(testImgPath);
    const result = await addWatermark(buffer, 'CONFIDENTIAL', 'center', 0.5, 'image/jpeg');

    expect(result.width).toBe(100);
    expect(result.height).toBe(100);
    expect(result.buffer).toBeDefined();
    
    // Check it's readable
    const meta = await sharp(result.buffer).metadata();
    expect(meta.width).toBe(100);
  });
});
