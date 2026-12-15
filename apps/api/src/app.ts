import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import Fastify from 'fastify';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import { PricingError } from './domain/pricing.js';
import { AppError } from './http/errors.js';
import { adminRoutes } from './routes/admin.js';
import { devAuthRoutes } from './routes/auth.js';
import { customerRoutes } from './routes/customer.js';
import { partnerRoutes } from './routes/partner.js';
import { webhookRoutes } from './routes/webhooks.js';
import type { Deps } from './services/orders.js';

export type AppConfig = Pick<
  Config,
  'NODE_ENV' | 'JWT_SECRET' | 'STRIPE_WEBHOOK_SECRET' | 'STRIPE_CONNECT_WEBHOOK_SECRET' | 'PARTNER_APP_URL'
>;

export async function buildApp(deps: Deps, config: AppConfig) {
  const app = Fastify({ logger: config.NODE_ENV !== 'test' });

  await app.register(cors, { origin: true });
  await app.register(jwt, { secret: config.JWT_SECRET });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ error: 'invalid_request', issues: err.issues });
    }
    if (err instanceof PricingError) return reply.code(400).send({ error: err.code, message: err.message });
    if (err instanceof AppError) return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: 'request_error', message: (err as Error).message });
    req.log.error(err);
    return reply.code(500).send({ error: 'internal_error' });
  });

  app.get('/health', async () => ({ ok: true }));

  await webhookRoutes(app, deps, { platform: config.STRIPE_WEBHOOK_SECRET, connect: config.STRIPE_CONNECT_WEBHOOK_SECRET });
  if (config.NODE_ENV !== 'production') await devAuthRoutes(app, deps);
  await customerRoutes(app, deps);
  await partnerRoutes(app, deps, config.PARTNER_APP_URL);
  await adminRoutes(app, deps);
  return app;
}
