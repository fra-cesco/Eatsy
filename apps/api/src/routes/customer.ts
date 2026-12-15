import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { menuItems, pointsLedger, restaurants } from '../db/schema.js';
import { getSettings } from '../domain/settings.js';
import { requireRole } from '../http/auth.js';
import { AppError, notFound } from '../http/errors.js';
import { getLoyaltySummary } from '../services/loyalty.js';
import { createOrder, getOrderWithItems, listOrders, markOrderPaid, quoteOrder, type Deps } from '../services/orders.js';

const OrderBody = z.object({
  restaurantId: z.string().uuid(),
  mode: z.enum(['delivery', 'pickup', 'table']),
  items: z.array(z.object({ menuItemId: z.string().uuid(), quantity: z.number().int().min(1).max(50) })).min(1).max(100),
  pointsToRedeem: z.number().int().min(0).default(0),
  tableLabel: z.string().max(40).optional(),
  deliveryAddress: z.string().max(300).optional(),
});

const Slug = z.object({ slug: z.string().min(1).max(60) });

export async function findRestaurantBySlug(deps: Deps, slug: string) {
  const [r] = await deps.db.select().from(restaurants).where(eq(restaurants.slug, slug));
  if (!r || r.status === 'suspended') throw notFound('Ristorante');
  return r;
}

export async function customerRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;

  // Elenco delle app attive (pagina demo e console)
  app.get('/apps', async () =>
    db
      .select({
        slug: restaurants.slug,
        name: restaurants.name,
        city: restaurants.city,
        cuisine: restaurants.cuisine,
        tagline: restaurants.tagline,
        brandColor: restaurants.brandColor,
      })
      .from(restaurants)
      .where(eq(restaurants.status, 'active')),
  );

  // Profilo pubblico dell'app di un locale: marchio, modalità d'ordine, regole del suo programma punti
  app.get('/restaurants/:slug', async (req) => {
    const { slug } = Slug.parse(req.params);
    const r = await findRestaurantBySlug(deps, slug);
    const settings = await getSettings(db);
    return {
      id: r.id,
      slug: r.slug,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      tagline: r.tagline,
      brandColor: r.brandColor,
      deliveryFeeCents: r.deliveryFeeCents,
      serviceFeeCents: settings.serviceFeeCents,
      canOrder: r.status === 'active' && r.chargesEnabled && r.acceptingOrders,
      acceptingOrders: r.acceptingOrders,
      modes: {
        delivery: settings.features.delivery && r.offersDelivery,
        pickup: settings.features.pickup && r.offersPickup,
        table: settings.features.table && r.offersTable,
      },
      loyalty: {
        enabled: settings.features.loyalty && r.loyaltyEnabled,
        pointsPerEuro: r.pointsPerEuro,
        pointsMultiplier: r.pointsMultiplier,
        pointValueCents: r.pointValueCents,
        redeemStepPoints: r.redeemStepPoints,
        tierSilverPoints: r.tierSilverPoints,
        tierGoldPoints: r.tierGoldPoints,
      },
    };
  });

  app.get('/restaurants/:slug/menu', async (req) => {
    const { slug } = Slug.parse(req.params);
    const r = await findRestaurantBySlug(deps, slug);
    return db
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.restaurantId, r.id), eq(menuItems.available, true)))
      .orderBy(asc(menuItems.sortOrder), asc(menuItems.name));
  });

  app.register(async (auth) => {
    auth.addHook('preHandler', requireRole('customer'));

    // Conto calcolato dal server per il carrello, senza creare l'ordine
    auth.post('/orders/quote', async (req) => quoteOrder(deps, req.user.sub, OrderBody.parse(req.body)));

    // Crea l'ordine e restituisce il client_secret per il Payment Element di Stripe
    auth.post('/orders', async (req, reply) => {
      const { order, clientSecret } = await createOrder(deps, req.user.sub, OrderBody.parse(req.body));
      return reply.code(201).send({ order, clientSecret, paymentsMode: deps.payments.mode });
    });

    // Solo in modalità demo: conferma il pagamento simulato
    auth.post('/me/orders/:id/demo-pay', async (req) => {
      if (deps.payments.mode !== 'demo') throw new AppError(404, 'not_found', 'Non disponibile');
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const order = await getOrderWithItems(db, id);
      if (!order || order.customerId !== req.user.sub) throw notFound('Ordine');
      return markOrderPaid(db, id);
    });

    auth.get('/me/orders', async (req) => {
      const q = z.object({ restaurantId: z.string().uuid().optional() }).parse(req.query);
      return listOrders(db, { customerId: req.user.sub, restaurantId: q.restaurantId });
    });

    auth.get('/me/orders/:id', async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const order = await getOrderWithItems(db, id);
      if (!order || order.customerId !== req.user.sub) throw notFound('Ordine');
      return order;
    });

    // Saldo e storico punti del cliente nel programma di un locale
    auth.get('/me/points/:slug', async (req) => {
      const { slug } = Slug.parse(req.params);
      const r = await findRestaurantBySlug(deps, slug);
      const settings = await getSettings(db);
      const summary = await getLoyaltySummary(db, req.user.sub, r, settings.features.loyalty);
      const history = await db
        .select()
        .from(pointsLedger)
        .where(and(eq(pointsLedger.customerId, req.user.sub), eq(pointsLedger.restaurantId, r.id)))
        .orderBy(desc(pointsLedger.createdAt))
        .limit(50);
      return { ...summary, history };
    });
  });
}
