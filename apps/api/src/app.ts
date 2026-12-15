import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import { PricingError } from './domain/pricing.js';
import { AppError } from './http/errors.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { customerRoutes, findRestaurantBySlug } from './routes/customer.js';
import { partnerRoutes } from './routes/partner.js';
import { webhookRoutes } from './routes/webhooks.js';
import type { Deps } from './services/orders.js';

export type AppConfig = Pick<
  Config,
  'NODE_ENV' | 'JWT_SECRET' | 'PUBLIC_URL' | 'DEMO_LOGIN' | 'STRIPE_PUBLISHABLE_KEY' | 'STRIPE_WEBHOOK_SECRET' | 'STRIPE_CONNECT_WEBHOOK_SECRET'
> & { WEB_DIST?: string };

const DEFAULT_WEB_DIST = new URL('../../web/dist', import.meta.url).pathname;
const BRAND = { name: 'Eatsy', color: '#1A1A1A' };

export async function buildApp(deps: Deps, config: AppConfig) {
  const app = Fastify({ logger: config.NODE_ENV !== 'test' });

  await app.register(cors, { origin: true });
  await app.register(jwt, { secret: config.JWT_SECRET });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.code(400).send({ error: 'invalid_request', message: first?.message ?? 'Dati non validi', issues: err.issues });
    }
    if (err instanceof PricingError) return reply.code(400).send({ error: err.code, message: err.message });
    if (err instanceof AppError) return reply.code(err.statusCode).send({ error: err.code, message: err.message });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: 'request_error', message: (err as Error).message });
    req.log.error(err);
    return reply.code(500).send({ error: 'internal_error', message: 'Errore interno, riprova' });
  });

  await app.register(
    async (api) => {
      api.get('/health', async () => ({ ok: true }));
      api.get('/config', async () => ({
        paymentsMode: deps.payments.mode,
        stripePublishableKey: deps.payments.mode === 'stripe' ? config.STRIPE_PUBLISHABLE_KEY : null,
        demoLogin: config.DEMO_LOGIN,
      }));

      // Ogni locale ha la sua app installabile: nome, colore e icona propri
      api.get('/restaurants/:slug/manifest.webmanifest', async (req, reply) => {
        const r = await findRestaurantBySlug(deps, (req.params as { slug: string }).slug);
        return reply.type('application/manifest+json').send(
          manifest({ name: r.name, color: r.brandColor, scope: `/r/${r.slug}/`, icon: `/api/restaurants/${r.slug}/icon.svg` }),
        );
      });
      api.get('/restaurants/:slug/icon.svg', async (req, reply) => {
        const r = await findRestaurantBySlug(deps, (req.params as { slug: string }).slug);
        return reply.type('image/svg+xml').header('cache-control', 'public, max-age=3600').send(iconSvg(r.name, r.brandColor));
      });
      api.get('/apps/:area/manifest.webmanifest', async (req, reply) => {
        const area = (req.params as { area: string }).area === 'admin' ? 'admin' : 'partner';
        const name = area === 'admin' ? 'Eatsy Admin' : 'Eatsy Partner';
        return reply
          .type('application/manifest+json')
          .send(manifest({ name, color: BRAND.color, scope: `/${area}/`, icon: `/api/apps/${area}/icon.svg` }));
      });
      api.get('/apps/:area/icon.svg', async (req, reply) => {
        const area = (req.params as { area: string }).area;
        return reply.type('image/svg+xml').send(iconSvg(area === 'admin' ? 'Eatsy Admin' : 'Eatsy', BRAND.color));
      });

      if (config.STRIPE_WEBHOOK_SECRET && config.STRIPE_CONNECT_WEBHOOK_SECRET) {
        await webhookRoutes(api, deps, { platform: config.STRIPE_WEBHOOK_SECRET, connect: config.STRIPE_CONNECT_WEBHOOK_SECRET });
      }
      await authRoutes(api, deps, { demoLogin: config.DEMO_LOGIN });
      await customerRoutes(api, deps);
      await partnerRoutes(api, deps, config.PUBLIC_URL);
      await adminRoutes(api, deps);
    },
    { prefix: '/api' },
  );

  await serveWebApp(app, deps, config.WEB_DIST ?? DEFAULT_WEB_DIST);
  return app;
}

// Serve il frontend compilato. Ogni pagina riceve titolo, colore e manifest giusti:
// /r/<slug>/… quelli del ristorante, /partner e /admin quelli di Eatsy.
async function serveWebApp(app: ReturnType<typeof Fastify>, deps: Deps, dist: string) {
  const indexPath = join(dist, 'index.html');
  const hasWeb = existsSync(indexPath);
  if (hasWeb) await app.register(fastifyStatic, { root: dist, index: false, wildcard: true });
  const template = hasWeb ? readFileSync(indexPath, 'utf8') : '';

  app.setNotFoundHandler(async (req: FastifyRequest, reply: FastifyReply) => {
    if (req.url.startsWith('/api/') || !hasWeb || req.method !== 'GET') {
      return reply.code(404).send({ error: 'not_found', message: 'Pagina non trovata' });
    }
    const path = req.url.split('?')[0]!;
    let head = { title: BRAND.name, color: BRAND.color, manifest: '/api/apps/partner/manifest.webmanifest', icon: '/api/apps/partner/icon.svg' };
    const m = /^\/r\/([^/]+)/.exec(path);
    if (m) {
      try {
        const r = await findRestaurantBySlug(deps, decodeURIComponent(m[1]!));
        head = { title: r.name, color: r.brandColor, manifest: `/api/restaurants/${r.slug}/manifest.webmanifest`, icon: `/api/restaurants/${r.slug}/icon.svg` };
      } catch {
        // locale inesistente: la pagina lo dirà
      }
    } else if (path.startsWith('/admin')) {
      head = { ...head, title: 'Eatsy Admin', manifest: '/api/apps/admin/manifest.webmanifest', icon: '/api/apps/admin/icon.svg' };
    } else if (path.startsWith('/partner')) {
      head = { ...head, title: 'Eatsy Partner' };
    }
    const html = template
      .replaceAll('__APP_TITLE__', escapeHtml(head.title))
      .replaceAll('__THEME_COLOR__', head.color)
      .replaceAll('__MANIFEST__', head.manifest)
      .replaceAll('__ICON__', head.icon);
    return reply.type('text/html').header('cache-control', 'no-cache').send(html);
  });
}

function manifest(o: { name: string; color: string; scope: string; icon: string }) {
  return {
    name: o.name,
    short_name: o.name.length > 14 ? o.name.split(' ').slice(-2).join(' ').slice(0, 14) : o.name,
    start_url: o.scope,
    scope: o.scope,
    display: 'standalone',
    background_color: '#F7F5F0',
    theme_color: o.color,
    lang: 'it',
    icons: [{ src: o.icon, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}

function iconSvg(name: string, color: string) {
  const initials = name
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .split(' ')
    .filter((w) => w.length > 2 || /^\p{Lu}/u.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${color}"/><text x="256" y="256" dy=".35em" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="${initials.length > 1 ? 210 : 260}" fill="#fff">${escapeHtml(initials || 'E')}</text></svg>`;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}
