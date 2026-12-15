import { and, asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { menuItems, pointsLedger, restaurants } from '../db/schema.js';
import { getSettings } from '../domain/settings.js';
import { requireRole } from '../http/auth.js';
import { notFound } from '../http/errors.js';
import { getLoyaltySummary } from '../services/loyalty.js';
import { createOrder, getOrderWithItems, listOrders, type Deps } from '../services/orders.js';

const CreateOrderBody = z.object({
  restaurantId: z.string().uuid(),
  mode: z.enum(['delivery', 'pickup', 'table']),
  items: z.array(z.object({ menuItemId: z.string().uuid(), quantity: z.number().int().min(1).max(50) })).min(1).max(100),
  pointsToRedeem: z.number().int().min(0).default(0),
  tableLabel: z.string().max(40).optional(),
  deliveryAddress: z.string().max(300).optional(),
});

export async function customerRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;

  // Pubbliche: elenco locali e menu (servono anche al menu QR senza login)
  app.get('/restaurants', async () => {
    return db
      .select({
        id: restaurants.id,
        name: restaurants.name,
        city: restaurants.city,
        cuisine: restaurants.cuisine,
        deliveryFeeCents: restaurants.deliveryFeeCents,
        pointsMultiplier: restaurants.pointsMultiplier,
        acceptingOrders: restaurants.acceptingOrders,
        offersDelivery: restaurants.offersDelivery,
        offersPickup: restaurants.offersPickup,
        offersTable: restaurants.offersTable,
      })
      .from(restaurants)
      .where(and(eq(restaurants.status, 'active'), eq(restaurants.chargesEnabled, true)));
  });

  app.get('/restaurants/:id/menu', async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const [r] = await db.select().from(restaurants).where(and(eq(restaurants.id, id), eq(restaurants.status, 'active')));
    if (!r) throw notFound('Ristorante');
    const items = await db
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.restaurantId, id), eq(menuItems.available, true)))
      .orderBy(asc(menuItems.sortOrder), asc(menuItems.name));
    return { restaurant: { id: r.id, name: r.name, cuisine: r.cuisine, pointsPerEuro: r.pointsPerEuro, pointsMultiplier: r.pointsMultiplier }, items };
  });

  app.register(async (auth) => {
    auth.addHook('preHandler', requireRole('customer'));

    // Crea l'ordine e restituisce il client_secret per il Payment Element di Stripe
    auth.post('/orders', async (req, reply) => {
      const body = CreateOrderBody.parse(req.body);
      const { order, clientSecret } = await createOrder(deps, req.user.sub, body);
      return reply.code(201).send({ order, clientSecret });
    });

    auth.get('/me/orders', async (req) => listOrders(db, { customerId: req.user.sub }));

    auth.get('/me/orders/:id', async (req) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
      const order = await getOrderWithItems(db, id);
      if (!order || order.customerId !== req.user.sub) throw notFound('Ordine');
      return order;
    });

    auth.get('/me/points', async (req) => {
      const summary = await getLoyaltySummary(db, req.user.sub, await getSettings(db));
      const history = await db
        .select()
        .from(pointsLedger)
        .where(eq(pointsLedger.customerId, req.user.sub))
        .orderBy(desc(pointsLedger.createdAt))
        .limit(50);
      return { ...summary, history };
    });
  });
}
