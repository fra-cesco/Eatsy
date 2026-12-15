import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';
import { AdminApp } from './admin/AdminApp';
import { LoginForm } from './components/LoginForm';
import { Icon } from './components/ui';
import { CartPage } from './customer/CartPage';
import { CustomerApp, useRestaurant } from './customer/CustomerApp';
import { MenuPage } from './customer/MenuPage';
import { OrderPage, OrdersPage } from './customer/OrderPages';
import { PointsPage } from './customer/PointsPage';
import { api } from './lib/api';
import { onColor } from './lib/format';
import { PartnerApp } from './partner/PartnerApp';
import './styles.css';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } } });

function CustomerLogin() {
  const { restaurant: r, base } = useRestaurant();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return (
    <div className="page">
      <div className="page-head">
        <Link to={base} className="icon-btn" aria-label="Torna al menu">{Icon.back}</Link>
        <h1 style={{ fontSize: 24 }}>Accedi a {r.name}</h1>
      </div>
      <p className="muted" style={{ margin: 0 }}>Con il tuo account ordini, paghi e raccogli i punti di {r.name}.</p>
      <LoginForm roles={['customer']} askName onDone={() => navigate(params.get('dopo') === 'carrello' ? `${base}/carrello` : base)} />
    </div>
  );
}

// Pagina iniziale di prova: elenca le app dei ristoranti e i pannelli
function DemoIndex() {
  const apps = useQuery({
    queryKey: ['apps'],
    queryFn: () => api<{ slug: string; name: string; city: string; cuisine: string; brandColor: string }[]>('/apps'),
  });
  return (
    <div className="center">
      <h1>Eatsy</h1>
      <p className="muted" style={{ margin: 0 }}>Ogni ristorante ha la sua app, con il suo programma punti. Questa pagina serve solo per provarle.</p>
      <h2>App dei ristoranti</h2>
      {(apps.data ?? []).map((a) => (
        <Link key={a.slug} to={`/r/${a.slug}/`} className="app-tile">
          <span className="app-icon" style={{ background: a.brandColor, color: onColor(a.brandColor) }} aria-hidden="true">
            {a.name.split(' ').filter((w) => w.length > 2).slice(0, 2).map((w) => w[0]).join('')}
          </span>
          <span className="stack" style={{ gap: 2 }}>
            <span className="bold">{a.name}</span>
            <span className="small muted">{a.cuisine} · {a.city}</span>
          </span>
        </Link>
      ))}
      {apps.data?.length === 0 && <span className="muted">Nessun locale attivo.</span>}
      <h2>Per chi lavora</h2>
      <Link to="/partner" className="btn btn-dark">Pannello ristoratore</Link>
      <Link to="/admin" className="btn btn-secondary">Console admin</Link>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<DemoIndex />} />
          <Route path="/r/:slug" element={<CustomerApp />}>
            <Route index element={<MenuPage />} />
            <Route path="carrello" element={<CartPage />} />
            <Route path="ordini" element={<OrdersPage />} />
            <Route path="ordini/:id" element={<OrderPage />} />
            <Route path="punti" element={<PointsPage />} />
            <Route path="accedi" element={<CustomerLogin />} />
          </Route>
          <Route path="/partner/*" element={<PartnerApp />} />
          <Route path="/admin/*" element={<AdminApp />} />
          <Route path="*" element={<div className="center"><h1>Pagina non trovata</h1><Link to="/">Torna all'inizio</Link></div>} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
