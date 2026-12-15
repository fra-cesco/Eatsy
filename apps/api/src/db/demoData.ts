import type { Db } from './client.js';
import { menuItems, plans, pointsLedger, restaurants, users } from './schema.js';

// Dati di prova coerenti con il prototipo: tre piani, un admin, un ristoratore, una cliente.
export async function seedDemo(db: Db) {
  await db
    .insert(plans)
    .values([
      { id: 'starter', name: 'Starter', monthlyFeeCents: 0, commissionBps: 800 },
      { id: 'pro', name: 'Pro', monthlyFeeCents: 4900, commissionBps: 500 },
      { id: 'business', name: 'Business', monthlyFeeCents: 14900, commissionBps: 200 },
    ])
    .onConflictDoNothing();

  const [admin] = await db
    .insert(users)
    .values({ email: 'admin@piatto.test', name: 'Proprietario', role: 'admin' })
    .onConflictDoNothing()
    .returning();
  const [partner] = await db
    .insert(users)
    .values({ email: 'nino@piatto.test', name: 'Nino', role: 'partner' })
    .onConflictDoNothing()
    .returning();
  const [customer] = await db
    .insert(users)
    .values({ email: 'sara@piatto.test', name: 'Sara L.', role: 'customer' })
    .onConflictDoNothing()
    .returning();
  if (!admin || !partner || !customer) return null; // già popolato

  const [restaurant] = await db
    .insert(restaurants)
    .values({
      ownerId: partner.id,
      name: 'Trattoria Da Nino',
      city: 'Milano',
      cuisine: 'Pizzeria · Cucina romana',
      planId: 'pro',
      deliveryFeeCents: 190,
      offersTable: true,
      pointsMultiplier: 2,
    })
    .returning();

  const items = await db
    .insert(menuItems)
    .values([
      { restaurantId: restaurant!.id, name: 'Margherita', description: 'Pomodoro San Marzano, fiordilatte, basilico', category: 'Pizze', priceCents: 750, sortOrder: 1 },
      { restaurantId: restaurant!.id, name: 'Diavola', description: 'Salame piccante, fiordilatte, origano', category: 'Pizze', priceCents: 900, sortOrder: 2 },
      { restaurantId: restaurant!.id, name: 'Carbonara', description: 'Guanciale croccante, pecorino, tuorlo', category: 'Primi', priceCents: 1200, sortOrder: 3 },
      { restaurantId: restaurant!.id, name: 'Tiramisù della casa', description: 'Mascarpone, savoiardi, caffè', category: 'Dolci', priceCents: 600, sortOrder: 4 },
      { restaurantId: restaurant!.id, name: 'Acqua naturale 0,75 l', category: 'Bevande', priceCents: 200, sortOrder: 5 },
    ])
    .returning();

  // Saldo iniziale come nel prototipo (340 pt)
  await db.insert(pointsLedger).values({ customerId: customer.id, kind: 'adjust', delta: 340, note: 'Saldo di benvenuto (demo)' });

  return { admin, partner, customer, restaurant: restaurant!, items };
}
