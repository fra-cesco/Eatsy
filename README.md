# Eatsy

Piattaforma per ristoranti: **ogni locale ha la sua app** per ordinare (consegna, asporto, al tavolo), pagare in app e raccogliere i punti del **suo programma fedeltà**.

| Area | Indirizzo | Per chi |
|---|---|---|
| App del locale | `/r/<nome-locale>/` (es. `/r/da-nino/`) | clienti: menu, carrello, pagamento, ordini, punti |
| Pannello ristoratore | `/partner` | ristoratore: ordini in tempo reale, menu, fedeltà, la sua app, pagamenti |
| Console admin | `/admin` | solo tu: locali, piani e commissioni, funzioni, ordini e rimborsi |
| Pagina di prova | `/` | elenco delle app, utile per i test |

L'app di ogni locale si installa sul telefono ("Aggiungi a schermata Home") con **nome, colore e icona del locale**. Il ristoratore ha il suo link e i QR da stampare, anche per singolo tavolo.

Scelte tecniche e flusso dei soldi: [docs/ARCHITETTURA.md](docs/ARCHITETTURA.md).

```
apps/api/   backend: Node + Fastify + PostgreSQL (Drizzle), Stripe Connect
apps/web/   frontend: React + Vite, una sola web app per le tre aree
```

## Provarla in locale (modalità demo, senza Stripe)

Requisiti: Node 22 e Docker (per Postgres).

```bash
docker compose up -d                  # Postgres su localhost:5432
npm install
cp apps/api/.env.example apps/api/.env   # già impostato su PAYMENTS_MODE=demo
npm run db:migrate -w @eatsy/api
npm run db:seed -w @eatsy/api         # 4 locali demo già attivi, menu, utenti di prova
npm run build
npm start                             # tutto su http://localhost:3000
```

Apri http://localhost:3000. In modalità demo i pagamenti sono simulati: al posto del modulo Stripe c'è il pulsante "Conferma pagamento".

Account di prova (si entra con la sola email, i pulsanti sono già nella schermata di accesso):

| Email | Ruolo |
|---|---|
| `sara@eatsy.test` | cliente, 340 punti da Da Nino |
| `nino@eatsy.test` | ristoratore, Trattoria Da Nino |
| `kumo@eatsy.test`, `brace@eatsy.test`, `isola@eatsy.test` | ristoratori degli altri locali |
| `admin@eatsy.test` | admin |

Qualsiasi altra email crea un nuovo cliente.

Per sviluppare con ricarica automatica: `npm run dev` (API su :3000) e `npm run dev:web` (pagine su http://localhost:5173).

Test: `npm test` (25 test del backend su Postgres in memoria, senza Docker né Stripe).

## Passare ai pagamenti veri con Stripe Connect

1. Nella dashboard Stripe attiva **Connect** (modello *piattaforma o marketplace*).
2. In `apps/api/.env` imposta `PAYMENTS_MODE=stripe` e le chiavi `STRIPE_SECRET_KEY` (`sk_test_…`) e `STRIPE_PUBLISHABLE_KEY` (`pk_test_…`). Con le chiavi di test non si muovono soldi veri.
3. Inoltra i webhook con la [Stripe CLI](https://docs.stripe.com/stripe-cli):
   ```bash
   stripe listen --forward-to localhost:3000/api/webhooks/stripe \
     --events payment_intent.succeeded,payment_intent.canceled,charge.refunded
   stripe listen --forward-connect-to localhost:3000/api/webhooks/stripe-connect \
     --events account.updated
   ```
   I due `whsec_…` stampati vanno in `STRIPE_WEBHOOK_SECRET` e `STRIPE_CONNECT_WEBHOOK_SECRET`.
4. Ricrea i dati demo **senza** `PAYMENTS_MODE=demo`: i locali partono "da attivare". Ogni ristoratore entra in `/partner` → Pagamenti → **Attiva i pagamenti** e compila il modulo Stripe.
5. Paga con la carta di test `4242 4242 4242 4242`, una data futura e un CVC qualsiasi.

In produzione registra i due endpoint nella dashboard Stripe (`https://<tuo-dominio>/api/webhooks/stripe` per gli eventi del tuo account, `…/api/webhooks/stripe-connect` per gli account connessi).

## Metterla online

Serve un servizio Node e un database Postgres gestito, per esempio Render, Railway, Fly.io o AWS.

- Build: `npm install && npm run build`
- Avvio: `npm run db:migrate -w @eatsy/api && npm start`
- Variabili: quelle di `apps/api/.env.example`, con `NODE_ENV=production`, un `JWT_SECRET` lungo e casuale e `PUBLIC_URL` uguale al tuo dominio.

L'app deve stare su HTTPS, altrimenti non si installa sul telefono e Apple Pay non funziona. In produzione l'accesso con la sola email è spento: per una demo pubblica imposta `DEMO_LOGIN=true`, sapendo che chiunque conosca un'email può entrare con quell'account.

## API

Tutte sotto `/api`.

| Metodo | Percorso | Chi | Cosa fa |
|---|---|---|---|
| GET | `/config` | tutti | modalità pagamenti, chiave pubblica Stripe |
| GET | `/apps` | tutti | elenco delle app attive |
| GET | `/restaurants/:slug`, `/restaurants/:slug/menu` | tutti | profilo, marchio, regole punti e menu di un locale |
| GET | `/restaurants/:slug/manifest.webmanifest`, `/icon.svg` | tutti | installazione dell'app del locale |
| POST | `/auth/dev-login` | tutti (solo se `DEMO_LOGIN`) | accesso o registrazione con l'email |
| GET | `/auth/me` | utente | chi è collegato |
| POST | `/orders/quote` | cliente | conto calcolato dal server |
| POST | `/orders` | cliente | crea ordine e pagamento (`clientSecret`) |
| POST | `/me/orders/:id/demo-pay` | cliente (solo demo) | pagamento simulato |
| GET | `/me/orders`, `/me/orders/:id` | cliente | ordini e stato |
| GET | `/me/points/:slug` | cliente | saldo, livello e movimenti nel programma di quel locale |
| GET/PATCH | `/partner/restaurant` | ristoratore | marchio, indirizzo dell'app, modalità d'ordine, regole punti, pausa |
| POST | `/partner/stripe/onboarding`, `/partner/stripe/dashboard` | ristoratore | attivazione pagamenti e dashboard Stripe |
| GET | `/partner/orders/live`, `/partner/orders/history` | ristoratore | ordini in corso e conclusi |
| POST | `/partner/orders/:id/advance`, `/reject` | ristoratore | Accetta → Pronto → Consegnato, oppure rifiuta e rimborsa |
| GET/POST/PATCH | `/partner/menu[/:id]` | ristoratore | menu, prezzi, esaurito |
| GET | `/partner/loyalty/members`, `/partner/stats/today` | ristoratore | clienti fedeli, numeri di oggi |
| GET | `/admin/overview` | admin | transato e ricavi mensili |
| GET/PATCH | `/admin/restaurants[/:id]`, `/admin/plans[/:id]`, `/admin/settings` | admin | locali, piani, funzioni della piattaforma |
| GET/POST | `/admin/orders`, `/admin/orders/:id/refund` | admin | ordini e rimborsi |
| POST | `/admin/jobs/cancel-stale-orders` | admin o cron | chiude gli ordini non pagati |
| POST | `/webhooks/stripe`, `/webhooks/stripe-connect` | Stripe | eventi firmati |
