import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client.js';
import { seedDemo } from '../src/db/demoData.js';
import { DemoGateway } from '../src/payments/demoGateway.js';
import { createTestApp, createTestDb } from './helpers.js';

// Ogni ristorante ha la sua app e il suo programma punti. Qui in modalità demo (pagamenti simulati).
let db: Db;
let app: FastifyInstance;
let demo: NonNullable<Awaited<ReturnType<typeof seedDemo>>>;

async function login(email: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { email } });
  return { authorization: `Bearer ${res.json().token}` };
}

function itemsOf(slug: string) {
  return demo.restaurants.find((r) => r.restaurant.slug === slug)!;
}

async function orderAndDeliver(customer: Record<string, string>, slug: string, pointsToRedeem = 0) {
  const r = itemsOf(slug);
  const order = await app.inject({
    method: 'POST',
    url: '/api/orders',
    headers: customer,
    payload: { restaurantId: r.restaurant.id, mode: 'pickup', pointsToRedeem, items: [{ menuItemId: r.items[0]!.id, quantity: 2 }] },
  });
  expect(order.statusCode).toBe(201);
  const { order: o, paymentsMode } = order.json();
  expect(paymentsMode).toBe('demo');
  const paid = await app.inject({ method: 'POST', url: `/api/me/orders/${o.id}/demo-pay`, headers: customer });
  expect(paid.json().status).toBe('placed');
  const partner = await login(r.owner.email);
  for (let i = 0; i < 3; i++) await app.inject({ method: 'POST', url: `/api/partner/orders/${o.id}/advance`, headers: partner });
  return o;
}

const points = async (h: Record<string, string>, slug: string) =>
  (await app.inject({ method: 'GET', url: `/api/me/points/${slug}`, headers: h })).json();

beforeEach(async () => {
  db = await createTestDb();
  demo = (await seedDemo(db, { ready: true }))!;
  ({ app } = await createTestApp(db, new DemoGateway('http://eatsy.test')));
});

describe('un programma punti per ogni locale', () => {
  it('i punti guadagnati in un locale non valgono in un altro', async () => {
    const sara = await login('sara@eatsy.test');
    expect((await points(sara, 'da-nino')).balance).toBe(340);
    expect((await points(sara, 'kumo-sushi')).balance).toBe(0);

    await orderAndDeliver(sara, 'kumo-sushi'); // 2 × €11 = 22 pt da Kumo
    expect((await points(sara, 'kumo-sushi')).balance).toBe(22);
    expect((await points(sara, 'da-nino')).balance).toBe(340);

    // I 340 punti di Da Nino non si possono spendere da Kumo
    const r = itemsOf('kumo-sushi');
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders/quote',
      headers: sara,
      payload: { restaurantId: r.restaurant.id, mode: 'pickup', pointsToRedeem: 100, items: [{ menuItemId: r.items[1]!.id, quantity: 1 }] },
    });
    expect(res.json().error).toBe('insufficient_points');
  });

  it('valore del punto e livelli li decide il ristoratore', async () => {
    const nino = await login('nino@eatsy.test');
    const upd = await app.inject({
      method: 'PATCH',
      url: '/api/partner/restaurant',
      headers: nino,
      payload: { pointValueCents: 10, redeemStepPoints: 50, tierSilverPoints: 100, tierGoldPoints: 300 },
    });
    expect(upd.statusCode).toBe(200);

    const sara = await login('sara@eatsy.test');
    const r = itemsOf('da-nino');
    const quote = await app.inject({
      method: 'POST',
      url: '/api/orders/quote',
      headers: sara,
      payload: { restaurantId: r.restaurant.id, mode: 'pickup', pointsToRedeem: 50, items: [{ menuItemId: r.items[2]!.id, quantity: 1 }] },
    });
    // 50 punti × €0,10 = €5 di sconto su una Carbonara da €12
    expect(quote.json()).toMatchObject({ discountCents: 500, totalCents: 700, pointsBalance: 340 });
    expect(quote.json().applicationFeeCents).toBeUndefined(); // al cliente non mostriamo la commissione

    const bad = await app.inject({ method: 'PATCH', url: '/api/partner/restaurant', headers: nino, payload: { tierGoldPoints: 50 } });
    expect(bad.json().error).toBe('invalid_tiers');
  });

  it('il livello cresce con i punti guadagnati e i clienti fedeli compaiono al locale', async () => {
    const sara = await login('sara@eatsy.test');
    await orderAndDeliver(sara, 'poke-isola'); // 2 × €12,50 → 25 pt
    const summary = await points(sara, 'poke-isola');
    expect(summary).toMatchObject({ balance: 25, tier: 'bronze', pointsToNextTier: 175 });

    const marta = await login('isola@eatsy.test');
    const members = (await app.inject({ method: 'GET', url: '/api/partner/loyalty/members', headers: marta })).json();
    expect(members).toEqual([expect.objectContaining({ name: 'Sara L.', balance: 25, orders: 1, tier: 'bronze' })]);
  });
});

describe('ogni locale ha la sua app', () => {
  it('profilo pubblico, manifest e icona con il marchio del locale', async () => {
    const profile = (await app.inject({ method: 'GET', url: '/api/restaurants/kumo-sushi' })).json();
    expect(profile).toMatchObject({ name: 'Kumo Sushi', brandColor: '#1F5F8B', canOrder: true, loyalty: { enabled: true } });

    const manifest = (await app.inject({ method: 'GET', url: '/api/restaurants/kumo-sushi/manifest.webmanifest' })).json();
    expect(manifest).toMatchObject({ name: 'Kumo Sushi', start_url: '/r/kumo-sushi/', theme_color: '#1F5F8B', display: 'standalone' });

    const icon = await app.inject({ method: 'GET', url: '/api/restaurants/kumo-sushi/icon.svg' });
    expect(icon.headers['content-type']).toContain('image/svg+xml');
    expect(icon.body).toContain('>KS<');
  });

  it('la pagina dell\'app porta titolo e colore del locale', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'web-'));
    writeFileSync(join(dist, 'index.html'), '<title>__APP_TITLE__</title><meta name="theme-color" content="__THEME_COLOR__"><link rel="manifest" href="__MANIFEST__">');
    ({ app } = await createTestApp(db, new DemoGateway('http://eatsy.test'), dist));
    const page = await app.inject({ method: 'GET', url: '/r/brace-burger/menu' });
    expect(page.body).toContain('<title>Brace Burger Lab</title>');
    expect(page.body).toContain('content="#6B3FA0"');
    expect(page.body).toContain('/api/restaurants/brace-burger/manifest.webmanifest');
    const admin = await app.inject({ method: 'GET', url: '/admin' });
    expect(admin.body).toContain('<title>Eatsy Admin</title>');
    expect((await app.inject({ method: 'GET', url: '/api/inesistente' })).statusCode).toBe(404);
  });

  it('il ristoratore cambia nome, colore e indirizzo della sua app', async () => {
    const nino = await login('nino@eatsy.test');
    const ok = await app.inject({ method: 'PATCH', url: '/api/partner/restaurant', headers: nino, payload: { brandColor: '#0A7D5A', slug: 'nino-milano' } });
    expect(ok.json()).toMatchObject({ brandColor: '#0A7D5A', slug: 'nino-milano' });
    const taken = await app.inject({ method: 'PATCH', url: '/api/partner/restaurant', headers: nino, payload: { slug: 'kumo-sushi' } });
    expect(taken.json().error).toBe('slug_taken');
    const badColor = await app.inject({ method: 'PATCH', url: '/api/partner/restaurant', headers: nino, payload: { brandColor: 'red' } });
    expect(badColor.statusCode).toBe(400);
  });

  it('un nuovo cliente si registra con l\'email e ordina subito', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { email: 'Nuovo@Esempio.it', name: 'Giulio' } });
    expect(res.json().user).toMatchObject({ email: 'nuovo@esempio.it', role: 'customer', name: 'Giulio' });
    const h = { authorization: `Bearer ${res.json().token}` };
    await orderAndDeliver(h, 'da-nino'); // 2 × €7,50 = 15 € → 15 pt × promo x2
    expect((await points(h, 'da-nino')).balance).toBe(30);
  });
});
