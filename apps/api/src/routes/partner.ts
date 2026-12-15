import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { menuItems, orders, restaurants, users } from '../db/schema.js';
import { requireRole } from '../http/auth.js';
import { AppError, notFound } from '../http/errors.js';
import { advanceOrder, listOrders, rejectOrder, type Deps } from '../services/orders.js';

const MenuItemBody = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).default(''),
  category: z.string().min(1).max(60).default('Piatti'),
  priceCents: z.number().int().min(0).max(100_000),
  available: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

const SettingsBody = z
  .object({
    acceptingOrders: z.boolean(),
    deliveryFeeCents: z.number().int().min(0).max(2000),
    pointsPerEuro: z.number().int().min(1).max(10),
    pointsMultiplier: z.number().int().min(1).max(5),
    offersDelivery: z.boolean(),
    offersPickup: z.boolean(),
    offersTable: z.boolean(),
  })
  .partial();

export async function partnerRoutes(app: FastifyInstance, deps: Deps, partnerAppUrl: string) {
  const { db, payments } = deps;

  // MVP: un ristoratore gestisce un locale. Più sedi = piano Business, da aggiungere.
  async function myRestaurant(req: FastifyRequest) {
    const q = req.query as { restaurantId?: string };
    const where =
      req.user.role === 'admin' && q.restaurantId ? eq(restaurants.id, q.restaurantId) : eq(restaurants.ownerId, req.user.sub);
    const [r] = await db.select().from(restaurants).where(where);
    if (!r) throw notFound('Ristorante');
    return r;
  }

  app.register(
    async (p) => {
      p.addHook('preHandler', requireRole('partner'));

      p.get('/restaurant', async (req) => myRestaurant(req));

      p.patch('/restaurant', async (req) => {
        const r = await myRestaurant(req);
        const body = SettingsBody.parse(req.body);
        const [updated] = await db.update(restaurants).set(body).where(eq(restaurants.id, r.id)).returning();
        return updated;
      });

      // --- Stripe Connect ---
      // Crea (una volta) l'account Stripe del locale e restituisce il link di onboarding.
      p.post('/stripe/onboarding', async (req) => {
        let r = await myRestaurant(req);
        if (!r.stripeAccountId) {
          const [owner] = await db.select().from(users).where(eq(users.id, r.ownerId));
          const account = await payments.createConnectedAccount({ email: owner!.email, restaurantName: r.name, restaurantId: r.id });
          const [updated] = await db
            .update(restaurants)
            .set({ stripeAccountId: account.id })
            .where(eq(restaurants.id, r.id))
            .returning();
          r = updated!;
        }
        const base = partnerAppUrl;
        const url = await payments.createOnboardingLink({
          accountId: r.stripeAccountId!,
          refreshUrl: `${base}/impostazioni/pagamenti?riprova=1`,
          returnUrl: `${base}/impostazioni/pagamenti?completato=1`,
        });
        return { url };
      });

      // Accesso alla dashboard Express: bonifici, documenti, IBAN
      p.post('/stripe/dashboard', async (req) => {
        const r = await myRestaurant(req);
        if (!r.stripeAccountId) throw new AppError(409, 'not_onboarded', 'Completa prima l\'attivazione dei pagamenti');
        return { url: await payments.createDashboardLink(r.stripeAccountId) };
      });

      // --- Ordini ---
      p.get('/orders/live', async (req) => {
        const r = await myRestaurant(req);
        return listOrders(db, { restaurantId: r.id, statuses: ['placed', 'preparing', 'ready'] });
      });

      p.post('/orders/:id/advance', async (req) => {
        const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
        const r = await myRestaurant(req);
        return advanceOrder(deps, r.id, id);
      });

      p.post('/orders/:id/reject', async (req) => {
        const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
        const r = await myRestaurant(req);
        return rejectOrder(deps, r.id, id);
      });

      // --- Menu ---
      p.get('/menu', async (req) => {
        const r = await myRestaurant(req);
        return db.select().from(menuItems).where(eq(menuItems.restaurantId, r.id));
      });

      p.post('/menu', async (req, reply) => {
        const r = await myRestaurant(req);
        const body = MenuItemBody.parse(req.body);
        const [item] = await db.insert(menuItems).values({ ...body, restaurantId: r.id }).returning();
        return reply.code(201).send(item);
      });

      // Anche "esaurito" passa da qui: { "available": false }
      p.patch('/menu/:id', async (req) => {
        const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
        const r = await myRestaurant(req);
        const body = MenuItemBody.partial().parse(req.body);
        const [item] = await db
          .update(menuItems)
          .set(body)
          .where(and(eq(menuItems.id, id), eq(menuItems.restaurantId, r.id)))
          .returning();
        if (!item) throw notFound('Piatto');
        return item;
      });

      // --- Numeri di oggi per le schede in alto ---
      p.get('/stats/today', async (req) => {
        const r = await myRestaurant(req);
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        const [row] = await db
          .select({
            orders: sql<string>`count(*)`,
            grossCents: sql<string>`coalesce(sum(${orders.totalCents}), 0)`,
            feesCents: sql<string>`coalesce(sum(${orders.applicationFeeCents}), 0)`,
          })
          .from(orders)
          .where(
            and(
              eq(orders.restaurantId, r.id),
              gte(orders.paidAt, start),
              inArray(orders.status, ['placed', 'preparing', 'ready', 'completed']),
            ),
          );
        const count = Number(row?.orders ?? 0);
        const gross = Number(row?.grossCents ?? 0);
        return {
          orders: count,
          grossCents: gross,
          netCents: gross - Number(row?.feesCents ?? 0),
          averageTicketCents: count ? Math.round(gross / count) : 0,
        };
      });
    },
    { prefix: '/partner' },
  );
}
