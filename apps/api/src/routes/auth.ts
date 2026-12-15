import { eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { restaurants, users } from '../db/schema.js';
import { notFound } from '../http/errors.js';
import type { Deps } from '../services/orders.js';

export async function authRoutes(app: FastifyInstance, deps: Deps, opts: { demoLogin: boolean }) {
  app.get('/auth/me', async (req) => {
    await req.jwtVerify();
    const [user] = await deps.db.select().from(users).where(eq(users.id, req.user.sub));
    if (!user) throw notFound('Utente');
    return user;
  });

  if (!opts.demoLogin) return;

  // SOLO PROVA: accesso con la sola email. Un'email nuova crea un cliente.
  // In produzione va sostituito da codice via email/SMS o Accedi con Apple/Google.
  app.post('/auth/dev-login', async (req) => {
    const { email, name } = z.object({ email: z.string().email(), name: z.string().min(1).max(80).optional() }).parse(req.body);
    const normalized = email.trim().toLowerCase();
    let [user] = await deps.db.select().from(users).where(eq(users.email, normalized));
    if (!user) {
      [user] = await deps.db
        .insert(users)
        .values({ email: normalized, name: name ?? normalized.split('@')[0]!, role: 'customer' })
        .returning();
    }
    const token = app.jwt.sign({ sub: user!.id, role: user!.role }, { expiresIn: '30d' });
    return { token, user };
  });

  // Account di prova mostrati nella schermata di accesso
  app.get('/auth/demo-accounts', async () => {
    const rows = await deps.db
      .select({ email: users.email, name: users.name, role: users.role, restaurant: restaurants.name })
      .from(users)
      .leftJoin(restaurants, eq(restaurants.ownerId, users.id))
      .where(inArray(users.role, ['admin', 'partner', 'customer']))
      .limit(20);
    return rows.filter((r) => r.email.endsWith('@eatsy.test'));
  });
}
