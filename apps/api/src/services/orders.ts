import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { menuItems, orderItems, orders, plans, restaurants, users } from '../db/schema.js';
import { canTransition, nextPartnerStep, PAID_STATUSES, type OrderStatus } from '../domain/orderStatus.js';
import { PricingError, priceOrder, type OrderMode } from '../domain/pricing.js';
import { getSettings } from '../domain/settings.js';
import { AppError, conflict, notFound } from '../http/errors.js';
import type { PaymentGateway } from '../payments/gateway.js';
import { awardPoints, clawBackEarned, getBalance, recordRedeem, reverseRedeem } from './loyalty.js';

export interface Deps {
  db: Db;
  payments: PaymentGateway;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type OrderRow = typeof orders.$inferSelect;

export interface CreateOrderInput {
  restaurantId: string;
  mode: OrderMode;
  items: { menuItemId: string; quantity: number }[];
  pointsToRedeem: number;
  tableLabel?: string;
  deliveryAddress?: string;
}

type Restaurant = typeof restaurants.$inferSelect;

// Controlla l'ordine e ne calcola il conto, senza scrivere nulla.
// Usato sia dal preventivo nel carrello sia dalla creazione dell'ordine.
async function prepareOrder(tx: Db | Tx, customerId: string, input: CreateOrderInput) {
  const settings = await getSettings(tx as Db);
  const [restaurant] = await tx.select().from(restaurants).where(eq(restaurants.id, input.restaurantId));
  if (!restaurant) throw notFound('Ristorante');
  if (restaurant.status !== 'active' || !restaurant.chargesEnabled || !restaurant.stripeAccountId) {
    throw new AppError(409, 'restaurant_unavailable', 'Il ristorante non accetta pagamenti al momento');
  }
  if (!restaurant.acceptingOrders) throw new AppError(409, 'restaurant_paused', 'Il ristorante è in pausa');
  const modeOffered = { delivery: restaurant.offersDelivery, pickup: restaurant.offersPickup, table: restaurant.offersTable };
  if (!settings.features[input.mode] || !modeOffered[input.mode]) {
    throw new AppError(400, 'mode_unavailable', 'Modalità d\'ordine non disponibile');
  }

  const [plan] = await tx.select().from(plans).where(eq(plans.id, restaurant.planId));
  if (!plan) throw notFound('Piano');

  // Unisce righe duplicate dello stesso piatto
  const qty = new Map<string, number>();
  for (const it of input.items) qty.set(it.menuItemId, (qty.get(it.menuItemId) ?? 0) + it.quantity);
  const ids = [...qty.keys()];
  const found = ids.length
    ? await tx
        .select()
        .from(menuItems)
        .where(and(inArray(menuItems.id, ids), eq(menuItems.restaurantId, restaurant.id)))
    : [];
  if (found.length !== ids.length) throw new AppError(400, 'unknown_item', 'Uno dei piatti non esiste');
  const soldOut = found.find((m) => !m.available);
  if (soldOut) throw new AppError(409, 'item_unavailable', `${soldOut.name} è esaurito`);

  const lines = found.map((m) => ({ menuItem: m, quantity: qty.get(m.id)! }));
  const pointsBalance = await getBalance(tx, customerId, restaurant.id);
  const price = priceOrder({
    lines: lines.map((l) => ({ unitPriceCents: l.menuItem.priceCents, quantity: l.quantity })),
    mode: input.mode,
    restaurant,
    commissionBps: plan.commissionBps,
    settings: {
      serviceFeeCents: settings.serviceFeeCents,
      pointValueCents: restaurant.pointValueCents,
      redeemStepPoints: restaurant.redeemStepPoints,
      loyaltyEnabled: settings.features.loyalty && restaurant.loyaltyEnabled,
    },
    pointsToRedeem: input.pointsToRedeem,
    pointsBalance,
  });
  return { restaurant, lines, price, pointsBalance };
}

// Preventivo per il carrello: stessi controlli e stessi importi dell'ordine vero.
export async function quoteOrder(deps: Deps, customerId: string, input: CreateOrderInput) {
  const { price, pointsBalance } = await prepareOrder(deps.db, customerId, input);
  const { commissionCents: _c, applicationFeeCents: _a, restaurantNetCents: _n, ...forCustomer } = price;
  return { ...forCustomer, pointsBalance };
}

export async function createOrder(deps: Deps, customerId: string, input: CreateOrderInput) {
  const { db, payments } = deps;

  const { order, restaurant, email } = await db.transaction(async (tx) => {
    // Blocca la riga del cliente: due ordini in parallelo non possono spendere gli stessi punti.
    const [customer] = await tx.select().from(users).where(eq(users.id, customerId)).for('update');
    if (!customer) throw notFound('Cliente');
    if (input.mode === 'delivery' && !input.deliveryAddress) {
      throw new AppError(400, 'address_required', 'Serve l\'indirizzo di consegna');
    }
    if (input.mode === 'table' && !input.tableLabel) throw new AppError(400, 'table_required', 'Serve il numero del tavolo');

    const { restaurant, lines, price } = await prepareOrder(tx, customerId, input);

    const [order] = await tx
      .insert(orders)
      .values({
        restaurantId: restaurant.id,
        customerId,
        mode: input.mode,
        tableLabel: input.mode === 'table' ? input.tableLabel : null,
        deliveryAddress: input.mode === 'delivery' ? input.deliveryAddress : null,
        subtotalCents: price.subtotalCents,
        deliveryFeeCents: price.deliveryFeeCents,
        serviceFeeCents: price.serviceFeeCents,
        discountCents: price.discountCents,
        totalCents: price.totalCents,
        applicationFeeCents: price.applicationFeeCents,
        pointsRedeemed: price.pointsRedeemed,
        pointsToEarn: price.pointsToEarn,
      })
      .returning();
    if (!order) throw new Error('Inserimento ordine fallito');
    await tx.insert(orderItems).values(
      lines.map((l) => ({
        orderId: order.id,
        menuItemId: l.menuItem.id,
        name: l.menuItem.name,
        unitPriceCents: l.menuItem.priceCents,
        quantity: l.quantity,
      })),
    );
    // I punti si scalano subito; se il pagamento non va a buon fine vengono restituiti.
    await recordRedeem(tx, order);
    return { order, restaurant: restaurant as Restaurant, email: customer.email };
  });

  let intent: { id: string; clientSecret: string };
  try {
    intent = await payments.createPaymentIntent({
      orderId: order.id,
      orderNumber: order.number,
      amountCents: order.totalCents,
      applicationFeeCents: order.applicationFeeCents,
      destinationAccountId: restaurant.stripeAccountId!,
      restaurantName: restaurant.name,
      customerEmail: email,
    });
  } catch (err) {
    await db.transaction(async (tx) => {
      await transition(tx, order.id, ['awaiting_payment'], 'canceled');
      await reverseRedeem(tx, order);
    });
    throw err;
  }
  await db.update(orders).set({ stripePaymentIntentId: intent.id }).where(eq(orders.id, order.id));
  return { order: { ...order, stripePaymentIntentId: intent.id }, clientSecret: intent.clientSecret };
}

// Solo modalità demo: simula la conferma di pagamento che in produzione arriva dal webhook Stripe.
export async function markOrderPaid(db: Db, orderId: string) {
  return transition(db, orderId, ['awaiting_payment'], 'placed');
}

// Cambio di stato condizionato: se un'altra richiesta l'ha già cambiato, nessuna sovrascrittura.
export async function transition(tx: Db | Tx, orderId: string, from: OrderStatus[], to: OrderStatus): Promise<OrderRow> {
  const allowed = from.filter((f) => canTransition(f, to));
  if (allowed.length === 0) throw conflict(`Passaggio a ${to} non consentito`);
  const [row] = await tx
    .update(orders)
    .set({ status: to, ...(to === 'placed' ? { paidAt: new Date() } : {}) })
    .where(and(eq(orders.id, orderId), inArray(orders.status, allowed)))
    .returning();
  if (!row) throw conflict('L\'ordine è già stato aggiornato');
  return row;
}

async function loadRestaurantOrder(db: Db | Tx, restaurantId: string, orderId: string) {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)));
  if (!order) throw notFound('Ordine');
  return order;
}

// Pulsante del pannello: Accetta → Pronto → Consegnato. Alla consegna si accreditano i punti.
export async function advanceOrder(deps: Deps, restaurantId: string, orderId: string) {
  return deps.db.transaction(async (tx) => {
    const order = await loadRestaurantOrder(tx, restaurantId, orderId);
    const next = nextPartnerStep(order.status);
    if (!next) throw conflict('Questo ordine non può avanzare');
    const updated = await transition(tx, order.id, [order.status], next);
    if (next === 'completed') await awardPoints(tx, updated);
    return updated;
  });
}

// Rifiuto di un ordine nuovo: rimborso totale al cliente e punti restituiti.
export async function rejectOrder(deps: Deps, restaurantId: string, orderId: string) {
  const order = await loadRestaurantOrder(deps.db, restaurantId, orderId);
  if (order.status !== 'placed') throw conflict('Si possono rifiutare solo gli ordini nuovi');
  return refundAndClose(deps, order, 'rejected');
}

// Rimborso deciso dall'amministrazione, anche dopo la consegna.
export async function adminRefundOrder(deps: Deps, orderId: string) {
  const [order] = await deps.db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) throw notFound('Ordine');
  if (!PAID_STATUSES.includes(order.status)) throw conflict('L\'ordine non risulta pagato');
  return refundAndClose(deps, order, 'refunded');
}

async function refundAndClose(deps: Deps, order: OrderRow, to: 'rejected' | 'refunded') {
  if (!order.stripePaymentIntentId) throw conflict('Nessun pagamento da rimborsare');
  // Prima il rimborso (idempotente lato Stripe), poi il database: un retry è sempre sicuro.
  await deps.payments.refundPayment({ paymentIntentId: order.stripePaymentIntentId, orderId: order.id });
  return deps.db.transaction(async (tx) => {
    let updated: OrderRow;
    try {
      updated = await transition(tx, order.id, PAID_STATUSES, to);
    } catch (err) {
      // Il ristorante ha accettato nel frattempo: i soldi sono già tornati, l'ordine risulta rimborsato.
      if (to !== 'rejected') throw err;
      updated = await transition(tx, order.id, PAID_STATUSES, 'refunded');
    }
    await reverseRedeem(tx, updated);
    await clawBackEarned(tx, updated);
    return updated;
  });
}

// Da eseguire ogni pochi minuti (cron): chiude gli ordini mai pagati e restituisce i punti.
export async function cancelStaleOrders(deps: Deps, olderThanMinutes = 30) {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60_000);
  const stale = await deps.db
    .select()
    .from(orders)
    .where(and(eq(orders.status, 'awaiting_payment'), lt(orders.createdAt, cutoff)));
  let canceled = 0;
  for (const order of stale) {
    if (order.stripePaymentIntentId) {
      try {
        await deps.payments.cancelPaymentIntent(order.stripePaymentIntentId);
      } catch {
        continue; // probabilmente pagato proprio ora: ci penserà il webhook
      }
    }
    await deps.db.transaction(async (tx) => {
      await transition(tx, order.id, ['awaiting_payment'], 'canceled');
      await reverseRedeem(tx, order);
    });
    canceled++;
  }
  return canceled;
}

export async function getOrderWithItems(db: Db, orderId: string) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order) return null;
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  return { ...order, items };
}

export async function listOrders(db: Db, where: { restaurantId?: string; customerId?: string; statuses?: OrderStatus[] }) {
  const conds = [
    where.restaurantId ? eq(orders.restaurantId, where.restaurantId) : undefined,
    where.customerId ? eq(orders.customerId, where.customerId) : undefined,
    where.statuses ? inArray(orders.status, where.statuses) : undefined,
  ].filter((c) => c !== undefined);
  const rows = await db
    .select()
    .from(orders)
    .where(and(...conds))
    .orderBy(desc(orders.createdAt))
    .limit(100);
  if (rows.length === 0) return [];
  const items = await db
    .select()
    .from(orderItems)
    .where(inArray(orderItems.orderId, rows.map((r) => r.id)));
  return rows.map((r) => ({ ...r, items: items.filter((i) => i.orderId === r.id) }));
}

export { PricingError };
