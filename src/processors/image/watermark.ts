import sharp from 'sharp';

interface WatermarkResult {
  buffer: Buffer;
  width: number;
  height: number;
  mimeType: string;
}

export async function addWatermark(
  buffer: Buffer,
  text: string,
  position: 'top-left' | 'bottom-right' | 'center',
  opacity: number,
  originalMime: string
): Promise<WatermarkResult> {
  const image = sharp(buffer);
  const metadata = await image.metadata();
  
  const width = metadata.width || 800;
  const height = metadata.height || 600;

  // Dynamically size the font based on image width
  const fontSize = Math.max(16, Math.floor(width / 25));
  let x = '50%';
  let y = '50%';
  let textAnchor = 'middle';

  if (position === 'top-left') {
    x = '20';
    y = (fontSize + 15).toString();
    textAnchor = 'start';
  } else if (position === 'bottom-right') {
    x = (width - 20).toString();
    y = (height - 20).toString();
    textAnchor = 'end';
  } else {
    // center
    x = (width / 2).toString();
    y = (height / 2).toString();
    textAnchor = 'middle';
  }

  // Escape SVG special chars in text
  const escapedText = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

  const svgWatermark = `
    <svg width="${width}" height="${height}">
      <style>
        .watermark {
          fill: #ffffff;
          fill-opacity: ${opacity};
          font-size: ${fontSize}px;
          font-family: sans-serif;
          font-weight: bold;
          text-anchor: ${textAnchor};
          stroke: #000000;
          stroke-width: ${Math.max(1, fontSize / 12)}px;
          stroke-opacity: ${opacity * 0.5};
        }
      </style>
      <text x="${x}" y="${y}" class="watermark">${escapedText}</text>
    </svg>
  `;

  const watermarkedBuffer = await image
    .composite([
      {
        input: Buffer.from(svgWatermark),
        top: 0,
        left: 0
      }
    ])
    .toBuffer();

  return {
    buffer: watermarkedBuffer,
    width,
    height,
    mimeType: originalMime
  };
}
