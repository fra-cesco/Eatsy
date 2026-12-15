import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { ErrorBox, Icon, Loading } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, euro, MODE_LABEL, STATUS_LABEL, time } from '../lib/format';
import { useSession } from '../lib/session';
import type { Order } from '../lib/types';
import { useRestaurant } from './CustomerApp';

const ACTIVE = ['awaiting_payment', 'placed', 'preparing', 'ready'];

export function OrdersPage() {
  const { restaurant: r, base } = useRestaurant();
  const { user } = useSession();
  const orders = useQuery({
    queryKey: ['my-orders', r.id],
    queryFn: () => api<Order[]>(`/me/orders?restaurantId=${r.id}`),
    enabled: !!user,
    refetchInterval: 8000,
  });

  return (
    <div className="page">
      <h1>I tuoi ordini</h1>
      {!user && (
        <div className="card stack">
          <span>Accedi per vedere i tuoi ordini da {r.name}.</span>
          <Link to={`${base}/accedi`} className="btn btn-primary">Accedi</Link>
        </div>
      )}
      {orders.isLoading && <Loading />}
      {orders.data?.length === 0 && <div className="card muted">Nessun ordine ancora. Quando ordini, qui segui ogni passaggio.</div>}
      {orders.data?.map((o) => (
        <Link key={o.id} to={`${base}/ordini/${o.id}`} className="card stack" style={{ textDecoration: 'none' }}>
          <div className="row between">
            <span className="bold">Ordine #{o.number}</span>
            <span className={`chip ${ACTIVE.includes(o.status) ? 'chip-ok' : ''}`}>{STATUS_LABEL[o.status]}</span>
          </div>
          <span className="small muted">{dateTime(o.createdAt)} · {MODE_LABEL[o.mode]} · {euro(o.totalCents)}</span>
          <span className="small">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</span>
        </Link>
      ))}
    </div>
  );
}

export function OrderPage() {
  const { base } = useRestaurant();
  const { id = '' } = useParams();
  const order = useQuery({
    queryKey: ['order', id],
    queryFn: () => api<Order>(`/me/orders/${id}`),
    // Aggiornamento automatico finché l'ordine è in corso
    refetchInterval: (q) => (q.state.data && !ACTIVE.includes(q.state.data.status) ? false : 4000),
  });

  if (order.isLoading) return <Loading />;
  if (!order.data) return <div className="page"><ErrorBox>{order.error?.message ?? 'Ordine non trovato'}</ErrorBox></div>;
  const o = order.data;
  const flow = ['placed', 'preparing', 'ready', 'completed'];
  const labels = ['Ordine ricevuto', 'In preparazione', o.mode === 'delivery' ? 'In consegna' : 'Pronto al ritiro', o.mode === 'delivery' ? 'Consegnato' : 'Ritirato'];
  const current = flow.indexOf(o.status);
  const closed = ['rejected', 'canceled', 'refunded'].includes(o.status);

  return (
    <div className="page">
      <div className="page-head">
        <Link to={`${base}/ordini`} className="icon-btn" aria-label="Tutti gli ordini">{Icon.back}</Link>
        <h1 style={{ fontSize: 24 }}>Ordine #{o.number}</h1>
      </div>

      <div className="card stack" style={{ background: 'var(--ink)', color: '#fff' }}>
        <span className="small" style={{ color: '#cfcac2' }}>{MODE_LABEL[o.mode]}{o.tableLabel ? ` · ${o.tableLabel}` : ''}{o.deliveryAddress ? ` · ${o.deliveryAddress}` : ''}</span>
        <span style={{ fontFamily: 'Space Grotesk', fontSize: 30, fontWeight: 700 }}>{STATUS_LABEL[o.status]}</span>
        {o.status === 'awaiting_payment' && <span className="small" style={{ color: '#cfcac2' }}>Stiamo aspettando la conferma del pagamento…</span>}
        {o.status === 'rejected' && <span className="small" style={{ color: '#cfcac2' }}>Il locale non può preparare l'ordine. Ti abbiamo rimborsato l'intero importo e restituito i punti.</span>}
      </div>

      {!closed && (
        <div className="card steps" aria-live="polite">
          {labels.map((label, i) => {
            const state = i < current || o.status === 'completed' ? 'done' : i === current ? 'now' : 'todo';
            return (
              <div key={label} className={`step ${state}`}>
                <span className="dot" aria-hidden="true">{state === 'done' ? '✓' : ''}</span>
                <div className="stack" style={{ gap: 0 }}>
                  <span className="step-label">{label}</span>
                  {i === 0 && o.paidAt && <span className="small muted">{time(o.paidAt)}</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="card totals">
        {o.items.map((i) => (
          <div key={i.id}><span>{i.quantity}× {i.name}</span><span>{euro(i.unitPriceCents * i.quantity)}</span></div>
        ))}
        {o.deliveryFeeCents > 0 && <div><span className="muted">Consegna</span><span>{euro(o.deliveryFeeCents)}</span></div>}
        {o.serviceFeeCents > 0 && <div><span className="muted">Costi di servizio</span><span>{euro(o.serviceFeeCents)}</span></div>}
        {o.discountCents > 0 && <div style={{ color: 'var(--ok)' }}><span>Sconto punti ({o.pointsRedeemed} pt)</span><span>−{euro(o.discountCents)}</span></div>}
        <div className="total"><span>Totale</span><span>{euro(o.totalCents)}</span></div>
      </div>

      {o.pointsToEarn > 0 && !closed && (
        <div className="card" style={{ background: 'var(--ok-soft)', color: 'var(--ok)', fontWeight: 700 }}>
          +{o.pointsToEarn} punti {o.status === 'completed' ? 'accreditati' : 'in arrivo alla consegna'}
        </div>
      )}
    </div>
  );
}
