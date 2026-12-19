// NFC data layer: Supabase when configured, otherwise localStorage (same-device play).
// All money here is pretend money (NFC Wallet) – nothing real is charged.

export const SEED_PRODUCTS = [
  { name: 'ไก่ทอด',       price: 35,  category: 'ไก่',       emoji: '🍗' },
  { name: 'ไก่ป๊อป',       price: 45,  category: 'ไก่',       emoji: '🧆' },
  { name: 'เบอร์เกอร์ไก่',  price: 59,  category: 'เบอร์เกอร์', emoji: '🍔' },
  { name: 'ข้าวไก่ทอด',    price: 49,  category: 'ข้าว',      emoji: '🍚' },
  { name: 'เฟรนช์ฟรายส์',  price: 29,  category: 'ของทานเล่น', emoji: '🍟' },
  { name: 'โคล่า',         price: 20,  category: 'เครื่องดื่ม', emoji: '🥤' },
  { name: 'ไอศกรีม',       price: 25,  category: 'ของหวาน',   emoji: '🍦' },
  { name: 'บักเก็ตครอบครัว', price: 199, category: 'ชุดสุดคุ้ม', emoji: '🪣' },
];

const shopWalletId = shop => `${shop}:shop`;
const nowIso = () => new Date().toISOString();

/* ====================== LOCAL STORE ====================== */
class LocalStore {
  constructor(shop) {
    this.mode = 'local';
    this.shop = shop;
    this.key = 'nfc_db_v1';
    this.bc = 'BroadcastChannel' in window ? new BroadcastChannel('nfc_db') : null;
  }
  db() {
    return JSON.parse(localStorage.getItem(this.key) || 'null') ||
      { shops: {}, products: [], wallets: [], orders: [], txns: [], seq: 1 };
  }
  write(db) {
    localStorage.setItem(this.key, JSON.stringify(db));
    this.bc?.postMessage('changed');
    this._cb?.();
  }
  id(db) { return db.seq++; }

  async getShop() {
    const db = this.db();
    if (!db.shops[this.shop]) {
      db.shops[this.shop] = { code: this.shop, name: `ร้าน NFC (${this.shop})`, allow_self_topup: true, start_balance: 500 };
      SEED_PRODUCTS.forEach((p, i) => db.products.push({ id: this.id(db), shop: this.shop, available: true, image: null, sort: i, ...p }));
      db.wallets.push({ id: shopWalletId(this.shop), shop: this.shop, name: 'ลิ้นชักร้าน', role: 'shop', balance: 0 });
      this.write(db);
    }
    return db.shops[this.shop];
  }
  async updateShop(patch) { const db = this.db(); Object.assign(db.shops[this.shop], patch); this.write(db); }
  async listProducts() { return this.db().products.filter(p => p.shop === this.shop).sort((a, b) => a.sort - b.sort || a.id - b.id); }
  async upsertProduct(p) {
    const db = this.db();
    if (p.id) Object.assign(db.products.find(x => x.id === p.id), p);
    else db.products.push({ ...p, id: this.id(db), shop: this.shop, sort: db.products.length });
    this.write(db);
  }
  async deleteProduct(id) { const db = this.db(); db.products = db.products.filter(p => p.id !== id); this.write(db); }
  async ensureWallet({ id, name, role }) {
    const db = this.db();
    let w = db.wallets.find(x => x.id === id);
    if (!w) {
      const start = role === 'buyer' ? (db.shops[this.shop]?.start_balance ?? 500) : 0;
      w = { id, shop: this.shop, name, role, balance: start };
      db.wallets.push(w);
      if (start) db.txns.push({ id: this.id(db), shop: this.shop, wallet_id: id, amount: start, kind: 'topup', note: 'เงินตั้งต้น', created_at: nowIso() });
      this.write(db);
    } else if (w.name !== name) { w.name = name; this.write(db); }
    return w;
  }
  async listWallets() { return this.db().wallets.filter(w => w.shop === this.shop); }
  async topup(walletId, amount, note = 'เติมเงิน') {
    const db = this.db();
    const w = db.wallets.find(x => x.id === walletId);
    if (!w) throw new Error('NO_WALLET');
    if (w.balance + amount < 0) throw new Error('NOT_ENOUGH');
    w.balance += amount;
    db.txns.push({ id: this.id(db), shop: this.shop, wallet_id: walletId, amount, kind: amount >= 0 ? 'topup' : 'adjust', note, created_at: nowIso() });
    this.write(db);
  }
  async placeOrder({ buyerId, buyerName, items, total, status = 'paid' }) {
    const db = this.db();
    const till = db.wallets.find(x => x.id === shopWalletId(this.shop));
    const oid = this.id(db);
    if (buyerId) {
      const w = db.wallets.find(x => x.id === buyerId);
      if (!w) throw new Error('NO_WALLET');
      if (w.balance < total) throw new Error('NOT_ENOUGH');
      w.balance -= total;
      db.txns.push({ id: this.id(db), shop: this.shop, wallet_id: buyerId, amount: -total, kind: 'pay', note: `ออเดอร์ #${oid}`, order_id: oid, created_at: nowIso() });
    }
    till.balance += total;
    db.txns.push({ id: this.id(db), shop: this.shop, wallet_id: till.id, amount: total, kind: 'sale', note: `ขาย #${oid} · ${buyerName}`, order_id: oid, created_at: nowIso() });
    db.orders.push({ id: oid, shop: this.shop, buyer_id: buyerId, buyer_name: buyerName, items, total, status, created_at: nowIso() });
    this.write(db);
    return oid;
  }
  async listOrders() { return this.db().orders.filter(o => o.shop === this.shop).sort((a, b) => b.id - a.id).slice(0, 200); }
  async setOrderStatus(id, status) { const db = this.db(); db.orders.find(o => o.id === id).status = status; this.write(db); }
  async cancelOrder(id) {
    const db = this.db();
    const o = db.orders.find(x => x.id === id);
    if (!o || o.status === 'cancelled' || o.status === 'done') return;
    o.status = 'cancelled';
    const till = db.wallets.find(x => x.id === shopWalletId(this.shop));
    till.balance -= o.total;
    db.txns.push({ id: this.id(db), shop: this.shop, wallet_id: till.id, amount: -o.total, kind: 'refund', note: `ยกเลิก #${id}`, order_id: id, created_at: nowIso() });
    if (o.buyer_id) {
      const w = db.wallets.find(x => x.id === o.buyer_id);
      if (w) { w.balance += o.total; db.txns.push({ id: this.id(db), shop: this.shop, wallet_id: w.id, amount: o.total, kind: 'refund', note: `คืนเงิน #${id}`, order_id: id, created_at: nowIso() }); }
    }
    this.write(db);
  }
  async listTxns(walletId) { return this.db().txns.filter(t => t.wallet_id === walletId).sort((a, b) => b.id - a.id).slice(0, 100); }
  subscribe(cb) {
    this._cb = cb;
    window.addEventListener('storage', e => e.key === this.key && cb());
    if (this.bc) this.bc.onmessage = () => cb();
  }
}

/* ====================== SUPABASE STORE ====================== */
class SupaStore {
  constructor(sb, shop) { this.mode = 'cloud'; this.sb = sb; this.shop = shop; }
  ok({ data, error }) { if (error) throw new Error(error.message); return data; }

  async getShop() {
    const sb = this.sb;
    let shop = this.ok(await sb.from('nfc_shops').select('*').eq('code', this.shop).maybeSingle());
    if (!shop) {
      this.ok(await sb.from('nfc_shops').upsert({ code: this.shop, name: `ร้าน NFC (${this.shop})` }, { onConflict: 'code', ignoreDuplicates: true }));
      shop = this.ok(await sb.from('nfc_shops').select('*').eq('code', this.shop).single());
      const count = this.ok(await sb.from('nfc_products').select('id').eq('shop', this.shop));
      if (!count.length) this.ok(await sb.from('nfc_products').insert(SEED_PRODUCTS.map((p, i) => ({ ...p, shop: this.shop, sort: i }))));
    }
    await sb.from('nfc_wallets').upsert({ id: shopWalletId(this.shop), shop: this.shop, name: 'ลิ้นชักร้าน', role: 'shop', balance: 0 }, { onConflict: 'id', ignoreDuplicates: true });
    return shop;
  }
  async updateShop(patch) { this.ok(await this.sb.from('nfc_shops').update(patch).eq('code', this.shop)); }
  async listProducts() { return this.ok(await this.sb.from('nfc_products').select('*').eq('shop', this.shop).order('sort').order('id')); }
  async upsertProduct(p) {
    const row = { ...p, shop: this.shop };
    if (p.id) this.ok(await this.sb.from('nfc_products').update(row).eq('id', p.id));
    else { delete row.id; row.sort = 999; this.ok(await this.sb.from('nfc_products').insert(row)); }
  }
  async deleteProduct(id) { this.ok(await this.sb.from('nfc_products').delete().eq('id', id)); }
  async ensureWallet({ id, name, role }) {
    return this.ok(await this.sb.rpc('nfc_ensure_wallet', { p_id: id, p_shop: this.shop, p_name: name, p_role: role }));
  }
  async listWallets() { return this.ok(await this.sb.from('nfc_wallets').select('*').eq('shop', this.shop).order('name')); }
  async topup(walletId, amount, note = 'เติมเงิน') {
    this.ok(await this.sb.rpc('nfc_topup', { p_wallet: walletId, p_amount: amount, p_note: note }));
  }
  async placeOrder({ buyerId, buyerName, items, total, status = 'paid' }) {
    return this.ok(await this.sb.rpc('nfc_place_order', {
      p_shop: this.shop, p_buyer: buyerId || null, p_buyer_name: buyerName, p_items: items, p_total: total, p_status: status,
    }));
  }
  async listOrders() { return this.ok(await this.sb.from('nfc_orders').select('*').eq('shop', this.shop).order('id', { ascending: false }).limit(200)); }
  async setOrderStatus(id, status) { this.ok(await this.sb.from('nfc_orders').update({ status }).eq('id', id)); }
  async cancelOrder(id) { this.ok(await this.sb.rpc('nfc_cancel_order', { p_id: id })); }
  async listTxns(walletId) { return this.ok(await this.sb.from('nfc_txns').select('*').eq('wallet_id', walletId).order('id', { ascending: false }).limit(100)); }
  subscribe(cb) {
    let t;
    const fire = () => { clearTimeout(t); t = setTimeout(cb, 150); };
    const ch = this.sb.channel(`nfc-${this.shop}`);
    ['nfc_orders', 'nfc_wallets', 'nfc_products', 'nfc_shops'].forEach(table =>
      ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: table === 'nfc_shops' ? `code=eq.${this.shop}` : `shop=eq.${this.shop}` }, fire));
    ch.subscribe();
    setInterval(() => !document.hidden && cb(), 8000); // safety net if realtime is off
    window.addEventListener('focus', cb);
  }
}

export async function createStore(shop) {
  const cfg = window.NFC_CONFIG || {};
  if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_URL.includes('YOUR_')) {
    try {
      const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
      const store = new SupaStore(createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY), shop);
      await store.getShop();
      return store;
    } catch (e) {
      console.warn('Supabase unavailable, using local mode', e);
    }
  }
  const store = new LocalStore(shop);
  await store.getShop();
  return store;
}
export { shopWalletId };
