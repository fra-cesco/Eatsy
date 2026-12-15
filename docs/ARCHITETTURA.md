# Eatsy — architettura tecnica

Eatsy è una piattaforma "white label": **ogni ristorante ha la sua app e il suo programma fedeltà**, e tutto gira sulla stessa infrastruttura. Questo documento descrive come.

## 1. Visione d'insieme

```
 App "Da Nino"  App "Kumo Sushi"  …       Pannello ristoratore      Console admin
  /r/da-nino/    /r/kumo-sushi/            /partner                  /admin
        └──────────┴──────────┬──────────────────┴──────────────────────┘
                              ▼
            Server Eatsy (Node + Fastify): /api + pagine web  ◄── webhook ──  Stripe
                              │                                                ▲
                              ▼                                                │
                         PostgreSQL                        account Connect di ogni ristorante
```

| Livello | Scelta | Perché |
|---|---|---|
| API | Node 22 + TypeScript + Fastify | Veloce, tipizzata, stesso linguaggio dei frontend |
| Database | PostgreSQL + Drizzle ORM | Transazioni vere (soldi e punti), migrazioni SQL versionate |
| Pagamenti | Stripe Connect | Incassa per conto dei ristoranti, trattiene la commissione, gestisce KYC e bonifici |
| Test | Vitest + PGlite | Postgres reale in memoria: i test girano senza installare nulla |
| Web app | React 19 + Vite, React Query | Una sola app per clienti, ristoratori e admin, servita dallo stesso server |
| App del locale | PWA (web app installabile) | Si installa dal link o dal QR senza passare dagli store, con nome, colore e icona del locale |

### Un'app per ogni ristorante

- Ogni locale ha un **indirizzo** (`slug`), un **nome**, uno **slogan** e un **colore**, modificabili dal ristoratore in "La tua app".
- `/r/<slug>/` restituisce la pagina con titolo, colore e manifest del locale (`/api/restaurants/<slug>/manifest.webmanifest`) e un'icona generata con le iniziali (`icon.svg`). Su iPhone e Android "Aggiungi a schermata Home" installa quindi l'app *del ristorante*, non "Eatsy".
- Il cliente dentro l'app di un locale vede solo quel locale: menu, carrello, ordini e punti.
- Il ristoratore stampa il QR dell'app e i QR per tavolo (`?tavolo=12`), che aprono il menu con l'ordine al tavolo già impostato.
- Un locale sospeso dall'admin sparisce: la sua app risponde 404.

**App negli store.** La PWA copre l'uso quotidiano. Per un'app vera su App Store per ogni ristorante, le regole Apple (linea guida 4.2.6 sulle app generate da modello) chiedono che ogni app sia pubblicata dall'account sviluppatore del ristorante stesso. È fattibile con un'unica base Expo e build per locale, ma è un servizio a parte, da offrire nei piani più alti.

## 2. Come girano i soldi (Stripe Connect)

**Modello: "destination charge" con `on_behalf_of`.**

1. Ogni ristorante ha un **account Stripe connesso** creato dalla piattaforma (`POST /api/partner/stripe/onboarding`).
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
- Gli ordini non pagati entro 30 minuti vengono chiusi dal job `POST /api/admin/jobs/cancel-stale-orders`, che restituisce anche i punti. Va chiamato con un cron.

## 4. Programma punti

**Ogni ristorante ha il suo programma.** I punti guadagnati da Da Nino si spendono solo da Da Nino, e il saldo da Kumo Sushi è un altro. Così ogni locale paga solo gli sconti dei punti che ha emesso, e non serve nessuna compensazione tra locali.

Regole che il ristoratore imposta in "Fedeltà":

| Regola | Esempio (default) |
|---|---|
| Programma attivo sì/no | sì |
| Punti per ogni € di cibo | 1 |
| Moltiplicatore promo | ×1 (×2 per una settimana doppi punti) |
| Valore di un blocco di punti | 100 pt = €5 |
| Soglie dei livelli Silver e Gold | 200 e 500 punti guadagnati |

- **Registro a sola aggiunta** (`points_ledger`, con `restaurant_id`): il saldo è la somma dei movimenti per (cliente, ristorante). Niente saldo modificabile a mano e storico completo.
- **Guadagno:** `floor(€ di cibo pagati) × punti per € × moltiplicatore`. Si registra alla consegna (`completed`).
- **Riscatto:** a blocchi. I punti si scalano quando l'ordine viene creato e tornano indietro se il pagamento fallisce o l'ordine è rifiutato.
- **Livello** (Bronze/Silver/Gold): si calcola sui punti guadagnati in totale *in quel locale*, quindi spendere punti non fa scendere di livello.
- L'admin può spegnere i punti su tutta la piattaforma (interruttore in Impostazioni).
- **Sicurezza:** un indice unico per (ordine, tipo movimento) impedisce doppi accrediti se un webhook o una richiesta viene ripetuta. La riga del cliente viene bloccata durante l'ordine, così due ordini simultanei non possono spendere gli stessi punti.
- Lo sconto è a carico del ristorante (riduce il suo incasso). La commissione si calcola sul cibo già scontato.

## 5. Sicurezza e affidabilità

- **Importi solo lato server:** il client manda solo piatti e quantità; prezzi, sconti e commissioni si ricalcolano dal database.
- **Webhook firmati:** la firma Stripe si verifica sul corpo originale. Ogni evento viene registrato in `stripe_events` nella stessa transazione in cui viene elaborato, quindi gli eventi duplicati vengono ignorati.
- **Idempotenza verso Stripe:** chiavi `order-<id>`, `refund-<id>`, `account-<id>`, così un retry non crea doppi addebiti né doppi rimborsi.
- **Ruoli:** `customer`, `partner`, `admin`. La console admin è accessibile solo con il ruolo admin (tu). Un cliente ha un solo account e lo usa in tutte le app dei locali.
- **Modalità demo** (`PAYMENTS_MODE=demo`): nessuna chiamata a Stripe, locali attivati subito, pagamento confermato con un pulsante. Serve per le dimostrazioni ai ristoratori. In produzione si usa `stripe`.
- **Soldi in centesimi interi:** niente numeri decimali.

## 6. Cosa manca per andare in produzione

1. **Login vero:** codice via email/SMS e Accedi con Apple/Google. Oggi c'è solo l'accesso con l'email (`/api/auth/dev-login`), spento in produzione.
2. **Tempo reale:** oggi pannello e stato dell'ordine si aggiornano ogni 4 secondi. Meglio Server-Sent Events, più notifiche push (Web Push per la PWA) al cliente e un suono sul tablet del locale.
3. **Icone PNG** per l'app installata (oggi SVG: Android la usa, iPhone mostra uno screenshot) e caricamento del logo e delle foto dei piatti.
4. **Abbonamenti dei piani** (€49 o €149 al mese): Stripe Billing sul ristorante.
5. **Mance, orari di apertura, zone di consegna, rider esterni.**
6. **Fiscalità:** scontrino o fattura per le vendite online, IVA sulla commissione della piattaforma, contratto con i ristoranti, privacy (GDPR). Da verificare con un commercialista e un legale prima del lancio.
7. **Hosting:** API su un servizio gestito (Render, Railway, Fly.io o AWS), Postgres gestito, backup automatici, monitoraggio errori.
