import crypto from 'crypto';
import { db } from '../db/client';
import { webhooks } from '../db/schema';
import { eq, sql } from 'drizzle-orm';
import { WebhookEvent, WebhookPayload } from '../types';
import { triggerWebhookWithRetry } from './retry-logic';
import pino from 'pino';

const logger = pino({ name: 'webhook-dispatcher' });

export async function dispatchWebhook(
  event: WebhookEvent,
  fileId: string,
  jobId: string | null,
  status: any,
  data: any
): Promise<void> {
  try {
    // 1. Find active webhooks that are subscribed to the event type
    const activeWebhooks = await db
      .select()
      .from(webhooks)
      .where(eq(webhooks.isActive, true));

    const subscribers = activeWebhooks.filter(w => {
      try {
        // Safe check for JSON array
        const events = Array.isArray(w.events) ? w.events : JSON.parse(w.events as any);
        return events.includes(event);
      } catch {
        return false;
      }
    });

    if (subscribers.length === 0) {
      logger.debug({ event, fileId }, 'No active webhooks subscribed to this event');
      return;
    }

    const payload: WebhookPayload = {
      event,
      fileId,
      jobId,
      status,
      timestamp: new Date().toISOString(),
      data
    };

    const payloadStr = JSON.stringify(payload);

    for (const webhook of subscribers) {
      // 2. Sign payload with secret using HMAC-SHA256
      const hmac = crypto.createHmac('sha256', webhook.secret);
      hmac.update(payloadStr);
      const signature = `sha256=${hmac.digest('hex')}`;

      logger.info({ webhookId: webhook.id, url: webhook.url, event }, 'Queueing webhook delivery');
      
      // 3. Hand off to the retry logic (async background execution)
      triggerWebhookWithRetry(webhook.id, webhook.url, payload, signature);
    }
  } catch (error) {
    logger.error({ err: error, event, fileId }, 'Error dispatching webhooks');
  }
}
