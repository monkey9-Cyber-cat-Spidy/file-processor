import { Router } from 'express';
import { db } from '../../db/client';
import { webhooks } from '../../db/schema';
import { eq } from 'drizzle-orm';
import crypto from 'crypto';
import pino from 'pino';

const logger = pino({ name: 'webhooks-routes' });
const router = Router();

// Test URL reachability with a 3-second timeout ping
async function testPingUrl(url: string, secret: string): Promise<boolean> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);

  try {
    const payload = { event: 'ping', timestamp: new Date().toISOString() };
    const payloadStr = JSON.stringify(payload);
    
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(payloadStr);
    const signature = `sha256=${hmac.digest('hex')}`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Signature': signature
      },
      body: payloadStr,
      signal: controller.signal
    });

    clearTimeout(timeoutId);
    return response.status >= 200 && response.status < 300;
  } catch (err) {
    clearTimeout(timeoutId);
    return false;
  }
}

// 1. POST /api/webhooks - Register a Webhook
router.post('/', async (req, res) => {
  try {
    const { url, events, secret } = req.body;

    if (!url || !events || !Array.isArray(events) || !secret) {
      return res.status(400).json({ error: 'Missing required parameters: url, events (array), secret' });
    }

    // Validate URL format
    try {
      new URL(url);
    } catch {
      return res.status(400).json({ error: 'Invalid URL format' });
    }

    // Ping test URL
    const isReachable = await testPingUrl(url, secret);
    if (!isReachable) {
      return res.status(422).json({ error: 'Unreachable: Webhook URL did not return a 2xx status on test ping.' });
    }

    const id = crypto.randomUUID();
    const [webhook] = await db
      .insert(webhooks)
      .values({
        id,
        url,
        secret,
        events,
        isActive: true
      })
      .returning();

    return res.status(201).json({
      webhookId: webhook.id,
      url: webhook.url,
      events: webhook.events
    });
  } catch (error: any) {
    logger.error({ err: error }, 'Error registering webhook');
    return res.status(500).json({ error: error.message });
  }
});

// 2. GET /api/webhooks - List all registered Webhooks
router.get('/', async (req, res) => {
  try {
    const allWebhooks = await db.select().from(webhooks);
    return res.status(200).json(allWebhooks);
  } catch (error: any) {
    logger.error({ err: error }, 'Error listing webhooks');
    return res.status(500).json({ error: error.message });
  }
});

// 3. DELETE /api/webhooks/:webhookId - Deactivate a Webhook
router.delete('/:webhookId', async (req, res) => {
  try {
    const { webhookId } = req.params;

    // We deactivate it instead of hard deleting to keep historic retry context if needed
    const [updated] = await db
      .update(webhooks)
      .set({ isActive: false })
      .where(eq(webhooks.id, webhookId))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: 'Webhook not found' });
    }

    return res.status(200).json({ message: 'Webhook successfully deactivated', webhook: updated });
  } catch (error: any) {
    logger.error({ err: error }, 'Error deactivating webhook');
    return res.status(500).json({ error: error.message });
  }
});

export default router;
