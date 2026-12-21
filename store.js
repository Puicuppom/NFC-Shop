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
export const SHOP_STALE_MS = 3 * 60 * 1000;   // a shop without heartbeat for 3 min is hidden
export const shopWalletId = shop => `${shop}:shop`;
export const buyerWalletId = device => `buyer:${device}`;
const nowIso = () => new Date().toISOString();
export const DAILY_AMOUNT = 100;
// ค่าขนม: วันใหม่เริ่ม 08:00 น. เวลาไทย (UTC+7 แล้วถอย 8 ชม.)
export const bkkToday = () => new Date(Date.now() + (7 - 8) * 3600e3).toISOString().slice(0, 10);
export const UNPAID = ['ordered', 'served', 'billing'];
// เวลาไทยตอนนี้เป็น "HH:MM"
export const bkkHM = () => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).replace('24:', '00:');
const hm = t => String(t || '').slice(0, 5);
export const inSchedule = s => {
  const now = bkkHM(), o = hm(s.sched_open), c = hm(s.sched_close);
  return o <= c ? now >= o && now < c : now >= o || now < c;   // รองรับเปิดข้ามเที่ยงคืน
};
// ร้านเปิดอยู่ไหม: ตั้งเวลาไว้ → ตามเวลา, ไม่ได้ตั้ง → กดเปิดร้าน + เครื่องคนขายยังออนไลน์
export const isLive = s => !!s && (s.sched_on ? inSchedule(s)
  : !!(s.is_open && s.last_seen && Date.now() - new Date(s.last_seen).getTime() < SHOP_STALE_MS));

/* ====================== LOCAL STORE ====================== */
class LocalStore {
  constructor() {
    this.mode = 'local'; this.shop = null; this.key = 'nfc_db_v2';
    this.bc = 'BroadcastChannel' in window ? new BroadcastChannel('nfc_db') : null;
  }
  setShop(code) { this.shop = code; }
  db() { const d = JSON.parse(localStorage.getItem(this.key) || 'null') || { shops: {}, products: [], wallets: [], orders: [], txns: [], seq: 1 }; d.topups ||= []; d.jobs ||= []; return d; }
  write(db, quiet) { localStorage.setItem(this.key, JSON.stringify(db)); if (!quiet) { this.bc?.postMessage('changed'); this._cb?.(); } }
  id(db) { return db.seq++; }
  txn(db, t) { db.txns.push({ id: this.id(db), created_at: nowIso(), ...t }); }

  async listOpenShops() {
    const db = this.db();
    return Object.values(db.shops).filter(isLive)
      .map(s => ({ ...s, menu_count: db.products.filter(p => p.shop === s.code && p.available).length }));
  }
  async claimShop({ code, name, ownerName, ownerDevice, ownerAvatar = null }) {
    const db = this.db();
    if (!db.shops[code]) {
      db.shops[code] = { code, name, is_open: false, last_seen: null };
      db.wallets.push({ id: shopWalletId(code), shop: code, name: 'ลิ้นชักร้าน', role: 'shop', balance: 0 });
    }
    Object.assign(db.shops[code], { owner_name: ownerName, owner_device: ownerDevice, owner_avatar: ownerAvatar });
    this.write(db);
    return db.shops[code];
  }
  async getShop() { return this.db().shops[this.shop] || null; }
  async getShopsInfo(codes) { const db = this.db(); return codes.map(c => db.shops[c]).filter(Boolean).map(({ code, name, logo }) => ({ code, name, logo })); }
  async updateShop(patch) { const db = this.db(); Object.assign(db.shops[this.shop], patch); this.write(db); }
  async setOpen(open) { await this.updateShop({ is_open: open, last_seen: nowIso() }); }
  async heartbeat(code = this.shop) { const db = this.db(); if (db.shops[code]) { db.shops[code].last_seen = nowIso(); this.write(db, true); } }

  async listProducts() { return this.db().products.filter(p => p.shop === this.shop).sort((a, b) => a.sort - b.sort || a.id - b.id); }
  async getProductHd(id) { return this.db().products.find(p => p.id === id)?.image_hd || null; }
  async upsertProduct(p) {
    const db = this.db();
    if (p.id) Object.assign(db.products.find(x => x.id === p.id), p);
    else db.products.push({ ...p, id: this.id(db), shop: this.shop, sort: db.products.length });
    this.write(db);
  }
  async deleteProduct(id) { const db = this.db(); db.products = db.products.filter(p => p.id !== id); this.write(db); }
  async reorderProducts(list) { const db = this.db(); list.forEach(({ id, sort }) => { const p = db.products.find(x => x.id === id); if (p) p.sort = sort; }); this.write(db); }

  async ensureWallet({ id, name, role }) {
    const db = this.db();
    let w = db.wallets.find(x => x.id === id);
    if (!w) {
      const start = role === 'buyer' ? 500 : 0;
      w = { id, shop: role === 'buyer' ? null : this.shop, name, role, balance: start };
      db.wallets.push(w);
      if (start) this.txn(db, { shop: this.shop || 'global', wallet_id: id, amount: start, kind: 'topup', note: 'เงินตั้งต้น' });
    }
    w.name = name;
    if (role === 'buyer' && this.shop) w.last_shop = this.shop;
    this.write(db);
    return w;
  }
  async listWallets() {
    return this.db().wallets.filter(w => (w.role === 'shop' && w.shop === this.shop) || (w.role === 'buyer' && w.last_shop === this.shop));
  }
  async getWallet(id) { return this.db().wallets.find(w => w.id === id) || null; }
  async setAvatar(id, avatar) { const db = this.db(); const w = db.wallets.find(x => x.id === id); if (w) { w.avatar = avatar; this.write(db); } }
  async topup(walletId, amount, note = 'เติมเงิน') {
    const db = this.db();
    const w = db.wallets.find(x => x.id === walletId);
    if (!w) throw new Error('NO_WALLET');
    if (w.balance + amount < 0) throw new Error('NOT_ENOUGH');
    w.balance += amount;
    this.txn(db, { shop: this.shop || 'global', wallet_id: walletId, amount, kind: amount >= 0 ? 'topup' : 'adjust', note });
    this.write(db);
  }
  async placeOrder({ buyerId, buyerName, items, total }) {
    const db = this.db();
    const shop = db.shops[this.shop];
    if (!isLive(shop)) throw new Error('SHOP_CLOSED');
    if (shop.owner_device && buyerId === 'buyer:' + shop.owner_device) throw new Error('OWN_SHOP');
    const w = db.wallets.find(x => x.id === buyerId);
    if (!w) throw new Error('NO_WALLET');
    const unpaid = db.orders.filter(o => o.buyer_id === buyerId && UNPAID.includes(o.status)).reduce((s, o) => s + o.total, 0);
    if (w.balance < unpaid + total) throw new Error('NOT_ENOUGH');
    const oid = this.id(db);
    db.orders.push({ id: oid, shop: this.shop, buyer_id: buyerId, buyer_name: buyerName, items, total, status: 'ordered', created_at: nowIso() });
    this.write(db);
    return oid;
  }
  async confirmPayment(id) {
    const db = this.db();
    const o = db.orders.find(x => x.id === id);
    if (!o) return;
    if (o.status !== 'billing') throw new Error('NOT_BILLING');   // รับเงินได้หลังลูกค้ากดเรียกเก็บเงินเท่านั้น
    const w = db.wallets.find(x => x.id === o.buyer_id);
    if (!w) throw new Error('NO_WALLET');
    if (w.balance < o.total) throw new Error('NOT_ENOUGH');
    const till = db.wallets.find(x => x.id === shopWalletId(o.shop));
    w.balance -= o.total; till.balance += o.total;
    o.status = 'paid'; o.paid_at = nowIso();
    const shopName = db.shops[o.shop]?.name || 'ร้าน';
    this.txn(db, { shop: o.shop, wallet_id: w.id, amount: -o.total, kind: 'pay', note: `${shopName} #${id}`, order_id: id });
    this.txn(db, { shop: o.shop, wallet_id: till.id, amount: o.total, kind: 'sale', note: `รับเงิน #${id} · ${o.buyer_name}`, order_id: id });
    this.write(db);
  }
  async listOrders() { return this.db().orders.filter(o => o.shop === this.shop).sort((a, b) => b.id - a.id).slice(0, 200); }
  async listMyOrders(buyerId) { return this.db().orders.filter(o => o.buyer_id === buyerId).sort((a, b) => b.id - a.id).slice(0, 60); }
  async setOrderStatus(id, status) { const db = this.db(); db.orders.find(o => o.id === id).status = status; this.write(db); }
  async cancelOrder(id) {
    const db = this.db();
    const o = db.orders.find(x => x.id === id);
    if (o && UNPAID.includes(o.status)) { o.status = 'cancelled'; this.write(db); }
  }
  async claimDaily(walletId) {
    const db = this.db();
    const w = db.wallets.find(x => x.id === walletId && x.role === 'buyer');
    if (!w || (w.last_daily && w.last_daily >= bkkToday())) return 0;
    w.balance += DAILY_AMOUNT; w.last_daily = bkkToday();
    this.txn(db, { shop: w.last_shop || 'global', wallet_id: w.id, amount: DAILY_AMOUNT, kind: 'daily', note: 'ค่าขนมประจำวัน' });
    this.write(db);
    return DAILY_AMOUNT;
  }
  async withdraw({ to, name, amount }) {
    const db = this.db();
    const till = db.wallets.find(x => x.id === shopWalletId(this.shop));
    if (!till || till.balance < amount || amount <= 0) throw new Error('NOT_ENOUGH');
    let w = db.wallets.find(x => x.id === to);
    if (!w) { w = { id: to, shop: null, name, role: 'buyer', balance: 0, last_shop: this.shop }; db.wallets.push(w); }
    till.balance -= amount; w.balance += amount;
    this.txn(db, { shop: this.shop, wallet_id: till.id, amount: -amount, kind: 'withdraw', note: 'ถอนเข้า Wallet ส่วนตัว' });
    this.txn(db, { shop: this.shop, wallet_id: to, amount, kind: 'withdraw', note: 'ถอนเงินจากร้าน' });
    this.write(db);
  }
  async listJobs() { return this.db().jobs.filter(j => j.shop === this.shop && j.active !== false).sort((a, b) => a.id - b.id); }
  async upsertJob(j) {
    const db = this.db();
    if (j.id) Object.assign(db.jobs.find(x => x.id === j.id), j);
    else db.jobs.push({ active: true, emoji: '💪', ...j, id: this.id(db), shop: this.shop, created_at: nowIso() });
    this.write(db);
  }
  async deleteJob(id) { const db = this.db(); db.jobs = db.jobs.filter(j => j.id !== id); this.write(db); }
  async submitJob({ jobId, walletId, buyerName }) {
    const db = this.db();
    const j = db.jobs.find(x => x.id === jobId);
    if (!j) throw new Error('NO_JOB');
    if (db.topups.some(t => t.job_id === jobId && t.wallet_id === walletId && t.status === 'pending')) throw new Error('ALREADY_SENT');
    db.topups.push({ id: this.id(db), shop: j.shop, wallet_id: walletId, buyer_name: buyerName, amount: j.reward, note: `${j.emoji || '💪'} ${j.title}`, job_id: j.id, status: 'pending', created_at: nowIso() });
    this.write(db);
  }
  async listTopups() { return this.db().topups.filter(t => t.shop === this.shop).sort((a, b) => b.id - a.id).slice(0, 100); }
  async decideTopup(id, approve) {
    const db = this.db();
    const r = db.topups.find(t => t.id === id);
    if (!r || r.status !== 'pending') return;
    r.status = approve ? 'approved' : 'rejected'; r.decided_at = nowIso();
    if (approve) {
      const w = db.wallets.find(x => x.id === r.wallet_id);
      if (w) { w.balance += r.amount; this.txn(db, { shop: r.shop, wallet_id: w.id, amount: r.amount, kind: 'job', note: 'ค่าจ้าง: ' + (r.note || 'ทำงาน') }); }
    }
    this.write(db);
  }
  async listTxns(walletId) { return this.db().txns.filter(t => t.wallet_id === walletId).sort((a, b) => b.id - a.id).slice(0, 100); }
  subscribe(cb) {
    this._cb = cb;
    window.addEventListener('storage', e => e.key === this.key && cb());
    if (this.bc) this.bc.onmessage = () => cb();
    setInterval(() => !document.hidden && cb(), 15000);
  }
}

/* ====================== SUPABASE STORE ====================== */
class SupaStore {
  constructor(sb) { this.mode = 'cloud'; this.sb = sb; this.shop = null; }
  async session() { return (await this.sb.auth.getSession()).data.session; }
  async signIn(email, password) { const { error } = await this.sb.auth.signInWithPassword({ email, password }); if (error) throw error; }
  async signOut() { await this.sb.auth.signOut(); }
  async claimAccount({ device, name, avatar }) { return this.ok(await this.sb.rpc('nfc_claim_account', { p_device: device, p_name: name, p_avatar: avatar })); }
  async updateAccount({ name, avatar }) { this.ok(await this.sb.rpc('nfc_update_account', { p_name: name, p_avatar: avatar })); }
  onAuth(cb) { this.sb.auth.onAuthStateChange((ev, session) => cb(ev, session)); }
  setShop(code) { this.shop = code; }
  ok({ data, error }) { if (error) throw new Error(error.message); return data; }

  async listOpenShops() {
    const since = new Date(Date.now() - SHOP_STALE_MS).toISOString();
    let res = await this.sb.from('nfc_shops').select('*')
      .or(`sched_on.eq.true,and(is_open.eq.true,last_seen.gt.${since})`).order('last_seen', { ascending: false, nullsFirst: false });
    if (res.error) res = await this.sb.from('nfc_shops').select('*').eq('is_open', true).gt('last_seen', since);   // ยังไม่ได้รัน SQL อัปเดต 12
    const shops = this.ok(res).filter(isLive);
    if (!shops.length) return [];
    const prods = this.ok(await this.sb.from('nfc_products').select('shop').eq('available', true).in('shop', shops.map(s => s.code)));
    return shops.map(s => ({ ...s, menu_count: prods.filter(p => p.shop === s.code).length }));
  }
  async claimShop({ code, name, ownerName, ownerDevice, ownerAvatar = null }) {
    const sb = this.sb;
    let shop = this.ok(await sb.from('nfc_shops').select('*').eq('code', code).maybeSingle());
    if (!shop) {
      this.ok(await sb.from('nfc_shops').insert({ code, name, owner_name: ownerName, owner_device: ownerDevice, owner_avatar: ownerAvatar }));
    } else {
      this.ok(await sb.from('nfc_shops').update({ owner_name: ownerName, owner_device: ownerDevice, owner_avatar: ownerAvatar }).eq('code', code));
    }
    await sb.from('nfc_wallets').upsert({ id: shopWalletId(code), shop: code, name: 'ลิ้นชักร้าน', role: 'shop', balance: 0 }, { onConflict: 'id', ignoreDuplicates: true });
    return this.ok(await sb.from('nfc_shops').select('*').eq('code', code).single());
  }
  async getShop() { return this.ok(await this.sb.from('nfc_shops').select('*').eq('code', this.shop).maybeSingle()); }
  async getShopsInfo(codes) { return this.ok(await this.sb.from('nfc_shops').select('code,name,logo').in('code', codes)) || []; }
  async updateShop(patch) { this.ok(await this.sb.from('nfc_shops').update(patch).eq('code', this.shop)); }
  async setOpen(open) { await this.updateShop({ is_open: open, last_seen: nowIso() }); }
  async heartbeat(code = this.shop) { if (code) await this.sb.from('nfc_shops').update({ last_seen: nowIso() }).eq('code', code); }

  // ไม่ดึง image_hd (รูปละเอียด) ในรายการ — โหลดเฉพาะตอนซูม
  async listProducts() {   // image_hd ตอนนี้เป็นแค่ลิงก์ไฟล์ (สั้น) จึงดึงมาด้วยได้ เพื่อโหลดรูปละเอียดล่วงหน้า
    const cols = 'id,shop,name,price,category,emoji,image,available,sort,created_at';
    const q = c => this.sb.from('nfc_products').select(c).eq('shop', this.shop).order('sort').order('id');
    let r = this.noHd ? null : await q(cols + ',image_hd');
    if (!r || r.error) { if (r?.error && String(r.error.message).includes('image_hd')) this.noHd = true; r = await q(cols); }
    return (this.ok(r) || []).map(p => (p.image_hd?.startsWith('data:') ? { ...p, image_hd: null } : p));
  }
  async getProductHd(id) { const { data, error } = await this.sb.from('nfc_products').select('image_hd').eq('id', id).maybeSingle(); return error ? null : data?.image_hd || null; }
  async upsertProduct(p) {
    const { id, created_at, ...row } = p;   // id is GENERATED ALWAYS – never send it in an update
    row.shop = this.shop;
    let old = null;
    if (id && 'image_hd' in row) old = (await this.sb.from('nfc_products').select('image_hd').eq('id', id).maybeSingle()).data?.image_hd || null;
    if (typeof row.image_hd === 'string' && row.image_hd.startsWith('data:')) row.image_hd = await this.uploadImage(row.image_hd);
    if (id) this.ok(await this.sb.from('nfc_products').update(row).eq('id', id));
    else { row.sort = 999; this.ok(await this.sb.from('nfc_products').insert(row)); }
    if (old && old !== row.image_hd) this.removeImage(old);   // เปลี่ยน/เอารูปออก → ลบไฟล์เก่าทิ้ง
  }
  async deleteProduct(id) {
    let old = null;
    if (!this.noHd) old = (await this.sb.from('nfc_products').select('image_hd').eq('id', id).maybeSingle()).data?.image_hd || null;
    this.ok(await this.sb.from('nfc_products').delete().eq('id', id));
    if (old) this.removeImage(old);   // ลบเมนู → ลบไฟล์รูปด้วย
  }
  // ลบไฟล์รูปในโฟลเดอร์ร้านที่ไม่มีเมนูไหนใช้แล้ว (ลบผ่าน Storage API ไฟล์จึงหายจริง)
  async cleanupImages(keepUrls, dry = false) {
    const keep = new Set([...keepUrls].map(u => decodeURIComponent(String(u).split('/object/public/nfc-images/')[1] || '').split('?')[0]).filter(Boolean));
    const { data, error } = await this.sb.storage.from('nfc-images').list(this.shop, { limit: 1000 });
    if (error) throw new Error(error.message);
    const old = (data || []).filter(f => f.id && !keep.has(`${this.shop}/${f.name}`)).map(f => `${this.shop}/${f.name}`);
    if (dry) return old.length;
    if (old.length) { const r = await this.sb.storage.from('nfc-images').remove(old); if (r.error) throw new Error(r.error.message); }
    return old.length;
  }
  async removeImage(url) {
    // เมนูซ้ำ (จากบั๊กเก่า) อาจใช้ไฟล์เดียวกัน → ลบไฟล์เฉพาะตอนไม่มีเมนูไหนใช้แล้ว
    const { data } = await this.sb.from('nfc_products').select('id').eq('image_hd', url).limit(1);
    if (data?.length) return;
    const m = String(url).split('/object/public/nfc-images/')[1];
    if (m) this.sb.storage.from('nfc-images').remove([decodeURIComponent(m.split('?')[0])]).catch(() => {});
  }
  // รูปละเอียดเก็บเป็นไฟล์ใน Supabase Storage (bucket nfc-images) แล้วเก็บแค่ลิงก์ไว้ในตาราง
  async uploadImage(dataUrl) {
    const blob = await (await fetch(dataUrl)).blob();
    const path = `${this.shop}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const { error } = await this.sb.storage.from('nfc-images').upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
    if (error) throw new Error('image_hd upload: ' + error.message);
    return this.sb.storage.from('nfc-images').getPublicUrl(path).data.publicUrl;
  }
  async reorderProducts(list) { (await Promise.all(list.map(({ id, sort }) => this.sb.from('nfc_products').update({ sort }).eq('id', id)))).forEach(r => this.ok(r)); }

  async ensureWallet({ id, name, role }) {
    return this.ok(await this.sb.rpc('nfc_ensure_wallet', { p_id: id, p_shop: this.shop, p_name: name, p_role: role }));
  }
  async listWallets() {
    return this.ok(await this.sb.from('nfc_wallets').select('*')
      .or(`and(role.eq.shop,shop.eq.${this.shop}),and(role.eq.buyer,last_shop.eq.${this.shop})`).order('name'));
  }
  async getWallet(id) { return this.ok(await this.sb.from('nfc_wallets').select('*').eq('id', id).maybeSingle()); }
  async setAvatar(id, avatar) { this.ok(await this.sb.rpc('nfc_set_avatar', { p_id: id, p_avatar: avatar })); }
  async topup(walletId, amount, note = 'เติมเงิน') { this.ok(await this.sb.rpc('nfc_topup', { p_wallet: walletId, p_amount: amount, p_note: note })); }
  async placeOrder({ buyerId, buyerName, items, total }) {
    return this.ok(await this.sb.rpc('nfc_place_order', {
      p_shop: this.shop, p_buyer: buyerId, p_buyer_name: buyerName, p_items: items, p_total: total, p_status: 'ordered',
    }));
  }
  async confirmPayment(id) { this.ok(await this.sb.rpc('nfc_confirm_payment', { p_id: id })); }
  async listOrders() { return this.ok(await this.sb.from('nfc_orders').select('*').eq('shop', this.shop).order('id', { ascending: false }).limit(200)); }
  // ออเดอร์ของคนซื้อทุกร้าน (ไว้แจ้งเตือนแม้ไม่ได้อยู่ในร้านนั้น)
  async listMyOrders(buyerId) { return this.ok(await this.sb.from('nfc_orders').select('id,shop,buyer_id,status,total,created_at').eq('buyer_id', buyerId).order('id', { ascending: false }).limit(60)); }
  async setOrderStatus(id, status) { this.ok(await this.sb.from('nfc_orders').update({ status }).eq('id', id)); }
  async cancelOrder(id) { this.ok(await this.sb.rpc('nfc_cancel_order', { p_id: id })); }
  async listJobs() { return this.ok(await this.sb.from('nfc_jobs').select('*').eq('shop', this.shop).eq('active', true).order('id')); }
  async upsertJob(j) {
    const { id, created_at, ...row } = j;
    if (id) this.ok(await this.sb.from('nfc_jobs').update(row).eq('id', id));
    else this.ok(await this.sb.from('nfc_jobs').insert({ ...row, shop: this.shop }));
  }
  async deleteJob(id) { this.ok(await this.sb.from('nfc_jobs').delete().eq('id', id)); }
  async submitJob({ jobId, walletId, buyerName }) { return this.ok(await this.sb.rpc('nfc_submit_job', { p_job: jobId, p_wallet: walletId, p_name: buyerName })); }
  async listTopups() { return this.ok(await this.sb.from('nfc_topup_requests').select('*').eq('shop', this.shop).order('id', { ascending: false }).limit(100)); }
  async claimDaily(walletId) { return this.ok(await this.sb.rpc('nfc_claim_daily', { p_wallet: walletId })) || 0; }
  async withdraw({ to, name, amount }) { this.ok(await this.sb.rpc('nfc_withdraw', { p_shop: this.shop, p_to: to, p_name: name, p_amount: amount })); }
  async decideTopup(id, approve) { this.ok(await this.sb.rpc('nfc_decide_topup', { p_id: id, p_approve: approve })); }
  async listTxns(walletId) { return this.ok(await this.sb.from('nfc_txns').select('*').eq('wallet_id', walletId).order('id', { ascending: false }).limit(100)); }
  subscribe(cb) {
    let t;
    const fire = () => { clearTimeout(t); t = setTimeout(cb, 150); };
    const ch = this.sb.channel('nfc-all');
    ['nfc_orders', 'nfc_wallets', 'nfc_products', 'nfc_shops', 'nfc_topup_requests', 'nfc_jobs'].forEach(table =>
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, fire));
    ch.subscribe();
    setInterval(() => !document.hidden && cb(), 10000); // safety net if realtime is off
    window.addEventListener('focus', cb);
  }
}

export async function createStore() {
  const cfg = window.NFC_CONFIG || {};
  if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_URL.includes('YOUR_')) {
    try {
      const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
      return new SupaStore(createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY));
    } catch (e) { console.warn('Supabase unavailable, using local mode', e); }
  }
  return new LocalStore();
}
