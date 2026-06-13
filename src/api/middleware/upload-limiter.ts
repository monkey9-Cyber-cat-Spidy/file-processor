import { Request, Response, NextFunction } from 'express';
import path from 'path';

export const FILE_LIMITS = {
  image: {
    maxSize: 50 * 1024 * 1024, // 50MB
    exts: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.svg'],
    mimes: ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml']
  },
  document: {
    maxSize: 100 * 1024 * 1024, // 100MB
    exts: ['.pdf', '.docx', '.xlsx'],
    mimes: [
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ]
  },
  video: {
    maxSize: 500 * 1024 * 1024, // 500MB
    exts: ['.mp4', '.mov', '.avi', '.webm'],
    mimes: ['video/mp4', 'video/quicktime', 'video/x-msvideo', 'video/webm']
  }
};

export function getFileTypeInfo(mimeType: string, filename: string) {
  const ext = path.extname(filename).toLowerCase();
  
  if (FILE_LIMITS.image.mimes.includes(mimeType) || FILE_LIMITS.image.exts.includes(ext)) {
    return { category: 'image', ...FILE_LIMITS.image };
  }
  if (FILE_LIMITS.document.mimes.includes(mimeType) || FILE_LIMITS.document.exts.includes(ext)) {
    return { category: 'document', ...FILE_LIMITS.document };
  }
  if (FILE_LIMITS.video.mimes.includes(mimeType) || FILE_LIMITS.video.exts.includes(ext)) {
    return { category: 'video', ...FILE_LIMITS.video };
  }
  return null;
}

export function uploadLimiterMiddleware(req: Request, res: Response, next: NextFunction) {
  const filesToCheck: any[] = [];

  if (req.file) {
    filesToCheck.push(req.file);
  }
  if (req.files) {
    if (Array.isArray(req.files)) {
      filesToCheck.push(...req.files);
    } else {
      Object.values(req.files).forEach(f => filesToCheck.push(...f));
    }
  }

  // If no files were uploaded, continue (the route itself will handle empty checks)
  if (filesToCheck.length === 0) {
    return next();
  }

  for (const file of filesToCheck) {
    const fileInfo = getFileTypeInfo(file.mimetype, file.originalname);

    if (!fileInfo) {
      return res.status(415).json({
        error: `Unsupported Media Type: "${file.originalname}" is not an allowed format.`
      });
    }

    if (file.size > fileInfo.maxSize) {
      return res.status(413).json({
        error: `Payload Too Large: "${file.originalname}" exceeds the maximum allowed size of ${fileInfo.maxSize / (1024 * 1024)}MB for ${fileInfo.category} files.`
      });
    }
  }

  next();
}
