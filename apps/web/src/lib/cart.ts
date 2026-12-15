import { useCallback, useEffect, useState } from 'react';
import type { OrderMode } from './types';

// Carrello salvato sul dispositivo, uno per locale
export interface CartState {
  items: Record<string, number>;
  mode: OrderMode;
  tableLabel: string;
  deliveryAddress: string;
  usePoints: number;
}

const empty = (mode: OrderMode = 'delivery'): CartState => ({ items: {}, mode, tableLabel: '', deliveryAddress: '', usePoints: 0 });

export function useCart(slug: string) {
  const key = `eatsy.cart.${slug}`;
  const [cart, setCart] = useState<CartState>(() => {
    try {
      return { ...empty(), ...JSON.parse(localStorage.getItem(key) ?? '{}') };
    } catch {
      return empty();
    }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(cart)), [key, cart]);

  const setQty = useCallback(
    (id: string, delta: number) =>
      setCart((c) => {
        const items = { ...c.items };
        const q = Math.max(0, (items[id] ?? 0) + delta);
        if (q) items[id] = q;
        else delete items[id];
        return { ...c, items };
      }),
    [],
  );
  const update = useCallback((patch: Partial<CartState>) => setCart((c) => ({ ...c, ...patch })), []);
  const clear = useCallback(() => setCart((c) => ({ ...empty(c.mode), tableLabel: c.tableLabel, deliveryAddress: c.deliveryAddress })), []);
  const count = Object.values(cart.items).reduce((a, b) => a + b, 0);
  return { cart, setQty, update, clear, count };
}
