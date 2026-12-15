import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ErrorBox, Stat, Switch } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { euro, MODE_LABEL, time } from '../lib/format';
import type { Order, Restaurant } from '../lib/types';
import { useUpdateRestaurant } from './PartnerApp';

const COLUMNS = [
  { status: 'placed', title: 'Nuovi', cta: 'Accetta', variant: 'primary' },
  { status: 'preparing', title: 'In preparazione', cta: 'Pronto', variant: 'dark' },
  { status: 'ready', title: 'Pronti / in consegna', cta: 'Consegnato', variant: 'dark' },
] as const;

export function OrdersBoard({ restaurant }: { restaurant: Restaurant }) {
  const qc = useQueryClient();
  // Aggiornamento automatico ogni 4 secondi
  const live = useQuery({ queryKey: ['partner', 'live'], queryFn: () => api<Order[]>('/partner/orders/live'), refetchInterval: 4000 });
  const stats = useQuery({
    queryKey: ['partner', 'stats'],
    queryFn: () => api<{ orders: number; grossCents: number; netCents: number; averageTicketCents: number }>('/partner/stats/today'),
    refetchInterval: 15000,
  });
  const update = useUpdateRestaurant();
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'advance' | 'reject' }) => api<Order>(`/partner/orders/${id}/${action}`, { method: 'POST' }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['partner', 'live'] });
      qc.invalidateQueries({ queryKey: ['partner', 'stats'] });
    },
  });

  return (
    <>
      <div className="content-head">
        <div>
          <h1>Ordini live</h1>
          <span className="muted small">Si aggiorna da solo</span>
        </div>
        <div className="card" style={{ padding: '6px 16px', minWidth: 260 }}>
          <Switch
            checked={restaurant.acceptingOrders}
            onChange={(v) => update.mutate({ acceptingOrders: v })}
            label={restaurant.acceptingOrders ? 'Accetto ordini' : 'In pausa'}
            description={restaurant.acceptingOrders ? 'I clienti possono ordinare' : 'Nessun nuovo ordine'}
          />
        </div>
      </div>

      {stats.data && (
        <div className="grid">
          <Stat label="Ordini pagati oggi" value={stats.data.orders} />
          <Stat label="Incasso lordo oggi" value={euro(stats.data.grossCents)} />
          <Stat label="Netto per te" value={euro(stats.data.netCents)} note="dopo la commissione Eatsy" />
          <Stat label="Scontrino medio" value={euro(stats.data.averageTicketCents)} />
        </div>
      )}

      <ErrorBox>{act.error && errorMessage(act.error)}</ErrorBox>
      <div className="board">
        {COLUMNS.map((c) => {
          const items = (live.data ?? []).filter((o) => o.status === c.status);
          return (
            <section key={c.status} className="column" aria-label={c.title}>
              <div className="row between" style={{ padding: '4px 4px 0' }}>
                <h2 style={{ fontSize: 15 }}>{c.title}</h2>
                <span className="chip" style={{ background: 'var(--ink)', color: '#fff' }}>{items.length}</span>
              </div>
              {items.length === 0 && <span className="small muted" style={{ padding: 4 }}>Nessun ordine qui.</span>}
              {items.map((o) => (
                <article key={o.id} className="ticket">
                  <div className="row between">
                    <span className="bold">#{o.number}</span>
                    <span className="small muted">{time(o.paidAt)}</span>
                  </div>
                  <div className="row wrap" style={{ gap: 6 }}>
                    <span className="chip">{MODE_LABEL[o.mode]}{o.tableLabel ? ` · ${o.tableLabel}` : ''}</span>
                    {o.pointsRedeemed > 0 && <span className="chip chip-ok">{o.pointsRedeemed} pt usati</span>}
                    <span className="chip">Pagato</span>
                  </div>
                  {o.deliveryAddress && <span className="small">{o.deliveryAddress}</span>}
                  <span style={{ lineHeight: 1.45 }}>{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</span>
                  <div className="row between">
                    <span className="bold">{euro(o.totalCents)}</span>
                    <div className="row" style={{ gap: 8 }}>
                      {c.status === 'placed' && (
                        <Button
                          variant="secondary"
                          disabled={act.isPending}
                          onClick={() => window.confirm(`Rifiutare l'ordine #${o.number}? Il cliente verrà rimborsato.`) && act.mutate({ id: o.id, action: 'reject' })}
                        >
                          Rifiuta
                        </Button>
                      )}
                      <Button variant={c.variant} disabled={act.isPending} onClick={() => act.mutate({ id: o.id, action: 'advance' })}>{c.cta}</Button>
                    </div>
                  </div>
                </article>
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
