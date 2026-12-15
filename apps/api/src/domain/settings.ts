import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { platformSettings } from '../db/schema.js';

export const PlatformSettingsSchema = z.object({
  // Costi di servizio aggiunti agli ordini in consegna, trattenuti dalla piattaforma
  serviceFeeCents: z.number().int().min(0).max(500),
  // Valore di 1 punto quando lo si riscatta (5 = €0,05)
  pointValueCents: z.number().int().min(1).max(100),
  // I punti si riscattano a blocchi (100 pt = €5)
  redeemStepPoints: z.number().int().min(1),
  tiers: z.object({ silver: z.number().int().min(0), gold: z.number().int().min(0) }),
  features: z.object({
    delivery: z.boolean(),
    pickup: z.boolean(),
    table: z.boolean(),
    loyalty: z.boolean(),
  }),
});

export type PlatformSettings = z.infer<typeof PlatformSettingsSchema>;

export const DEFAULT_SETTINGS: PlatformSettings = {
  serviceFeeCents: 50,
  pointValueCents: 5,
  redeemStepPoints: 100,
  tiers: { silver: 200, gold: 500 },
  features: { delivery: true, pickup: true, table: true, loyalty: true },
};

const KEY = 'platform';

export async function getSettings(db: Db): Promise<PlatformSettings> {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, KEY));
  if (!row) return DEFAULT_SETTINGS;
  return PlatformSettingsSchema.parse({ ...DEFAULT_SETTINGS, ...(row.value as object) });
}

export async function saveSettings(db: Db, patch: unknown): Promise<PlatformSettings> {
  const current = await getSettings(db);
  const next = PlatformSettingsSchema.parse(deepMerge(current, patch));
  await db
    .insert(platformSettings)
    .values({ key: KEY, value: next })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value: next, updatedAt: new Date() } });
  return next;
}

function deepMerge(a: unknown, b: unknown): unknown {
  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null || Array.isArray(b)) return b ?? a;
  const out: Record<string, unknown> = { ...(a as Record<string, unknown>) };
  for (const [k, v] of Object.entries(b)) out[k] = deepMerge(out[k], v);
  return out;
}
