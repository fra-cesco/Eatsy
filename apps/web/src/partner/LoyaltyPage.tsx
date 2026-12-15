import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Button, Card, ErrorBox, Field, Switch } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { euro, TIER_LABEL } from '../lib/format';
import type { Restaurant } from '../lib/types';
import { useUpdateRestaurant } from './PartnerApp';

type Rules = Pick<Restaurant, 'loyaltyEnabled' | 'pointsPerEuro' | 'pointsMultiplier' | 'pointValueCents' | 'redeemStepPoints' | 'tierSilverPoints' | 'tierGoldPoints'>;

export function LoyaltyPage({ restaurant: r }: { restaurant: Restaurant }) {
  const update = useUpdateRestaurant();
  const [rules, setRules] = useState<Rules>({
    loyaltyEnabled: r.loyaltyEnabled,
    pointsPerEuro: r.pointsPerEuro,
    pointsMultiplier: r.pointsMultiplier,
    pointValueCents: r.pointValueCents,
    redeemStepPoints: r.redeemStepPoints,
    tierSilverPoints: r.tierSilverPoints,
    tierGoldPoints: r.tierGoldPoints,
  });
  const members = useQuery({
    queryKey: ['partner', 'members'],
    queryFn: () => api<{ customerId: string; name: string; balance: number; orders: number; tier: 'bronze' | 'silver' | 'gold' }[]>('/partner/loyalty/members'),
  });
  const num = (k: keyof Rules) => (e: React.ChangeEvent<HTMLInputElement>) => setRules({ ...rules, [k]: Number(e.target.value) });

  // Quanto "restituisci" al cliente: valore dello sconto diviso la spesa necessaria a guadagnarlo
  const spendForReward = rules.redeemStepPoints / (rules.pointsPerEuro * rules.pointsMultiplier);
  const rewardValue = (rules.redeemStepPoints * rules.pointValueCents) / 100;
  const cashback = spendForReward > 0 ? (rewardValue / spendForReward) * 100 : 0;

  return (
    <>
      <div className="content-head">
        <div>
          <h1>Programma fedeltà</h1>
          <span className="muted small">Le regole valgono solo per il tuo locale. I punti dei tuoi clienti si usano solo da te.</span>
        </div>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start' }}>
        <Card className="stack">
          <h2>Regole</h2>
          <Switch checked={rules.loyaltyEnabled} onChange={(v) => setRules({ ...rules, loyaltyEnabled: v })} label="Programma punti attivo" />
          <div className="grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
            <Field label="Punti per ogni €1"><input className="input" type="number" min={1} max={10} value={rules.pointsPerEuro} onChange={num('pointsPerEuro')} /></Field>
            <Field label="Moltiplicatore promo" hint="x2 = punti doppi"><input className="input" type="number" min={1} max={5} value={rules.pointsMultiplier} onChange={num('pointsMultiplier')} /></Field>
            <Field label="Punti per uno sconto"><input className="input" type="number" min={10} step={10} value={rules.redeemStepPoints} onChange={num('redeemStepPoints')} /></Field>
            <Field label="Valore di 1 punto (centesimi)"><input className="input" type="number" min={1} max={100} value={rules.pointValueCents} onChange={num('pointValueCents')} /></Field>
            <Field label="Livello Silver da (punti)"><input className="input" type="number" min={1} value={rules.tierSilverPoints} onChange={num('tierSilverPoints')} /></Field>
            <Field label="Livello Gold da (punti)"><input className="input" type="number" min={1} value={rules.tierGoldPoints} onChange={num('tierGoldPoints')} /></Field>
          </div>
          <div className="card" style={{ background: 'var(--bg)' }}>
            <span className="small">
              Ogni {rules.redeemStepPoints} punti il cliente ottiene {euro(rewardValue * 100)} di sconto, dopo circa {euro(spendForReward * 100)} di spesa.
              Restituisci il <strong>{cashback.toFixed(1).replace('.', ',')}%</strong> di quanto spende. Lo sconto è a tuo carico.
            </span>
          </div>
          <ErrorBox>{update.error && errorMessage(update.error)}</ErrorBox>
          <Button onClick={() => update.mutate(rules)} disabled={update.isPending} style={{ alignSelf: 'flex-start' }}>Salva regole</Button>
          {update.isSuccess && <span className="small" style={{ color: 'var(--ok)' }}>Salvato: i clienti vedono subito le nuove regole.</span>}
        </Card>

        <section className="stack">
          <h2>I tuoi clienti fedeli</h2>
          {members.data?.length === 0 ? (
            <Card><span className="muted">Ancora nessun iscritto: arriveranno con i primi ordini.</span></Card>
          ) : (
            <div className="table-box">
              <table className="t">
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '40%' }}>Cliente</th>
                    <th scope="col" style={{ width: '20%' }}>Livello</th>
                    <th scope="col" style={{ width: '20%', textAlign: 'right' }}>Ordini</th>
                    <th scope="col" style={{ width: '20%', textAlign: 'right' }}>Punti</th>
                  </tr>
                </thead>
                <tbody>
                  {(members.data ?? []).map((m) => (
                    <tr key={m.customerId}>
                      <th scope="row">{m.name}</th>
                      <td>{TIER_LABEL[m.tier]}</td>
                      <td className="right">{m.orders}</td>
                      <td className="right">{m.balance}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
