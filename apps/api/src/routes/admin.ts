import { and, countDistinct, eq, gte, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { orders, plans, pointsLedger, restaurants } from '../db/schema.js';
import { PAID_STATUSES } from '../domain/orderStatus.js';
import { getSettings, saveSettings } from '../domain/settings.js';
import { requireRole } from '../http/auth.js';
import { notFound } from '../http/errors.js';
import { adminRefundOrder, cancelStaleOrders, listOrders, type Deps } from '../services/orders.js';

// Console riservata al proprietario della piattaforma (ruolo admin).
export async function adminRoutes(app: FastifyInstance, deps: Deps) {
  const { db } = deps;

  app.register(
    async (a) => {
      a.addHook('preHandler', requireRole('admin'));

      // Numeri della panoramica: transato e ricavi per mese, ristoranti attivi, clienti con punti
      a.get('/overview', async () => {
        const since = new Date();
        since.setMonth(since.getMonth() - 5, 1);
        since.setHours(0, 0, 0, 0);
        const month = sql<string>`to_char(${orders.paidAt}, 'YYYY-MM')`;
        const monthly = await db
          .select({
            month,
            gmvCents: sql<string>`sum(${orders.totalCents})`,
            platformRevenueCents: sql<string>`sum(${orders.applicationFeeCents})`,
            orders: sql<string>`count(*)`,
          })
          .from(orders)
          .where(and(gte(orders.paidAt, since), inArray(orders.status, PAID_STATUSES)))
          .groupBy(month)
          .orderBy(month);
        const [active] = await db
          .select({ n: sql<string>`count(*)` })
          .from(restaurants)
          .where(eq(restaurants.status, 'active'));
        const [members] = await db.select({ n: countDistinct(pointsLedger.customerId) }).from(pointsLedger);
        return {
          monthly: monthly.map((m) => ({
            month: m.month,
            gmvCents: Number(m.gmvCents),
            platformRevenueCents: Number(m.platformRevenueCents),
            orders: Number(m.orders),
          })),
          activeRestaurants: Number(active?.n ?? 0),
          loyaltyMembers: Number(members?.n ?? 0),
        };
      });

      // --- Ristoranti ---
      a.get('/restaurants', async () => db.select().from(restaurants));

      a.patch('/restaurants/:id', async (req) => {
        const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
        const body = z
          .object({ status: z.enum(['pending', 'active', 'suspended']), planId: z.enum(['starter', 'pro', 'business']) })
          .partial()
          .parse(req.body);
        const [r] = await db.update(restaurants).set(body).where(eq(restaurants.id, id)).returning();
        if (!r) throw notFound('Ristorante');
        return r;
      });

      // --- Piani e commissioni ---
      a.get('/plans', async () => db.select().from(plans));

      a.patch('/plans/:id', async (req) => {
        const { id } = z.object({ id: z.string() }).parse(req.params);
        const body = z
          .object({
            name: z.string().min(1),
            monthlyFeeCents: z.number().int().min(0),
            commissionBps: z.number().int().min(0).max(3000), // massimo 30%
          })
          .partial()
          .parse(req.body);
        const [p] = await db.update(plans).set(body).where(eq(plans.id, id)).returning();
        if (!p) throw notFound('Piano');
        return p;
      });

      // --- Funzioni dell'app e regole fedeltà ---
      a.get('/settings', async () => getSettings(db));
      a.patch('/settings', async (req) => saveSettings(db, req.body));

      // --- Ordini ---
      a.get('/orders', async (req) => {
        const q = z.object({ restaurantId: z.string().uuid().optional() }).parse(req.query);
        return listOrders(db, { restaurantId: q.restaurantId });
      });
      a.post('/orders/:id/refund', async (req) => {
        const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
        return adminRefundOrder(deps, id);
      });

      // Da chiamare con un cron ogni 5 minuti
      a.post('/jobs/cancel-stale-orders', async () => ({ canceled: await cancelStaleOrders(deps) }));
    },
    { prefix: '/admin' },
  );
}
