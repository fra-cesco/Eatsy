import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// Tutti gli importi sono in centesimi di euro (interi). Mai float per i soldi.

export const userRole = pgEnum('user_role', ['customer', 'partner', 'admin']);
export const restaurantStatus = pgEnum('restaurant_status', ['pending', 'active', 'suspended']);
export const orderMode = pgEnum('order_mode', ['delivery', 'pickup', 'table']);
export const orderStatus = pgEnum('order_status', [
  'awaiting_payment', // ordine creato, PaymentIntent in attesa
  'placed', // pagato: compare in "Nuovi" nel pannello ristoratore
  'preparing', // accettato dal ristorante
  'ready', // pronto al ritiro / affidato al rider
  'completed', // consegnato o ritirato: qui si accreditano i punti
  'rejected', // rifiutato dal ristorante: rimborso automatico
  'canceled', // pagamento mai completato o annullato
  'refunded', // rimborsato dopo il pagamento (es. dall'admin)
]);
export const pointsKind = pgEnum('points_kind', ['earn', 'redeem', 'redeem_reversal', 'expire', 'adjust']);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: userRole('role').notNull().default('customer'),
  ...timestamps,
});

export const plans = pgTable('plans', {
  id: text('id').primaryKey(), // 'starter' | 'pro' | 'business'
  name: text('name').notNull(),
  monthlyFeeCents: integer('monthly_fee_cents').notNull(),
  // Commissione in basis point: 500 = 5,00%
  commissionBps: integer('commission_bps').notNull(),
  ...timestamps,
});

export const restaurants = pgTable(
  'restaurants',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    // Indirizzo dell'app del locale: /r/<slug>
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    // Marchio della sua app
    brandColor: text('brand_color').notNull().default('#C2361C'),
    tagline: text('tagline').notNull().default(''),
    cuisine: text('cuisine').notNull().default(''),
    planId: text('plan_id')
      .notNull()
      .references(() => plans.id),
    status: restaurantStatus('status').notNull().default('pending'),
    acceptingOrders: boolean('accepting_orders').notNull().default(true),
    // Modalità d'ordine offerte da questo locale
    offersDelivery: boolean('offers_delivery').notNull().default(true),
    offersPickup: boolean('offers_pickup').notNull().default(true),
    offersTable: boolean('offers_table').notNull().default(false),
    deliveryFeeCents: integer('delivery_fee_cents').notNull().default(0),
    // Programma fedeltà del locale: punti, valore e livelli valgono solo qui
    loyaltyEnabled: boolean('loyalty_enabled').notNull().default(true),
    pointsPerEuro: integer('points_per_euro').notNull().default(1),
    pointsMultiplier: integer('points_multiplier').notNull().default(1),
    pointValueCents: integer('point_value_cents').notNull().default(5), // 5 = €0,05 a punto
    redeemStepPoints: integer('redeem_step_points').notNull().default(100),
    tierSilverPoints: integer('tier_silver_points').notNull().default(200),
    tierGoldPoints: integer('tier_gold_points').notNull().default(500),
    // Stripe Connect
    stripeAccountId: text('stripe_account_id').unique(),
    chargesEnabled: boolean('charges_enabled').notNull().default(false),
    payoutsEnabled: boolean('payouts_enabled').notNull().default(false),
    ...timestamps,
  },
  (t) => [index('restaurants_owner_idx').on(t.ownerId)],
);

export const menuItems = pgTable(
  'menu_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    category: text('category').notNull().default('Piatti'),
    priceCents: integer('price_cents').notNull(),
    available: boolean('available').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [index('menu_items_restaurant_idx').on(t.restaurantId)],
);

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    number: serial('number').notNull(), // numero leggibile: #2481
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id),
    mode: orderMode('mode').notNull(),
    status: orderStatus('status').notNull().default('awaiting_payment'),
    tableLabel: text('table_label'),
    deliveryAddress: text('delivery_address'),
    subtotalCents: integer('subtotal_cents').notNull(),
    deliveryFeeCents: integer('delivery_fee_cents').notNull(),
    serviceFeeCents: integer('service_fee_cents').notNull(),
    discountCents: integer('discount_cents').notNull(),
    totalCents: integer('total_cents').notNull(),
    // Quanto resta alla piattaforma: commissione + costi di servizio
    applicationFeeCents: integer('application_fee_cents').notNull(),
    pointsRedeemed: integer('points_redeemed').notNull().default(0),
    pointsToEarn: integer('points_to_earn').notNull().default(0),
    stripePaymentIntentId: text('stripe_payment_intent_id').unique(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('orders_restaurant_status_idx').on(t.restaurantId, t.status),
    index('orders_customer_idx').on(t.customerId),
  ],
);

export const orderItems = pgTable('order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  menuItemId: uuid('menu_item_id')
    .notNull()
    .references(() => menuItems.id),
  // Copie al momento dell'ordine: se il menu cambia, lo storico resta corretto
  name: text('name').notNull(),
  unitPriceCents: integer('unit_price_cents').notNull(),
  quantity: integer('quantity').notNull(),
});

// Registro punti a sola aggiunta: il saldo di un cliente in un locale è la somma dei delta.
export const pointsLedger = pgTable(
  'points_ledger',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => users.id),
    // Ogni movimento appartiene al programma di un solo locale
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id),
    orderId: uuid('order_id').references(() => orders.id),
    kind: pointsKind('kind').notNull(),
    delta: integer('delta').notNull(),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('points_customer_restaurant_idx').on(t.customerId, t.restaurantId),
    // Un solo accredito / riscatto / storno per ordine: rende sicuri i retry
    uniqueIndex('points_order_kind_uq')
      .on(t.orderId, t.kind)
      .where(sql`${t.orderId} is not null`),
  ],
);

// Impostazioni globali modificabili dalla console admin
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// Eventi Stripe già elaborati: Stripe può inviare lo stesso evento più volte
export const stripeEvents = pgTable('stripe_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
});
