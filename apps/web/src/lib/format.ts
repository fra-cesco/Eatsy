export const euro = (cents: number) =>
  new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' }).format(cents / 100);

export const time = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' }) : '';

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export const MODE_LABEL = { delivery: 'Consegna', pickup: 'Asporto', table: 'Al tavolo' } as const;
export const TIER_LABEL = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold' } as const;

export const STATUS_LABEL: Record<string, string> = {
  awaiting_payment: 'In attesa di pagamento',
  placed: 'Ricevuto',
  preparing: 'In preparazione',
  ready: 'Pronto',
  completed: 'Completato',
  rejected: 'Rifiutato dal locale',
  canceled: 'Annullato',
  refunded: 'Rimborsato',
};

// Testo bianco o scuro sopra il colore del marchio, a seconda della luminosità
export function onColor(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (1.05) / (lum + 0.05) >= 4.5 ? '#FFFFFF' : '#1A1A1A';
}
