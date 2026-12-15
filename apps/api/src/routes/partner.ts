import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { menuItems, orders, pointsLedger, restaurants, users } from '../db/schema.js';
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
    // Ordini
    acceptingOrders: z.boolean(),
    deliveryFeeCents: z.number().int().min(0).max(2000),
    offersDelivery: z.boolean(),
    offersPickup: z.boolean(),
    offersTable: z.boolean(),
    // Marchio dell'app
    name: z.string().min(1).max(80),
    tagline: z.string().max(120),
    brandColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Colore in formato #RRGGBB'),
    slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, 'Solo lettere minuscole, numeri e trattini'),
    // Programma fedeltà
    loyaltyEnabled: z.boolean(),
    pointsPerEuro: z.number().int().min(1).max(10),
    pointsMultiplier: z.number().int().min(1).max(5),
    pointValueCents: z.number().int().min(1).max(100),
    redeemStepPoints: z.number().int().min(10).max(5000),
    tierSilverPoints: z.number().int().min(1),
    tierGoldPoints: z.number().int().min(1),
  })
  .partial();

export async function partnerRoutes(app: FastifyInstance, deps: Deps, publicUrl: string) {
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
        const silver = body.tierSilverPoints ?? r.tierSilverPoints;
        const gold = body.tierGoldPoints ?? r.tierGoldPoints;
        if (gold <= silver) throw new AppError(400, 'invalid_tiers', 'Il livello Gold deve richiedere più punti del Silver');
        if (body.slug && body.slug !== r.slug) {
          const [taken] = await db.select({ id: restaurants.id }).from(restaurants).where(eq(restaurants.slug, body.slug));
          if (taken) throw new AppError(409, 'slug_taken', 'Questo indirizzo è già usato da un altro locale');
        }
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
        if (payments.mode === 'demo' && !r.chargesEnabled) {
          // Demo: nessun modulo Stripe, il locale è subito pronto a incassare
          await db
            .update(restaurants)
            .set({ chargesEnabled: true, payoutsEnabled: true, ...(r.status === 'pending' ? { status: 'active' as const } : {}) })
            .where(eq(restaurants.id, r.id));
        }
        const url = await payments.createOnboardingLink({
          accountId: r.stripeAccountId!,
          refreshUrl: `${publicUrl}/partner/pagamenti?riprova=1`,
          returnUrl: `${publicUrl}/partner/pagamenti?completato=1`,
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

      p.get('/orders/history', async (req) => {
        const r = await myRestaurant(req);
        return listOrders(db, { restaurantId: r.id, statuses: ['completed', 'rejected', 'refunded'] });
      });

      // Clienti iscritti al programma del locale, dal saldo più alto
      p.get('/loyalty/members', async (req) => {
        const r = await myRestaurant(req);
        const balance = sql<string>`sum(${pointsLedger.delta})`;
        const rows = await db
          .select({
            customerId: pointsLedger.customerId,
            name: users.name,
            balance,
            earned: sql<string>`sum(case when ${pointsLedger.kind} = 'earn' then ${pointsLedger.delta} else 0 end)`,
            orders: sql<string>`count(distinct ${pointsLedger.orderId})`,
          })
          .from(pointsLedger)
          .innerJoin(users, eq(users.id, pointsLedger.customerId))
          .where(eq(pointsLedger.restaurantId, r.id))
          .groupBy(pointsLedger.customerId, users.name)
          .orderBy(desc(balance))
          .limit(50);
        return rows.map((m) => {
          const earned = Number(m.earned);
          return {
            customerId: m.customerId,
            name: m.name,
            balance: Number(m.balance),
            orders: Number(m.orders),
            tier: earned >= r.tierGoldPoints ? 'gold' : earned >= r.tierSilverPoints ? 'silver' : 'bronze',
          };
        });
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
