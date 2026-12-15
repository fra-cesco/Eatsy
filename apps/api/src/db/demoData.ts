import type { Db } from './client.js';
import { menuItems, plans, pointsLedger, restaurants, users } from './schema.js';

type Item = [name: string, description: string, category: string, priceCents: number];

// Quattro locali come nel prototipo: ognuno con la sua app (/r/<slug>), il suo marchio e il suo programma punti.
const RESTAURANTS: {
  slug: string;
  name: string;
  owner: [email: string, name: string];
  city: string;
  cuisine: string;
  tagline: string;
  brandColor: string;
  planId: string;
  deliveryFeeCents: number;
  pointsMultiplier: number;
  pointValueCents: number;
  items: Item[];
}[] = [
  {
    slug: 'da-nino',
    name: 'Trattoria Da Nino',
    owner: ['nino@eatsy.test', 'Nino'],
    city: 'Milano',
    cuisine: 'Pizzeria · Cucina romana',
    tagline: 'Pizza e cucina romana dal 1987',
    brandColor: '#C2361C',
    planId: 'pro',
    deliveryFeeCents: 190,
    pointsMultiplier: 2,
    pointValueCents: 5,
    items: [
      ['Margherita', 'Pomodoro San Marzano, fiordilatte, basilico', 'Pizze', 750],
      ['Diavola', 'Salame piccante, fiordilatte, origano', 'Pizze', 900],
      ['Carbonara', 'Guanciale croccante, pecorino, tuorlo', 'Primi', 1200],
      ['Cacio e pepe', 'Tonnarelli, pecorino romano, pepe nero', 'Primi', 1100],
      ['Tiramisù della casa', 'Mascarpone, savoiardi, caffè', 'Dolci', 600],
      ['Acqua naturale 0,75 l', '', 'Bevande', 200],
    ],
  },
  {
    slug: 'kumo-sushi',
    name: 'Kumo Sushi',
    owner: ['kumo@eatsy.test', 'Kenji'],
    city: 'Milano',
    cuisine: 'Giapponese',
    tagline: 'Sushi fatto al momento',
    brandColor: '#1F5F8B',
    planId: 'business',
    deliveryFeeCents: 0,
    pointsMultiplier: 1,
    pointValueCents: 5,
    items: [
      ['Uramaki salmone (8 pz)', 'Salmone, avocado, sesamo', 'Sushi', 1100],
      ['Nigiri misto (6 pz)', 'Salmone, tonno, branzino', 'Sushi', 1300],
      ['Edamame', 'Sale di Maldon', 'Antipasti', 500],
      ['Mochi (2 pz)', 'Matcha e cocco', 'Dolci', 550],
    ],
  },
  {
    slug: 'brace-burger',
    name: 'Brace Burger Lab',
    owner: ['brace@eatsy.test', 'Luca'],
    city: 'Torino',
    cuisine: 'Burger · Street food',
    tagline: 'Smash burger alla brace',
    brandColor: '#6B3FA0',
    planId: 'pro',
    deliveryFeeCents: 250,
    pointsMultiplier: 1,
    pointValueCents: 4,
    items: [
      ['Classic burger', 'Manzo 180 g, cheddar, salsa della casa', 'Burger', 1100],
      ['Smash doppio', 'Due smash patty, cipolla caramellata', 'Burger', 1350],
      ['Patatine rustiche', 'Con buccia, rosmarino', 'Contorni', 400],
      ['Milkshake vaniglia', '', 'Bevande', 500],
    ],
  },
  {
    slug: 'poke-isola',
    name: 'Poké Isola',
    owner: ['isola@eatsy.test', 'Marta'],
    city: 'Bologna',
    cuisine: 'Poke · Healthy',
    tagline: 'Bowl fresche, ingredienti scelti',
    brandColor: '#1E6B45',
    planId: 'starter',
    deliveryFeeCents: 150,
    pointsMultiplier: 1,
    pointValueCents: 5,
    items: [
      ['Poke salmone', 'Riso, salmone, edamame, mango', 'Bowl', 1250],
      ['Poke tofu', 'Riso venere, tofu, avocado', 'Bowl', 1100],
      ['Bubble tea', 'Tè nero, latte, perle di tapioca', 'Bevande', 450],
    ],
  },
];

/**
 * Inserisce piani, utenti, locali e menu demo. Non fa nulla se sono già presenti.
 * Con `ready: true` i locali risultano già collegati a Stripe e attivi (per la modalità demo).
 */
export async function seedDemo(db: Db, opts: { ready?: boolean } = {}) {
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
    .values({ email: 'admin@eatsy.test', name: 'Proprietario', role: 'admin' })
    .onConflictDoNothing()
    .returning();
  if (!admin) return null; // già popolato
  const [customer] = await db
    .insert(users)
    .values({ email: 'sara@eatsy.test', name: 'Sara L.', role: 'customer' })
    .returning();

  const created = [];
  for (const r of RESTAURANTS) {
    const [owner] = await db.insert(users).values({ email: r.owner[0], name: r.owner[1], role: 'partner' }).returning();
    const { owner: _o, items, ...fields } = r;
    const [restaurant] = await db
      .insert(restaurants)
      .values({
        ...fields,
        ownerId: owner!.id,
        offersTable: true,
        ...(opts.ready
          ? { status: 'active' as const, stripeAccountId: `acct_demo_${r.slug}`, chargesEnabled: true, payoutsEnabled: true }
          : {}),
      })
      .returning();
    const menu = await db
      .insert(menuItems)
      .values(items.map(([name, description, category, priceCents], i) => ({ restaurantId: restaurant!.id, name, description, category, priceCents, sortOrder: i })))
      .returning();
    created.push({ owner: owner!, restaurant: restaurant!, items: menu });
  }

  // Sara è cliente abituale di Da Nino: 340 punti validi solo lì
  const nino = created[0]!;
  await db.insert(pointsLedger).values({
    customerId: customer!.id,
    restaurantId: nino.restaurant.id,
    kind: 'adjust',
    delta: 340,
    note: 'Saldo di benvenuto (demo)',
  });

  return {
    admin,
    customer: customer!,
    partner: nino.owner,
    restaurant: nino.restaurant,
    items: nino.items,
    restaurants: created,
  };
}
