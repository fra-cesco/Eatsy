import { describe, expect, it } from 'vitest';
import { priceOrder, PricingError, type PricingInput } from '../src/domain/pricing.js';

const base: PricingInput = {
  lines: [
    { unitPriceCents: 750, quantity: 2 },
    { unitPriceCents: 1200, quantity: 1 },
  ],
  mode: 'delivery',
  restaurant: { deliveryFeeCents: 190, pointsPerEuro: 1, pointsMultiplier: 2 },
  commissionBps: 500,
  settings: { serviceFeeCents: 50, pointValueCents: 5, redeemStepPoints: 100, loyaltyEnabled: true },
  pointsToRedeem: 0,
  pointsBalance: 340,
};

describe('priceOrder', () => {
  it('calcola totale, commissione e quota del ristorante in consegna', () => {
    const r = priceOrder(base);
    expect(r.subtotalCents).toBe(2700);
    expect(r.totalCents).toBe(2700 + 190 + 50);
    expect(r.commissionCents).toBe(135); // 5% di €27
    expect(r.applicationFeeCents).toBe(185); // commissione + costi di servizio
    expect(r.restaurantNetCents).toBe(2940 - 185);
    expect(r.pointsToEarn).toBe(54); // 27 € × 1 pt × promo x2
  });

  it('niente consegna né costi di servizio per asporto e tavolo', () => {
    for (const mode of ['pickup', 'table'] as const) {
      const r = priceOrder({ ...base, mode });
      expect(r.totalCents).toBe(2700);
      expect(r.applicationFeeCents).toBe(135);
    }
  });

  it('lo sconto punti riduce il totale, la commissione e i punti guadagnati', () => {
    const r = priceOrder({ ...base, pointsToRedeem: 100 });
    expect(r.discountCents).toBe(500);
    expect(r.totalCents).toBe(2940 - 500);
    expect(r.commissionCents).toBe(110); // 5% di €22
    expect(r.pointsToEarn).toBe(44);
  });

  it.each([
    [{ pointsToRedeem: 50 }, 'invalid_points'],
    [{ pointsToRedeem: 400 }, 'insufficient_points'],
    [{ lines: [] }, 'empty_cart'],
    [{ lines: [{ unitPriceCents: 20, quantity: 1 }], mode: 'pickup' as const }, 'below_minimum'],
    [{ lines: [{ unitPriceCents: 300, quantity: 1 }], pointsToRedeem: 100 }, 'discount_too_high'],
    [{ lines: [{ unitPriceCents: 300, quantity: 0 }] }, 'invalid_quantity'],
  ])('rifiuta input non validi (%o → %s)', (patch, code) => {
    expect(() => priceOrder({ ...base, ...patch })).toThrowError(PricingError);
    try {
      priceOrder({ ...base, ...patch });
    } catch (e) {
      expect((e as PricingError).code).toBe(code);
    }
  });
});
