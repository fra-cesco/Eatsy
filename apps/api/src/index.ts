import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { DemoGateway } from './payments/demoGateway.js';
import { StripeGateway } from './payments/stripeGateway.js';

const config = loadConfig();
const { db, close } = createDb(config.DATABASE_URL);
const payments =
  config.PAYMENTS_MODE === 'demo' ? new DemoGateway(config.PUBLIC_URL) : new StripeGateway(config.STRIPE_SECRET_KEY!);
const app = await buildApp({ db, payments }, config);

const shutdown = async () => {
  await app.close();
  await close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });
app.log.info(`Eatsy pronto su ${config.PUBLIC_URL} (pagamenti: ${config.PAYMENTS_MODE})`);
