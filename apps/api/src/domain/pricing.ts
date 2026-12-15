// Calcolo del conto. Funzione pura: nessun accesso a DB o Stripe, facile da testare.
// Il server ricalcola sempre tutto dai prezzi a database: il client non decide mai gli importi.

export type OrderMode = 'delivery' | 'pickup' | 'table';

export interface PricingInput {
  lines: { unitPriceCents: number; quantity: number }[];
  mode: OrderMode;
  restaurant: { deliveryFeeCents: number; pointsPerEuro: number; pointsMultiplier: number };
  commissionBps: number;
  settings: { serviceFeeCents: number; pointValueCents: number; redeemStepPoints: number; loyaltyEnabled: boolean };
  pointsToRedeem: number;
  pointsBalance: number;
}

export interface PricingResult {
  subtotalCents: number;
  deliveryFeeCents: number;
  serviceFeeCents: number;
  discountCents: number;
  totalCents: number;
  commissionCents: number;
  applicationFeeCents: number;
  restaurantNetCents: number;
  pointsRedeemed: number;
  pointsToEarn: number;
}

export class PricingError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

// Stripe non accetta addebiti in euro sotto €0,50
export const STRIPE_MIN_CHARGE_CENTS = 50;

export function priceOrder(input: PricingInput): PricingResult {
  const { lines, mode, restaurant, settings } = input;
  if (lines.length === 0) throw new PricingError('empty_cart', 'Il carrello è vuoto');
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 50) {
      throw new PricingError('invalid_quantity', 'Quantità non valida');
    }
  }

  const subtotalCents = lines.reduce((sum, l) => sum + l.unitPriceCents * l.quantity, 0);
  const deliveryFeeCents = mode === 'delivery' ? restaurant.deliveryFeeCents : 0;
  const serviceFeeCents = mode === 'delivery' ? settings.serviceFeeCents : 0;

  // Riscatto punti
  const pointsRedeemed = input.pointsToRedeem;
  if (pointsRedeemed !== 0) {
    if (!settings.loyaltyEnabled) throw new PricingError('loyalty_disabled', 'Programma punti non attivo');
    if (pointsRedeemed < 0 || pointsRedeemed % settings.redeemStepPoints !== 0) {
      throw new PricingError('invalid_points', `I punti si usano a blocchi di ${settings.redeemStepPoints}`);
    }
    if (pointsRedeemed > input.pointsBalance) throw new PricingError('insufficient_points', 'Punti insufficienti');
  }
  const discountCents = pointsRedeemed * settings.pointValueCents;
  if (discountCents > subtotalCents) {
    throw new PricingError('discount_too_high', 'Lo sconto non può superare il valore dei piatti');
  }

  const totalCents = subtotalCents + deliveryFeeCents + serviceFeeCents - discountCents;
  if (totalCents < STRIPE_MIN_CHARGE_CENTS) {
    throw new PricingError('below_minimum', 'Il totale minimo pagabile è €0,50');
  }

  // La commissione si calcola su quanto il ristorante incassa davvero per il cibo (dopo lo sconto punti,
  // che è a suo carico). La consegna resta al ristorante, i costi di servizio alla piattaforma.
  const foodNetCents = subtotalCents - discountCents;
  const commissionCents = Math.round((foodNetCents * input.commissionBps) / 10_000);
  const applicationFeeCents = commissionCents + serviceFeeCents;
  const restaurantNetCents = totalCents - applicationFeeCents;

  const pointsToEarn = settings.loyaltyEnabled
    ? Math.floor(foodNetCents / 100) * restaurant.pointsPerEuro * restaurant.pointsMultiplier
    : 0;

  return {
    subtotalCents,
    deliveryFeeCents,
    serviceFeeCents,
    discountCents,
    totalCents,
    commissionCents,
    applicationFeeCents,
    restaurantNetCents,
    pointsRedeemed,
    pointsToEarn,
  };
}
