import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { LoginForm } from '../components/LoginForm';
import { Button, Card, ErrorBox, Field, Loading, Stat, Switch } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { dateTime, euro, MODE_LABEL, STATUS_LABEL } from '../lib/format';
import { useSession } from '../lib/session';
import type { Order, Plan, PlatformSettings, Restaurant } from '../lib/types';

export function AdminApp() {
  const { user, loading, logout } = useSession();
  const navigate = useNavigate();
  if (loading) return <Loading />;
  if (user?.role !== 'admin') {
    return (
      <div className="center">
        <h1>Eatsy Admin</h1>
        <p className="muted" style={{ margin: 0 }}>Area riservata al proprietario della piattaforma.</p>
        <LoginForm roles={['admin']} onDone={() => navigate('/admin')} />
      </div>
    );
  }
  return (
    <div className="shell">
      <aside className="sidebar light">
        <div className="brand">
          <strong>Eatsy <span style={{ color: '#c2361c' }}>Admin</span></strong>
          <span className="chip" style={{ alignSelf: 'flex-start', background: 'var(--ink)', color: '#fff' }}>Accesso solo proprietario</span>
        </div>
        <NavLink to="/admin" end>Panoramica</NavLink>
        <NavLink to="/admin/ristoranti">Ristoranti</NavLink>
        <NavLink to="/admin/piani">Piani e commissioni</NavLink>
        <NavLink to="/admin/impostazioni">Funzioni dell'app</NavLink>
        <NavLink to="/admin/ordini">Ordini</NavLink>
        <div className="foot">
          <button className="btn btn-ghost" style={{ justifyContent: 'flex-start', padding: 0 }} onClick={logout}>Esci</button>
        </div>
      </aside>
      <main className="content">
        <Routes>
          <Route index element={<Overview />} />
          <Route path="ristoranti" element={<Restaurants />} />
          <Route path="piani" element={<Plans />} />
          <Route path="impostazioni" element={<Settings />} />
          <Route path="ordini" element={<Orders />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </main>
    </div>
  );
}

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

function Overview() {
  const q = useQuery({
    queryKey: ['admin', 'overview'],
    queryFn: () =>
      api<{ monthly: { month: string; gmvCents: number; platformRevenueCents: number; orders: number }[]; activeRestaurants: number; loyaltyMembers: number }>('/admin/overview'),
    refetchInterval: 30000,
  });
  if (!q.data) return <Loading />;
  const d = q.data;
  const last = d.monthly.at(-1);
  const max = Math.max(1, ...d.monthly.map((m) => m.gmvCents));
  return (
    <>
      <div className="content-head"><h1>Panoramica</h1></div>
      <div className="grid">
        <Stat label="Transato questo mese" value={euro(last?.gmvCents ?? 0)} note={`${last?.orders ?? 0} ${last?.orders === 1 ? 'ordine pagato' : 'ordini pagati'}`} />
        <Stat label="Tuoi ricavi questo mese" value={euro(last?.platformRevenueCents ?? 0)} note="commissioni + costi di servizio" />
        <Stat label="Ristoranti attivi" value={d.activeRestaurants} />
        <Stat label="Clienti iscritti ai programmi punti" value={d.loyaltyMembers} />
      </div>
      <Card className="stack">
        <h2>Transato mensile</h2>
        {d.monthly.length === 0 ? (
          <span className="muted">I dati compariranno con i primi ordini pagati.</span>
        ) : (
          <>
            <div className="bars" role="img" aria-label="Transato mensile degli ultimi mesi">
              {d.monthly.map((m) => (
                <div key={m.month} title={`${m.month}: ${euro(m.gmvCents)}`}>
                  <span className="small bold">{euro(m.gmvCents)}</span>
                  <span className="bar" style={{ height: `${(m.gmvCents / max) * 80}%` }} />
                </div>
              ))}
            </div>
            <div className="row" style={{ gap: 10 }}>
              {d.monthly.map((m) => (
                <span key={m.month} className="small muted" style={{ flex: 1, textAlign: 'center' }}>{MONTHS[Number(m.month.slice(5)) - 1]} {m.month.slice(2, 4)}</span>
              ))}
            </div>
          </>
        )}
      </Card>
    </>
  );
}

function Restaurants() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['admin', 'restaurants'], queryFn: () => api<Restaurant[]>('/admin/restaurants') });
  const save = useMutation({
    mutationFn: ({ id, ...patch }: { id: string; status?: string; planId?: string }) => api<Restaurant>(`/admin/restaurants/${id}`, { method: 'PATCH', body: patch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }),
  });
  return (
    <>
      <div className="content-head"><h1>Ristoranti</h1></div>
      <ErrorBox>{save.error && errorMessage(save.error)}</ErrorBox>
      <div className="table-box">
        <table className="t" style={{ minWidth: 860 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '26%' }}>Ristorante</th>
              <th scope="col" style={{ width: '20%' }}>App</th>
              <th scope="col" style={{ width: '16%' }}>Piano</th>
              <th scope="col" style={{ width: '16%' }}>Pagamenti</th>
              <th scope="col" style={{ width: '22%' }}>Stato</th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((r) => (
              <tr key={r.id}>
                <th scope="row">
                  <span className="row" style={{ gap: 8 }}><span style={{ width: 12, height: 12, borderRadius: 4, background: r.brandColor }} aria-hidden="true" />{r.name}</span>
                  <span className="small muted" style={{ fontWeight: 400 }}>{r.city}</span>
                </th>
                <td><a href={`/r/${r.slug}/`} target="_blank" rel="noreferrer">/r/{r.slug}</a></td>
                <td>
                  <label className="sr-only" htmlFor={`plan-${r.id}`}>Piano di {r.name}</label>
                  <select id={`plan-${r.id}`} className="input" style={{ height: 40 }} value={r.planId} onChange={(e) => save.mutate({ id: r.id, planId: e.target.value })}>
                    <option value="starter">Starter</option>
                    <option value="pro">Pro</option>
                    <option value="business">Business</option>
                  </select>
                </td>
                <td><span className={`chip ${r.chargesEnabled ? 'chip-ok' : 'chip-warn'}`}>{r.chargesEnabled ? 'Attivi' : 'Da attivare'}</span></td>
                <td>
                  {r.status === 'suspended' ? (
                    <Button variant="secondary" onClick={() => save.mutate({ id: r.id, status: r.chargesEnabled ? 'active' : 'pending' })}>Riattiva</Button>
                  ) : (
                    <Button variant="danger" onClick={() => window.confirm(`Sospendere ${r.name}? La sua app smette di funzionare.`) && save.mutate({ id: r.id, status: 'suspended' })}>
                      {r.status === 'active' ? 'Attivo · sospendi' : 'In attesa · sospendi'}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Plans() {
  const qc = useQueryClient();
  const plans = useQuery({ queryKey: ['admin', 'plans'], queryFn: () => api<Plan[]>('/admin/plans') });
  const save = useMutation({
    mutationFn: ({ id, ...patch }: Partial<Plan> & { id: string }) => api<Plan>(`/admin/plans/${id}`, { method: 'PATCH', body: patch }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin', 'plans'] }),
  });
  return (
    <>
      <div className="content-head">
        <div>
          <h1>Piani e commissioni</h1>
          <span className="muted small">Le modifiche valgono per i nuovi ordini di tutti i locali del piano.</span>
        </div>
      </div>
      <ErrorBox>{save.error && errorMessage(save.error)}</ErrorBox>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
        {(plans.data ?? []).map((p) => (
          <Card key={p.id} className="stack">
            <h2>{p.name}</h2>
            <Field label="Canone mensile (€)">
              <input className="input" type="number" min={0} defaultValue={p.monthlyFeeCents / 100} onBlur={(e) => save.mutate({ id: p.id, monthlyFeeCents: Math.round(Number(e.target.value) * 100) })} />
            </Field>
            <Field label="Commissione per ordine (%)">
              <input className="input" type="number" min={0} max={30} step={0.5} defaultValue={p.commissionBps / 100} onBlur={(e) => save.mutate({ id: p.id, commissionBps: Math.round(Number(e.target.value) * 100) })} />
            </Field>
          </Card>
        ))}
      </div>
      {save.isSuccess && <span className="small" style={{ color: 'var(--ok)' }}>Salvato.</span>}
    </>
  );
}

function Settings() {
  const qc = useQueryClient();
  const s = useQuery({ queryKey: ['admin', 'settings'], queryFn: () => api<PlatformSettings>('/admin/settings') });
  const save = useMutation({
    mutationFn: (patch: unknown) => api<PlatformSettings>('/admin/settings', { method: 'PATCH', body: patch }),
    onSuccess: (d) => qc.setQueryData(['admin', 'settings'], d),
  });
  const [fee, setFee] = useState<string | null>(null);
  if (!s.data) return <Loading />;
  const f = s.data.features;
  const flags: [keyof typeof f, string, string][] = [
    ['delivery', 'Consegna a domicilio', 'Disponibile per i locali che la offrono'],
    ['pickup', 'Asporto', 'Il cliente ritira al banco'],
    ['table', 'Ordine al tavolo (QR)', 'Dal QR del tavolo, senza installare nulla'],
    ['loyalty', 'Programmi punti', 'Interruttore generale: spegne i programmi di tutti i locali'],
  ];
  return (
    <>
      <div className="content-head"><h1>Funzioni dell'app</h1></div>
      <ErrorBox>{save.error && errorMessage(save.error)}</ErrorBox>
      <Card className="stack" >
        {flags.map(([k, label, desc]) => (
          <Switch key={k} checked={f[k]} onChange={(v) => save.mutate({ features: { [k]: v } })} label={label} description={desc} />
        ))}
      </Card>
      <Card className="stack">
        <Field label="Costi di servizio sugli ordini in consegna (€)" hint="Restano alla piattaforma">
          <input className="input" style={{ maxWidth: 160 }} inputMode="decimal" value={fee ?? (s.data.serviceFeeCents / 100).toFixed(2).replace('.', ',')} onChange={(e) => setFee(e.target.value)} />
        </Field>
        <Button style={{ alignSelf: 'flex-start' }} disabled={fee === null} onClick={() => save.mutate({ serviceFeeCents: Math.round(parseFloat((fee ?? '0').replace(',', '.')) * 100) }, { onSuccess: () => setFee(null) })}>Salva</Button>
      </Card>
    </>
  );
}

function Orders() {
  const qc = useQueryClient();
  const orders = useQuery({ queryKey: ['admin', 'orders'], queryFn: () => api<Order[]>('/admin/orders'), refetchInterval: 15000 });
  const restaurants = useQuery({ queryKey: ['admin', 'restaurants'], queryFn: () => api<Restaurant[]>('/admin/restaurants') });
  const refund = useMutation({
    mutationFn: (id: string) => api<Order>(`/admin/orders/${id}/refund`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }),
  });
  const name = (id: string) => restaurants.data?.find((r) => r.id === id)?.name ?? '';
  return (
    <>
      <div className="content-head"><h1>Ordini</h1></div>
      <ErrorBox>{refund.error && errorMessage(refund.error)}</ErrorBox>
      <div className="table-box">
        <table className="t" style={{ minWidth: 860 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '10%' }}>Ordine</th>
              <th scope="col" style={{ width: '22%' }}>Ristorante</th>
              <th scope="col" style={{ width: '16%' }}>Data</th>
              <th scope="col" style={{ width: '16%' }}>Stato</th>
              <th scope="col" style={{ width: '12%', textAlign: 'right' }}>Totale</th>
              <th scope="col" style={{ width: '12%', textAlign: 'right' }}>Tua quota</th>
              <th scope="col" style={{ width: '12%' }}><span className="sr-only">Azioni</span></th>
            </tr>
          </thead>
          <tbody>
            {(orders.data ?? []).map((o) => (
              <tr key={o.id}>
                <th scope="row">#{o.number}</th>
                <td>{name(o.restaurantId)}<div className="small muted">{MODE_LABEL[o.mode]}</div></td>
                <td>{dateTime(o.createdAt)}</td>
                <td>{STATUS_LABEL[o.status]}</td>
                <td className="right">{euro(o.totalCents)}</td>
                <td className="right">{euro(o.applicationFeeCents)}</td>
                <td>
                  {['placed', 'preparing', 'ready', 'completed'].includes(o.status) && (
                    <Button variant="danger" disabled={refund.isPending} onClick={() => window.confirm(`Rimborsare per intero l'ordine #${o.number}?`) && refund.mutate(o.id)}>Rimborsa</Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {orders.data?.length === 0 && <span className="muted">Nessun ordine.</span>}
    </>
  );
}
