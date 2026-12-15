import { createDb } from './client.js';
import { seedDemo } from './demoData.js';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL mancante');
const { db, close } = createDb(url);
const result = await seedDemo(db);
console.log(result ? 'Dati demo inseriti' : 'Dati demo già presenti');
await close();
