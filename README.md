# Asynchronous File Processing Service

A production-ready, highly scalable, asynchronous file processing service built in Node.js and TypeScript. 

It handles image manipulation (using Sharp), document parsing and compression (using Ghostscript and pdf-parse), and video metadata extraction and frame capturing (using fluent-ffmpeg). Jobs are managed via BullMQ (Redis) queues and stored in AWS S3 (or local disk fallback in development). Database interactions are handled by Drizzle ORM (PostgreSQL).

---

## 🏗️ Architecture Diagram

```mermaid
flowchart TD
    Client[Client / Frontend] -- 1. Upload File / Get Status --> Express[Express API Server]
    Express -- 2. Save Pending Record --> Postgres[(PostgreSQL DB)]
    Express -- 3. Upload Binary --> Storage[Storage Provider S3 / Disk]
    Express -- 4. Enqueue Job --> Redis[(Redis - BullMQ)]
    
    subgraph Workers [Worker Node Processes]
        ImageWorker[Image Processing Worker]
        DocWorker[Document Processing Worker]
        VideoWorker[Video Processing Worker]
        CleanupWorker[Scheduled Cleanup Worker]
    end
    
    Redis -.-> ImageWorker & DocWorker & VideoWorker & CleanupWorker
    
    ImageWorker & DocWorker & VideoWorker -- 5. Download Original --> Storage
    ImageWorker & DocWorker & VideoWorker -- 6. Process & Upload Outputs --> Storage
    ImageWorker & DocWorker & VideoWorker -- 7. Update Job Status & Results --> Postgres
    
    Events[Queue Event Listener] -- 8. Trigger Events --> Dispatcher[Webhook Dispatcher]
    Events -- 9. Real-time Status Stream --> Client
    Dispatcher -- 10. POST Signed HMAC Webhook --> WebhookUrl[Subscriber Webhook Endpoint]
```

---

## 📂 Project Structure

```
file-processor/
├── src/
│   ├── api/
│   │   ├── middleware/
│   │   │   ├── auth.ts            # Bearer token parsing
│   │   │   ├── upload-limiter.ts  # Mime type & size checks
│   │   │   └── rate-limit.ts      # Rate limiter
│   │   ├── routes/
│   │   │   ├── upload.ts          # Multer, presigned URL, and confirmation
│   │   │   ├── status.ts          # Job status polling & SSE streaming
│   │   │   ├── download.ts        # Presigned download URL generation
│   │   │   └── webhooks.ts        # CRUD for webhooks
│   │   └── server.ts              # API bootstrapper
│   ├── db/
│   │   ├── schema.ts              # Drizzle ORM schema
│   │   ├── client.ts              # Drizzle client configuration
│   │   └── migrate.ts             # Migration runner
│   ├── storage/
│   │   ├── storage-interface.ts   # Unified storage interface
│   │   ├── s3-client.ts           # S3 storage implementation
│   │   ├── local-storage.ts       # Local disk storage implementation
│   │   └── storage-client.ts      # Dynamically configured storage instance
│   ├── processors/
│   │   ├── image/                 # Sharp resize, convert, watermark, thumbnails
│   │   ├── document/              # Ghostscript, pdf-parse, pdf2pic
│   │   └── video/                 # ffmpeg frame extraction and ffprobe
│   ├── queues/
│   │   ├── job-queue.ts           # Queue definitions and enqueue helpers
│   │   ├── events.ts              # BullMQ global events (SSE, Webhooks trigger)
│   │   └── scheduler.ts           # Cron repeatable job registry
│   ├── workers/
│   │   ├── base-worker.ts         # Abstract base worker class
│   │   ├── image-worker.ts        # Sharp worker
│   │   ├── document-worker.ts     # Ghostscript/pdf worker
│   │   ├── video-worker.ts        # ffmpeg worker
│   │   ├── cleanup-worker.ts      # Temporary files remover
│   │   └── run.ts                 # Multi-worker process runner
│   ├── webhooks/
│   │   ├── dispatcher.ts          # HMAC signature signer & delivery
│   │   └── retry-logic.ts         # Exponential backoff retry system
│   └── types.ts                   # Unified type declarations
├── tests/
│   ├── upload.test.ts             # REST upload endpoints tests
│   ├── image-processor.test.ts    # Sharp image processors tests
│   └── queue.test.ts              # BullMQ queue & state tests
├── docker-compose.yml             # Orchestration for Redis, Postgres, MinIO
├── Dockerfile                     # API and Worker container image definition
├── .env.example                   # Environment configurations template
└── package.json                   # Dependencies
```

---

## ⚡ Supported File Types & Processing Limits

| Category | Supported Extensions | MIME Types | Max Size | Auto-Triggered Jobs |
|---|---|---|---|---|
| **Images** | `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.avif`, `.svg` | `image/jpeg`, `image/png`, `image/gif`, `image/webp`, `image/avif`, `image/svg+xml` | **50 MB** | `extract_metadata`, `generate_thumbnail` (sm/md/lg), `image_compress` |
| **Documents** | `.pdf`, `.docx`, `.xlsx` | `application/pdf`, docx, xlsx types | **100 MB** | `extract_text`, `pdf_compress` (PDF only) |
| **Videos** | `.mp4`, `.mov`, `.avi`, `.webm` | `video/mp4`, `video/quicktime`, `video/x-msvideo`, `video/webm` | **500 MB** | `extract_metadata`, `generate_thumbnail` |

---

## 📖 API Reference

### 1. Upload Endpoints

#### `POST /api/files`
Upload a single file via multipart form-data.
- **Request Form Body**: `file` (Binary payload).
- **Responses**:
  - `201 Created`: Returns file metadata + queued processing jobs.
  - `409 Conflict`: File hash matched an existing completed file (deduplication success).
  - `413 Payload Too Large`: Size limit exceeded.
  - `415 Unsupported Media Type`: Extension or MIME type not supported.

#### `POST /api/files/upload/url`
Generate a presigned PUT URL for direct client S3 upload (valid for 15 minutes).
- **Body Parameters**: `{ filename: string, mimeType: string, fileSize: number }`
- **Response**: `{ uploadUrl: string, fileId: string, expiresAt: string }`

#### `POST /api/files/:fileId/confirm`
Confirm that the client has successfully uploaded the file to the S3 URL. Registers and queues the auto-triggered jobs.
- **Response**: `{ fileId: string, status: 'pending', jobs: Array }`

#### `POST /api/files/upload/batch`
Accept up to 20 files in parallel. Partial success is supported.
- **Form Body**: `files` (Array of binaries).
- **Response**: `207 Multi-Status` with an array of individual file results.

---

### 2. Status & Tracking Endpoints

#### `GET /api/files/:fileId`
Poll file state, associated processing jobs, and completed output download URLs.
- **Response**:
  ```json
  {
    "fileId": "uuid",
    "originalName": "photo.jpg",
    "mimeType": "image/jpeg",
    "fileSize": 102400,
    "status": "completed",
    "jobs": [
      { "jobId": "uuid", "jobType": "generate_thumbnail", "status": "completed", "durationMs": 120 }
    ],
    "outputs": [
      { "outputType": "thumbnail_sm", "downloadUrl": "https://...", "fileSize": 4500, "mimeType": "image/webp" }
    ],
    "metadata": { "width": 1200, "height": 800 }
  }
  ```

#### `GET /api/files/:fileId/stream`
Server-Sent Events (SSE) connection. Pushes real-time progress updates for every state change of the jobs. Stream terminates automatically once all jobs reach a terminal state (`completed` or `failed`).
- **Events**: `initial_state`, `job_update`

#### `GET /api/jobs/:jobId`
Returns detailed logs and state for a single BullMQ job.

---

### 3. Download Endpoints

#### `GET /api/files/:fileId/download`
Returns a 1-hour expiring S3 GET URL to download the original uploaded file.

#### `GET /api/files/:fileId/outputs/:outputType/download`
Returns a 1-hour expiring S3 GET URL for a specific processed output file (e.g. `thumbnail_sm`, `compressed`, etc.).

---

### 4. Webhooks Management

#### `POST /api/webhooks`
Register a new webhook subscriber. Checks URL reachability (sends a signed `ping` request) on registration.
- **Body**: `{ url: string, events: string[], secret: string }`
  - *Allowed Events*: `['job.completed', 'job.failed', 'file.expired']`
- **Response**: `{ webhookId: string, url: string, events: string[] }`

#### `GET /api/webhooks`
List all registered webhooks.

#### `DELETE /api/webhooks/:webhookId`
Deactivates the targeted webhook subscription.

---

## 🔒 Security & HMAC Verification

Each webhook payload is signed using HMAC-SHA256 with the registered `secret`. The signature is transmitted in the request headers:
```http
X-Signature: sha256=4f69748b9c8d3e...
```
To verify the payload signature:
```javascript
const crypto = require('crypto');
const signature = 'sha256=' + crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex');
```

---

## 🛠️ Worker Configuration & Prerequisites

The workers process compute-heavy operations and require the following external tools to be installed on the host operating system (or present in the running container):

1. **Sharp Dependencies**:
   - `sharp` relies on `libvips` which is automatically installed during `npm install`.
2. **Ghostscript**:
   - Required for PDF compression (`pdf_compress`).
   - *Install (Debian/Ubuntu)*: `apt-get install ghostscript`
   - *Install (Windows)*: Install Ghostscript executable and add it to your System PATH (`gswin64c`).
3. **GraphicsMagick**:
   - Required for PDF-to-image page generation (`pdf_to_images`).
   - *Install (Debian/Ubuntu)*: `apt-get install graphicsmagick`
4. **FFmpeg & FFprobe**:
   - Required for video metadata extraction (`extract_metadata`) and screenshotting (`generate_thumbnail`).
   - *Install (Debian/Ubuntu)*: `apt-get install ffmpeg`

### Command to run all workers in one process:
```bash
npm run worker
```

For large setups, workers can be started individually by executing their TS entry points, allowing you to scale them separately based on CPU demand (e.g. scaling video-worker onto GPU-enabled nodes and document-worker onto high-memory pods).

---

## 🚀 Quick Start (Development)

1. Clone and install dependencies:
   ```bash
   npm install
   ```
2. Start infrastructure (Postgres, Redis, MinIO):
   ```bash
   docker-compose up -d
   ```
3. Run Drizzle database migrations:
   ```bash
   npm run db:migrate
   ```
4. Start the API Server:
   ```bash
   npm run dev
   ```
5. Start the Job Processors:
   ```bash
   npm run worker
   ```
6. Access the Bull-Board dashboard to monitor jobs:
   - Dashboard: [http://localhost:3000/admin/queues](http://localhost:3000/admin/queues)
