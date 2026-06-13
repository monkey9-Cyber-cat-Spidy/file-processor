import { fromPath } from 'pdf2pic';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import pdfParse from 'pdf-parse';

interface ConvertPdfPageResult {
  buffer: Buffer;
  pageNumber: number;
  mimeType: string;
}

export async function convertPdfToImages(
  pdfBuffer: Buffer,
  pages: 'all' | number[],
  format: 'png' | 'jpeg',
  dpi: number = 150
): Promise<ConvertPdfPageResult[]> {
  const tempDir = os.tmpdir();
  const id = crypto.randomUUID();
  const pdfTempPath = path.join(tempDir, `pdf_${id}.pdf`);
  const outputSubdir = path.join(tempDir, `output_${id}`);

  await fs.mkdir(outputSubdir, { recursive: true });
  await fs.writeFile(pdfTempPath, pdfBuffer);

  try {
    // Determine the page count
    const pdfData = await pdfParse(pdfBuffer).catch(() => ({ numpages: 1 }));
    const totalPages = pdfData.numpages || 1;

    let targetPages: number[] = [];
    if (pages === 'all') {
      targetPages = Array.from({ length: totalPages }, (_, i) => i + 1);
    } else {
      targetPages = pages.filter(p => p > 0 && p <= totalPages);
    }

    const options = {
      density: dpi,
      saveFilename: `page_${id}`,
      savePath: outputSubdir,
      format: format,
    };

    const convert = fromPath(pdfTempPath, options);
    const results: ConvertPdfPageResult[] = [];

    for (const pageNum of targetPages) {
      const pageResult = await convert(pageNum, { responseType: 'image' });
      
      if (pageResult.path) {
        const fileBuffer = await fs.readFile(pageResult.path);
        results.push({
          buffer: fileBuffer,
          pageNumber: pageNum,
          mimeType: `image/${format}`
        });
      }
    }

    return results;
  } finally {
    // Cleanup temporary files and directory
    await fs.unlink(pdfTempPath).catch(() => {});
    await fs.rm(outputSubdir, { recursive: true, force: true }).catch(() => {});
  }
}
