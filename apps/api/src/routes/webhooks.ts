import type { FastifyInstance } from 'fastify';
import type Stripe from 'stripe';
import { handleConnectEvent, handlePlatformEvent } from '../services/webhooks.js';
import type { Deps } from '../services/orders.js';

// Stripe firma ogni webhook: la firma si verifica sul corpo ORIGINALE, quindi qui
// il JSON non viene interpretato da Fastify ma letto come Buffer.
export async function webhookRoutes(app: FastifyInstance, deps: Deps, secrets: { platform: string; connect: string }) {
  app.register(async (w) => {
    w.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

    const endpoint = (path: string, secret: string, handle: (e: Stripe.Event) => Promise<string>) =>
      w.post(path, async (req, reply) => {
        const signature = req.headers['stripe-signature'];
        let event: Stripe.Event;
        try {
          event = deps.payments.verifyWebhook(req.body as Buffer, String(signature ?? ''), secret);
        } catch {
          return reply.code(400).send({ error: 'invalid_signature' });
        }
        const result = await handle(event);
        return { received: true, result };
      });

    endpoint('/webhooks/stripe', secrets.platform, (e) => handlePlatformEvent(deps.db, e));
    endpoint('/webhooks/stripe-connect', secrets.connect, (e) => handleConnectEvent(deps.db, e));
  });
}
