// Ciclo di vita dell'ordine. Ogni cambio di stato passa da qui.

export type OrderStatus =
  | 'awaiting_payment'
  | 'placed'
  | 'preparing'
  | 'ready'
  | 'completed'
  | 'rejected'
  | 'canceled'
  | 'refunded';

const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  awaiting_payment: ['placed', 'canceled'],
  placed: ['preparing', 'rejected', 'refunded'],
  preparing: ['ready', 'refunded'],
  ready: ['completed', 'refunded'],
  completed: ['refunded'],
  rejected: [],
  canceled: [],
  refunded: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

// Il passo successivo per il pulsante del pannello ristoratore (Accetta → Pronto → Consegnato)
export function nextPartnerStep(from: OrderStatus): OrderStatus | null {
  const steps: Partial<Record<OrderStatus, OrderStatus>> = { placed: 'preparing', preparing: 'ready', ready: 'completed' };
  return steps[from] ?? null;
}

// Stati in cui il cliente ha pagato e i soldi non sono stati restituiti
export const PAID_STATUSES: OrderStatus[] = ['placed', 'preparing', 'ready', 'completed'];
