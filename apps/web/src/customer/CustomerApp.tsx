import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useEffect, type CSSProperties } from 'react';
import { NavLink, Outlet, useParams, useSearchParams } from 'react-router-dom';
import { Icon, Loading } from '../components/ui';
import { api } from '../lib/api';
import { useCart } from '../lib/cart';
import { onColor } from '../lib/format';
import type { RestaurantProfile } from '../lib/types';

interface Ctx {
  restaurant: RestaurantProfile;
  base: string; // es. /r/da-nino
  cart: ReturnType<typeof useCart>;
}
const RestaurantCtx = createContext<Ctx | null>(null);
export const useRestaurant = () => {
  const ctx = useContext(RestaurantCtx);
  if (!ctx) throw new Error('useRestaurant fuori dall\'app del locale');
  return ctx;
};

// Guscio dell'app di UN locale: colori del marchio, barra in basso, carrello del locale.
export function CustomerApp() {
  const { slug = '' } = useParams();
  const profile = useQuery({ queryKey: ['restaurant', slug], queryFn: () => api<RestaurantProfile>(`/restaurants/${slug}`) });
  const cart = useCart(slug);
  const [params, setParams] = useSearchParams();

  // Dal QR del tavolo: /r/<slug>/?tavolo=12
  const table = params.get('tavolo');
  useEffect(() => {
    if (table) {
      cart.update({ mode: 'table', tableLabel: `Tavolo ${table}` });
      params.delete('tavolo');
      setParams(params, { replace: true });
    }
  }, [table]); // eslint-disable-line react-hooks/exhaustive-deps

  if (profile.isLoading) return <Loading />;
  if (!profile.data) {
    return (
      <div className="center">
        <h1>Locale non trovato</h1>
        <p className="muted">Controlla l'indirizzo o chiedi al ristorante il link della sua app.</p>
      </div>
    );
  }
  const r = profile.data;
  const base = `/r/${r.slug}`;
  const style = { '--brand': r.brandColor, '--on-brand': onColor(r.brandColor) } as CSSProperties;

  return (
    <RestaurantCtx.Provider value={{ restaurant: r, base, cart }}>
      <div className="phone" style={style}>
        <main className="phone-main">
          <Outlet />
        </main>
        <nav className="tabbar" aria-label="Sezioni">
          <NavLink to={base} end>{Icon.home}Menu</NavLink>
          <NavLink to={`${base}/carrello`}>{Icon.cart}Carrello{cart.count ? ` (${cart.count})` : ''}</NavLink>
          <NavLink to={`${base}/ordini`}>{Icon.list}Ordini</NavLink>
          {r.loyalty.enabled && <NavLink to={`${base}/punti`}>{Icon.star}Punti</NavLink>}
        </nav>
      </div>
    </RestaurantCtx.Provider>
  );
}
