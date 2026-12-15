import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { users } from '../db/schema.js';
import type { Deps } from '../services/orders.js';

// SOLO SVILUPPO: login con la sola email per provare i tre ruoli.
// In produzione va sostituito (codice via email/SMS, Accedi con Apple/Google).
export async function devAuthRoutes(app: FastifyInstance, deps: Deps) {
  app.post('/auth/dev-login', async (req) => {
    const { email } = z.object({ email: z.string().email() }).parse(req.body);
    const [user] = await deps.db.select().from(users).where(eq(users.email, email));
    if (!user) throw Object.assign(new Error('Utente non trovato'), { statusCode: 404 });
    const token = app.jwt.sign({ sub: user.id, role: user.role }, { expiresIn: '7d' });
    return { token, user };
  });
}
