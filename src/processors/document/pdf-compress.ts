import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import crypto from 'crypto';

const execPromise = promisify(exec);

export async function compressPdf(buffer: Buffer): Promise<Buffer | null> {
  const tempDir = os.tmpdir();
  const id = crypto.randomUUID();
  const inputPath = path.join(tempDir, `input_${id}.pdf`);
  const outputPath = path.join(tempDir, `output_${id}.pdf`);

  try {
    // Write input buffer to temporary file
    await fs.writeFile(inputPath, buffer);

    // Detect ghostscript executable (cross-platform)
    let gsCmd = 'gs';
    if (process.platform === 'win32') {
      try {
        await execPromise('where gswin64c');
        gsCmd = 'gswin64c';
      } catch {
        try {
          await execPromise('where gswin32c');
          gsCmd = 'gswin32c';
        } catch {
          // Fallback to gs, which might be on path
          gsCmd = 'gs';
        }
      }
    }

    // Ghostscript PDF compression command
    // dPDFSETTINGS options: /screen (72 dpi), /ebook (150 dpi), /printer (300 dpi)
    const cmd = `${gsCmd} -sDEVICE=pdfwrite -dCompatibilityLevel=1.4 -dPDFSETTINGS=/ebook -dNOPAUSE -dQUIET -dBATCH -sOutputFile="${outputPath}" "${inputPath}"`;
    
    await execPromise(cmd);

    const outputBuffer = await fs.readFile(outputPath);

    // Only return the compressed version if it's smaller
    if (outputBuffer.length < buffer.length) {
      return outputBuffer;
    }
    return null;
  } catch (error) {
    console.error('Ghostscript PDF compression failed:', error);
    // Return null on failure; we fall back to original file
    return null;
  } finally {
    // Cleanup temporary files
    await fs.unlink(inputPath).catch(() => {});
    await fs.unlink(outputPath).catch(() => {});
  }
}
