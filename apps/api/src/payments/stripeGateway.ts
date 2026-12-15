import Stripe from 'stripe';
import type { PaymentGateway } from './gateway.js';

export class StripeGateway implements PaymentGateway {
  readonly mode = 'stripe' as const;
  private stripe: Stripe;

  constructor(secretKey: string) {
    // Senza apiVersion la libreria usa la versione API con cui è stata rilasciata (vedi package.json).
    this.stripe = new Stripe(secretKey, { maxNetworkRetries: 2, appInfo: { name: 'eatsy-api' } });
  }

  async createConnectedAccount(input: { email: string; restaurantName: string; restaurantId: string }) {
    // Account controllato dalla piattaforma con dashboard Express:
    // Stripe raccoglie i documenti (KYC), la piattaforma paga le fee Stripe e copre eventuali perdite.
    const account = await this.stripe.accounts.create(
      {
        country: 'IT',
        email: input.email,
        controller: {
          fees: { payer: 'application' },
          losses: { payments: 'application' },
          stripe_dashboard: { type: 'express' },
        },
        capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
        business_profile: { name: input.restaurantName, mcc: '5812' }, // 5812 = ristoranti
        metadata: { restaurantId: input.restaurantId },
      },
      { idempotencyKey: `account-${input.restaurantId}` },
    );
    return { id: account.id };
  }

  async createOnboardingLink(input: { accountId: string; refreshUrl: string; returnUrl: string }) {
    const link = await this.stripe.accountLinks.create({
      account: input.accountId,
      type: 'account_onboarding',
      refresh_url: input.refreshUrl,
      return_url: input.returnUrl,
    });
    return link.url;
  }

  async createDashboardLink(accountId: string) {
    const link = await this.stripe.accounts.createLoginLink(accountId);
    return link.url;
  }

  async createPaymentIntent(input: Parameters<PaymentGateway['createPaymentIntent']>[0]) {
    // "Destination charge": il cliente paga una volta sola, Stripe gira l'importo al ristorante
    // e trattiene application_fee_amount per la piattaforma. Con on_behalf_of il ristorante
    // è il venditore che compare sull'estratto conto del cliente.
    const pi = await this.stripe.paymentIntents.create(
      {
        amount: input.amountCents,
        currency: 'eur',
        automatic_payment_methods: { enabled: true }, // carte, Apple/Google Pay, Satispay ecc. dalla dashboard
        application_fee_amount: input.applicationFeeCents,
        transfer_data: { destination: input.destinationAccountId },
        on_behalf_of: input.destinationAccountId,
        receipt_email: input.customerEmail,
        description: `Ordine #${input.orderNumber} · ${input.restaurantName}`,
        metadata: { orderId: input.orderId },
      },
      { idempotencyKey: `order-${input.orderId}` },
    );
    if (!pi.client_secret) throw new Error('PaymentIntent senza client_secret');
    return { id: pi.id, clientSecret: pi.client_secret };
  }

  async cancelPaymentIntent(paymentIntentId: string) {
    await this.stripe.paymentIntents.cancel(paymentIntentId);
  }

  async refundPayment(input: { paymentIntentId: string; orderId: string }) {
    await this.stripe.refunds.create(
      {
        payment_intent: input.paymentIntentId,
        reverse_transfer: true,
        refund_application_fee: true,
        metadata: { orderId: input.orderId },
      },
      { idempotencyKey: `refund-${input.orderId}` },
    );
  }

  verifyWebhook(rawBody: Buffer, signature: string, secret: string) {
    return this.stripe.webhooks.constructEvent(rawBody, signature, secret);
  }
}
