import type Stripe from 'stripe';

// Tutto ciò che l'app chiede a Stripe passa da questa interfaccia.
// In produzione è StripeGateway; nei test un finto gateway, senza chiamate di rete.
export interface PaymentGateway {
  // 'demo' simula tutto senza Stripe: i locali si attivano subito e il pagamento si conferma da app
  readonly mode: 'stripe' | 'demo';
  createConnectedAccount(input: { email: string; restaurantName: string; restaurantId: string }): Promise<{ id: string }>;
  createOnboardingLink(input: { accountId: string; refreshUrl: string; returnUrl: string }): Promise<string>;
  createDashboardLink(accountId: string): Promise<string>;
  createPaymentIntent(input: {
    orderId: string;
    orderNumber: number;
    amountCents: number;
    applicationFeeCents: number;
    destinationAccountId: string;
    restaurantName: string;
    customerEmail: string;
  }): Promise<{ id: string; clientSecret: string }>;
  cancelPaymentIntent(paymentIntentId: string): Promise<void>;
  // Rimborso totale: riprende i soldi dal ristorante e restituisce la commissione
  refundPayment(input: { paymentIntentId: string; orderId: string }): Promise<void>;
  verifyWebhook(rawBody: Buffer, signature: string, secret: string): Stripe.Event;
}
