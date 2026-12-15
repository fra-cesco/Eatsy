import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ErrorBox, Loading } from '../components/ui';
import { api } from '../lib/api';
import { euro, MODE_LABEL, TIER_LABEL } from '../lib/format';
import { useSession } from '../lib/session';
import type { MenuItem, OrderMode, PointsSummary } from '../lib/types';
import { useRestaurant } from './CustomerApp';

export function MenuPage() {
  const { restaurant: r, base, cart } = useRestaurant();
  const { user } = useSession();
  const menu = useQuery({ queryKey: ['menu', r.slug], queryFn: () => api<MenuItem[]>(`/restaurants/${r.slug}/menu`) });
  const points = useQuery({
    queryKey: ['points', r.slug],
    queryFn: () => api<PointsSummary>(`/me/points/${r.slug}`),
    enabled: !!user && r.loyalty.enabled,
  });

  const modes = (Object.keys(MODE_LABEL) as OrderMode[]).filter((m) => r.modes[m]);
  const categories = [...new Set((menu.data ?? []).map((i) => i.category))];
  const subtotal = (menu.data ?? []).reduce((s, i) => s + (cart.cart.items[i.id] ?? 0) * i.priceCents, 0);

  return (
    <>
      <header className="hero">
        <span className="small" style={{ opacity: 0.85 }}>{r.cuisine} · {r.city}</span>
        <h1>{r.name}</h1>
        {r.tagline && <p>{r.tagline}</p>}
        {!r.canOrder && <p className="bold">{r.acceptingOrders ? 'Ordini online non ancora attivi' : 'In pausa: al momento non accettiamo ordini'}</p>}
      </header>

      {r.loyalty.enabled && (
        <Link to={user ? `${base}/punti` : `${base}/accedi`} className="loyalty-card">
          {user && points.data ? (
            <>
              <div className="row between">
                <span className="bold">{points.data.balance} punti · {TIER_LABEL[points.data.tier]}</span>
                {points.data.nextTierAt !== null && <span className="small" style={{ color: 'var(--ok)', fontWeight: 600 }}>{points.data.pointsToNextTier} al prossimo livello</span>}
              </div>
              <div className="progress"><span style={{ width: `${points.data.nextTierAt ? Math.min(100, (points.data.lifetimeEarned / points.data.nextTierAt) * 100) : 100}%` }} /></div>
            </>
          ) : (
            <span className="bold">Accedi e guadagna punti con ogni ordine</span>
          )}
          <span className="small muted">
            {r.loyalty.pointsPerEuro} punto per ogni euro{r.loyalty.pointsMultiplier > 1 ? `, ora x${r.loyalty.pointsMultiplier}` : ''}. {r.loyalty.redeemStepPoints} punti = {euro(r.loyalty.redeemStepPoints * r.loyalty.pointValueCents)} di sconto.
          </span>
        </Link>
      )}

      <div className="page" style={{ paddingBottom: 0 }}>
        {modes.length > 1 && (
          <div className="segmented" role="group" aria-label="Come vuoi ordinare">
            {modes.map((m) => (
              <button key={m} type="button" aria-pressed={cart.cart.mode === m} onClick={() => cart.update({ mode: m })}>
                {MODE_LABEL[m]}
              </button>
            ))}
          </div>
        )}
        {cart.cart.mode === 'table' && cart.cart.tableLabel && <span className="chip chip-ok">{cart.cart.tableLabel}</span>}
      </div>

      {categories.length > 1 && (
        <nav className="cats" aria-label="Categorie" style={{ marginTop: 14 }}>
          {categories.map((c) => <a key={c} href={`#cat-${c}`}>{c}</a>)}
        </nav>
      )}

      <div className="page" style={{ paddingTop: 8 }}>
        {menu.isLoading && <Loading />}
        <ErrorBox>{menu.error?.message}</ErrorBox>
        {categories.map((c) => (
          <section key={c} id={`cat-${c}`} aria-label={c}>
            <h2 style={{ marginTop: 8 }}>{c}</h2>
            {(menu.data ?? []).filter((i) => i.category === c).map((i) => {
              const q = cart.cart.items[i.id] ?? 0;
              return (
                <div className="dish" key={i.id}>
                  <div className="dish-info">
                    <span className="bold">{i.name}</span>
                    {i.description && <span className="small muted">{i.description}</span>}
                    <span style={{ fontWeight: 600 }}>{euro(i.priceCents)}</span>
                  </div>
                  {q > 0 ? (
                    <div className="qty">
                      <button type="button" aria-label={`Togli un ${i.name}`} onClick={() => cart.setQty(i.id, -1)}>−</button>
                      <span className="bold" style={{ minWidth: 16, textAlign: 'center' }}>{q}</span>
                      <button type="button" className="plus" aria-label={`Aggiungi un ${i.name}`} onClick={() => cart.setQty(i.id, 1)}>+</button>
                    </div>
                  ) : (
                    <button type="button" className="add-btn" aria-label={`Aggiungi ${i.name} al carrello`} disabled={!r.canOrder} onClick={() => cart.setQty(i.id, 1)}>+</button>
                  )}
                </div>
              );
            })}
          </section>
        ))}
        <div style={{ height: 60 }} />
      </div>

      {cart.count > 0 && (
        <Link to={`${base}/carrello`} className="cart-bar">
          <span>Vai al carrello · {cart.count}</span>
          <span>{euro(subtotal)}</span>
        </Link>
      )}
    </>
  );
}
