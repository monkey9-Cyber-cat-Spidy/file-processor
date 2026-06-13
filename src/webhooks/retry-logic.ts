import { db } from '../db/client';
import { webhooks } from '../db/schema';
import { eq } from 'drizzle-orm';
import { WebhookPayload } from '../types';
import pino from 'pino';

const logger = pino({ name: 'webhook-retry' });

const RETRY_DELAYS = [
  1000,     // 1s
  5000,     // 5s
  30000,    // 30s
  120000,   // 2m
  600000    // 10m
];

const TIMEOUT_MS = parseInt(process.env.WEBHOOK_TIMEOUT_MS || '10000', 10);

async function attemptDelivery(
  url: string,
  payload: WebhookPayload,
  signature: string
): Promise<boolean> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Signature': signature
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (response.ok) {
      logger.info({ url, status: response.status }, 'Webhook delivery successful');
      return true;
    } else {
      logger.warn({ url, status: response.status }, 'Webhook returned error status');
      return false;
    }
  } catch (error: any) {
    clearTimeout(timeoutId);
    if (error.name === 'AbortError') {
      logger.warn({ url }, 'Webhook delivery timed out');
    } else {
      logger.warn({ url, err: error.message }, 'Webhook connection failed');
    }
    return false;
  }
}

export function triggerWebhookWithRetry(
  webhookId: string,
  url: string,
  payload: WebhookPayload,
  signature: string,
  attemptCount: number = 0
): void {
  // We execute this asynchronously so we don't block workers or requests
  (async () => {
    const success = await attemptDelivery(url, payload, signature);
    
    if (success) {
      return;
    }

    if (attemptCount < RETRY_DELAYS.length) {
      const delay = RETRY_DELAYS[attemptCount];
      logger.info(
        { webhookId, url, attempt: attemptCount + 1, delayMs: delay },
        'Scheduling webhook retry'
      );
      
      setTimeout(() => {
        triggerWebhookWithRetry(webhookId, url, payload, signature, attemptCount + 1);
      }, delay);
    } else {
      // Deactivate webhook in DB after 5 failed retries
      logger.error(
        { webhookId, url },
        'Webhook reached maximum retry attempts. Deactivating webhook.'
      );
      
      try {
        await db
          .update(webhooks)
          .set({ isActive: false })
          .where(eq(webhooks.id, webhookId));
      } catch (dbErr) {
        logger.error({ err: dbErr, webhookId }, 'Failed to deactivate webhook in database');
      }
    }
  })();
}
