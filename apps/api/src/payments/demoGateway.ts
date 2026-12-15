import type Stripe from 'stripe';
import type { PaymentGateway } from './gateway.js';

// Pagamenti simulati per provare l'app senza account Stripe. Nessun soldo si muove.
export class DemoGateway implements PaymentGateway {
  readonly mode = 'demo' as const;

  constructor(private publicUrl: string) {}

  async createConnectedAccount(input: { restaurantId: string }) {
    return { id: `acct_demo_${input.restaurantId.slice(0, 8)}` };
  }
  async createOnboardingLink(input: { returnUrl: string }) {
    return input.returnUrl; // nessun modulo da compilare: si torna subito al pannello
  }
  async createDashboardLink() {
    return `${this.publicUrl}/partner/pagamenti?demo=1`;
  }
  async createPaymentIntent(input: { orderId: string }) {
    return { id: `pi_demo_${input.orderId}`, clientSecret: 'demo' };
  }
  async cancelPaymentIntent() {}
  async refundPayment() {}
  verifyWebhook(): Stripe.Event {
    throw new Error('Webhook non disponibili in modalità demo');
  }
}
