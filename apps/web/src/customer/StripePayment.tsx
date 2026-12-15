import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { useMemo, useState, type FormEvent } from 'react';
import { Button, ErrorBox } from '../components/ui';

interface Props {
  publishableKey: string;
  clientSecret: string;
  brandColor: string;
  amountLabel: string;
  returnUrl: string;
  onPaid: () => void;
}

// Modulo di pagamento Stripe (carte, Apple Pay, Google Pay e i metodi attivi nella dashboard)
export function StripePayment(p: Props) {
  const stripePromise = useMemo(() => loadStripe(p.publishableKey), [p.publishableKey]);
  return (
    <Elements
      stripe={stripePromise}
      options={{ clientSecret: p.clientSecret, locale: 'it', appearance: { theme: 'stripe', variables: { colorPrimary: p.brandColor, borderRadius: '12px' } } }}
    >
      <PayForm {...p} />
    </Elements>
  );
}

function PayForm({ amountLabel, returnUrl, onPaid }: Props) {
  const stripe = useStripe();
  const elements = useElements();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    // Se serve un passaggio esterno (es. 3D Secure) Stripe torna su returnUrl
    const res = await stripe.confirmPayment({ elements, confirmParams: { return_url: returnUrl }, redirect: 'if_required' });
    setBusy(false);
    if (res.error) setError(res.error.message ?? 'Pagamento non riuscito');
    else onPaid();
  }

  return (
    <form onSubmit={submit} className="stack">
      <PaymentElement />
      <ErrorBox>{error}</ErrorBox>
      <Button type="submit" className="btn-block" disabled={!stripe || busy}>
        {busy ? 'Pagamento in corso…' : `Paga ${amountLabel}`}
      </Button>
    </form>
  );
}
