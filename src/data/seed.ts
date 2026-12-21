import type { AdminMenuItem, Category, StaffProfile, Table } from './types'

// Fictional fixture data for Demo mode and local development only.
export const BRANCH_ID = 'b0000000-0000-4000-8000-000000000001'

export const SEED_CATEGORIES: Category[] = [
  { id: 'cat-biryani', name: 'Biryani', sort: 1 },
  { id: 'cat-starters', name: 'Starters', sort: 2 },
  { id: 'cat-sides', name: 'Breads & Sides', sort: 3 },
  { id: 'cat-bev', name: 'Beverages', sort: 4 },
  { id: 'cat-dessert', name: 'Desserts', sort: 5 },
]

type Seed = Omit<AdminMenuItem, 'id' | 'published' | 'available' | 'allergens' | 'spicy'> & { allergens?: string[]; spicy?: boolean }
const s = (id: string, x: Seed): AdminMenuItem => ({ id, published: true, available: true, allergens: [], spicy: false, ...x })

export const SEED_ITEMS: AdminMenuItem[] = [
  s('itm-cdb', { categoryId: 'cat-biryani', name: 'Chicken Dum Biryani', description: 'Slow-cooked basmati and marinated chicken, sealed and steamed in the pot.', pricePaise: 24900, costPaise: 11200, taxRateBp: 500, veg: false, spicy: true, station: 'biryani', emoji: '🍗', allergens: ['dairy'] }),
  s('itm-mdb', { categoryId: 'cat-biryani', name: 'Mutton Dum Biryani', description: 'Tender mutton layered with saffron rice and fried onions.', pricePaise: 34900, costPaise: 17500, taxRateBp: 500, veg: false, spicy: true, station: 'biryani', emoji: '🍖', allergens: ['dairy'] }),
  s('itm-vb', { categoryId: 'cat-biryani', name: 'Veg Dum Biryani', description: 'Seasonal vegetables, paneer and whole spices.', pricePaise: 22900, costPaise: 8200, taxRateBp: 500, veg: true, station: 'biryani', emoji: '🥕', allergens: ['dairy'] }),
  s('itm-egb', { categoryId: 'cat-biryani', name: 'Egg Biryani', description: 'Masala-roasted eggs over fragrant dum rice.', pricePaise: 19900, costPaise: 7400, taxRateBp: 500, veg: false, station: 'biryani', emoji: '🥚', allergens: ['egg'] }),
  s('itm-pfb', { categoryId: 'cat-biryani', name: 'Family Pack Chicken Biryani', description: 'Serves 3–4. Includes raita and salan.', pricePaise: 79900, costPaise: 36000, taxRateBp: 500, veg: false, spicy: true, station: 'biryani', emoji: '🍲', allergens: ['dairy'] }),
  s('itm-c65', { categoryId: 'cat-starters', name: 'Chicken 65', description: 'Crisp, curry-leaf tempered fried chicken.', pricePaise: 21900, costPaise: 8800, taxRateBp: 500, veg: false, spicy: true, station: 'grill', emoji: '🌶️' }),
  s('itm-tikka', { categoryId: 'cat-starters', name: 'Paneer Tikka', description: 'Char-grilled paneer with peppers.', pricePaise: 23900, costPaise: 9100, taxRateBp: 500, veg: true, station: 'grill', emoji: '🧀', allergens: ['dairy'] }),
  s('itm-kebab', { categoryId: 'cat-starters', name: 'Mutton Seekh Kebab', description: 'Minced mutton skewers off the coals.', pricePaise: 27900, costPaise: 12600, taxRateBp: 500, veg: false, station: 'grill', emoji: '🍢' }),
  s('itm-raita', { categoryId: 'cat-sides', name: 'Onion Raita', description: 'Cool yoghurt with onion and mint.', pricePaise: 4900, costPaise: 1200, taxRateBp: 500, veg: true, station: 'biryani', emoji: '🥣', allergens: ['dairy'] }),
  s('itm-salan', { categoryId: 'cat-sides', name: 'Mirchi ka Salan', description: 'Peanut-sesame chilli gravy.', pricePaise: 6900, costPaise: 1800, taxRateBp: 500, veg: true, spicy: true, station: 'biryani', emoji: '🫑', allergens: ['peanut', 'sesame'] }),
  s('itm-rumali', { categoryId: 'cat-sides', name: 'Rumali Roti', description: 'Paper-thin handkerchief bread.', pricePaise: 3900, costPaise: 800, taxRateBp: 500, veg: true, station: 'grill', emoji: '🫓', allergens: ['gluten'] }),
  s('itm-lime', { categoryId: 'cat-bev', name: 'Fresh Lime Soda', description: 'Sweet, salted or mixed.', pricePaise: 7900, costPaise: 1500, taxRateBp: 500, veg: true, station: 'beverages', emoji: '🍋' }),
  s('itm-lassi', { categoryId: 'cat-bev', name: 'Sweet Lassi', description: 'Thick churned yoghurt.', pricePaise: 8900, costPaise: 2400, taxRateBp: 500, veg: true, station: 'beverages', emoji: '🥛', allergens: ['dairy'] }),
  s('itm-chai', { categoryId: 'cat-bev', name: 'Irani Chai', description: 'Slow-brewed, milky and sweet.', pricePaise: 3900, costPaise: 900, taxRateBp: 500, veg: true, station: 'beverages', emoji: '☕', allergens: ['dairy'] }),
  s('itm-qubani', { categoryId: 'cat-dessert', name: 'Qubani ka Meetha', description: 'Stewed apricots with cream.', pricePaise: 12900, costPaise: 4200, taxRateBp: 500, veg: true, station: 'desserts', emoji: '🍑', allergens: ['dairy', 'nuts'] }),
  s('itm-dkt', { categoryId: 'cat-dessert', name: 'Double ka Meetha', description: 'Saffron bread pudding.', pricePaise: 10900, costPaise: 3300, taxRateBp: 500, veg: true, station: 'desserts', emoji: '🍮', allergens: ['dairy', 'gluten', 'nuts'] }),
]

const zones = ['Main Hall', 'Main Hall', 'Main Hall', 'Main Hall', 'Main Hall', 'Main Hall', 'Family', 'Family', 'Family', 'Family', 'Patio', 'Patio']
export const SEED_TABLES: Table[] = zones.map((zone, i) => ({
  id: `tbl-${String(i + 1).padStart(2, '0')}`,
  label: `T${i + 1}`,
  zone,
  capacity: zone === 'Family' ? 6 : 4,
  active: true,
  assignedWaiterId: i < 6 ? 'stf-waiter1' : 'stf-waiter2',
}))

export const SEED_STAFF: StaffProfile[] = [
  { id: 'stf-owner', name: 'Owner (demo)', role: 'owner', branchId: BRANCH_ID, active: true, email: 'owner@biryanishiz.demo' },
  { id: 'stf-manager', name: 'Ravi — Manager', role: 'manager', branchId: BRANCH_ID, active: true, email: 'manager@biryanishiz.demo' },
  { id: 'stf-waiter1', name: 'Imran — Waiter', role: 'waiter', branchId: BRANCH_ID, active: true, email: 'waiter1@biryanishiz.demo' },
  { id: 'stf-waiter2', name: 'Sana — Waiter', role: 'waiter', branchId: BRANCH_ID, active: true, email: 'waiter2@biryanishiz.demo' },
  { id: 'stf-orders', name: 'Kiran — Orders', role: 'order_exec', branchId: BRANCH_ID, active: true, email: 'orders@biryanishiz.demo' },
  { id: 'stf-cashier', name: 'Meena — Cashier', role: 'cashier', branchId: BRANCH_ID, active: true, email: 'cashier@biryanishiz.demo' },
  { id: 'stf-kitchen', name: 'Chef Yusuf — Kitchen', role: 'kitchen', branchId: BRANCH_ID, active: true, email: 'kitchen@biryanishiz.demo' },
]

/** Demo-mode sign-in PINs. Public on purpose: Demo mode holds fictional data in one browser and is not a security boundary. */
export const DEMO_PINS: Record<string, string> = {
  'stf-owner': '2580', 'stf-manager': '3690', 'stf-waiter1': '1470', 'stf-waiter2': '1471', 'stf-orders': '4826', 'stf-cashier': '7531', 'stf-kitchen': '8642',
}
