import { z } from 'zod';

const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().default(3000),
    DATABASE_URL: z.string().min(1),
    JWT_SECRET: z.string().min(16),
    // Indirizzo pubblico dell'app (serve per i link di ritorno da Stripe)
    PUBLIC_URL: z.string().url().default('http://localhost:3000'),
    // "demo": pagamenti simulati, nessuna chiave Stripe necessaria. "stripe": pagamenti veri (anche in modalità test).
    PAYMENTS_MODE: z.enum(['stripe', 'demo']).default('stripe'),
    // Accesso con la sola email per gli utenti demo. Spento in produzione salvo richiesta esplicita.
    DEMO_LOGIN: bool.optional(),
    STRIPE_SECRET_KEY: z.string().startsWith('sk_').optional(),
    STRIPE_PUBLISHABLE_KEY: z.string().startsWith('pk_').optional(),
    STRIPE_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
    STRIPE_CONNECT_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
  })
  .superRefine((env, ctx) => {
    if (env.PAYMENTS_MODE !== 'stripe') return;
    for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_CONNECT_WEBHOOK_SECRET'] as const) {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'obbligatoria con PAYMENTS_MODE=stripe' });
    }
  })
  .transform((env) => ({ ...env, DEMO_LOGIN: env.DEMO_LOGIN ?? env.NODE_ENV !== 'production' }));

export type Config = z.infer<typeof Env>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Configurazione mancante o non valida: ${fields}. Vedi .env.example`);
  }
  return parsed.data;
}
