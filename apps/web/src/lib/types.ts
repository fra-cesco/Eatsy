// Forme dei dati restituiti dall'API (importi sempre in centesimi)
export type Role = 'customer' | 'partner' | 'admin';
export type OrderMode = 'delivery' | 'pickup' | 'table';
export type OrderStatus = 'awaiting_payment' | 'placed' | 'preparing' | 'ready' | 'completed' | 'rejected' | 'canceled' | 'refunded';

export interface User { id: string; email: string; name: string; role: Role }
export interface AppConfig { paymentsMode: 'stripe' | 'demo'; stripePublishableKey: string | null; demoLogin: boolean }

export interface RestaurantProfile {
  id: string; slug: string; name: string; city: string; cuisine: string; tagline: string; brandColor: string;
  deliveryFeeCents: number; serviceFeeCents: number; canOrder: boolean; acceptingOrders: boolean;
  modes: Record<OrderMode, boolean>;
  loyalty: { enabled: boolean; pointsPerEuro: number; pointsMultiplier: number; pointValueCents: number; redeemStepPoints: number; tierSilverPoints: number; tierGoldPoints: number };
}

export interface MenuItem { id: string; name: string; description: string; category: string; priceCents: number; available: boolean; sortOrder: number }

export interface OrderItem { id: string; name: string; unitPriceCents: number; quantity: number }
export interface Order {
  id: string; number: number; restaurantId: string; customerId: string; mode: OrderMode; status: OrderStatus;
  tableLabel: string | null; deliveryAddress: string | null;
  subtotalCents: number; deliveryFeeCents: number; serviceFeeCents: number; discountCents: number; totalCents: number;
  applicationFeeCents: number; pointsRedeemed: number; pointsToEarn: number; createdAt: string; paidAt: string | null;
  items: OrderItem[];
}

export interface Quote {
  subtotalCents: number; deliveryFeeCents: number; serviceFeeCents: number; discountCents: number; totalCents: number;
  pointsRedeemed: number; pointsToEarn: number; pointsBalance: number;
}

export interface PointsSummary {
  enabled: boolean; balance: number; lifetimeEarned: number; tier: 'bronze' | 'silver' | 'gold'; nextTierAt: number | null;
  pointsToNextTier: number; pointsPerEuro: number; pointsMultiplier: number; redeemStepPoints: number; pointValueCents: number;
  history: { id: string; kind: string; delta: number; note: string | null; createdAt: string }[];
}

export interface Restaurant extends Omit<RestaurantProfile, 'modes' | 'loyalty' | 'canOrder' | 'serviceFeeCents'> {
  ownerId: string; planId: 'starter' | 'pro' | 'business'; status: 'pending' | 'active' | 'suspended';
  offersDelivery: boolean; offersPickup: boolean; offersTable: boolean;
  loyaltyEnabled: boolean; pointsPerEuro: number; pointsMultiplier: number; pointValueCents: number; redeemStepPoints: number;
  tierSilverPoints: number; tierGoldPoints: number; stripeAccountId: string | null; chargesEnabled: boolean; payoutsEnabled: boolean;
}

export interface Plan { id: string; name: string; monthlyFeeCents: number; commissionBps: number }
export interface PlatformSettings { serviceFeeCents: number; features: { delivery: boolean; pickup: boolean; table: boolean; loyalty: boolean } }
