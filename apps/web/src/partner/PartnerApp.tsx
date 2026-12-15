import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { LoginForm } from '../components/LoginForm';
import { Loading } from '../components/ui';
import { api } from '../lib/api';
import { useSession } from '../lib/session';
import type { Order, Restaurant } from '../lib/types';
import { AppSettingsPage } from './AppSettingsPage';
import { LoyaltyPage } from './LoyaltyPage';
import { MenuAdminPage } from './MenuAdminPage';
import { OrdersBoard } from './OrdersBoard';
import { PaymentsPage } from './PaymentsPage';

export function usePartnerRestaurant() {
  return useQuery({ queryKey: ['partner', 'restaurant'], queryFn: () => api<Restaurant>('/partner/restaurant') });
}

export function useUpdateRestaurant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Restaurant>) => api<Restaurant>('/partner/restaurant', { method: 'PATCH', body: patch }),
    onSuccess: (r) => qc.setQueryData(['partner', 'restaurant'], r),
  });
}

export function PartnerApp() {
  const { user, loading, logout } = useSession();
  const navigate = useNavigate();
  if (loading) return <Loading />;
  if (!user || user.role === 'customer') {
    return (
      <div className="center">
        <h1>Eatsy Partner</h1>
        <p className="muted" style={{ margin: 0 }}>Accedi per gestire ordini, menu, punti e la tua app.</p>
        <LoginForm roles={['partner']} onDone={() => navigate('/partner')} />
      </div>
    );
  }
  return <PartnerShell onLogout={logout} />;
}

function PartnerShell({ onLogout }: { onLogout: () => void }) {
  const restaurant = usePartnerRestaurant();
  const live = useQuery({ queryKey: ['partner', 'live'], queryFn: () => api<Order[]>('/partner/orders/live'), refetchInterval: 4000 });
  const newCount = (live.data ?? []).filter((o) => o.status === 'placed').length;

  if (restaurant.isLoading) return <Loading />;
  if (!restaurant.data) return <div className="center"><h1>Nessun locale collegato a questo account</h1><button className="btn btn-secondary" onClick={onLogout}>Esci</button></div>;
  const r = restaurant.data;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <strong>Eatsy <span style={{ color: '#f08a72' }}>Partner</span></strong>
          <span className="small" style={{ color: '#bdb7ad' }}>{r.name} · {r.city}</span>
        </div>
        <NavLink to="/partner" end>Ordini live {newCount > 0 && <span className="small" style={{ color: '#ffd0c4' }}>{newCount} nuovi</span>}</NavLink>
        <NavLink to="/partner/menu">Menu</NavLink>
        <NavLink to="/partner/fedelta">Programma fedeltà</NavLink>
        <NavLink to="/partner/app">La tua app</NavLink>
        <NavLink to="/partner/pagamenti">Pagamenti</NavLink>
        <div className="foot">
          <a href={`/r/${r.slug}/`} target="_blank" rel="noreferrer" style={{ padding: 0, minHeight: 0, textDecoration: 'underline' }}>Apri l'app dei clienti ↗</a>
          <button className="btn btn-ghost" style={{ color: '#fff', justifyContent: 'flex-start', padding: 0 }} onClick={onLogout}>Esci</button>
        </div>
      </aside>
      <main className="content">
        <Routes>
          <Route index element={<OrdersBoard restaurant={r} />} />
          <Route path="menu" element={<MenuAdminPage />} />
          <Route path="fedelta" element={<LoyaltyPage restaurant={r} />} />
          <Route path="app" element={<AppSettingsPage restaurant={r} />} />
          <Route path="pagamenti" element={<PaymentsPage restaurant={r} />} />
          <Route path="*" element={<Navigate to="/partner" replace />} />
        </Routes>
      </main>
    </div>
  );
}
