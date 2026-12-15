import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Button, Card, ErrorBox, Field, Switch } from '../components/ui';
import { errorMessage } from '../lib/api';
import { onColor } from '../lib/format';
import type { Restaurant } from '../lib/types';
import { useUpdateRestaurant } from './PartnerApp';

const SWATCHES = ['#C2361C', '#1F5F8B', '#6B3FA0', '#1E6B45', '#1A1A1A', '#B4570B'];

function useQr(text: string) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(text, { margin: 1, width: 360 }).then(setSrc).catch(() => setSrc(''));
  }, [text]);
  return src;
}

export function AppSettingsPage({ restaurant: r }: { restaurant: Restaurant }) {
  const update = useUpdateRestaurant();
  const [f, setF] = useState({
    name: r.name,
    tagline: r.tagline,
    brandColor: r.brandColor,
    slug: r.slug,
    offersDelivery: r.offersDelivery,
    offersPickup: r.offersPickup,
    offersTable: r.offersTable,
    deliveryEuro: (r.deliveryFeeCents / 100).toFixed(2).replace('.', ','),
  });
  const [table, setTable] = useState('1');
  const appUrl = `${window.location.origin}/r/${r.slug}/`;
  const tableUrl = `${appUrl}?tavolo=${encodeURIComponent(table)}`;
  const qrApp = useQr(appUrl);
  const qrTable = useQr(tableUrl);

  function save() {
    const { deliveryEuro, ...rest } = f;
    update.mutate({ ...rest, deliveryFeeCents: Math.round(parseFloat(deliveryEuro.replace(',', '.')) * 100) || 0 });
  }

  return (
    <>
      <div className="content-head">
        <div>
          <h1>La tua app</h1>
          <span className="muted small">I clienti la aprono dal link o dal QR e la aggiungono alla schermata Home: comparirà con il tuo nome e il tuo colore.</span>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start' }}>
        <Card className="stack">
          <h2>Marchio</h2>
          <Field label="Nome del locale"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Frase sotto il nome"><input className="input" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} /></Field>
          <span className="field-label">Colore</span>
          <div className="row wrap">
            {SWATCHES.map((c) => (
              <button key={c} type="button" className="swatch" style={{ background: c }} aria-label={`Colore ${c}`} aria-pressed={f.brandColor.toUpperCase() === c} onClick={() => setF({ ...f, brandColor: c })} />
            ))}
            <label className="row small" style={{ gap: 6 }}>
              Altro
              <input type="color" value={f.brandColor} onChange={(e) => setF({ ...f, brandColor: e.target.value.toUpperCase() })} style={{ width: 44, height: 44, border: 0, background: 'none' }} />
            </label>
          </div>
          <div className="btn btn-block" style={{ background: f.brandColor, color: onColor(f.brandColor) }}>Anteprima pulsante: Ordina e paga</div>
          <Field label="Indirizzo dell'app" hint={`${window.location.origin}/r/${f.slug}/`}>
            <input className="input" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
          </Field>

          <h2 style={{ marginTop: 8 }}>Come si ordina</h2>
          <Switch checked={f.offersDelivery} onChange={(v) => setF({ ...f, offersDelivery: v })} label="Consegna a domicilio" />
          {f.offersDelivery && (
            <Field label="Costo di consegna (€)"><input className="input" inputMode="decimal" value={f.deliveryEuro} onChange={(e) => setF({ ...f, deliveryEuro: e.target.value })} /></Field>
          )}
          <Switch checked={f.offersPickup} onChange={(v) => setF({ ...f, offersPickup: v })} label="Asporto" />
          <Switch checked={f.offersTable} onChange={(v) => setF({ ...f, offersTable: v })} label="Ordine al tavolo con QR" />

          <ErrorBox>{update.error && errorMessage(update.error)}</ErrorBox>
          <Button onClick={save} disabled={update.isPending} style={{ alignSelf: 'flex-start' }}>Salva</Button>
          {update.isSuccess && <span className="small" style={{ color: 'var(--ok)' }}>Salvato.</span>}
        </Card>

        <div className="stack">
          <Card className="stack">
            <h2>Link e QR della tua app</h2>
            <a href={appUrl} target="_blank" rel="noreferrer" className="bold" style={{ wordBreak: 'break-all' }}>{appUrl}</a>
            {qrApp && <img src={qrApp} alt={`QR code per aprire l'app di ${r.name}`} className="qr" />}
            <span className="small muted">Stampalo su volantini, sacchetti e vetrina.</span>
          </Card>
          {r.offersTable && (
            <Card className="stack">
              <h2>QR per i tavoli</h2>
              <Field label="Numero del tavolo"><input className="input" value={table} onChange={(e) => setTable(e.target.value)} style={{ maxWidth: 120 }} /></Field>
              {qrTable && <img src={qrTable} alt={`QR code per ordinare dal tavolo ${table}`} className="qr" />}
              <span className="small muted">Chi lo inquadra ordina già impostato sul tavolo {table}.</span>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
