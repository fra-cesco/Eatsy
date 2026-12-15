import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorBox, Field, Icon } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { euro, MODE_LABEL } from '../lib/format';
import { useConfig, useSession } from '../lib/session';
import type { MenuItem, Order, OrderMode, Quote } from '../lib/types';
import { useRestaurant } from './CustomerApp';

// Il codice Stripe si scarica solo quando serve davvero il modulo di pagamento
const StripePayment = lazy(() => import('./StripePayment').then((m) => ({ default: m.StripePayment })));

export function CartPage() {
  const { restaurant: r, base, cart } = useRestaurant();
  const { user } = useSession();
  const config = useConfig();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [pending, setPending] = useState<{ order: Order; clientSecret: string } | null>(null);

  const menu = useQuery({ queryKey: ['menu', r.slug], queryFn: () => api<MenuItem[]>(`/restaurants/${r.slug}/menu`) });
  const modes = (Object.keys(MODE_LABEL) as OrderMode[]).filter((m) => r.modes[m]);
  const mode = r.modes[cart.cart.mode] ? cart.cart.mode : (modes[0] ?? 'pickup');

  // Piatti nel carrello che esistono ancora nel menu
  const lines = (menu.data ?? []).filter((i) => cart.cart.items[i.id]).map((i) => ({ item: i, qty: cart.cart.items[i.id]! }));
  const body = {
    restaurantId: r.id,
    mode,
    items: lines.map((l) => ({ menuItemId: l.item.id, quantity: l.qty })),
    pointsToRedeem: cart.cart.usePoints,
    tableLabel: cart.cart.tableLabel || undefined,
    deliveryAddress: cart.cart.deliveryAddress || undefined,
  };

  // Il conto lo calcola sempre il server
  const quote = useQuery({
    queryKey: ['quote', r.slug, JSON.stringify(body)],
    queryFn: () => api<Quote>('/orders/quote', { body }),
    enabled: !!user && lines.length > 0,
    retry: false,
  });
  // Se i punti scelti non bastano più, si azzera lo sconto
  useEffect(() => {
    if (quote.error && 'code' in quote.error && ['insufficient_points', 'discount_too_high'].includes(String(quote.error.code))) {
      cart.update({ usePoints: 0 });
    }
  }, [quote.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const place = useMutation({
    mutationFn: () => api<{ order: Order; clientSecret: string; paymentsMode: 'stripe' | 'demo' }>('/orders', { body }),
    onSuccess: (res) => {
      cart.clear();
      qc.invalidateQueries({ queryKey: ['points', r.slug] });
      setPending({ order: res.order, clientSecret: res.clientSecret });
    },
  });
  const demoPay = useMutation({
    mutationFn: (orderId: string) => api<Order>(`/me/orders/${orderId}/demo-pay`, { method: 'POST' }),
    onSuccess: (o) => navigate(`${base}/ordini/${o.id}`),
  });

  const step = r.loyalty.redeemStepPoints;
  const balance = quote.data?.pointsBalance ?? 0;
  const maxBlocks = Math.floor(balance / step);
  const missing = mode === 'delivery' ? !cart.cart.deliveryAddress.trim() : mode === 'table' ? !cart.cart.tableLabel.trim() : false;

  // Pagamento in corso
  if (pending) {
    return (
      <div className="page">
        <h1>Pagamento</h1>
        <div className="card stack">
          <div className="row between"><span>Ordine #{pending.order.number}</span><span className="bold">{euro(pending.order.totalCents)}</span></div>
          {config.data?.paymentsMode === 'stripe' && config.data.stripePublishableKey ? (
            <Suspense fallback={<span className="muted">Caricamento del pagamento…</span>}>
            <StripePayment
              publishableKey={config.data.stripePublishableKey}
              clientSecret={pending.clientSecret}
              brandColor={r.brandColor}
              amountLabel={euro(pending.order.totalCents)}
              returnUrl={`${window.location.origin}${base}/ordini/${pending.order.id}`}
              onPaid={() => navigate(`${base}/ordini/${pending.order.id}`)}
            />
            </Suspense>
          ) : (
            <>
              <p className="small muted" style={{ margin: 0 }}>
                Modalità demo: nessun addebito reale. Con le chiavi Stripe qui compare il modulo di pagamento (carta, Apple Pay, Google Pay…).
              </p>
              <Button className="btn-block" disabled={demoPay.isPending} onClick={() => demoPay.mutate(pending.order.id)}>
                Conferma pagamento {euro(pending.order.totalCents)}
              </Button>
              <ErrorBox>{demoPay.error && errorMessage(demoPay.error)}</ErrorBox>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-head">
        <Link to={base} className="icon-btn" aria-label="Torna al menu">{Icon.back}</Link>
        <div>
          <h1 style={{ fontSize: 24 }}>Il tuo ordine</h1>
          <span className="small muted">{r.name}</span>
        </div>
      </div>

      {lines.length === 0 ? (
        <div className="card stack" style={{ alignItems: 'center', textAlign: 'center' }}>
          <span className="muted">Il carrello è vuoto.</span>
          <Link to={base} className="btn btn-dark">Guarda il menu</Link>
        </div>
      ) : (
        <>
          <div className="card lines" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {lines.map((l) => (
              <div key={l.item.id}>
                <span className="bold" style={{ color: 'var(--brand)', minWidth: 26 }}>{l.qty}×</span>
                <span style={{ flex: 1 }}>{l.item.name}</span>
                <div className="qty" style={{ border: 0 }}>
                  <button type="button" aria-label={`Togli un ${l.item.name}`} onClick={() => cart.setQty(l.item.id, -1)}>−</button>
                  <button type="button" aria-label={`Aggiungi un ${l.item.name}`} onClick={() => cart.setQty(l.item.id, 1)}>+</button>
                </div>
                <span style={{ fontWeight: 600, minWidth: 64, textAlign: 'right' }}>{euro(l.item.priceCents * l.qty)}</span>
              </div>
            ))}
          </div>

          {modes.length > 1 && (
            <div className="segmented" role="group" aria-label="Come vuoi ordinare">
              {modes.map((m) => (
                <button key={m} type="button" aria-pressed={mode === m} onClick={() => cart.update({ mode: m })}>{MODE_LABEL[m]}</button>
              ))}
            </div>
          )}
          {mode === 'delivery' && (
            <Field label="Indirizzo di consegna">
              <input className="input" value={cart.cart.deliveryAddress} onChange={(e) => cart.update({ deliveryAddress: e.target.value })} placeholder="Via, numero civico, città" autoComplete="street-address" />
            </Field>
          )}
          {mode === 'table' && (
            <Field label="Tavolo">
              <input className="input" value={cart.cart.tableLabel} onChange={(e) => cart.update({ tableLabel: e.target.value })} placeholder="Es. Tavolo 12" />
            </Field>
          )}

          {!user ? (
            <div className="card stack">
              <span className="bold">Accedi per ordinare e raccogliere i punti di {r.name}</span>
              <Link to={`${base}/accedi?dopo=carrello`} className="btn btn-primary btn-block">Accedi o registrati</Link>
            </div>
          ) : (
            <>
              {r.loyalty.enabled && (
                <div className="card stack">
                  <div className="row between">
                    <span className="bold">Usa i tuoi punti</span>
                    <span className="small muted">Hai {balance} pt</span>
                  </div>
                  {maxBlocks === 0 ? (
                    <span className="small muted">Servono {step} punti per {euro(step * r.loyalty.pointValueCents)} di sconto.</span>
                  ) : (
                    <div className="row between">
                      <span>{cart.cart.usePoints} pt = −{euro(cart.cart.usePoints * r.loyalty.pointValueCents)}</span>
                      <div className="qty">
                        <button type="button" aria-label="Usa meno punti" disabled={cart.cart.usePoints === 0} onClick={() => cart.update({ usePoints: cart.cart.usePoints - step })}>−</button>
                        <button type="button" className="plus" aria-label="Usa più punti" disabled={cart.cart.usePoints >= maxBlocks * step} onClick={() => cart.update({ usePoints: cart.cart.usePoints + step })}>+</button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="card totals">
                {quote.data ? (
                  <>
                    <div><span className="muted">Subtotale</span><span>{euro(quote.data.subtotalCents)}</span></div>
                    {mode === 'delivery' && <div><span className="muted">Consegna</span><span>{quote.data.deliveryFeeCents ? euro(quote.data.deliveryFeeCents) : 'Gratis'}</span></div>}
                    {quote.data.serviceFeeCents > 0 && <div><span className="muted">Costi di servizio</span><span>{euro(quote.data.serviceFeeCents)}</span></div>}
                    {quote.data.discountCents > 0 && <div style={{ color: 'var(--ok)', fontWeight: 600 }}><span>Sconto punti</span><span>−{euro(quote.data.discountCents)}</span></div>}
                    <div className="total"><span>Totale</span><span>{euro(quote.data.totalCents)}</span></div>
                    {quote.data.pointsToEarn > 0 && <span className="small" style={{ color: 'var(--ok)', fontWeight: 600 }}>Con questo ordine guadagni +{quote.data.pointsToEarn} punti</span>}
                  </>
                ) : (
                  <span className="muted">{quote.isLoading ? 'Calcolo del totale…' : ''}</span>
                )}
                <ErrorBox>{quote.error && errorMessage(quote.error)}</ErrorBox>
              </div>

              <ErrorBox>{place.error && errorMessage(place.error)}</ErrorBox>
              <Button className="btn-block" disabled={!quote.data || missing || place.isPending || !r.canOrder} onClick={() => place.mutate()}>
                {missing ? (mode === 'delivery' ? 'Inserisci l\'indirizzo' : 'Inserisci il tavolo') : quote.data ? `Ordina e paga ${euro(quote.data.totalCents)}` : 'Ordina'}
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}
