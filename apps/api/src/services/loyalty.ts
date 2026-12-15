import { and, eq, gt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { pointsLedger } from '../db/schema.js';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type DbOrTx = Db | Tx;

export async function getBalance(db: DbOrTx, customerId: string, restaurantId: string): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${pointsLedger.delta}), 0)` })
    .from(pointsLedger)
    .where(and(eq(pointsLedger.customerId, customerId), eq(pointsLedger.restaurantId, restaurantId)));
  return Number(row?.total ?? 0);
}

interface LoyaltyRules {
  id: string;
  loyaltyEnabled: boolean;
  pointsPerEuro: number;
  pointsMultiplier: number;
  pointValueCents: number;
  redeemStepPoints: number;
  tierSilverPoints: number;
  tierGoldPoints: number;
}

// Saldo e livello del cliente nel programma di UN locale.
// Il livello si basa sui punti guadagnati in totale lì: spendere punti non fa perdere il livello.
export async function getLoyaltySummary(db: DbOrTx, customerId: string, r: LoyaltyRules, platformLoyaltyOn: boolean) {
  const balance = await getBalance(db, customerId, r.id);
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${pointsLedger.delta}), 0)` })
    .from(pointsLedger)
    .where(
      and(
        eq(pointsLedger.customerId, customerId),
        eq(pointsLedger.restaurantId, r.id),
        eq(pointsLedger.kind, 'earn'),
        gt(pointsLedger.delta, 0),
      ),
    );
  const lifetimeEarned = Number(row?.total ?? 0);
  const tier = lifetimeEarned >= r.tierGoldPoints ? 'gold' : lifetimeEarned >= r.tierSilverPoints ? 'silver' : 'bronze';
  const nextTierAt = tier === 'bronze' ? r.tierSilverPoints : tier === 'silver' ? r.tierGoldPoints : null;
  return {
    enabled: platformLoyaltyOn && r.loyaltyEnabled,
    balance,
    lifetimeEarned,
    tier,
    nextTierAt,
    pointsToNextTier: nextTierAt === null ? 0 : nextTierAt - lifetimeEarned,
    pointsPerEuro: r.pointsPerEuro,
    pointsMultiplier: r.pointsMultiplier,
    redeemStepPoints: r.redeemStepPoints,
    pointValueCents: r.pointValueCents,
  };
}

interface OrderPoints {
  id: string;
  customerId: string;
  restaurantId: string;
  pointsRedeemed: number;
  pointsToEarn: number;
}

// Le scritture usano un indice unico (ordine, tipo): ripeterle non raddoppia i punti.
export async function recordRedeem(tx: DbOrTx, o: OrderPoints) {
  if (o.pointsRedeemed <= 0) return;
  await tx
    .insert(pointsLedger)
    .values({ customerId: o.customerId, restaurantId: o.restaurantId, orderId: o.id, kind: 'redeem', delta: -o.pointsRedeemed })
    .onConflictDoNothing();
}

export async function reverseRedeem(tx: DbOrTx, o: OrderPoints) {
  if (o.pointsRedeemed <= 0) return;
  await tx
    .insert(pointsLedger)
    .values({
      customerId: o.customerId,
      restaurantId: o.restaurantId,
      orderId: o.id,
      kind: 'redeem_reversal',
      delta: o.pointsRedeemed,
      note: 'Punti restituiti: ordine non completato',
    })
    .onConflictDoNothing();
}

export async function awardPoints(tx: DbOrTx, o: OrderPoints) {
  if (o.pointsToEarn <= 0) return;
  await tx
    .insert(pointsLedger)
    .values({ customerId: o.customerId, restaurantId: o.restaurantId, orderId: o.id, kind: 'earn', delta: o.pointsToEarn })
    .onConflictDoNothing();
}

// Su un rimborso dopo la consegna si tolgono i punti guadagnati con quell'ordine.
export async function clawBackEarned(tx: DbOrTx, o: OrderPoints) {
  const [earned] = await tx
    .select({ id: pointsLedger.id })
    .from(pointsLedger)
    .where(and(eq(pointsLedger.orderId, o.id), eq(pointsLedger.kind, 'earn')));
  if (!earned) return;
  await tx
    .insert(pointsLedger)
    .values({
      customerId: o.customerId,
      restaurantId: o.restaurantId,
      orderId: o.id,
      kind: 'adjust',
      delta: -o.pointsToEarn,
      note: 'Ordine rimborsato',
    })
    .onConflictDoNothing();
}
