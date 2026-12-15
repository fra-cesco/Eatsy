import { createDb } from './client.js';
import { seedDemo } from './demoData.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL mancante');
// In modalità demo i locali partono già attivi, senza onboarding Stripe
const ready = process.env.PAYMENTS_MODE === 'demo';
const { db, close } = createDb(url);
const result = await seedDemo(db, { ready });
console.log(result ? `Dati demo inseriti${ready ? ' (locali già attivi)' : ''}` : 'Dati demo già presenti');
await close();
