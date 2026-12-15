# Piatto — backend

Backend per ordini online, programma fedeltà a punti e pagamenti con **Stripe Connect** per ristoranti.
Le scelte tecniche e il flusso dei soldi sono spiegati in [docs/ARCHITETTURA.md](docs/ARCHITETTURA.md).

```
apps/api/
  src/
    db/          schema del database (Drizzle), migrazioni, dati demo
    domain/      regole pure: calcolo del conto, stati dell'ordine, impostazioni
    services/    ordini, punti, webhook Stripe
    payments/    integrazione Stripe (dietro un'interfaccia sostituibile nei test)
    routes/      API: cliente, ristoratore (/partner), admin (/admin), webhook
  drizzle/       migrazioni SQL generate
  test/          test su Postgres in memoria
```

## Avvio in locale

Requisiti: Node 22, Docker (per Postgres), un account Stripe in **modalità test**.

```bash
docker compose up -d                 # Postgres su localhost:5432
cd apps/api
npm install
cp .env.example .env                 # inserisci le chiavi Stripe di test
npm run db:migrate
npm run db:seed                      # piani, admin, ristoratore, cliente, menu demo
npm run dev                          # API su http://localhost:3000
npm test                             # 18 test, non servono né Postgres né Stripe
```

Utenti demo (accesso con `POST /auth/dev-login`, disponibile solo fuori produzione):

| Email | Ruolo |
|---|---|
| `admin@piatto.test` | admin (console proprietario) |
| `nino@piatto.test` | partner (Trattoria Da Nino) |
| `sara@piatto.test` | cliente, 340 punti |

## Configurare Stripe Connect (modalità test)

1. Nella dashboard Stripe attiva **Connect** e scegli il modello *piattaforma o marketplace*.
2. Copia la chiave segreta di test (`sk_test_…`) in `STRIPE_SECRET_KEY`.
3. Inoltra i webhook al tuo computer con la [Stripe CLI](https://docs.stripe.com/stripe-cli):
   ```bash
   stripe listen --forward-to localhost:3000/webhooks/stripe \
     --events payment_intent.succeeded,payment_intent.canceled,charge.refunded
   stripe listen --forward-connect-to localhost:3000/webhooks/stripe-connect \
     --events account.updated
   ```
   Ogni comando stampa un `whsec_…`: il primo va in `STRIPE_WEBHOOK_SECRET`, il secondo in `STRIPE_CONNECT_WEBHOOK_SECRET`.
4. Accedi come `nino@piatto.test` e chiama `POST /partner/stripe/onboarding`, poi apri il link restituito. In modalità test Stripe accetta dati di prova. Quando l'onboarding è completo arriva `account.updated` e il ristorante diventa `active`.
5. Accedi come cliente e crea un ordine con `POST /orders`. Ricevi un `clientSecret` da usare nel Payment Element di Stripe nel frontend, con la carta di test `4242 4242 4242 4242`.

In produzione registra i due endpoint webhook nella dashboard Stripe, uno per gli eventi del tuo account e uno per gli account connessi, con gli stessi eventi.

## API

| Metodo | Percorso | Chi | Cosa fa |
|---|---|---|---|
| GET | `/restaurants` | tutti | locali attivi che possono incassare |
| GET | `/restaurants/:id/menu` | tutti | menu (anche per il QR al tavolo) |
| POST | `/orders` | cliente | crea l'ordine e il pagamento, restituisce `clientSecret` |
| GET | `/me/orders`, `/me/orders/:id` | cliente | storico e stato degli ordini |
| GET | `/me/points` | cliente | saldo, livello, movimenti punti |
| GET/PATCH | `/partner/restaurant` | ristoratore | pausa ordini, consegna, regole punti |
| POST | `/partner/stripe/onboarding` | ristoratore | attivazione pagamenti con Stripe |
| POST | `/partner/stripe/dashboard` | ristoratore | link alla dashboard Stripe Express (bonifici) |
| GET | `/partner/orders/live` | ristoratore | ordini Nuovi, In preparazione e Pronti |
| POST | `/partner/orders/:id/advance` | ristoratore | Accetta → Pronto → Consegnato (accredita i punti) |
| POST | `/partner/orders/:id/reject` | ristoratore | rifiuta e rimborsa |
| GET/POST/PATCH | `/partner/menu[/:id]` | ristoratore | menu, prezzi, esaurito |
| GET | `/partner/stats/today` | ristoratore | numeri di oggi |
| GET | `/admin/overview` | admin | transato e ricavi mensili, locali attivi, iscritti punti |
| GET/PATCH | `/admin/restaurants[/:id]` | admin | sospendi o riattiva, cambia piano |
| GET/PATCH | `/admin/plans[/:id]` | admin | canone e commissione dei piani |
| GET/PATCH | `/admin/settings` | admin | funzioni dell'app, valore punti, livelli |
| POST | `/admin/orders/:id/refund` | admin | rimborso totale |
| POST | `/admin/jobs/cancel-stale-orders` | admin/cron | chiude gli ordini non pagati |
| POST | `/webhooks/stripe`, `/webhooks/stripe-connect` | Stripe | eventi firmati |
