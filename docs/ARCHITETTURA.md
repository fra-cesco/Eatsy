# Piatto — architettura tecnica

Questo documento descrive la base tecnica dietro il prototipo (app cliente, pannello ristoratore, console admin).

## 1. Visione d'insieme

```
 App cliente (iOS/Android/web)   Pannello ristoratore (web/tablet)   Console admin (web)
              │                               │                              │
              └───────────────┬───────────────┴──────────────┬───────────────┘
                              ▼                              ▼
                     API Piatto (Node + Fastify)  ◄──── webhook ────  Stripe
                              │                                         ▲
                              ▼                                         │
                         PostgreSQL                 account Connect di ogni ristorante
```

| Livello | Scelta | Perché |
|---|---|---|
| API | Node 22 + TypeScript + Fastify | Veloce, tipizzata, stesso linguaggio dei frontend |
| Database | PostgreSQL + Drizzle ORM | Transazioni vere (soldi e punti), migrazioni SQL versionate |
| Pagamenti | Stripe Connect | Incassa per conto dei ristoranti, trattiene la commissione, gestisce KYC e bonifici |
| Test | Vitest + PGlite | Postgres reale in memoria: i test girano senza installare nulla |
| App cliente (prossimo passo) | Expo (React Native) + web dal QR | Una base di codice per iOS, Android e menu al tavolo |
| Pannello e console (prossimo passo) | React (Vite o Next.js) | Le schermate del prototipo diventano pagine |

## 2. Come girano i soldi (Stripe Connect)

**Modello: "destination charge" con `on_behalf_of`.**

1. Ogni ristorante ha un **account Stripe connesso** creato dalla piattaforma (`POST /partner/stripe/onboarding`).
   - Dashboard di tipo Express: il ristoratore vede bonifici e documenti, ma non gestisce la piattaforma.
   - Stripe raccoglie i documenti (KYC/antiriciclaggio). Noi non tocchiamo carte d'identità né IBAN.
   - La piattaforma paga le fee Stripe e risponde di contestazioni e perdite (`controller.fees.payer = application`, `controller.losses.payments = application`).
2. Il cliente paga **un solo PaymentIntent** sull'account piattaforma:
   - `transfer_data.destination`: l'account del ristorante, che riceve l'importo;
   - `application_fee_amount`: la quota che resta alla piattaforma (commissione + costi di servizio);
   - `on_behalf_of`: il ristorante risulta il venditore.
3. Stripe versa al ristorante con bonifici automatici. Noi non teniamo mai in mano i soldi dei ristoranti.
4. **Rimborsi:** `reverse_transfer` riprende i soldi dal ristorante e `refund_application_fee` restituisce la nostra quota. Il cliente torna a zero.

### Esempio con i numeri del prototipo

Ordine in consegna: 2 Margherita + 1 Carbonara, piano Pro (5%), 100 punti usati.

| Voce | Importo |
|---|---|
| Piatti | €27,00 |
| Consegna (va al ristorante) | €1,90 |
| Costi di servizio (vanno alla piattaforma) | €0,50 |
| Sconto punti (a carico del ristorante) | −€5,00 |
| **Pagato dal cliente** | **€24,40** |
| Commissione 5% su €22,00 di cibo | €1,10 |
| **Quota piattaforma** (`application_fee_amount`) | **€1,60** |
| **Al ristorante** | **€22,80** |

Le fee Stripe sulla transazione le paga la piattaforma, che le copre con la propria quota.
**Da decidere:** su ordini piccoli con commissione al 2% (piano Business) la quota può non bastare a coprire le fee Stripe. Due soluzioni: una quota minima per ordine, oppure le fee girate al ristorante. Prima di fissare il listino, verifica la tua tariffa Stripe.

## 3. Ciclo di vita dell'ordine

```
awaiting_payment ──pagato (webhook)──► placed ──Accetta──► preparing ──Pronto──► ready ──Consegnato──► completed
       │                                 │                    │                    │                       │
       └──annullato / scaduto──► canceled └─Rifiuta─► rejected └────────── rimborso admin ──► refunded ◄──────┘
```

- L'ordine passa a `placed` **solo** quando arriva il webhook `payment_intent.succeeded`. Mai sulla parola dell'app.
- Ogni cambio di stato è un `UPDATE … WHERE status IN (…)`: se due persone cliccano insieme, vince la prima e l'altra riceve 409.
- Gli ordini non pagati entro 30 minuti vengono chiusi dal job `POST /admin/jobs/cancel-stale-orders`, che restituisce anche i punti. Va chiamato con un cron.

## 4. Programma punti

- **Registro a sola aggiunta** (`points_ledger`): il saldo è la somma dei movimenti. Niente saldo modificabile a mano e storico completo per ogni cliente.
- **Guadagno:** `floor(€ di cibo pagati) × punti per € × moltiplicatore promo`. Le regole le decide il ristoratore. Il guadagno si registra alla consegna (`completed`).
- **Riscatto:** a blocchi (100 pt = €5, valori nella console admin). I punti si scalano quando l'ordine viene creato e tornano indietro se il pagamento fallisce o l'ordine è rifiutato.
- **Livello** (Bronze/Silver/Gold): si calcola sui punti guadagnati in totale, quindi spendere punti non fa scendere di livello.
- **Sicurezza:** un indice unico per (ordine, tipo movimento) impedisce doppi accrediti se un webhook o una richiesta viene ripetuta. La riga del cliente viene bloccata durante l'ordine, così due ordini simultanei non possono spendere gli stessi punti.
- Lo sconto è a carico del ristorante in cui si riscatta (riduce il suo incasso).
- **Da decidere:** se i punti valgono in tutta l'app o solo nel locale che li ha emessi. Oggi valgono ovunque. Se ogni ristorante deve "pagare" i punti che emette, serve una compensazione tra locali.

## 5. Sicurezza e affidabilità

- **Importi solo lato server:** il client manda solo piatti e quantità; prezzi, sconti e commissioni si ricalcolano dal database.
- **Webhook firmati:** la firma Stripe si verifica sul corpo originale. Ogni evento viene registrato in `stripe_events` nella stessa transazione in cui viene elaborato, quindi gli eventi duplicati vengono ignorati.
- **Idempotenza verso Stripe:** chiavi `order-<id>`, `refund-<id>`, `account-<id>`, così un retry non crea doppi addebiti né doppi rimborsi.
- **Ruoli:** `customer`, `partner`, `admin`. La console admin è accessibile solo con il ruolo admin (tu).
- **Soldi in centesimi interi:** niente numeri decimali.

## 6. Cosa manca per andare in produzione

1. **Login vero:** codice via email/SMS e Accedi con Apple/Google (oggi c'è solo `/auth/dev-login`, attivo solo fuori produzione).
2. **Frontend:**
   - app Expo per il cliente, con il Payment Element o PaymentSheet di Stripe;
   - pannello ristoratore e console admin in React, partendo dal prototipo.
3. **Tempo reale:** WebSocket o Server-Sent Events per far comparire i nuovi ordini nel pannello, più le notifiche push al cliente.
4. **Abbonamenti dei piani** (€49 o €149 al mese): Stripe Billing sul ristorante.
5. **Mance, orari di apertura, zone di consegna, rider esterni.**
6. **Fiscalità:** scontrino o fattura per le vendite online, IVA sulla commissione della piattaforma, contratto con i ristoranti, privacy (GDPR). Da verificare con un commercialista e un legale prima del lancio.
7. **Hosting:** API su un servizio gestito (Render, Railway, Fly.io o AWS), Postgres gestito, backup automatici, monitoraggio errori.
