import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import Stripe from 'stripe';
import { buildApp } from '../src/app.js';
import type { Db } from '../src/db/client.js';
import * as schema from '../src/db/schema.js';
import type { PaymentGateway } from '../src/payments/gateway.js';

export const WEBHOOK_SECRET = 'whsec_test_platform';
export const CONNECT_SECRET = 'whsec_test_connect';
const stripe = new Stripe('sk_test_dummy'); // usato solo per firmare/verificare, nessuna chiamata di rete

// Postgres vero (PGlite, in memoria) con le stesse migrazioni della produzione
export async function createTestDb(): Promise<Db> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
  return db as unknown as Db;
}

export class FakeGateway implements PaymentGateway {
  readonly mode = 'stripe' as const;
  calls: { method: string; args: unknown }[] = [];
  private n = 0;
  async createConnectedAccount(args: { restaurantId: string }) {
    this.calls.push({ method: 'createConnectedAccount', args });
    return { id: `acct_test_${++this.n}` };
  }
  async createOnboardingLink(args: { accountId: string }) {
    this.calls.push({ method: 'createOnboardingLink', args });
    return `https://connect.stripe.test/onboarding/${args.accountId}`;
  }
  async createDashboardLink(accountId: string) {
    return `https://connect.stripe.test/express/${accountId}`;
  }
  async createPaymentIntent(args: Parameters<PaymentGateway['createPaymentIntent']>[0]) {
    this.calls.push({ method: 'createPaymentIntent', args });
    const id = `pi_test_${++this.n}`;
    return { id, clientSecret: `${id}_secret` };
  }
  async cancelPaymentIntent(id: string) {
    this.calls.push({ method: 'cancelPaymentIntent', args: id });
  }
  async refundPayment(args: { paymentIntentId: string; orderId: string }) {
    this.calls.push({ method: 'refundPayment', args });
  }
  verifyWebhook(rawBody: Buffer, signature: string, secret: string) {
    return stripe.webhooks.constructEvent(rawBody, signature, secret);
  }
}

export async function createTestApp<G extends PaymentGateway = FakeGateway>(db: Db, payments: G = new FakeGateway() as unknown as G, webDist?: string) {
  const app = await buildApp(
    { db, payments },
    {
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-abbastanza-lungo',
      PUBLIC_URL: 'http://eatsy.test',
      DEMO_LOGIN: true,
      STRIPE_PUBLISHABLE_KEY: 'pk_test_dummy',
      STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
      STRIPE_CONNECT_WEBHOOK_SECRET: CONNECT_SECRET,
      WEB_DIST: webDist ?? '/nonexistent',
    },
  );
  return { app, payments };
}

// Evento Stripe firmato come lo firmerebbe Stripe
export function signedEvent(type: string, object: Record<string, unknown>, secret = WEBHOOK_SECRET, id = `evt_${Math.random().toString(36).slice(2)}`) {
  const payload = JSON.stringify({ id, object: 'event', type, data: { object }, api_version: '2026-11-18.endive', created: 0, livemode: false });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return { payload, headers: { 'content-type': 'application/json', 'stripe-signature': signature } };
}
