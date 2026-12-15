import { eq } from 'drizzle-orm';
import type Stripe from 'stripe';
import type { Db } from '../db/client.js';
import { orders, restaurants, stripeEvents } from '../db/schema.js';
import { PAID_STATUSES } from '../domain/orderStatus.js';
import { clawBackEarned, reverseRedeem } from './loyalty.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

// Registra l'evento e lo elabora nella stessa transazione: se qualcosa fallisce
// non resta registrato e Stripe lo rimanda. Se è già stato visto, non fa nulla.
async function once(db: Db, event: Stripe.Event, handle: (tx: Tx) => Promise<void>): Promise<'processed' | 'duplicate'> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(stripeEvents)
      .values({ id: event.id, type: event.type })
      .onConflictDoNothing()
      .returning({ id: stripeEvents.id });
    if (inserted.length === 0) return 'duplicate';
    await handle(tx);
    return 'processed';
  });
}

async function orderByIntent(tx: Tx, paymentIntentId: string) {
  const [order] = await tx.select().from(orders).where(eq(orders.stripePaymentIntentId, paymentIntentId)).for('update');
  return order;
}

// Eventi dell'account piattaforma: pagamenti e rimborsi
export function handlePlatformEvent(db: Db, event: Stripe.Event) {
  return once(db, event, async (tx) => {
    switch (event.type) {
      case 'payment_intent.succeeded': {
        const order = await orderByIntent(tx, event.data.object.id);
        if (order?.status === 'awaiting_payment') {
          await tx.update(orders).set({ status: 'placed', paidAt: new Date() }).where(eq(orders.id, order.id));
        }
        return;
      }
      case 'payment_intent.canceled': {
        const order = await orderByIntent(tx, event.data.object.id);
        if (order?.status === 'awaiting_payment') {
          await tx.update(orders).set({ status: 'canceled' }).where(eq(orders.id, order.id));
          await reverseRedeem(tx, order);
        }
        return;
      }
      case 'charge.refunded': {
        // Rimborsi fatti dalla dashboard Stripe, fuori dall'app
        const charge = event.data.object;
        const piId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
        if (!piId || !charge.refunded) return; // solo rimborsi totali
        const order = await orderByIntent(tx, piId);
        if (order && PAID_STATUSES.includes(order.status)) {
          await tx.update(orders).set({ status: 'refunded' }).where(eq(orders.id, order.id));
          await reverseRedeem(tx, order);
          await clawBackEarned(tx, order);
        }
        return;
      }
      default:
        return; // altri eventi: ignorati ma registrati
    }
  });
}

// Eventi degli account Connect dei ristoranti
export function handleConnectEvent(db: Db, event: Stripe.Event) {
  return once(db, event, async (tx) => {
    if (event.type !== 'account.updated') return;
    const account = event.data.object;
    const [restaurant] = await tx.select().from(restaurants).where(eq(restaurants.stripeAccountId, account.id));
    if (!restaurant) return;
    const chargesEnabled = Boolean(account.charges_enabled);
    await tx
      .update(restaurants)
      .set({
        chargesEnabled,
        payoutsEnabled: Boolean(account.payouts_enabled),
        // Onboarding completato: il locale va online da solo, a meno che l'admin non l'abbia sospeso
        ...(chargesEnabled && restaurant.status === 'pending' ? { status: 'active' as const } : {}),
      })
      .where(eq(restaurants.id, restaurant.id));
  });
}
