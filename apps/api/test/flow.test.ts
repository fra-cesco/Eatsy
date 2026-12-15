import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client.js';
import { seedDemo } from '../src/db/demoData.js';
import { orders, restaurants } from '../src/db/schema.js';
import { CONNECT_SECRET, createTestApp, createTestDb, FakeGateway, signedEvent } from './helpers.js';

let db: Db;
let app: FastifyInstance;
let payments: FakeGateway;
let demo: NonNullable<Awaited<ReturnType<typeof seedDemo>>>;

async function login(email: string) {
  const res = await app.inject({ method: 'POST', url: '/api/auth/dev-login', payload: { email } });
  return { authorization: `Bearer ${res.json().token}` };
}

async function onboardRestaurant() {
  const partner = await login('nino@eatsy.test');
  const res = await app.inject({ method: 'POST', url: '/api/partner/stripe/onboarding', headers: partner });
  expect(res.statusCode).toBe(200);
  const [r] = await db.select().from(restaurants).where(eq(restaurants.id, demo.restaurant.id));
  // Stripe avvisa che l'account può incassare
  const ev = signedEvent('account.updated', { id: r!.stripeAccountId, object: 'account', charges_enabled: true, payouts_enabled: true }, CONNECT_SECRET);
  const hook = await app.inject({ method: 'POST', url: '/api/webhooks/stripe-connect', payload: ev.payload, headers: ev.headers });
  expect(hook.statusCode).toBe(200);
  return partner;
}

async function placeOrder(pointsToRedeem = 0) {
  const customer = await login('sara@eatsy.test');
  const margherita = demo.items.find((i) => i.name === 'Margherita')!;
  const carbonara = demo.items.find((i) => i.name === 'Carbonara')!;
  const res = await app.inject({
    method: 'POST',
    url: '/api/orders',
    headers: customer,
    payload: {
      restaurantId: demo.restaurant.id,
      mode: 'delivery',
      deliveryAddress: 'Via Roma 12, Milano',
      pointsToRedeem,
      items: [
        { menuItemId: margherita.id, quantity: 2 },
        { menuItemId: carbonara.id, quantity: 1 },
      ],
    },
  });
  return { res, customer };
}

async function points(headers: Record<string, string>, slug = 'da-nino') {
  return (await app.inject({ method: 'GET', url: `/api/me/points/${slug}`, headers })).json();
}

beforeEach(async () => {
  db = await createTestDb();
  demo = (await seedDemo(db))!;
  ({ app, payments } = await createTestApp(db));
});

describe('Stripe Connect', () => {
  it('il locale non incassa finché l\'onboarding Stripe non è completo', async () => {
    const { res } = await placeOrder();
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('restaurant_unavailable');
  });

  it('onboarding: crea l\'account una volta sola e attiva il locale', async () => {
    const partner = await onboardRestaurant();
    await app.inject({ method: 'POST', url: '/api/partner/stripe/onboarding', headers: partner });
    expect(payments.calls.filter((c) => c.method === 'createConnectedAccount')).toHaveLength(1);
    const [r] = await db.select().from(restaurants).where(eq(restaurants.id, demo.restaurant.id));
    expect(r).toMatchObject({ status: 'active', chargesEnabled: true });
  });

  it('rifiuta webhook con firma non valida', async () => {
    const ev = signedEvent('payment_intent.succeeded', { id: 'pi_x' }, 'whsec_sbagliato');
    const res = await app.inject({ method: 'POST', url: '/api/webhooks/stripe', payload: ev.payload, headers: ev.headers });
    expect(res.statusCode).toBe(400);
  });
});

describe('ordine completo', () => {
  it('ordine → pagamento → consegna → punti accreditati', async () => {
    const partner = await onboardRestaurant();
    const { res, customer } = await placeOrder(100);
    expect(res.statusCode).toBe(201);
    const { order, clientSecret } = res.json();
    expect(clientSecret).toMatch(/_secret$/);

    // Importi calcolati dal server e passati a Stripe
    const pi = payments.calls.find((c) => c.method === 'createPaymentIntent')!.args as Record<string, unknown>;
    expect(pi).toMatchObject({ amountCents: 2700 + 190 + 50 - 500, applicationFeeCents: 110 + 50, destinationAccountId: 'acct_test_1' });
    expect((await points(customer)).balance).toBe(240); // 100 punti già scalati

    // Pagamento riuscito, consegnato due volte da Stripe: elaborato una volta
    const ev = signedEvent('payment_intent.succeeded', { id: order.stripePaymentIntentId, object: 'payment_intent' });
    const first = await app.inject({ method: 'POST', url: '/api/webhooks/stripe', payload: ev.payload, headers: ev.headers });
    const again = await app.inject({ method: 'POST', url: '/api/webhooks/stripe', payload: ev.payload, headers: ev.headers });
    expect(first.json().result).toBe('processed');
    expect(again.json().result).toBe('duplicate');

    const live = await app.inject({ method: 'GET', url: '/api/partner/orders/live', headers: partner });
    expect(live.json()[0]).toMatchObject({ id: order.id, status: 'placed' });

    for (const expected of ['preparing', 'ready', 'completed']) {
      const step = await app.inject({ method: 'POST', url: `/api/partner/orders/${order.id}/advance`, headers: partner });
      expect(step.json().status).toBe(expected);
    }
    // 22 € di cibo × 1 pt × promo x2 = 44 pt
    const summary = await points(customer);
    expect(summary.balance).toBe(240 + 44);
  });

  it('rifiuto del ristorante: rimborso totale e punti restituiti', async () => {
    const partner = await onboardRestaurant();
    const { res, customer } = await placeOrder(100);
    const { order } = res.json();
    const ev = signedEvent('payment_intent.succeeded', { id: order.stripePaymentIntentId });
    await app.inject({ method: 'POST', url: '/api/webhooks/stripe', payload: ev.payload, headers: ev.headers });

    const rej = await app.inject({ method: 'POST', url: `/api/partner/orders/${order.id}/reject`, headers: partner });
    expect(rej.json().status).toBe('rejected');
    expect(payments.calls.find((c) => c.method === 'refundPayment')?.args).toMatchObject({ paymentIntentId: order.stripePaymentIntentId });
    expect((await points(customer)).balance).toBe(340);
  });

  it('pagamento annullato: ordine chiuso e punti restituiti', async () => {
    await onboardRestaurant();
    const { res, customer } = await placeOrder(100);
    const { order } = res.json();
    const ev = signedEvent('payment_intent.canceled', { id: order.stripePaymentIntentId });
    await app.inject({ method: 'POST', url: '/api/webhooks/stripe', payload: ev.payload, headers: ev.headers });
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row!.status).toBe('canceled');
    expect((await points(customer)).balance).toBe(340);
  });

  it('piatto esaurito e punti insufficienti vengono rifiutati', async () => {
    const partner = await onboardRestaurant();
    const margherita = demo.items.find((i) => i.name === 'Margherita')!;
    await app.inject({ method: 'PATCH', url: `/api/partner/menu/${margherita.id}`, headers: partner, payload: { available: false } });
    const { res } = await placeOrder();
    expect(res.json().error).toBe('item_unavailable');

    await app.inject({ method: 'PATCH', url: `/api/partner/menu/${margherita.id}`, headers: partner, payload: { available: true } });
    const tooMany = await placeOrder(400);
    expect(tooMany.res.json().error).toBe('insufficient_points');
  });
});

describe('ruoli', () => {
  it('il cliente non entra nel pannello ristoratore né nella console admin', async () => {
    const customer = await login('sara@eatsy.test');
    expect((await app.inject({ method: 'GET', url: '/api/partner/orders/live', headers: customer })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/admin/overview', headers: customer })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/admin/overview' })).statusCode).toBe(401);
  });

  it('l\'admin cambia commissioni e funzioni dell\'app', async () => {
    const admin = await login('admin@eatsy.test');
    const plan = await app.inject({ method: 'PATCH', url: '/api/admin/plans/pro', headers: admin, payload: { commissionBps: 450 } });
    expect(plan.json().commissionBps).toBe(450);
    const s = await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: admin, payload: { features: { table: false } } });
    expect(s.json().features).toMatchObject({ table: false, delivery: true });
    const overview = await app.inject({ method: 'GET', url: '/api/admin/overview', headers: admin });
    expect(overview.json()).toMatchObject({ activeRestaurants: 0, loyaltyMembers: 1 });
    const r = await app.inject({ method: 'PATCH', url: `/api/admin/restaurants/${demo.restaurant.id}`, headers: admin, payload: { planId: 'gratis' } });
    expect(r.statusCode).toBe(400);
  });
});
