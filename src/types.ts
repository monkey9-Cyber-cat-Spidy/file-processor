export type FileStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'expired';

export type JobType =
  | 'image_resize'
  | 'image_compress'
  | 'image_convert'
  | 'image_watermark'
  | 'generate_thumbnail'
  | 'pdf_compress'
  | 'pdf_to_images'
  | 'extract_text'
  | 'extract_metadata'
  | 'cleanup';

export type JobStatus = 'queued' | 'active' | 'completed' | 'failed' | 'retrying';

// Payloads
export interface ImageResizePayload {
  width?: number;
  height?: number;
  fit?: 'cover' | 'contain' | 'inside' | 'outside' | 'fill';
}

export interface ImageCompressPayload {
  quality?: number;
}

export interface ImageConvertPayload {
  targetFormat: 'webp' | 'png' | 'jpeg' | 'avif';
  quality?: number;
}

export interface ImageWatermarkPayload {
  text: string;
  position: 'top-left' | 'bottom-right' | 'center';
  opacity: number;
}

export interface GenerateThumbnailPayload {
  sizes?: ('sm' | 'md' | 'lg')[];
}

export interface PdfToImagesPayload {
  pages: 'all' | number[];
  format: 'png' | 'jpeg';
  dpi: number;
}

export interface EmptyPayload {}

export type JobPayload =
  | ImageResizePayload
  | ImageCompressPayload
  | ImageConvertPayload
  | ImageWatermarkPayload
  | GenerateThumbnailPayload
  | PdfToImagesPayload
  | EmptyPayload;

// Results
export interface ProcessedOutput {
  outputType: string;
  storageKey: string;
  fileSize: number;
  mimeType: string;
  width?: number;
  height?: number;
}

export interface ImageMetadataResult {
  width?: number;
  height?: number;
  format?: string;
  space?: string;
  channels?: number;
  hasAlpha?: boolean;
  density?: number;
  exif?: Record<string, any>;
}

export interface DocumentMetadataResult {
  text_preview?: string;
  pages?: number;
}

export interface VideoMetadataResult {
  duration?: number;
  bitrate?: number;
  codec?: string;
  width?: number;
  height?: number;
  fps?: number;
  audio_codec?: string;
}

export type JobResult =
  | { outputs: ProcessedOutput[] }
  | ImageMetadataResult
  | DocumentMetadataResult
  | VideoMetadataResult
  | { success: boolean; deletedCount?: number };

// Webhook events
export type WebhookEvent = 'job.completed' | 'job.failed' | 'file.expired';

export interface WebhookPayload {
  event: WebhookEvent;
  fileId: string;
  jobId: string | null;
  status: JobStatus | FileStatus;
  timestamp: string;
  data: any;
}
