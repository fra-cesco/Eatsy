import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Button, Card, ErrorBox } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { useConfig } from '../lib/session';
import type { Restaurant } from '../lib/types';

export function PaymentsPage({ restaurant: r }: { restaurant: Restaurant }) {
  const qc = useQueryClient();
  const config = useConfig();
  const [params] = useSearchParams();
  const go = useMutation({
    mutationFn: (kind: 'onboarding' | 'dashboard') => api<{ url: string }>(`/partner/stripe/${kind}`, { method: 'POST' }),
    onSuccess: ({ url }) => {
      qc.invalidateQueries({ queryKey: ['partner', 'restaurant'] });
      if (url.startsWith(window.location.origin)) qc.invalidateQueries();
      window.location.href = url;
    },
  });
  const demo = config.data?.paymentsMode === 'demo';
  // Dopo il modulo Stripe, controlla ogni 5 secondi finché l'account non risulta attivo
  useQuery({
    queryKey: ['partner', 'restaurant'],
    queryFn: () => api<Restaurant>('/partner/restaurant'),
    refetchInterval: 5000,
    enabled: !!params.get('completato') && !r.chargesEnabled,
  });

  return (
    <>
      <div className="content-head">
        <div>
          <h1>Pagamenti</h1>
          <span className="muted small">Gli incassi arrivano sul tuo conto con bonifici automatici di Stripe, già al netto della commissione.</span>
        </div>
      </div>
      {params.get('completato') && !r.chargesEnabled && (
        <Card><span>Stripe sta verificando i tuoi dati: di solito servono pochi minuti. Questa pagina si aggiornerà da sola.</span></Card>
      )}
      <Card className="stack" >
        <div className="row between wrap">
          <h2>Stato</h2>
          <span className={`chip ${r.chargesEnabled ? 'chip-ok' : 'chip-warn'}`}>{r.chargesEnabled ? 'Pagamenti attivi' : 'Da attivare'}</span>
        </div>
        {r.chargesEnabled ? (
          <>
            <span>Puoi ricevere pagamenti{r.payoutsEnabled ? ' e i bonifici sono attivi' : ', i bonifici si attivano appena Stripe completa i controlli'}.</span>
            <Button variant="secondary" onClick={() => go.mutate('dashboard')} disabled={go.isPending} style={{ alignSelf: 'flex-start' }}>
              Apri la dashboard Stripe (bonifici, IBAN, documenti)
            </Button>
          </>
        ) : (
          <>
            <span>Per vendere dalla tua app collega il conto: Stripe ti chiede i dati dell'attività, un documento e l'IBAN. Serve una sola volta.</span>
            <Button onClick={() => go.mutate('onboarding')} disabled={go.isPending} style={{ alignSelf: 'flex-start' }}>
              {r.stripeAccountId ? 'Completa l\'attivazione' : 'Attiva i pagamenti'}
            </Button>
          </>
        )}
        {demo && <span className="small muted">Modalità demo: l'attivazione è immediata e non si muovono soldi veri.</span>}
        <ErrorBox>{go.error && errorMessage(go.error)}</ErrorBox>
      </Card>
    </>
  );
}
