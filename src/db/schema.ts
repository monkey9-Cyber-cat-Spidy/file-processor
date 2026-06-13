import { pgTable, uuid, varchar, bigint, json, timestamp, pgEnum, integer, text, boolean } from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';

// Enums
export const fileStatusEnum = pgEnum('file_status', [
  'pending',
  'processing',
  'completed',
  'failed',
  'expired'
]);

export const jobTypeEnum = pgEnum('job_type', [
  'image_resize',
  'image_compress',
  'image_convert',
  'image_watermark',
  'generate_thumbnail',
  'pdf_compress',
  'pdf_to_images',
  'extract_text',
  'extract_metadata',
  'cleanup'
]);

export const jobStatusEnum = pgEnum('job_status', [
  'queued',
  'active',
  'completed',
  'failed',
  'retrying'
]);

// Tables
export const files = pgTable('files', {
  id: uuid('id').defaultRandom().primaryKey(),
  originalName: varchar('original_name', { length: 255 }).notNull(),
  storageKey: varchar('storage_key', { length: 500 }).notNull().unique(),
  storageBucket: varchar('storage_bucket', { length: 255 }).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  fileSize: bigint('file_size', { mode: 'number' }).notNull(),
  fileHash: varchar('file_hash', { length: 64 }).notNull(), // SHA-256
  uploadedBy: varchar('uploaded_by', { length: 255 }),
  status: fileStatusEnum('status').default('pending').notNull(),
  metadata: json('metadata').$type<Record<string, any>>().default({}).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const jobs = pgTable('jobs', {
  id: uuid('id').defaultRandom().primaryKey(),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'cascade' }),
  jobType: jobTypeEnum('job_type').notNull(),
  status: jobStatusEnum('status').default('queued').notNull(),
  priority: integer('priority').default(0).notNull(),
  attempts: integer('attempts').default(0).notNull(),
  maxAttempts: integer('max_attempts').default(3).notNull(),
  payload: json('payload').$type<Record<string, any>>().default({}).notNull(),
  result: json('result').$type<Record<string, any>>(),
  errorMessage: text('error_message'),
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  durationMs: integer('duration_ms')
});

export const outputs = pgTable('outputs', {
  id: uuid('id').defaultRandom().primaryKey(),
  jobId: uuid('job_id').references(() => jobs.id, { onDelete: 'set null' }),
  fileId: uuid('file_id').references(() => files.id, { onDelete: 'cascade' }).notNull(),
  outputType: varchar('output_type', { length: 100 }).notNull(), // 'thumbnail_sm', 'compressed', etc.
  storageKey: varchar('storage_key', { length: 500 }).notNull(),
  fileSize: bigint('file_size', { mode: 'number' }).notNull(),
  mimeType: varchar('mime_type', { length: 100 }).notNull(),
  width: integer('width'),
  height: integer('height'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const webhooks = pgTable('webhooks', {
  id: uuid('id').defaultRandom().primaryKey(),
  url: varchar('url', { length: 500 }).notNull(),
  secret: varchar('secret', { length: 255 }).notNull(),
  events: json('events').$type<string[]>().default([]).notNull(), // ['job.completed', etc.]
  isActive: boolean('is_active').default(true).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

// Relations
export const filesRelations = relations(files, ({ many }) => ({
  jobs: many(jobs),
  outputs: many(outputs)
}));

export const jobsRelations = relations(jobs, ({ one, many }) => ({
  file: one(files, {
    fields: [jobs.fileId],
    references: [files.id]
  }),
  outputs: many(outputs)
}));

export const outputsRelations = relations(outputs, ({ one }) => ({
  job: one(jobs, {
    fields: [outputs.jobId],
    references: [jobs.id]
  }),
  file: one(files, {
    fields: [outputs.fileId],
    references: [files.id]
  })
}));
