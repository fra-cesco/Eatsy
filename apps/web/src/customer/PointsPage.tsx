import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Button, Loading } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, euro, TIER_LABEL } from '../lib/format';
import { useSession } from '../lib/session';
import type { PointsSummary } from '../lib/types';
import { useRestaurant } from './CustomerApp';

const KIND: Record<string, string> = { earn: 'Ordine consegnato', redeem: 'Sconto usato', redeem_reversal: 'Punti restituiti', adjust: 'Rettifica', expire: 'Scaduti' };

export function PointsPage() {
  const { restaurant: r, base } = useRestaurant();
  const { user, logout } = useSession();
  const points = useQuery({ queryKey: ['points', r.slug], queryFn: () => api<PointsSummary>(`/me/points/${r.slug}`), enabled: !!user });
  const l = r.loyalty;

  return (
    <div className="page">
      <h1>I tuoi punti da {r.name}</h1>
      {!user ? (
        <div className="card stack">
          <span>Accedi per raccogliere punti con ogni ordine.</span>
          <Link to={`${base}/accedi`} className="btn btn-primary">Accedi o registrati</Link>
        </div>
      ) : points.isLoading || !points.data ? (
        <Loading />
      ) : (
        <>
          <div className="points-hero">
            <span className="small bold" style={{ letterSpacing: '0.08em', textTransform: 'uppercase' }}>Livello {TIER_LABEL[points.data.tier]}</span>
            <span className="big">{points.data.balance} <span style={{ fontSize: 20 }}>pt</span></span>
            <span className="small">Valgono {euro(Math.floor(points.data.balance / l.redeemStepPoints) * l.redeemStepPoints * l.pointValueCents)} di sconto da {r.name}</span>
            {points.data.nextTierAt !== null && (
              <>
                <div className="progress"><span style={{ width: `${Math.min(100, (points.data.lifetimeEarned / points.data.nextTierAt) * 100)}%` }} /></div>
                <span className="small">Ancora {points.data.pointsToNextTier} punti per il livello {points.data.tier === 'bronze' ? 'Silver' : 'Gold'}</span>
              </>
            )}
          </div>

          <div className="card stack">
            <h2>Come funziona</h2>
            <span>1 · Ordina da {r.name}: {l.pointsPerEuro} punto per ogni euro{l.pointsMultiplier > 1 ? `, ora moltiplicati x${l.pointsMultiplier}` : ''}.</span>
            <span>2 · Ogni {l.redeemStepPoints} punti valgono {euro(l.redeemStepPoints * l.pointValueCents)} di sconto: li usi nel carrello.</span>
            <span>3 · Livelli: Silver a {l.tierSilverPoints} punti guadagnati, Gold a {l.tierGoldPoints}.</span>
            <span className="small muted">I punti valgono solo in questo locale.</span>
          </div>

          <div className="card stack">
            <h2>Movimenti</h2>
            {points.data.history.length === 0 && <span className="muted">Ancora nessun movimento.</span>}
            {points.data.history.map((h) => (
              <div key={h.id} className="row between small">
                <span>{h.note ?? KIND[h.kind] ?? h.kind}<br /><span className="muted">{dateTime(h.createdAt)}</span></span>
                <span className="bold" style={{ color: h.delta > 0 ? 'var(--ok)' : 'var(--ink)' }}>{h.delta > 0 ? '+' : ''}{h.delta}</span>
              </div>
            ))}
          </div>
          <Button variant="ghost" onClick={logout}>Esci ({user.email})</Button>
        </>
      )}
    </div>
  );
}
