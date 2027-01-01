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
// วันปฏิทินตามเวลาไทย "YYYY-MM-DD" (ใช้กับยอดขาย) และเลื่อนวัน
export const thaiDay = (t = Date.now()) => new Date(new Date(t).getTime() + 7 * 3600e3).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10);
export const PAID = ['paid', 'ready', 'done'];
export const soldDay = o => thaiDay(o.paid_at || o.created_at);   // ขายได้วันไหน = วันที่รับเงิน (ออเดอร์แบบเก่าไม่มี paid_at ใช้วันที่สั่ง)
export const AUTO_PAY_MS = 2 * 60 * 1000;   // เสิร์ฟครบเท่านี้ → เก็บเงินอัตโนมัติ (ต้องตรงกับ nfc_auto_pay ใน SQL อัปเดต 19)
export const UNPAID = ['ordered', 'served', 'billing'];
const PREV_STATUS = { served: 'ordered', billing: 'served' };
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
  async listSales(from, to) { return this.db().orders.filter(o => o.shop === this.shop && PAID.includes(o.status) && soldDay(o) >= from && soldDay(o) <= to); }
  async listMyOrders(buyerId) { return this.db().orders.filter(o => o.buyer_id === buyerId).sort((a, b) => b.id - a.id).slice(0, 60); }
  async setOrderStatus(id, status) {   // คืน false = สถานะเปลี่ยนไปก่อนแล้ว (เช่น ลูกค้าเพิ่งยกเลิก)
    const db = this.db(); const o = db.orders.find(x => x.id === id);
    if (o?.status !== PREV_STATUS[status]) return false;
    if (status === 'served') o.served_at = nowIso();
    o.status = status; this.write(db); return true;
  }
  async autoPay(id) {   // ผลลัพธ์เหมือน nfc_auto_pay: 0 = จบแล้ว · >0 = เหลือกี่วินาที · -1 = เงินไม่พอ
    const db = this.db(), o = db.orders.find(x => x.id === id);
    if (!o?.served_at || !['served', 'billing'].includes(o.status)) return 0;
    const left = new Date(o.served_at).getTime() + AUTO_PAY_MS - Date.now();
    if (left > 0) return Math.ceil(left / 1000);
    if (o.status === 'served') { o.status = 'billing'; this.write(db, true); }
    if ((db.wallets.find(x => x.id === o.buyer_id)?.balance || 0) < o.total) return -1;
    await this.confirmPayment(id);
    return 0;
  }
  async cancelOrder(id) {
    const db = this.db();
    const o = db.orders.find(x => x.id === id);
    if (o && UNPAID.includes(o.status)) { o.status = 'cancelled'; this.write(db); }
  }
  // ลูกค้ายกเลิกเอง: ได้เฉพาะตอนร้านยังไม่เสิร์ฟ · คืนสถานะล่าสุด ('cancelled' = ยกเลิกสำเร็จ)
  async buyerCancelOrder(id) {
    const db = this.db(), o = db.orders.find(x => x.id === id);
    if (o?.status === 'ordered') { o.status = 'cancelled'; this.write(db); }
    return o?.status;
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
  async listTxnsIn(walletId, from, to) { return this.db().txns.filter(t => t.wallet_id === walletId && thaiDay(t.created_at) >= from && thaiDay(t.created_at) <= to); }
  async listTxns(walletId) { return this.db().txns.filter(t => t.wallet_id === walletId).sort((a, b) => b.id - a.id).slice(0, 100); }
  subscribe(cb) {
    this._cb = cb;
    window.addEventListener('storage', e => e.key === this.key && cb());
    if (this.bc) this.bc.onmessage = () => cb();
    setInterval(() => !document.hidden && cb(), 15000);
  }
}

/* ====================== SUPABASE STORE ====================== */
// ---------- รูปเก็บถาวรในเครื่อง (Cache Storage): โหลดครั้งเดียว ดึงใหม่เฉพาะเมื่อรูปเปลี่ยน (hash ต่าง) ----------
const PIC = 'nfc-pics-v1';
const picPre = (kind, id) => `/__nfc/${kind}/${encodeURIComponent(id)}/`;
async function picGet(kind, id, h) {
  try { const r = await (await caches.open(PIC)).match(picPre(kind, id) + h); return r ? r.text() : undefined; } catch { return undefined; }
}
async function picPut(kind, id, h, json) {
  try {
    const c = await caches.open(PIC), pre = picPre(kind, id);
    for (const k of await c.keys()) if (new URL(k.url).pathname.startsWith(pre)) await c.delete(k);   // ลบรูปเวอร์ชันเก่า
    await c.put(pre + h, new Response(json));
  } catch {}
}

// ---------- จำกัดเวลาคำขอ: เน็ตสะดุดแล้วเงียบไป → ตัดทิ้ง ลองใหม่เองหนึ่งครั้ง แล้วค่อยแจ้งว่าไม่สำเร็จ ----------
export const NET_TIMEOUT_MS = 10000;
const PIC_TIMEOUT_MS = 45000;   // ชุดรูปใหญ่กว่า ให้เวลามากกว่า
// ลองซ้ำเฉพาะคำขอที่ทำซ้ำแล้วผลเหมือนเดิม (สั่งซื้อ/รับเงิน/ส่งงาน ไม่ลองซ้ำ กันรายการซ้ำ)
const SAFE_POST = /\/rpc\/nfc_(ensure_wallet|claim_daily|auto_pay|set_avatar|claim_account|push_key|push_save)$|\/rest\/v1\/nfc_wallets$/;
export async function netFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url || input), method = (init.method || 'GET').toUpperCase();
  const rest = url.pathname.startsWith('/rest/'), refreshTok = url.searchParams.get('grant_type') === 'refresh_token';
  const safe = rest && (method === 'GET' || (method === 'POST' && SAFE_POST.test(url.pathname)) || (method === 'PATCH' && url.pathname.endsWith('/nfc_shops')));
  if (!safe && !refreshTok) return fetch(input, init);
  const isPic = method === 'GET' && /^(id,image|id,avatar|code,logo,owner_avatar)$/.test(url.searchParams.get('select') || '');
  const ms = isPic ? PIC_TIMEOUT_MS : NET_TIMEOUT_MS + (init.body?.length || 0) / 5;   // ส่งรูปขึ้น → เผื่อเวลาตามขนาด
  for (let left = refreshTok ? 0 : 1; ; left--) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
    const stop = () => ac.abort(); init.signal?.addEventListener('abort', stop);
    try {
      const res = await fetch(input, { ...init, signal: ac.signal });
      const body = await res.arrayBuffer();   // อ่านให้จบในเวลาที่กำหนดด้วย (เน็ตอาจหยุดกลางทาง)
      return new Response([101, 204, 205, 304].includes(res.status) ? null : body, { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (e) {
      if (!ac.signal.aborted || init.signal?.aborted) throw e;
      if (left <= 0) throw Object.assign(new Error('NET_TIMEOUT'), { name: 'AbortError' });   // AbortError = ไลบรารีไม่ลองซ้ำอีกชั้น
    } finally { clearTimeout(t); init.signal?.removeEventListener('abort', stop); }
  }
}

class SupaStore {
  constructor(sb) {
    this.mode = 'cloud'; this.sb = sb; this.shop = null;
    // รูป (data URL) ในตาราง: เก็บถาวรในเครื่อง ดึงใหม่เฉพาะเมื่อ hash เปลี่ยน (SQL อัปเดต 18)
    // ถ้ายังไม่มีคอลัมน์ hash → ใช้ "รอบเวลา 5 นาที" แทน hash
    this.TTL = 5 * 60 * 1000; this.salt = { p: 0, s: 0, w: 0 };
    this.mem = { p: new Map(), s: new Map(), w: new Map() };   // kind → id → { h, v }
    this.fly = new Map();
    this.light = {};
  }
  // เลือกคอลัมน์เบา ถ้าฐานข้อมูลยังไม่มีบางคอลัมน์ (ยังไม่รัน SQL) ถอยไปใช้ชุดสำรอง แล้ว '*'
  async sel(table, colsList, build) {
    const tried = this.light[table] ?? 0;
    for (let i = tried; i < colsList.length; i++) {
      const r = await build(this.sb.from(table).select(colsList[i]));
      if (!r.error) { this.light[table] = i; return r.data; }
      if (!/column|does not exist|schema cache/i.test(r.error.message)) throw new Error(r.error.message);
    }
    this.light[table] = colsList.length;
    return this.ok(await build(this.sb.from(table).select('*')));
  }
  invalidate(table) { if (table === 'nfc_products') this.salt.p++; }
  hashOf(kind, row, col) { return row[col] || `t${Math.floor(Date.now() / this.TTL)}.${this.salt[kind]}`; }
  // items: [{ id, h }] → เติม this.mem[kind] จากในเครื่องทันที ส่วนที่ต้องโหลดจากเน็ตโหลดเบื้องหลัง
  // (ไม่ให้หน้าจอรอรูป) เสร็จทีละชุดแล้วเรียก onPics ให้หน้าจอเติมรูป
  async pics(kind, items, fetchMany) {
    const mem = this.mem[kind], miss = [];
    await Promise.all(items.map(async ({ id, h }) => {
      const m = mem.get(id); if (m && m.h === h) return;
      const k = kind + id + h; if (this.fly.has(k)) return;
      const v = h.startsWith('t') ? undefined : await picGet(kind, id, h);
      if (v !== undefined) { try { mem.set(id, { h, v: JSON.parse(v) }); return; } catch {} }
      if (!this.fly.has(k)) { this.fly.set(k, 1); miss.push({ id, h, k }); }
    }));
    const groups = []; for (let i = 0; i < miss.length; i += 6) groups.push(miss.slice(i, i + 6));
    const work = async () => {
      for (let g; (g = groups.shift());) {
        try {
          const got = await fetchMany(g.map(x => x.id));
          got.forEach(({ id, v }) => {
            const h = g.find(x => x.id === id)?.h; mem.set(id, { h, v });
            if (h && !h.startsWith('t')) picPut(kind, id, h, JSON.stringify(v));
          });
          this.onPics?.(kind, got.map(x => x.id));
        } catch (e) { console.warn('pics', kind, e); }   // รอบรีเฟรชหน้าจะลองใหม่เอง
        finally { g.forEach(x => this.fly.delete(x.k)); }
      }
    };
    work(); work();   // โหลดพร้อมกันไม่เกิน 2 ชุด
  }
  async logos(shops) {
    await this.pics('s', shops.map(sh => ({ id: sh.code, h: this.hashOf('s', sh, 'logo_hash') })), async codes =>
      (this.ok(await this.sb.from('nfc_shops').select('code,logo,owner_avatar').in('code', codes)) || [])
        .map(x => ({ id: x.code, v: { logo: x.logo, owner_avatar: x.owner_avatar } })));
  }
  withLogo(sh) { const l = this.mem.s.get(sh.code)?.v; return l ? { ...sh, logo: l.logo, owner_avatar: l.owner_avatar, picWait: false } : 'logo' in sh ? sh : { ...sh, picWait: true }; }
  async avatars(ws) {
    await this.pics('w', ws.map(w => ({ id: w.id, h: this.hashOf('w', w, 'avatar_hash') })), async ids =>
      (this.ok(await this.sb.from('nfc_wallets').select('id,avatar').in('id', ids)) || []).map(x => ({ id: x.id, v: x.avatar })));
  }
  withPic(p) { const m = this.mem.p.get(p.id); return m ? { ...p, image: m.v, picWait: false } : 'image' in p ? p : { ...p, image: null, picWait: true }; }
  // รูปที่เพิ่งเปลี่ยนจากเครื่องนี้: ใช้รูปใหม่ไปก่อน แล้วรอบหน้าค่อยเทียบ hash
  keepPic(kind, id, v) { this.mem[kind].set(id, { h: null, v }); }
  withAv(w) { return w ? { ...w, avatar: this.mem.w.get(w.id)?.v ?? w.avatar ?? null } : w; }
  async session() { return (await this.sb.auth.getSession()).data.session; }
  async signIn(email, password) { const { error } = await this.sb.auth.signInWithPassword({ email, password }); if (error) throw error; }
  // 'in' = เข้าใช้ได้เลย · 'confirm' = ต้องกดลิงก์ในอีเมลก่อน · 'exists' = อีเมลนี้มีบัญชีแล้ว
  async signUp(email, password) {
    const { data, error } = await this.sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + '/' } });
    if (error) throw error;
    return data.session ? 'in' : data.user?.identities?.length === 0 ? 'exists' : 'confirm';
  }
  async signupReady() { const { data } = await this.sb.rpc('nfc_signup_ready'); return data === true; }
  async signOut() { await this.sb.auth.signOut(); }
  async claimAccount({ device, name, avatar }) { return this.ok(await this.sb.rpc('nfc_claim_account', { p_device: device, p_name: name, p_avatar: avatar })); }
  async updateAccount({ name, avatar }) { this.ok(await this.sb.rpc('nfc_update_account', { p_name: name, p_avatar: avatar })); }
  // จัดการผู้ใช้ (SQL อัปเดต 31): ฐานข้อมูลเช็กเองทุกครั้งว่าเป็นผู้ดูแล
  async isAdmin() { const { data } = await this.sb.rpc('nfc_admin_ok'); return data === true; }
  async adminUsers() { return this.ok(await this.sb.rpc('nfc_admin_users')) || []; }
  async adminDeleteUser({ id, email }) {
    const args = { p_user: id, p_email: email }, files = this.sb.storage.from('nfc-images');
    const code = this.ok(await this.sb.rpc('nfc_admin_delete_user', { ...args, p_check: true }));   // ลบไม่ได้ = หยุดตรงนี้ รูปยังอยู่ครบ
    for (let n = 0; code && n < 20; n++) {
      const list = this.ok(await files.list(code, { limit: 100 })).filter(f => f.id).map(f => `${code}/${f.name}`);
      if (!list.length) break;
      if (!this.ok(await files.remove(list))?.length) break;
    }
    this.ok(await this.sb.rpc('nfc_admin_delete_user', args));
  }
  async pushKey() { return this.ok(await this.sb.rpc('nfc_push_key')); }
  async savePush(s) { this.ok(await this.sb.rpc('nfc_push_save', { p_endpoint: s.endpoint, p_p256dh: s.keys.p256dh, p_auth: s.keys.auth })); }
  async removePush(s) { this.ok(await this.sb.rpc('nfc_push_gone', { p_endpoint: s.endpoint, p_auth: s.keys.auth })); }
  onAuth(cb) { this.sb.auth.onAuthStateChange((ev, session) => cb(ev, session)); }
  setShop(code) { this.shop = code; }
  ok({ data, error }) { if (error) throw new Error(error.message); return data; }

  async listOpenShops() {
    const since = new Date(Date.now() - SHOP_STALE_MS).toISOString();
    let res = await this.sb.from('nfc_shops').select(this.light.nfc_shops === 0 || this.light.nfc_shops === undefined ? 'code,name,owner_name,owner_device,is_open,last_seen,created_at,sched_on,sched_open,sched_close,logo_hash' : 'code,name,owner_name,owner_device,is_open,last_seen,created_at,sched_on,sched_open,sched_close')
      .or(`sched_on.eq.true,and(is_open.eq.true,last_seen.gt.${since})`).order('last_seen', { ascending: false, nullsFirst: false });
    if (res.error && /logo_hash/.test(res.error.message)) { this.light.nfc_shops = 1; res = await this.sb.from('nfc_shops').select('code,name,owner_name,owner_device,is_open,last_seen,created_at,sched_on,sched_open,sched_close')
      .or(`sched_on.eq.true,and(is_open.eq.true,last_seen.gt.${since})`).order('last_seen', { ascending: false, nullsFirst: false }); }
    if (res.error && /column|does not exist|schema cache/i.test(res.error.message)) res = await this.sb.from('nfc_shops').select('*').eq('is_open', true).gt('last_seen', since);   // ยังไม่ได้รัน SQL อัปเดต 12
    const shops = this.ok(res).filter(isLive);
    if (!shops.length) return [];
    const [prods] = await Promise.all([
      this.sb.from('nfc_products').select('shop').eq('available', true).in('shop', shops.map(s => s.code)).then(r => this.ok(r)),
      this.logos(shops),
    ]);
    return shops.map(s => ({ ...this.withLogo(s), menu_count: prods.filter(p => p.shop === s.code).length }));
  }
  async claimShop({ code, name, ownerName, ownerDevice, ownerAvatar = null, sendAvatar = true }) {
    const sb = this.sb;
    const shop = this.ok(await sb.from('nfc_shops').select('code').eq('code', code).maybeSingle());
    if (!shop) {
      this.ok(await sb.from('nfc_shops').insert({ code, name, owner_name: ownerName, owner_device: ownerDevice, owner_avatar: ownerAvatar }));
    } else {
      this.ok(await sb.from('nfc_shops').update({ owner_name: ownerName, owner_device: ownerDevice, ...(sendAvatar ? { owner_avatar: ownerAvatar } : {}) }).eq('code', code));
    }
    await sb.from('nfc_wallets').upsert({ id: shopWalletId(code), shop: code, name: 'ลิ้นชักร้าน', role: 'shop', balance: 0 }, { onConflict: 'id', ignoreDuplicates: true });
  }
  async getShop() {
    const sh = await this.sel('nfc_shops', ['code,name,owner_name,owner_device,is_open,last_seen,created_at,sched_on,sched_open,sched_close,logo_hash', 'code,name,owner_name,owner_device,is_open,last_seen,created_at,sched_on,sched_open,sched_close'], q => q.eq('code', this.shop).maybeSingle());
    if (!sh || 'logo' in sh) return sh;
    await this.logos([sh]); return this.withLogo(sh);
  }
  async getShopsInfo(codes) {
    const rows = await this.sel('nfc_shops', ['code,name,logo_hash', 'code,name'], q => q.in('code', codes)) || [];
    if (rows.length && !('logo' in rows[0])) await this.logos(rows);
    return rows.map(sh => this.withLogo(sh));
  }
  async updateShop(patch) { this.ok(await this.sb.from('nfc_shops').update(patch).eq('code', this.shop)); const m = this.mem.s.get(this.shop)?.v; if (m && ('logo' in patch || 'owner_avatar' in patch)) this.keepPic('s', this.shop, { logo: 'logo' in patch ? patch.logo : m.logo, owner_avatar: 'owner_avatar' in patch ? patch.owner_avatar : m.owner_avatar }); }
  async setOpen(open) { await this.updateShop({ is_open: open, last_seen: nowIso() }); }
  async heartbeat(code = this.shop) { if (code) await this.sb.from('nfc_shops').update({ last_seen: nowIso() }).eq('code', code); }

  // ไม่ดึง image_hd (รูปละเอียด) ในรายการ — โหลดเฉพาะตอนซูม
  async listProducts() {   // image_hd ตอนนี้เป็นแค่ลิงก์ไฟล์ (สั้น) จึงดึงมาด้วยได้ เพื่อโหลดรูปละเอียดล่วงหน้า
    const cols = 'id,shop,name,price,category,emoji,available,sort,created_at';
    const rows = await this.sel('nfc_products', [cols + ',image_hd,img_hash', cols + ',image_hd', cols], q => q.eq('shop', this.shop).order('sort').order('id')) || [];
    if (rows.length && !('image' in rows[0]))
      await this.pics('p', rows.map(p => ({ id: p.id, h: this.hashOf('p', p, 'img_hash') })), async ids =>
        (this.ok(await this.sb.from('nfc_products').select('id,image').in('id', ids)) || []).map(x => ({ id: x.id, v: x.image })));
    this.noHd = !rows.length || !('image_hd' in rows[0]);
    return rows.map(p => ({ ...this.withPic(p), image_hd: p.image_hd?.startsWith?.('data:') ? null : (p.image_hd ?? null) }));
  }
  async getProductHd(id) { const { data, error } = await this.sb.from('nfc_products').select('image_hd').eq('id', id).maybeSingle(); return error ? null : data?.image_hd || null; }
  async upsertProduct(p) {
    const { id, created_at, img_hash, ...row } = p;   // id / img_hash เป็นคอลัมน์ที่ฐานข้อมูลสร้างเอง ห้ามส่ง
    row.shop = this.shop;
    let old = null;
    if (id && 'image_hd' in row) old = (await this.sb.from('nfc_products').select('image_hd').eq('id', id).maybeSingle()).data?.image_hd || null;
    if (typeof row.image_hd === 'string' && row.image_hd.startsWith('data:')) row.image_hd = await this.uploadImage(row.image_hd);
    this.salt.p++;
    if (id) { this.ok(await this.sb.from('nfc_products').update(row).eq('id', id)); if ('image' in row) this.keepPic('p', id, row.image); }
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
    const ws = await this.sel('nfc_wallets', ['id,shop,name,role,balance,last_shop,last_daily,updated_at,avatar_hash', 'id,shop,name,role,balance,last_shop,last_daily,updated_at'], q => q.or(`and(role.eq.shop,shop.eq.${this.shop}),and(role.eq.buyer,last_shop.eq.${this.shop})`).order('name'));
    if (ws.length && !('avatar' in ws[0])) await this.avatars(ws.filter(w => w.role === 'buyer'));
    return ws.map(w => this.withAv(w));
  }
  async getWallet(id) {
    const w = await this.sel('nfc_wallets', ['id,shop,name,role,balance,last_shop,last_daily,updated_at,avatar_hash', 'id,shop,name,role,balance,last_shop,last_daily,updated_at'], q => q.eq('id', id).maybeSingle());
    if (w && !('avatar' in w)) await this.avatars([w]);
    return this.withAv(w);
  }
  async setAvatar(id, avatar) { this.ok(await this.sb.rpc('nfc_set_avatar', { p_id: id, p_avatar: avatar })); this.keepPic('w', id, avatar); }
  async topup(walletId, amount, note = 'เติมเงิน') { this.ok(await this.sb.rpc('nfc_topup', { p_wallet: walletId, p_amount: amount, p_note: note })); }
  async placeOrder({ buyerId, buyerName, items, total }) {
    return this.ok(await this.sb.rpc('nfc_place_order', {
      p_shop: this.shop, p_buyer: buyerId, p_buyer_name: buyerName, p_items: items, p_total: total, p_status: 'ordered',
    }));
  }
  async confirmPayment(id) { this.ok(await this.sb.rpc('nfc_confirm_payment', { p_id: id })); }
  async listOrders() { return this.ok(await this.sb.from('nfc_orders').select('*').eq('shop', this.shop).order('id', { ascending: false }).limit(120)); }
  // ออเดอร์ของคนซื้อทุกร้าน (ไว้แจ้งเตือนแม้ไม่ได้อยู่ในร้านนั้น)
  // ออเดอร์ที่รับเงินแล้วในช่วงวัน (เวลาไทย รวมวันแรกและวันสุดท้าย) เอาเฉพาะคอลัมน์ที่ใช้สรุปยอด
  async listSales(from, to) {
    const a = `"${from}T00:00:00+07:00"`, b = `"${addDays(to, 1)}T00:00:00+07:00"`;
    return this.pages(() => this.sb.from('nfc_orders').select('id,status,total,items,paid_at,created_at').eq('shop', this.shop).in('status', PAID)
        .or(`and(paid_at.gte.${a},paid_at.lt.${b}),and(paid_at.is.null,created_at.gte.${a},created_at.lt.${b})`));
  }
  // รายการเงินเข้า-ออกของ Wallet ในช่วงวัน (เวลาไทย) รวมทุกร้าน
  async listTxnsIn(walletId, from, to) {
    return this.pages(() => this.sb.from('nfc_txns').select('id,amount,kind,note,created_at').eq('wallet_id', walletId)
      .gte('created_at', `${from}T00:00:00+07:00`).lt('created_at', `${addDays(to, 1)}T00:00:00+07:00`));
  }
  async pages(query) {   // ฐานข้อมูลส่งให้ครั้งละไม่เกิน 1,000 แถว
    for (let i = 0, rows = []; ; i += 1000) {
      const part = this.ok(await query().order('id', { ascending: false }).range(i, i + 999));
      rows.push(...part); if (part.length < 1000) return rows;
    }
  }
  async listMyOrders(buyerId) { const cols = 'id,shop,buyer_id,status,total,created_at'; return await this.sel('nfc_orders', [cols + ',served_at', cols], q => q.eq('buyer_id', buyerId).order('id', { ascending: false }).limit(60)) || []; }
  // เปลี่ยนเฉพาะเมื่อยังอยู่ขั้นก่อนหน้า · คืน false = สถานะเปลี่ยนไปก่อนแล้ว (เช่น ลูกค้าเพิ่งยกเลิก)
  async setOrderStatus(id, status) { return this.ok(await this.sb.from('nfc_orders').update({ status }).eq('id', id).eq('status', PREV_STATUS[status]).select('id')).length > 0; }
  async autoPay(id) { return this.ok(await this.sb.rpc('nfc_auto_pay', { p_id: id })); }
  async cancelOrder(id) { this.ok(await this.sb.rpc('nfc_cancel_order', { p_id: id })); }
  async buyerCancelOrder(id) {
    const r = await this.sb.rpc('nfc_buyer_cancel_order', { p_id: id });
    if (!r.error || !/could not find the function|does not exist|schema cache/i.test(r.error.message)) return this.ok(r);
    // ยังไม่ได้รัน SQL อัปเดต 20: เช็กสถานะล่าสุดก่อน แล้วใช้คำสั่งยกเลิกเดิม
    const o = this.ok(await this.sb.from('nfc_orders').select('status').eq('id', id).maybeSingle());
    if (o?.status !== 'ordered') return o?.status;
    await this.cancelOrder(id);
    return 'cancelled';
  }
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
  async listTxns(walletId) { return this.ok(await this.sb.from('nfc_txns').select('*').eq('wallet_id', walletId).order('id', { ascending: false }).limit(50)); }
  subscribe(cb) {
    let t, missed = false, live = false, last = 0;
    const run = () => { if (document.hidden) { missed = true; return; } last = Date.now(); cb(); };
    const fire = () => { clearTimeout(t); t = setTimeout(run, 250); };
    const ch = this.sb.channel('nfc-all');
    // ไม่ฟัง nfc_shops / nfc_wallets แบบ realtime: แถวมีรูป (โลโก้/อวตาร) ส่งมาทั้งแถวทุกครั้ง และร้านส่งสัญญาณทุก 30 วิ → เปลืองเน็ต
    // การจ่ายเงิน/ค่าจ้างมีเหตุการณ์ใน orders / topup_requests อยู่แล้ว ส่วนร้านเปิด-ปิดใช้การเช็กรอบๆ แทน
    ['nfc_orders', 'nfc_products', 'nfc_topup_requests', 'nfc_jobs'].forEach(table =>
      ch.on('postgres_changes', { event: '*', schema: 'public', table }, () => { this.invalidate(table); fire(); }));
    ch.subscribe(st => { live = st === 'SUBSCRIBED'; });
    // สำรองกรณี realtime หลุด: ต่ออยู่ → เช็กทุก 30 วิ · หลุด → ทุก 10 วิ · พับแอปไว้ → ไม่ดึงเลย
    setInterval(() => { if (!document.hidden && Date.now() - last > (live ? 30000 : 10000) - 500) run(); }, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && (missed || Date.now() - last > 5000)) { missed = false; run(); } });
  }
}

export async function createStore() {
  const cfg = window.NFC_CONFIG || {};
  if (cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_URL.includes('YOUR_')) {
    try {
      const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
      return new SupaStore(createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { global: { fetch: netFetch } }));
    } catch (e) { console.warn('Supabase unavailable, using local mode', e); }
  }
  return new LocalStore();
}
