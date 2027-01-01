// NFC POS – pretend shop with seller / buyer roles and a pretend NFC Wallet
import { createStore, shopWalletId, buyerWalletId, SHOP_STALE_MS, UNPAID, AUTO_PAY_MS, DAILY_AMOUNT, bkkToday, isLive, thaiDay, addDays, soldDay, PAID } from './store.js?v=1.74.0';

const $ = s => document.querySelector(s);
const fmt = n => Number(n || 0).toLocaleString('th-TH');
// ยอดย่อสำหรับหัวแอป: 9,999 → 9,999 · 12,345 → 12.3K · 1,234,567 → 1.23M
const fmtShort = n => { n = Number(n || 0); const a = Math.abs(n);
  if (a < 10000) return fmt(n);
  if (a < 999500) return (n / 1e3).toFixed(a < 1e5 ? 1 : 0).replace(/\.0$/, '') + 'K';
  return (n / 1e6).toFixed(a < 1e7 ? 2 : 1).replace(/\.?0+$/, '') + 'M'; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const timeStr = iso => new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
const dateStr = iso => new Date(iso).toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) + ' ' + timeStr(iso);
const V = window.NFC_VERSION || { version: '?', date: '' };
const verText = () => `NFC v${V.version}${V.date ? ' · ' + new Date(V.date + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : ''}`;
document.querySelectorAll('[data-ver]').forEach(el => (el.textContent = verText()));
const isToday = iso => new Date(iso).toDateString() === new Date().toDateString();

// ตัวตนผู้ใช้: ตอนออนไลน์จะถูกแทนด้วยรหัสบัญชีของอีเมล (1 อีเมล = 1 คน = 1 ร้าน ทุกเครื่อง)
let deviceId = (() => {
  let id = localStorage.getItem('nfc_device');
  if (!id) { id = crypto.randomUUID(); localStorage.setItem('nfc_device', id); }
  return id;
})();

const EMOJIS = ['🍗','🍔','🍟','🥤','🍚','🍦','🧆','🌭','🍕','🥪','🌯','🍩','🍪','🧁','🍰','🍫','🍬','🍭','🥛','🧃','🍉','🍎','🍓','🥟','🍜','🧸','🎈','⭐'];
const STATUS = { ordered: '🍳 กำลังทำ', served: '🍽 เสิร์ฟแล้ว', billing: '🧾 เรียกเก็บเงิน', paid: '✅ จ่ายแล้ว', ready: '✅ จ่ายแล้ว', done: '✅ จ่ายแล้ว', cancelled: '✖️ ยกเลิก' };

const S = {
  me: JSON.parse(localStorage.getItem('nfc_me') || '{}'),
  store: null, shop: null, products: [], wallets: [], orders: [], txns: [], openShops: [], myW: null,
  tab: null, cat: 'ทั้งหมด', cart: {}, editing: null,
  seenOrders: null,
};
const mySellerShop = () => 'S' + deviceId.replace(/-/g, '').slice(0, 7).toUpperCase();
const isMyShop = sh => !!sh && (sh.code === mySellerShop() || sh.owner_device === deviceId || (typeof sh === 'string' && sh === mySellerShop()));
const myWalletId = () => S.me.role === 'seller' ? shopWalletId(S.me.shop) : buyerWalletId(deviceId);
const myWallet = () => S.myW;
const shopLive = s => isLive(s);
const hm = t => String(t || '').slice(0, 5);
const schedText = s => `${hm(s.sched_open)}–${hm(s.sched_close)} น.`;
const inShop = () => S.me.role === 'seller' || !!S.me.shop;
const product = id => S.products.find(p => p.id === id);
const cartTotal = cart => Object.entries(cart).reduce((s, [id, q]) => s + (product(+id)?.price || 0) * q, 0);
const cartCount = cart => Object.values(cart).reduce((a, b) => a + b, 0);
const pic = p => p?.image ? `<img src="${esc(p.image)}" alt=""${p.id ? ` data-pi="${p.id}"` : ''}>` : p?.picWait ? `<span class="picwait" data-pi="${p.id}"></span>` : esc(p?.emoji || '🍽️');

/* ---------------- ui helpers ---------------- */
let toastT;
function toast(msg, kind = '') {
  if (kind === 'bad') try { navigator.vibrate?.([60, 40, 60]); } catch {}
  const t = $('#toast'); t.textContent = msg; t.className = `toast on ${kind}`;
  clearTimeout(toastT); toastT = setTimeout(() => (t.className = 'toast'), 1800);
}
// หน้าต่างยืนยันของแอปเอง (แทน confirm() สีเทาของเบราว์เซอร์)
function ask(msg, { ok = 'ตกลง', cancel = 'ยกเลิก', danger = false, title = '' } = {}) {
  return new Promise(res => {
    let d = $('#ask');
    if (!d) { d = document.createElement('div'); d.id = 'ask'; d.className = 'ask'; document.body.appendChild(d); }
    d.innerHTML = `<div class="ask-box" role="dialog" aria-modal="true">${title ? `<h3>${title}</h3>` : ''}<p>${String(msg).replace(/\n/g, '<br>')}</p>
      <div class="row"><button class="btn ghost grow" data-ask="0">${cancel}</button><button class="btn grow ${danger ? '' : 'green'}" data-ask="1">${ok}</button></div></div>`;
    d.classList.add('on');
    const done = v => { d.classList.remove('on'); d.onclick = null; res(v); };
    d.onclick = e => { const b = e.target.closest('[data-ask]'); if (b) done(b.dataset.ask === '1'); else if (e.target === d) done(false); };
  });
}
function openSheet(html) { $('#sheet').innerHTML = html; $('#overlay').classList.add('on'); }
function closeSheet() { $('#overlay').classList.remove('on'); S.editing = null; }
$('#overlay').addEventListener('click', e => { if (e.target.id === 'overlay') closeSheet(); });
function shake(el) { if (!el) return; el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

let actx;
function beep(f, d = .1, type = 'triangle', v = .09, w = 0) {
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain(); o.type = type; o.frequency.value = f; g.gain.value = v;
    o.connect(g); g.connect(actx.destination); const t = actx.currentTime + w;
    o.start(t); g.gain.exponentialRampToValueAtTime(.0001, t + d); o.stop(t + d);
  } catch {}
}
const sfx = {
  tap: () => beep(880, .05, 'square', .04),
  ching: () => { beep(1046, .12); beep(1568, .3, 'triangle', .09, .09); },
  bell: () => { beep(1318, .25, 'sine', .1); beep(1760, .35, 'sine', .08, .18); },
  bad: () => beep(180, .3, 'sawtooth', .07),
};
function errMsg(e) {
  const m = String(e?.message || e);
  if (/NET_TIMEOUT|Failed to fetch|Load failed|NetworkError/i.test(m)) return 'เน็ตช้าหรือหลุด ลองใหม่อีกครั้งนะ 📶';
  if (m.includes('NOT_ENOUGH')) return 'เงินใน Wallet ไม่พอ 😢';
  if (m.includes('NO_WALLET')) return 'ไม่พบ Wallet';
  if (m.includes('SHOP_CLOSED')) return 'ร้านปิดแล้ว สั่งไม่ได้ 🔒';
  if (m.includes('OWN_SHOP')) return 'ซื้อของร้านตัวเองไม่ได้นะ 🙅';
  if (m.includes('NOT_BILLING')) return 'ลูกค้ายังไม่ได้กดเรียกเก็บเงิน';
  if (m.includes('PRICE_CHANGED')) return 'เมนูหรือราคาเพิ่งเปลี่ยน ลองสั่งใหม่อีกครั้ง';
  if (m.includes('NOT_ADMIN')) return 'เฉพาะผู้ดูแลเท่านั้น';
  if (m.includes('NO_USER')) return 'ไม่พบสมาชิกนี้ อาจถูกลบไปแล้ว';
  if (m.includes('IS_ADMIN')) return 'บัญชีผู้ดูแลลบไม่ได้';
  if (m.includes('HAS_OTHER_DATA')) return 'ลบไม่ได้ เพราะมีข้อมูลใน ' + m.split('HAS_OTHER_DATA:')[1].trim();
  if (/NOT_YOURS|row-level security/i.test(m)) return 'ทำได้เฉพาะร้านและบัญชีของตัวเอง';
  return 'เกิดข้อผิดพลาด: ' + m;
}

/* ---------------- login ---------------- */
$('#in-name').value = S.me.name || '';
const avatarHtml = (src, fallback = '🙂') => src ? `<img src="${esc(src)}" alt="">` : `<span>${fallback}</span>`;
const renderLoginAvatar = () => { $('#btn-avatar').innerHTML = avatarHtml(S.me.avatar); };
renderLoginAvatar();
$('#btn-avatar').onclick = () => { S.pickFor = 'avatar'; $('#file-pick').click(); };
const buyerAvatar = id => S.wallets.find(w => w.id === id)?.avatar || (id === myWalletId() ? S.me.avatar : null);
document.querySelectorAll('.role').forEach(b => b.onclick = () => {
  const name = $('#in-name').value.trim();
  if (!name) { shake($('#in-name')); return toast('ใส่ชื่อก่อนนะ 😊'); }
  const role = b.dataset.role;
  S.me = { name, role, shop: role === 'seller' ? mySellerShop() : null, avatar: S.me.avatar || null };
  saveMe(); S.store?.updateAccount?.({ name, avatar: S.me.avatar || null }).catch(() => {}); enter();
});
const saveMe = () => localStorage.setItem('nfc_me', JSON.stringify(S.me));
// แตะปุ่มบทบาทมุมขวาบน = สลับ คนขาย ⇄ คนซื้อ ทันที (ร้านที่เปิดอยู่ยังเปิดต่อ)
$('#btn-switch').onclick = async ev => {
  const btn = $('#btn-switch');
  if (S.switching || Date.now() < (S.switchCool || 0)) return;          // กันกดซ้ำระหว่าง/หลังสลับ
  const picked = ev?.target?.closest?.('[data-r]')?.dataset.r;
  if (picked && picked === S.me.role) return;                            // กดฝั่งที่เลือกอยู่แล้ว → ไม่ทำอะไร
  S.switching = true; btn.disabled = true; btn.classList.add('busy');
  try {
    const to = S.me.role === 'seller' ? 'buyer' : 'seller';
    await toRole(to);
    sfx.tap();
    toast(to === 'seller' ? '🧑‍🍳 สลับเป็นคนขายแล้ว' : `🧒 สลับเป็นคนซื้อแล้ว${S.myShopOpen ? ' · ร้านของเรายังเปิดอยู่' : ''}`, 'good');
  } catch (e) { toast(errMsg(e), 'bad'); }
  finally { S.switching = false; S.switchCool = Date.now() + 1200; btn.disabled = false; btn.classList.remove('busy'); }
};
async function toRole(to) {
  if (S.me.role === 'seller') S.myShopOpen = shopLive(S.shop);
  document.querySelectorAll('#btn-switch [data-r]').forEach(el => el.classList.toggle('on', el.dataset.r === to));
  S.me = { ...S.me, role: to, shop: to === 'seller' ? mySellerShop() : null };
  saveMe(); S.cart = {};
  await enter();
}
const openProfile = () => { $('#v-app').classList.remove('on'); $('#v-login').classList.add('on'); };
$('#btn-shops').onclick = () => { S.me.shop = null; saveMe(); S.store.setShop(null); S.cart = {}; S.shop = null; S.loadErr = null; $('#main').scrollTop = 0; render(); refresh(); };

let heartbeatT;
async function enter() {
  $('#mode-line').textContent = 'กำลังเชื่อมต่อ…';
  if (!S.subscribed) { S.subscribed = true; S.store.subscribe(() => refresh()); }
  if (S.me.role === 'seller') {
    S.store.setShop(S.me.shop);
    await S.store.claimShop({ code: S.me.shop, name: `ร้าน NFC ของ${S.me.name}`, ownerName: S.me.name, ownerDevice: deviceId, ownerAvatar: S.me.avatar || null, sendAvatar: avatarChanged() });
    markAvatar();
    clearShop();
    S.myW = await S.store.ensureWallet({ id: myWalletId(), name: 'ลิ้นชักร้าน', role: 'shop' });
    S.tab = 'incoming';
  } else {
    await enterShop(null, true);   // คนซื้อเริ่มที่หน้าเลือกร้านเสมอ
  }
  S.cart = {}; S.seenOrders = null; S.seenTopups = null;
  document.querySelectorAll('#btn-switch [data-r]').forEach(el => el.classList.toggle('on', el.dataset.r === S.me.role));
  show('v-app');   // ปิดหน้าโหลด/หน้าเริ่มต้นทั้งหมด แล้วเปิดแอป
  render();
  clearInterval(heartbeatT);
  heartbeatT = setInterval(() => {
    const mine = mySellerShop();
    if (S.me.role === 'seller' ? S.shop?.is_open : S.myShopOpen) S.store.heartbeat(mine);
  }, 30000);
  await refresh();
  showMode();
  syncPush();
}
// ล้างข้อมูลร้านเดิม → หน้าจอขึ้นโครงของร้านใหม่ทันที ไม่มีเมนูร้านเก่าค้าง
function clearShop() { Object.assign(S, { shop: null, products: [], orders: [], wallets: [], topups: [], jobs: [], loadErr: null }); }
async function enterShop(code, silent) {
  if (code && code === mySellerShop()) { if (!silent) { sfx.bad(); toast('ซื้อของร้านตัวเองไม่ได้นะ 🙅 เลือกร้านอื่น', 'bad'); } code = null; }
  S.me.shop = code || null; saveMe();
  S.store.setShop(S.me.shop);
  clearShop();
  S.tab = 'menu'; S.cat = 'ทั้งหมด'; S.catIdx = 0; S.cart = {}; S.seenOrders = null; S.seenTopups = null;
  const wallet = S.store.ensureWallet({ id: myWalletId(), name: S.me.name, role: 'buyer' }).then(async w => {
    if (w && S.me.role === 'buyer') S.myW = w;
    const got = await claimDaily();
    if (got && code) refresh();
  });
  if (avatarChanged()) wallet.then(() => S.store.setAvatar(myWalletId(), S.me.avatar || null)).then(markAvatar).catch(() => {});   // ส่งรูปเฉพาะตอนเปลี่ยน
  if (!code) await wallet;   // เพิ่งเข้าแอป: ต้องมี Wallet ก่อน · เข้าร้าน: มีแล้ว ทำไปพร้อมกับโหลดร้านได้เลย
  else wallet.catch(e => console.warn('wallet', e));
  if (!silent) { $('#main').scrollTop = 0; render(); await refresh(); }
}
// จำว่ารูปโปรไฟล์นี้ส่งขึ้นไปแล้วหรือยัง (แยกตามกระเป๋า/ร้าน) จะได้ไม่ส่งซ้ำทุกครั้งที่เข้าร้าน
const avatarKey = () => { const a = S.me.avatar || ''; let h = 0; for (let i = 0; i < a.length; i++) h = (h * 31 + a.charCodeAt(i)) | 0; return a.length + '.' + h; };
const avatarSent = () => { try { return JSON.parse(localStorage.getItem('nfc_av_sent') || '{}'); } catch { return {}; } };
const avatarChanged = () => S.me.avatar !== undefined && avatarSent()[myWalletId()] !== avatarKey();
const markAvatar = () => { if (S.me.avatar !== undefined) try { localStorage.setItem('nfc_av_sent', JSON.stringify({ ...avatarSent(), [myWalletId()]: avatarKey() })); } catch {} };
async function syncAvatar() {
  if (S.me.role === 'seller') await S.store.updateShop({ owner_avatar: S.me.avatar || null });
  else await S.store.setAvatar(myWalletId(), S.me.avatar || null);
  markAvatar();
  await refresh();
}
async function claimDaily() {
  try {
    const got = await S.store.claimDaily(myWalletId());
    if (got) { sfx.ching(); setTimeout(() => toast(`🎁 ได้ค่าขนมวันนี้ ${fmt(got)} ฿ แล้ว!`, 'good'), 400); }
    return got;
  } catch (e) { console.warn('daily', e); }
}
setInterval(() => { if (S.me.role === 'buyer' && S.store && myWallet()?.last_daily && myWallet().last_daily < bkkToday()) claimDaily().then(refresh); }, 60000);
async function setShopOpen(open) {
  await S.store.setOpen(open);
  S.myShopOpen = open;
  if (open) { sfx.bell(); toast('🟢 เปิดร้านแล้ว! รอลูกค้าเลย', 'good'); } else toast('🔒 ปิดร้านแล้ว');
  await refresh();
}
function showMode() {
  $('#mode-line').textContent = S.store?.mode === 'cloud'
    ? '☁️ ออนไลน์ผ่าน Supabase – เล่นข้ามเครื่องได้'
    : '💾 โหมดในเครื่อง – สลับบทบาทในเครื่องเดียวกันได้ (ตั้งค่า Supabase ใน config.js เพื่อเล่นข้ามเครื่อง)';
}

/* ---------------- data ---------------- */
let refreshing = null, again = false, runId = 0;
const placeKey = () => S.me.role + ':' + (S.me.shop || '');   // กำลังอยู่ที่ไหน (บทบาท + ร้าน)
async function refresh() {
  if (!S.store) return;
  const key = placeKey();
  if (refreshing === key) { again = true; return; }   // ย้ายร้านแล้ว → ไม่ต้องรอรอบเก่า เริ่มโหลดที่ใหม่ได้เลย
  refreshing = key; again = false;
  const id = ++runId, stale = () => id !== runId || key !== placeKey();   // ผลของรอบเก่า → ทิ้ง ไม่เอามาทับหน้าปัจจุบัน
  try {
    if (S.me.role === 'buyer' && S.shop && isMyShop(S.shop)) { S.me.shop = null; saveMe(); S.store.setShop(null); clearShop(); S.cart = {}; toast('ซื้อของร้านตัวเองไม่ได้นะ 🙅', 'bad'); render(); refresh(); return; }
    if (!inShop()) {
      const [openShops, myW, txns, myAll] = await Promise.all([S.store.listOpenShops(), S.store.getWallet(myWalletId()), S.store.listTxns(myWalletId()),
        S.me.role === 'buyer' ? S.store.listMyOrders(myWalletId()) : []]);
      if (stale()) return;
      Object.assign(S, { openShops, myW, txns, myAll, shop: null, products: [], orders: [], wallets: [], listReady: true });
      S.shopNames ||= {}; openShops.forEach(sh => { S.shopNames[sh.code] = sh.name; });
    } else {
      const seller = S.me.role === 'seller';
      const [shop, products, wallets, orders, txns, myW, topups, jobs, myAll, personalW] = await Promise.all([
        S.store.getShop(), S.store.listProducts(), S.store.listWallets(), S.store.listOrders(), S.store.listTxns(myWalletId()), S.store.getWallet(myWalletId()), S.store.listTopups(), S.store.listJobs(),
        seller ? [] : S.store.listMyOrders(myWalletId()), seller ? S.store.getWallet(buyerWalletId(deviceId)) : null,
      ]);
      if (stale()) return;
      Object.assign(S, { shop, products, wallets, orders, txns, myW, topups, jobs, myAll });
      if (seller) S.personalW = personalW;
      if (shop) { S.shopNames ||= {}; S.shopNames[shop.code] = shop.name; }
      prefetchHd(products); pruneHd(products);
      rememberSplash();
    }
    S.loadErr = shopMissing() ? 'ไม่พบร้านนี้' : null;
    paintPics();   // รูปที่โหลดเสร็จระหว่างรอข้อมูลชุดอื่น
    notifyChanges();
    render(); paintSales();
    if (S.me.role === 'buyer') loadShopInfo();
  } catch (e) {
    if (stale()) return;
    console.error(e); S.loadErr = errMsg(e); toast(errMsg(e), 'bad'); if (inShop() ? !S.shop : !S.listReady) render();
  } finally {
    if (id === runId) { refreshing = null; if (again) { again = false; refresh(); } }
  }
}
const shopMissing = () => inShop() && !S.shop;
function rememberSplash() {   // จำรูป/ชื่อร้านของเราไว้แสดงในหน้าโหลดครั้งหน้า
  const shop = S.shop; if (!shop || shop.picWait || S.me.role !== 'seller') return;
  const sp = JSON.stringify({ logo: shop.logo || null, name: shop.name || '', role: S.me.role });
  if (localStorage.getItem('nfc_splash') !== sp) try { localStorage.setItem('nfc_splash', sp); } catch {}
}
// เอารูปที่โหลดมาแล้วใส่ในข้อมูลที่แสดงอยู่
function paintPics() {
  const st = S.store; if (!st?.withPic) return;
  S.products = S.products.map(p => st.withPic(p)); S.wallets = S.wallets.map(w => st.withAv(w));
  S.openShops = S.openShops.map(sh => st.withLogo(sh)); if (S.shop) S.shop = st.withLogo(S.shop);
  for (const c in S.shopInfo || {}) S.shopInfo[c] = st.withLogo(S.shopInfo[c]);
  S.myW = st.withAv(S.myW); S.personalW = st.withAv(S.personalW);
}
function onPics(kind, ids) {
  const typing = S.drag || S.deferRender || isTyping();
  paintPics(); rememberSplash();
  if (kind === 'p') {   // เติมเฉพาะรูปในการ์ด ไม่วาดทั้งหน้าใหม่ (แถวเมนูไม่กระตุก)
    let all = true;
    ids.forEach(id => {
      const p = product(id), els = document.querySelectorAll(`#main [data-pi="${id}"]`); if (!p) return;
      if (!els.length) all = false;
      els.forEach(el => { el.outerHTML = pic(p); });
      if (S.editing?.id === id && !S.editing.picSet) { S.editing.image = p.image; S.editing.picWait = false; const pv = $('#pv'); if (pv) pv.innerHTML = pic(p); }
      if (Z.pid === id && p.image && $('#zoom-img.nopic')) { $('#zoom-img').src = p.image; $('#zoom-img').classList.remove('nopic', 'wait'); $('#zoom-spin')?.remove(); }
    });
    if (all && !typing && S.shop && PIC_TABS[S.tab]) lastHTML.set($('#main'), `<!--${S.tab}-->` + PIC_TABS[S.tab]());
  }
  render();
}
/* ---------------- notifications ---------------- */
let swReg = null;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').then(r => (swReg = r)).catch(() => {});
navigator.serviceWorker?.addEventListener('message', e => {
  if (e.data?.nfcTab) goTo(e.data.nfcTab, e.data.nfcShop, e.data.nfcRole);
  if (e.data?.nfcPush) { const ok = coversPush(e.data.nfcPush); e.ports[0]?.postMessage(ok); if (ok) refresh(); }
});
// เรื่องนี้หน้าที่เปิดอยู่จะเตือนเองไหม (notifyChanges) ถ้าไม่ เช่น อยู่โหมดคนซื้อแต่มีออเดอร์เข้าร้าน → ให้ขึ้นแจ้งเตือนของระบบ
const coversPush = m => m.role === S.me.role && $('#v-app').classList.contains('on') &&
  (m.role === 'seller' ? !!(S.seenOrders && S.seenTopups) : m.tab === 'wallet' ? !!S.seenTopups && m.shop === S.me.shop : !!S.seenMine);
// ไปแท็บ (และร้าน) ที่แจ้งเตือนชี้ไป
async function goTo(tab, shop, role) {
  if (role && role !== S.me.role && TABS[role]) {
    if (S.switching) return;
    S.switching = true; try { await toRole(role); } catch (e) { return toast(errMsg(e), 'bad'); } finally { S.switching = false; }
  }
  if (S.me.role === 'buyer' && shop && shop !== S.me.shop && !isMyShop(shop)) { await enterShop(shop, true); refresh(); }
  if (TABS[S.me.role]?.some(t => t[0] === tab)) { S.tab = tab; render(); }
}
const canNotify = () => 'Notification' in window;
const notifyOn = () => canNotify() && Notification.permission === 'granted';
async function askNotify() {
  if (!canNotify()) return toast(/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone: เพิ่มแอปลงหน้าจอโฮม แล้วเปิดจากไอคอนก่อน' : 'มือถือ/เบราว์เซอร์นี้ไม่รองรับการแจ้งเตือน', 'bad');
  const p = await Notification.requestPermission();
  if (p === 'granted') { toast('🔔 เปิดการแจ้งเตือนแล้ว', 'good'); notify({ title: 'NFC', body: 'ทดสอบแจ้งเตือน 🔔 ใช้งานได้แล้ว', silent: true }); syncPush(); }
  else toast('ไม่ได้อนุญาตการแจ้งเตือน (เปิดได้ที่ตั้งค่าเบราว์เซอร์)', 'bad');
  render(); refreshSettings();
}
// ลงทะเบียนเครื่องนี้ให้รับแจ้งเตือนตอนปิดแอป (Web Push · SQL อัปเดต 21) ทำเงียบๆ ทุกครั้งที่เข้าแอป บันทึกซ้ำเฉพาะเมื่อเปลี่ยนหรือครบ 7 วัน
let pushBusy = false;
const canPush = () => S.store?.mode === 'cloud' && notifyOn() && 'serviceWorker' in navigator && 'PushManager' in window;
async function syncPush() {
  if (pushBusy || !canPush()) return;
  pushBusy = true;
  try {
    const pm = (await navigator.serviceWorker.ready).pushManager;
    let sub = await pm.getSubscription(), saved = {};
    try { saved = JSON.parse(localStorage.getItem('nfc_push') || '{}'); } catch {}
    if (!(sub && saved.ep === sub.endpoint && saved.who === deviceId && Date.now() - saved.at < 7 * 864e5)) {
      let key = null;
      for (let i = 0; i < 4 && !(key = await S.store.pushKey()); i++) await new Promise(f => setTimeout(f, 4000));   // เพิ่งรัน SQL: รอกุญแจ
      if (!key) return;
      const cur = sub?.options?.applicationServerKey;
      if (cur && btoa(String.fromCharCode(...new Uint8Array(cur))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== key) { await sub.unsubscribe(); sub = null; }
      sub ||= await pm.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await S.store.savePush(sub.toJSON());
      localStorage.setItem('nfc_push', JSON.stringify({ ep: sub.endpoint, who: deviceId, at: Date.now() }));
    }
    if (!S.pushOn) { S.pushOn = true; render(); refreshSettings(); }
  } catch (e) { console.warn('push', e); }   // ยังไม่ได้รัน SQL อัปเดต 21 → เตือนเฉพาะตอนเปิดแอปเหมือนเดิม
  finally { pushBusy = false; }
}
// ออกจากระบบ: เครื่องนี้ต้องไม่ได้รับแจ้งเตือนของบัญชีเดิมอีก
async function dropPush() {
  localStorage.removeItem('nfc_push');
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const work = (async () => {
    const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription(); if (!sub) return;
    await Promise.allSettled([S.store.removePush?.(sub.toJSON()), sub.unsubscribe()]);
  })().catch(() => {});
  await Promise.race([work, new Promise(f => setTimeout(f, 4000))]);
}
// แจ้งเตือนเดียวกันทุกช่องทาง: เสียง + สั่น + ข้อความในแอป + แจ้งเตือนของระบบ (เมื่อไม่ได้ดูแอปอยู่)
async function notify({ title, body, sound = 'bell', kind = 'good', tab, silent, shop, key }) {
  if (!silent) {
    sfx[sound]?.();
    try { navigator.vibrate?.(sound === 'ching' ? [80, 60, 80] : [200, 80, 200]); } catch {}
    toast(body, kind);
  }
  if (!notifyOn() || (!silent && document.visibilityState === 'visible' && document.hasFocus())) return;
  const opts = { body, icon: S.shop?.logo || 'assets/icon-192.png', badge: 'assets/badge.png', tag: 'nfc-' + (key || (tab || 'x') + '-' + Date.now()), data: { tab, shop, role: S.me.role }, vibrate: [200, 80, 200] };
  try { (swReg || await navigator.serviceWorker?.ready)?.showNotification(title, opts) ?? new Notification(title, opts); }
  catch { try { new Notification(title, opts); } catch {} }
}
function notifyBanner() {
  if (!canNotify() || Notification.permission !== 'default' || localStorage.getItem('nfc_notify_skip')) return '';
  return `<div class="banner notify"><span class="big-ico">🔔</span><div class="grow"><b>เปิดการแจ้งเตือน</b><br>
    <small>${S.me.role === 'seller' ? 'รู้ทันทีเมื่อมีออเดอร์ เรียกเก็บเงิน หรือส่งงาน' : 'รู้ทันทีเมื่ออาหารมา จ่ายเงินแล้ว หรือได้ค่าจ้าง'} แม้ปิดแอป</small></div>
    <div class="row" style="flex-wrap:nowrap"><button class="btn sm ghost" data-act="notify-skip">ไว้ก่อน</button><button class="btn sm" data-act="notify-on">เปิด</button></div></div>`;
}

function notifyChanges() {
  if (S.me.role === 'buyer') {   // คนซื้อ: ดูออเดอร์ของเราทุกร้าน ไม่ต้องอยู่ในร้านนั้นก็เตือน
    const snapB = Object.fromEntries((S.myAll || []).map(o => [o.id, o.status]));
    const w = S.seenMine;
    if (w) {
      const ch = st => (S.myAll || []).filter(o => o.status === st && w[o.id] !== st);
      const at = o => o.shop !== S.me.shop ? ` ที่ ${S.shopNames?.[o.shop] || o.shop}` : '';
      ch('served').forEach(o => notify({ key: `o${o.id}-served-b`, title: '🍽 อาหารมาแล้ว!', body: `ออเดอร์ #${o.id}${at(o)} มาแล้ว! ${o.served_at ? 'เก็บเงินอัตโนมัติใน 2 นาที' : 'กด “เรียกเก็บเงิน” ได้เลย'}`, tab: 'myorders', shop: o.shop }));
      ch('paid').forEach(o => notify({ key: `o${o.id}-paid-b`, title: '✅ จ่ายเงินแล้ว', body: `จ่ายเงินออเดอร์ #${o.id}${at(o)} แล้ว ขอบคุณค่ะ`, sound: 'ching', tab: 'myorders', shop: o.shop }));
      ch('cancelled').filter(o => w[o.id] && !tapCancel.has(o.id)).forEach(o => notify({ key: `o${o.id}-cancelled-b`, title: '✖️ ออเดอร์ถูกยกเลิก', body: `ร้านยกเลิกออเดอร์ #${o.id}${at(o)}`, sound: 'bad', kind: 'bad', tab: 'myorders', shop: o.shop }));
    }
    S.seenMine = snapB;
  }
  if (!inShop()) return;
  const snap = Object.fromEntries(S.orders.map(o => [o.id, o.status]));
  const was = S.seenOrders;
  if (was) {
    const changed = st => S.orders.filter(o => o.status === st && was[o.id] !== st);
    if (S.me.role === 'seller') {
      const fresh = changed('ordered').filter(o => !was[o.id]);
      changed('billing').forEach(o => notify({ key: `o${o.id}-billing-s`, title: '🧾 เรียกเก็บเงิน', body: `${o.buyer_name} เรียกเก็บเงิน ${fmt(o.total)} ฿`, sound: 'ching', tab: 'incoming' }));
      changed('paid').filter(o => was[o.id] && !tapPaid.has(o.id)).forEach(o => notify({ key: `o${o.id}-paid-s`, title: '✅ รับเงินอัตโนมัติแล้ว', body: `รับเงิน ${fmt(o.total)} ฿ จาก ${o.buyer_name} (#${o.id}) เข้าร้านแล้ว`, sound: 'ching', tab: 'incoming' }));
      changed('cancelled').filter(o => was[o.id] && !tapCancel.has(o.id)).forEach(o => notify({ key: `o${o.id}-cancelled-s`, title: '✖️ ออเดอร์ถูกยกเลิก', body: `ออเดอร์ #${o.id} ของ ${o.buyer_name} ถูกยกเลิกแล้ว ไม่ต้องทำ`, sound: 'bad', kind: 'bad', tab: 'incoming' }));
      fresh.forEach(o => notify({ key: `o${o.id}-ordered-s`, title: '🛎 ออเดอร์ใหม่!', body: `${o.buyer_name}: ${o.items.map(i => `${i.name}×${i.qty}`).join(', ')}`, tab: 'incoming' }));
    }
  }
  S.seenOrders = snap;
  const tsnap = Object.fromEntries((S.topups || []).map(t => [t.id, t.status]));
  if (S.seenTopups) {
    if (S.me.role === 'seller') {
      pendingTopups().filter(t => !S.seenTopups[t.id]).forEach(t => notify({ key: `t${t.id}-pending`, title: '💪 มีงานส่งตรวจ', body: `${t.buyer_name} ทำงานเสร็จ: ${t.note || ''}`, tab: 'incoming' }));
    } else {
      myTopups().filter(t => t.status !== 'pending' && S.seenTopups[t.id] === 'pending').forEach(t => t.status === 'approved'
        ? notify({ key: `t${t.id}-approved`, title: '🎉 ได้ค่าจ้างแล้ว!', body: `ได้ค่าจ้าง ${fmt(t.amount)} ฿ แล้ว! เก่งมาก`, sound: 'ching', tab: 'wallet' })
        : notify({ key: `t${t.id}-rejected`, title: '💪 ลองอีกทีนะ', body: 'คนขายบอกว่างานยังไม่เสร็จ ลองทำอีกทีนะ 💪', sound: 'bad', kind: 'bad', tab: 'wallet' }));
    }
  }
  S.seenTopups = tsnap;
}

/* ---------------- เก็บเงินอัตโนมัติหลังเสิร์ฟ 2 นาที ---------------- */
// ฐานข้อมูลเป็นคนตัดสินเวลาและตัดเงิน แอปแค่เรียกเมื่อครบเวลา (ฝั่งไหนเปิดอยู่ก็เรียกได้ ปิดทั้งคู่ → เก็บตอนเปิดครั้งถัดไป)
const tapPaid = new Set(), tapCancel = new Set(), autoNext = new Map(), autoPoor = new Set();
let autoBusy = false;
const dueAt = o => o.served_at && (o.status === 'served' || o.status === 'billing') ? new Date(o.served_at).getTime() + AUTO_PAY_MS : 0;
function dueText(o) {   // ตัวเลขนับถอยหลังเติมทีหลังใน paintDue → HTML คงเดิม จอไม่วาดใหม่ทุกวินาที
  if (!dueAt(o)) return '';
  return autoPoor.has(o.id) ? 'เงินไม่พอ ระบบจะเก็บให้เมื่อเงินพอ' : `<span data-due="${dueAt(o)}"></span>`;
}
function paintDue() {
  document.querySelectorAll('#main [data-due]').forEach(el => {
    const s = Math.min(AUTO_PAY_MS / 1000, Math.ceil((+el.dataset.due - Date.now()) / 1000));
    setText(el, s > 0 ? `เก็บเงินอัตโนมัติใน ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : 'กำลังเก็บเงิน…');
  });
}
async function autoPay() {
  if (autoBusy || !S.store || !S.me.role) return;
  const now = Date.now(), mine = S.me.role === 'seller' ? S.orders : [...S.orders, ...(S.myAll || [])].filter(o => o.buyer_id === myWalletId());
  const ids = [...new Set(mine.filter(o => dueAt(o) && dueAt(o) <= now && (autoNext.get(o.id) || 0) <= now).map(o => o.id))];
  if (!ids.length) return;
  autoBusy = true;
  let changed = false;
  try {
    for (const id of ids) {
      autoNext.set(id, Date.now() + 30000);   // ไม่สำเร็จ → ลองใหม่อีก 30 วินาที
      try {
        const left = await S.store.autoPay(id);
        if (left > 0) { autoNext.set(id, Date.now() + left * 1000); continue; }   // นาฬิกาเครื่องนี้เร็วกว่าฐานข้อมูล
        if (left < 0) { if (!autoPoor.has(id)) { autoPoor.add(id); changed = true; } }
        else { autoPoor.delete(id); changed = true; }
      } catch (e) { console.warn('autopay', id, e); }
    }
  } finally { autoBusy = false; }
  if (changed) refresh();
}
setInterval(() => { paintDue(); autoPay(); }, 1000);

/* ---------------- render shell ---------------- */
const TABS = {
  buyer: [['menu', '🍗', 'เมนู'], ['myorders', '🧾', 'ออเดอร์'], ['jobs', '💪', 'งาน'], ['wallet', '👛', 'ฉัน']],
  seller: [['incoming', '🛎', 'ออเดอร์'], ['manage', '🍽', 'เมนู'], ['jobs', '💪', 'งาน'], ['shopinfo', '🏪', 'ร้าน']],
};
// เขียน DOM เฉพาะเมื่อเนื้อหาเปลี่ยนจริง (กันจอกะพริบตอนรีเฟรชข้อมูลอัตโนมัติ)
const lastHTML = new WeakMap();
function setHTML(el, html) {
  if (lastHTML.get(el) === html) return false;
  lastHTML.set(el, html); el.innerHTML = html; return true;
}
const setText = (el, t) => { if (el.textContent !== t) el.textContent = t; };
const setSrc = (el, src) => { if (el.getAttribute('src') !== src) el.setAttribute('src', src); };
function render() {
  if (S.drag) { S.renderLater = true; return; }   // กำลังลากเรียงเมนู → รอวางก่อน
  if (!S.me.role || (inShop() && !S.tab)) return;
  $('#btn-shops').hidden = !(S.me.role === 'buyer' && S.me.shop);
  if (!inShop()) {
    setText($('#shop-name'), 'เลือกร้านที่เปิดอยู่');
    $('#logo-wrap').className = 'top-logo-wrap';
    setSrc($('#brand-logo'), S.me.avatar || 'assets/favicon.png');   // ยังไม่ได้เข้าร้าน → รูปโปรไฟล์ของผู้ใช้
    setText($('#wallet-bal'), fmtShort(myWallet()?.balance) + ' ฿');
    setHTML($('#tabs'), '');
    setHTML($('#main'), S.listReady ? vShops() : waiting());
    return;
  }
  setText($('#shop-name'), S.shop?.name || S.shopNames?.[S.me.shop] || 'กำลังเข้าร้าน…');
  $('#logo-wrap').className = 'top-logo-wrap ' + (!S.shop ? '' : shopLive(S.shop) ? 'live' : 'off');
  setSrc($('#brand-logo'), S.shop?.logo || (!S.shop || S.shop.picWait) && S.openShops.find(x => x.code === S.me.shop)?.logo || 'assets/favicon.png');
  setText($('#wallet-bal'), fmtShort(myWallet()?.balance) + ' ฿');
  const pending = S.orders.filter(o => o.status === 'ordered' || o.status === 'billing').length;
  const jobsDot = S.me.role === 'seller' ? pendingTopups().length : 0;
  const myActive = S.orders.filter(o => o.buyer_id === myWalletId() && UNPAID.includes(o.status));   // เฉพาะร้านนี้
  const myReady = myActive.length, myHot = myActive.some(o => o.status === 'served');
  const tabs = TABS[S.me.role], ti = Math.max(0, tabs.findIndex(t => t[0] === S.tab));
  setHTML($('#tabs'), '<i class="bubble" aria-hidden="true"></i>' + tabs.map(([id, emo, label]) => {
    const dot = (id === 'incoming' && pending) ? pending : (id === 'myorders' && myReady) ? myReady : (id === 'jobs' && jobsDot) ? jobsDot : 0;
    return `<button data-tab="${id}" aria-label="${label}"><span class="ic">${emo}</span><span class="lb">${label}</span>${dot ? `<i class="dot${id === 'myorders' && !myHot ? ' calm' : ''}">${dot}</i>` : ''}</button>`;
  }).join(''));
  const tb = $('#tabs'); tb.style.setProperty('--n', tabs.length); tb.style.setProperty('--i', ti);   // วงกลมเลื่อนไปแท็บที่เลือก
  tb.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  const badge = S.me.role === 'seller' ? pending + jobsDot : myReady;
  const title = (badge ? `(${badge}) ` : '') + 'NFC – ' + (S.shop?.name || 'ร้านจำลอง'); if (document.title !== title) document.title = title;
  if (!TABS[S.me.role].some(t => t[0] === S.tab)) S.tab = TABS[S.me.role][0][0];
  if (!S.shop) { setHTML($('#main'), waiting()); return; }   // ยังโหลดไม่เสร็จ → โครงการ์ดสีเทา หรือปุ่มลองใหม่
  const views = { menu: vMenu, myorders: vMyOrders, wallet: vWallet, jobs: S.me.role === 'seller' ? vJobsSeller : vJobsBuyer, incoming: vIncoming, manage: vManage, shopinfo: vShopInfo };
  const main = $('#main'), y = main.scrollTop;
  // กำลังพิมพ์อยู่ → ยังไม่วาดหน้าใหม่ (ไม่งั้นข้อความ/คีย์บอร์ดหาย) รอพิมพ์เสร็จค่อยวาด
  if (isTyping()) { S.deferRender = true; return; }
  S.deferRender = false;
  const html = `<!--${S.tab}-->` + views[S.tab]();
  const opened = {}; main.querySelectorAll('details[data-key]').forEach(d => (opened[d.dataset.key] = d.open));   // จำส่วนที่พับ/เปิดไว้
  if (!setHTML(main, html)) return;                       // เนื้อหาเหมือนเดิม → ไม่แตะหน้าจอเลย
  main.querySelectorAll('details[data-key]').forEach(d => { if (d.dataset.key in opened) d.open = opened[d.dataset.key]; });
  if (S.tab === 'menu') setupCarousels();
  if (S.tab === 'wallet') mountWallet(); else if (sales.host === 'tab') sales.host = null;
  for (const [id, val] of Object.entries(S.dirty)) { const el = main.querySelector('#' + id); if (el) el.value = val; }
  main.scrollTop = y;
  paintDue();
}
S.dirty = {};
const isTyping = () => { const ae = document.activeElement; return !!ae && $('#main').contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName) && ae.type !== 'checkbox'; };
const clearDirty = (...ids) => ids.forEach(id => delete S.dirty[id]);
$('#main').addEventListener('input', e => { if (e.target.id && e.target.type !== 'checkbox' && e.target.tagName !== 'SELECT') S.dirty[e.target.id] = e.target.value; });
$('#main').addEventListener('focusout', () => setTimeout(() => { if (S.deferRender && !isTyping()) render(); }, 200));
$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]'); if (!b) return;
  S.tab = b.dataset.tab; S.dirty = {}; document.activeElement?.blur?.(); $('#main').scrollTop = 0; render();
});
$('#wallet-chip').onclick = () => { if (!inShop()) return S.me.role ? salesSheet('wallet') : null; S.tab = S.me.role === 'seller' ? 'shopinfo' : 'wallet'; render(); };

// เมนูลูกค้า: จัดกลุ่มตามหมวด (เรียงตามลำดับที่คนขายเพิ่ม) ในแต่ละหมวดของที่ยังขายอยู่มาก่อน ของหมดไว้ท้าย
function menuGroups() {
  const groups = new Map();
  S.products.forEach(p => { const c = p.category || 'ทั่วไป'; if (!groups.has(c)) groups.set(c, []); groups.get(c).push(p); });
  return [...groups].map(([cat, items]) => ({ cat, items: items.sort((a, b) => (b.available ? 1 : 0) - (a.available ? 1 : 0)) }))
    .sort((a, b) => (b.items.some(p => p.available) ? 1 : 0) - (a.items.some(p => p.available) ? 1 : 0));   // หมวดที่หมดทั้งหมวดไว้ท้ายสุด
}
// ดร็อปดาวน์เลือกหมวด (ค้างด้านบน) → เลื่อนไปที่หมวดนั้น
function catChips(groups) {
  if (groups.length < 2) return '';
  return `<div class="catbar sticky"><span>📂 หมวด</span>
    <select id="cat-select" aria-label="เลือกหมวด">${groups.map((g, i) =>
      `<option value="${i}" ${i === (S.catIdx || 0) ? 'selected' : ''}>${esc(g.cat)} (${g.items.length})</option>`).join('')}</select></div>`;
}
// แต่ละหมวดเป็นแถวเลื่อนวนอัตโนมัติ (ซ้าย→ขวา) และปัดดูเองได้
function groupedMenu(groups) {
  return groups.map((g, i) => {
    const cards = g.items.map(p => prodCard(p, S.cart)).join('');
    return `<section class="catsec" id="cat-${i}">
      <h3 class="cathead">${esc(g.cat)} <small>${g.items.filter(p => p.available).length}/${g.items.length} เมนู</small></h3>
      <div class="carousel" data-ci="${i}"><div class="track"><div class="set">${cards}</div><div class="set dup" aria-hidden="true">${cards}</div></div></div></section>`;
  }).join('');
}
function jumpToCat(i) {
  const main = $('#main'), sec = $('#cat-' + i); if (!sec) return;
  const bar = main.querySelector('.catbar');
  S.catIdx = i; S.jumping = Date.now();
  const top = main.scrollTop + sec.getBoundingClientRect().top - main.getBoundingClientRect().top - (bar?.offsetHeight || 0) + 4;
  main.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}
document.addEventListener('change', e => { if (e.target.id === 'cat-select') { jumpToCat(+e.target.value); e.target.blur(); } });
// เลื่อนดูเมนูแล้วดร็อปดาวน์เปลี่ยนตามหมวดที่กำลังดู
$('#main').addEventListener('scroll', () => {
  if (S.tab !== 'menu' || Date.now() - (S.jumping || 0) < 800) return;
  const main = $('#main'), bar = main.querySelector('.catbar'); if (!bar) return;
  const line = bar.getBoundingClientRect().bottom + 20;
  let cur = 0; main.querySelectorAll('.catsec').forEach((sec, i) => { if (sec.getBoundingClientRect().top <= line) cur = i; });
  if (cur !== S.catIdx) { S.catIdx = cur; const sel = $('#cat-select'); if (sel) sel.value = cur; }
}, { passive: true });

/* ---- carousel: เลื่อนวนเอง, ปัด/ลากดูเองได้, ปล่อยมือ 3 วิแล้ววนต่อ ---- */
const CAR_SPEED = 7;            // px ต่อวินาที (ช้าๆ อ่านทัน)
const CAR_RESUME_MS = 3000;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
S.carPos = {};
function setupCarousels() {
  document.querySelectorAll('#main .carousel').forEach(el => {
    const set = el.querySelector('.set'), dup = el.querySelector('.dup');
    el._half = set.offsetWidth + parseFloat(getComputedStyle(el.querySelector('.track')).columnGap || 0);
    if (set.offsetWidth <= el.clientWidth + 4) { dup.remove(); el.classList.add('static'); return; }   // พอดีจอแล้ว ไม่ต้องวน
    el._pos = Math.min(S.carPos[el.dataset.ci] ?? el._half - 1, el._half - 1);   // เริ่มจากชุดที่ 2 เพื่อให้ไหลไปทางขวาได้ทันที
    el._track = el.querySelector('.track');
    carApply(el);   // ตั้งตำแหน่งเอง ไม่นับเป็นการปัดของผู้ใช้
    const hold = () => { el._pauseUntil = Date.now() + CAR_RESUME_MS; if (el._frac) { el._frac = 0; el._track.style.transform = ''; } };
    ['pointerdown', 'touchstart', 'wheel'].forEach(ev => el.addEventListener(ev, hold, { passive: true }));
    el.addEventListener('scroll', () => {
      if (Math.abs(el.scrollLeft - el._applied) < 1.5) return;   // เป็นการเลื่อนอัตโนมัติของเราเอง
      hold();
      if (el.scrollLeft >= el._half) el.scrollLeft -= el._half;        // ปัดไปทางขวาจนสุด → วนกลับ
      else if (el.scrollLeft <= 0) el.scrollLeft += el._half;          // ปัดย้อนจนสุด → วนกลับ
      el._pos = el.scrollLeft; el._applied = el.scrollLeft; S.carPos[el.dataset.ci] = el._pos;
    }, { passive: true });
  });
}
let carLast = 0;
let carFocus = null, carFocusAt = 0;
// เลื่อนแบบนุ่ม: ส่วนจำนวนเต็มใช้ scrollLeft ส่วนเศษพิกเซลใช้ transform (scrollLeft ปัดเศษทิ้ง ทำให้กระตุกตอนเลื่อนช้า)
function carApply(el) {
  const base = Math.floor(el._pos), frac = el._pos - base;
  el._applied = base;
  if (el.scrollLeft !== base) el.scrollLeft = base;
  el._frac = frac;
  el._track.style.transform = frac ? `translate3d(${(-frac).toFixed(3)}px,0,0)` : '';
}
function carTick(t) {
  const dt = Math.min(0.05, (t - (carLast || t)) / 1000); carLast = t;
  if (!reduceMotion && S.tab === 'menu') {
    const now = Date.now();
    if (now - (carFocusAt || 0) > 250) {   // หาแถวหมวดที่อยู่กลางจอ (โฟกัส) ทุก 0.25 วินาที
      carFocusAt = now;
      const m = $('#main').getBoundingClientRect(), mid = m.top + m.height * 0.45;
      let best = null, bd = Infinity;
      document.querySelectorAll('#main .carousel').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.bottom < m.top || r.top > m.bottom) return;
        const d = Math.abs((r.top + r.bottom) / 2 - mid);
        if (d < bd) { bd = d; best = el; }
      });
      carFocus = best;
      document.querySelectorAll('#main .carousel').forEach(el => el.classList.toggle('focus', el === best));
    }
    document.querySelectorAll('#main .carousel:not(.static)').forEach(el => {
      if (el !== carFocus) return;   // เลื่อนเฉพาะหมวดที่โฟกัสอยู่
      if ((el._pauseUntil || 0) > now || !el._half) return;
      el._pos = (el._pos - CAR_SPEED * dt + el._half) % el._half;   // เมนูไหลจากซ้ายไปขวา
      carApply(el); S.carPos[el.dataset.ci] = el._pos;
    });
  }
  requestAnimationFrame(carTick);
}
requestAnimationFrame(carTick);
const visibleProducts = () => S.products.filter(p => S.cat === 'ทั้งหมด' || (p.category || 'ทั่วไป') === S.cat)
  .sort((a, b) => (b.available ? 1 : 0) - (a.available ? 1 : 0));
function prodCard(p, cart) {
  const q = cart[p.id] || 0;
  return `<button class="prod ${p.available ? '' : 'off'}" data-add="${p.id}">
    <div class="pic">${pic(p)}</div>
    <div class="info"><div class="nm">${esc(p.name)}</div><div class="pr">${fmt(p.price)} ฿</div></div>
    ${q ? `<span class="qty">${q}</span>` : ''}</button>`;
}

/* ================= BUYER ================= */
// สรุปออเดอร์ค้างของเรา แยกตามร้าน
async function loadShopInfo() {   // ชื่อ/โลโก้ของร้านที่เรามีออเดอร์ค้าง (รวมร้านที่ปิดแล้ว)
  S.shopInfo ||= {};
  const need = [...new Set((S.myAll || []).filter(o => UNPAID.includes(o.status)).map(o => o.shop))].filter(c => !S.shopInfo[c]);
  if (!need.length) return;
  try { (await S.store.getShopsInfo(need)).forEach(sh => { S.shopInfo[sh.code] = sh; S.shopNames ||= {}; S.shopNames[sh.code] = sh.name; }); render(); } catch {}
}
function myPendingByShop() {
  const by = {};
  (S.myAll || []).filter(o => UNPAID.includes(o.status)).forEach(o => {
    const g = by[o.shop] ||= { served: 0, cooking: 0, billing: 0, total: 0 };
    g[o.status === 'served' ? 'served' : o.status === 'billing' ? 'billing' : 'cooking']++; g.total += o.total;
  });
  return by;
}
function orderTag(g) {
  if (!g) return '';
  const parts = [g.served && `🍽 มาแล้ว ${g.served}`, g.billing && `🧾 รอรับเงิน ${g.billing}`, g.cooking && `🍳 กำลังทำ ${g.cooking}`].filter(Boolean);
  return `<span class="ordtag ${g.served ? 'hot' : ''}">${parts.map(x => `<i>${x}</i>`).join('')}<i class="sum">${fmt(g.total)} ฿</i></span>${g.served ? '<span class="billcta">🧾 กดเรียกเก็บเงิน</span>' : ''}`;
}
const PIC_TABS = { menu: () => vMenu(), manage: () => vManage() };   // หน้าที่มีรูปเมนู
const waiting = () => S.loadErr ? `<div class="empty"><div class="big">📡</div>โหลดข้อมูลร้านไม่สำเร็จ<br><small>${esc(S.loadErr)}</small><br><button class="btn sm" data-act="retry">ลองใหม่</button></div>` : skeleton();
function skeleton() {
  return `<div class="sk"><div class="sk-bar"></div><div class="sk-grid">${'<div class="sk-card"><i></i><b></b><s></s></div>'.repeat(4)}</div></div>`;
}
function vShops() {
  const by = myPendingByShop();
  const shops = S.openShops.filter(sh => !isMyShop(sh))
    .sort((a, b) => (!!by[b.code] - !!by[a.code]) || ((by[b.code]?.served || 0) - (by[a.code]?.served || 0)) || a.name.localeCompare(b.name, 'th'));
  const openCodes = new Set(shops.map(s => s.code));
  const closedWithOrders = Object.keys(by).filter(c => !openCodes.has(c));
  const card = (sh, open) => `
      <button class="shopcard${by[sh.code] ? ' has-order' : ''}${by[sh.code]?.served ? ' hot' : ''}${open ? '' : ' closed'}" ${by[sh.code] && (!open || by[sh.code].served) ? `data-goorder="${esc(sh.code)}"` : `data-shop="${esc(sh.code)}"`}>
        <div class="thumb"><img src="${esc(sh.logo || 'assets/icon-192.png')}" alt=""></div>
        <div class="body"><b>${esc(sh.name || sh.code)}</b>
          ${by[sh.code] ? orderTag(by[sh.code]) : `<small class="owner">${sh.owner_avatar ? `<img class="mini-av" src="${esc(sh.owner_avatar)}" alt="">` : '🧑‍🍳'} ${esc(sh.owner_name || 'คนขาย')} · ${sh.menu_count} เมนู</small>`}</div>
        ${open ? `<span class="openpill">🟢 เปิด${sh.sched_on ? `<br><small>ถึง ${hm(sh.sched_close)}</small>` : ''}</span>` : '<span class="closedpill">🔴 ปิด</span>'}</button>`;
  return `<div class="hello-row"><p class="hello">👋 ${esc(S.me.name)}</p><button class="btn sm soft" data-act="sheet-history">📜 ประวัติ Wallet</button><button class="btn sm soft" data-act="my-shop">🧑‍🍳 ร้านของฉัน</button></div>
    <h4 class="shops-h">🏪 ร้านที่เปิดอยู่ <span class="count">${shops.length}</span></h4>
    ${shops.length ? `<div class="list">${shops.map(sh => card(sh, true)).join('')}</div>`
      : `<div class="empty"><div class="big wait">🏪</div>ยังไม่มีร้านเปิด<br>รอคนขายกด “เปิดร้าน” แล้วร้านจะขึ้นตรงนี้เอง</div>`}
    ${closedWithOrders.length ? `<h4 class="shops-h">🧾 ออเดอร์ค้างที่ร้านปิดแล้ว</h4><div class="list">${closedWithOrders.map(c => card(S.shopInfo?.[c] || { code: c, name: S.shopNames?.[c] || c }, false)).join('')}</div>` : ''}`;
}
function closedBanner() {
  return shopLive(S.shop) ? '' : `<div class="banner closed">🔒 ร้านนี้ปิดแล้ว สั่งซื้อไม่ได้ <button class="btn sm ghost" data-act="pick-shop">เลือกร้านอื่น</button></div>`;
}
function vMenu() {
  const n = cartCount(S.cart);
  const groups = menuGroups();
  if ((S.catIdx || 0) >= groups.length) S.catIdx = 0;
  return `${closedBanner()}${catChips(groups)}
    ${S.products.length ? (isWide()
        ? `<div class="pos"><div>${groupedMenu(groups)}</div><div class="ticket sidecart">${cartContent(true)}</div></div>`
        : groupedMenu(groups))
      : `<div class="empty"><div class="big">🍽️</div>ร้านยังไม่มีเมนู รอคนขายเพิ่มก่อนนะ<br><button class="btn sm soft" data-act="pick-shop">ดูร้านอื่น</button></div>`}
    ${n && !isWide() ? `<div class="cartbar"><div class="grow">🛒 ${n} ชิ้น<br><b>${fmt(cartTotal(S.cart))} ฿</b></div>
      <button class="btn green" data-act="open-cart">ดูตะกร้า & สั่ง</button></div>` : ''}`;
}
const isWide = () => window.matchMedia('(min-width: 1000px)').matches;
const myUnpaid = () => S.orders.filter(o => o.buyer_id === myWalletId() && UNPAID.includes(o.status)).reduce((a, o) => a + o.total, 0);
// ยอดค้างจ่ายทุกร้าน: Wallet ใบเดียวใช้ทุกร้าน จึงต้องหักทั้งหมดก่อนให้สั่งเพิ่ม (กติกาเดียวกับฐานข้อมูล)
const myUnpaidAll = () => [...new Map([...S.orders, ...(S.myAll || [])].filter(o => o.buyer_id === myWalletId()).map(o => [o.id, o])).values()].filter(o => UNPAID.includes(o.status)).reduce((a, o) => a + o.total, 0);
function cartContent(inline) {
  const lines = Object.entries(S.cart).filter(([, q]) => q > 0);
  const total = cartTotal(S.cart), bal = myWallet()?.balance || 0, unpaid = myUnpaidAll(), after = bal - unpaid - total;
  if (inline && !lines.length) return `<b>🛒 ตะกร้าของฉัน</b><p class="muted">แตะเมนูทางซ้ายเพื่อใส่ตะกร้า</p>
    <div class="row"><span class="grow">👛 เงินใน Wallet</span><b>${fmt(bal)} ฿</b></div>`;
  return `${inline ? '<b>🛒 ตะกร้าของฉัน</b>' : '<h2>🛒 ตะกร้าของฉัน</h2>'}
    <div class="list cartlines">${lines.map(([id, q]) => { const p = product(+id); return `
      <div class="item"><div class="thumb">${pic(p)}</div><div class="body"><b>${esc(p.name)}</b><small>${fmt(p.price)} ฿</small></div>
      <div class="stepper"><button data-cart="${id}" data-d="-1">−</button><b>${q}</b><button data-cart="${id}" data-d="1">+</button></div></div>`; }).join('')}</div>
    <div class="ticket sum" style="margin-top:12px">
      <div class="row"><span class="grow">ยอดรวม</span><b>${fmt(total)} ฿</b></div>
      <div class="row"><span class="grow">👛 เงินใน Wallet</span><span>${fmt(bal)} ฿</span></div>
      ${unpaid ? `<div class="row"><span class="grow">ยอดที่ยังไม่ได้จ่าย</span><span>−${fmt(unpaid)} ฿</span></div>` : ''}
      <div class="row"><span class="grow">คงเหลือหลังจ่าย</span><b class="${after < 0 ? 'amt-minus' : 'amt-plus'}">${fmt(after)} ฿</b></div>
    </div>
    ${after < 0 ? `<p class="amt-minus">เงินไม่พอ ไป “ทำงานแลกเงิน” ที่แท็บ Wallet ก่อนนะ 💪</p>` : ''}
    <div class="row" style="margin-top:12px">
      ${inline ? '<button class="btn ghost" data-act="clear-cart">ล้าง</button>' : '<button class="btn ghost" data-act="close">เลือกต่อ</button>'}
      <button class="btn green grow" data-act="pay" ${after < 0 || !lines.length || !shopLive(S.shop) ? 'disabled' : ''}>สั่งเลย</button>
    </div>
    <p class="muted" style="font-size:13px;text-align:center">ยังไม่ตัดเงินตอนนี้ · จ่ายหลังอาหารมาแล้ว</p>`;
}
function cartSheet() { openSheet(cartContent(false)); }
async function payCart() {
  if (S.paying) return;
  const items = Object.entries(S.cart).filter(([, q]) => q > 0).map(([id, q]) => {
    const p = product(+id); return { id: p.id, name: p.name, price: p.price, qty: q, emoji: p.emoji };
  });
  const total = items.reduce((s, i) => s + i.price * i.qty, 0);
  const list = items.map(i => `<div class="ask-line"><span>${esc(i.name)} ×${i.qty}</span><b>${fmt(i.price * i.qty)} ฿</b></div>`).join('');
  if (!(await ask(`${list}<div class="ask-line total"><span>รวม</span><b>${fmt(total)} ฿</b></div><small>ยังไม่ตัดเงิน จ่ายหลังอาหารมาแล้ว</small>`,
    { title: 'ยืนยันการสั่ง', ok: 'สั่งเลย', cancel: 'แก้ไข' }))) return;
  S.paying = true;
  try {
    const oid = await S.store.placeOrder({ buyerId: myWalletId(), buyerName: S.me.name, items, total });
    S.tab = 'myorders';
    S.cart = {}; sfx.ching();
    openSheet(receipt(oid, items, total, 'สั่งแล้ว! รอคนขายทำอาหารนะ 🍳<br>ทานเสร็จแล้วกด “เรียกเก็บเงิน”'));
    await refresh();
  } catch (e) { sfx.bad(); toast(errMsg(e), 'bad'); }
  finally { S.paying = false; }
}
function receipt(oid, items, total, note) {
  return `<div class="receipt"><div class="big">🧾</div><div>ออเดอร์</div><div class="no">#${oid}</div>
    <p class="muted">${note}</p>
    <table>${items.map(i => `<tr><td>${esc(i.emoji || '')} ${esc(i.name)} ×${+i.qty || 0}</td><td>${fmt(i.price * i.qty)}</td></tr>`).join('')}
    <tr><td><b>รวม</b></td><td><b>${fmt(total)} ฿</b></td></tr></table>
    <p class="muted" style="font-size:12px">* เงินจำลอง ไม่มีการจ่ายเงินจริง</p></div>
    <button class="btn block" style="margin-top:12px" data-act="close">ตกลง</button>`;
}
function orderCard(o, actions = '') {
  const hot = (o.status === 'served' && S.me.role === 'buyer') || (o.status === 'billing' && S.me.role === 'seller');
  return `<div class="order ${o.status} ${hot ? 'pulse' : ''}">
    <div class="head"><div class="buyer">${o.buyer_id ? `<span class="avatar sm">${avatarHtml(buyerAvatar(o.buyer_id), '🧒')}</span>` : '<span class="avatar sm"><span>💵</span></span>'}
      <b>#${o.id} ${esc(o.buyer_name)}</b><small class="muted">${timeStr(o.created_at)}</small></div><span class="status ${o.status}">${STATUS[o.status]}</span></div>
    <div class="items-line"><span>${o.items.map(i => `${esc(i.name)}×${i.qty}`).join(' · ')}</span><b>${fmt(o.total)} ฿</b></div>
    ${S.me.role === 'buyer' && o.status !== 'cancelled' ? steps(o.status) : ''}
    ${S.me.role === 'seller' && UNPAID.includes(o.status) ? `<div class="wait ${waitMin(o) >= 5 ? 'late' : ''}">⏱ รอ ${waitMin(o) < 1 ? 'ไม่ถึง 1' : waitMin(o)} นาที${dueAt(o) ? ' · ' + dueText(o) : ''}</div>` : ''}
    ${S.me.role === 'buyer' && dueAt(o) ? `<div class="wait">⏱ ${dueText(o)}</div>` : ''}
    ${actions ? `<div class="row acts">${actions}</div>` : ''}</div>`;
}
const waitMin = o => Math.floor((Date.now() - new Date(o.created_at).getTime()) / 60000);
function steps(st) {   // แถบขั้นตอนออเดอร์ของลูกค้า
  const L = ['สั่งแล้ว', 'กำลังทำ', 'อาหารมาแล้ว', 'จ่ายแล้ว'];
  const at = PAID.includes(st) ? 3 : st === 'billing' ? 2.5 : st === 'served' ? 2 : 1;
  return `<ol class="steps">${L.map((l, i) => `<li class="${i < at ? 'done' : ''} ${Math.floor(at) === i ? 'now' : ''}"><i></i><span>${l}</span></li>`).join('')}</ol>`;
}
const foldList = (title, list) => list.length ? `<details class="fold" data-key="${esc(title)}"><summary>${title} (${list.length})</summary><div class="list orders-grid">${list.map(o => orderCard(o)).join('')}</div></details>` : '';
function otherShopsStrip() {
  const by = myPendingByShop(); delete by[S.me.shop];
  const codes = Object.keys(by); if (!codes.length) return '';
  return `<div class="others"><small class="muted">ออเดอร์ที่ร้านอื่น</small>${codes.map(c => {
    const info = S.shopInfo?.[c] || S.openShops?.find(s => s.code === c) || {};
    return `<button class="other-row${by[c].served ? ' hot' : ''}" data-goorder="${esc(c)}"><img src="${esc(info.logo || 'assets/icon-192.png')}" alt=""><span class="grow"><b>${esc(info.name || S.shopNames?.[c] || c)}</b>${orderTag(by[c])}</span><span class="go">›</span></button>`;
  }).join('')}</div>`;
}
function vMyOrders() {
  const mine = S.orders.filter(o => o.buyer_id === myWalletId());
  if (!mine.length) return `${notifyBanner()}<div class="empty"><div class="big">🧾</div>ยังไม่มีออเดอร์ที่ร้านนี้<br><button class="btn sm" data-act="go-menu">ไปดูเมนู</button></div>`;
  const unpaid = myUnpaid(), active = mine.filter(o => UNPAID.includes(o.status)), done = mine.filter(o => !UNPAID.includes(o.status));
  const act = o => o.status === 'served' ? `<button class="btn sm green grow" data-bill="${o.id}">เรียกเก็บเงิน ${fmt(o.total)} ฿</button>`
    : o.status === 'ordered' ? `<small class="muted grow">🍳 คนขายกำลังทำ…</small><button class="btn sm ghost" data-mycancel="${o.id}">ยกเลิก</button>`
    : o.status === 'billing' ? `<small class="muted grow">⏳ รอคนขายยืนยันรับเงิน</small>` : '';
  return `${notifyBanner()}
    ${unpaid ? `<div class="strip"><span>ยังไม่ได้จ่าย <b>${fmt(unpaid)} ฿</b></span><small class="muted">👛 ${fmt(myWallet()?.balance)} ฿</small></div>` : ''}
    ${active.length ? `<div class="list orders-grid">${active.map(o => orderCard(o, act(o))).join('')}</div>` : '<p class="muted center">ไม่มีออเดอร์ค้าง 👍</p>'}
    ${foldList('ประวัติออเดอร์', done)}`;
}
function walletCard(w, title) {
  return `<div class="wcard"><div class="lbl">${title}</div><div class="bal">${fmt(w?.balance)} ฿</div>
    <div class="who"><img src="${esc((w?.role === 'buyer' ? w?.avatar : S.shop?.logo) || 'assets/favicon.png')}" alt="">${esc(w?.name || '')}</div><div class="fake">NFC Wallet · เงินจำลอง</div></div>`;
}
function txnList(limit, rows) {
  const icon = { topup: '➕', pay: '🛒', sale: '💰', refund: '↩️', adjust: '✏️', withdraw: '💸', daily: '🎁', job: '💪' };
  return `<div class="list txns">${rows.slice(0, limit).map(t => `<div class="item"><div class="thumb">${icon[t.kind] || '•'}</div>
    <div class="body"><b>${esc(t.note || t.kind)}</b><small>${dateStr(t.created_at)}</small></div>
    <span class="${t.amount >= 0 ? 'amt-plus' : 'amt-minus'}">${t.amount >= 0 ? '+' : ''}${fmt(t.amount)}</span></div>`).join('')}</div>`;
}
const TOPUP_STATUS = { pending: '⏳ รอตรวจงาน', approved: '✅ ได้ค่าจ้างแล้ว', rejected: '↩️ ยังไม่ผ่าน' };
const JOB_IDEAS = [['🧸', 'เก็บของเล่นเข้าที่', 20], ['🌱', 'รดน้ำต้นไม้', 20], ['🍽️', 'ช่วยล้างจาน', 30], ['👕', 'พับผ้า', 30], ['🛏️', 'จัดที่นอน', 20], ['📚', 'อ่านหนังสือ 15 นาที', 30]];
const myTopups = () => (S.topups || []).filter(t => t.wallet_id === myWalletId());
const pendingTopups = () => (S.topups || []).filter(t => t.status === 'pending');
function topupRow(t, seller) {
  const av = seller ? `<span class="avatar md">${avatarHtml(buyerAvatar(t.wallet_id), '🧒')}</span>` : `<div class="thumb">💪</div>`;
  return `<div class="item topreq ${t.status}">${av}
    <div class="body"><b>${seller ? esc(t.buyer_name) + ' · ' : ''}${esc(t.note || 'ทำงาน')}</b><small>ค่าจ้าง ${fmt(t.amount)} ฿ · ${dateStr(t.created_at)}</small></div>
    ${seller && t.status === 'pending'
      ? `<div class="row" style="flex-wrap:nowrap"><button class="btn sm ghost" data-deny="${t.id}">ยังไม่เสร็จ</button><button class="btn sm green" data-approve="${t.id}">✅ จ่าย ${fmt(t.amount)} ฿</button></div>`
      : `<span class="status ${t.status}">${TOPUP_STATUS[t.status]}</span>`}</div>`;
}
const JOB_EMOJIS = ['💪', '🧸', '🌱', '🍽️', '👕', '🛏️', '📚', '🧹', '🗑️', '🐶', '🛒', '🚿', '✏️', '🎹', '🦷', '🥦'];
function editJobSheet(j) {
  S.editJob = { ...j };
  const ideas = j.id ? '' : `<small class="muted">หรือแตะงานตัวอย่าง</small><div class="chips" style="margin-bottom:8px">${JOB_IDEAS.filter(([, t]) => !(S.jobs || []).some(x => x.title === t)).map(([e, t, r]) => `<button class="chip-btn" data-idea="${esc(e)}|${esc(t)}|${r}">${e} ${esc(t)} · ${r}฿</button>`).join('')}</div>`;
  openSheet(`<h2>${j.id ? '✏️ แก้ไขงาน' : '➕ เพิ่มงาน'}</h2>${ideas}
    <div class="jobhero"><span id="ej-emo">${esc(j.emoji || '💪')}</span></div>
    <div class="emojis">${JOB_EMOJIS.map(e => `<button data-jemoji="${e}">${e}</button>`).join('')}</div>
    <label class="field"><span>ชื่องาน</span><input id="ej-title" maxlength="40" value="${esc(j.title || '')}" placeholder="เช่น ช่วยหิ้วของ" /></label>
    <label class="field"><span>ค่าตอบแทน (บาท)</span><input id="ej-reward" type="number" min="1" max="5000" inputmode="numeric" value="${j.reward || ''}" /></label>
    ${j.id ? '<p class="muted" style="font-size:13px">งานที่ลูกค้าส่งตรวจไว้แล้ว ยังได้ค่าตอบแทนตามราคาเดิม</p>' : ''}
    <div class="row" style="margin-top:10px">
      ${j.id ? `<button class="btn ghost" data-deljob="${j.id}">🗑 ลบ</button>` : ''}
      <button class="btn ghost" data-act="close">ยกเลิก</button>
      <button class="btn green grow" data-act="save-job">💾 บันทึก</button></div>`);
}
function jobSheet(j) {
  const pending = myTopups().some(t => t.job_id === j.id && t.status === 'pending');
  openSheet(`<div class="jobhero"><span>${esc(j.emoji || '💪')}</span><h2>${esc(j.title)}</h2><div class="reward">ค่าจ้าง ${fmt(j.reward)} ฿</div></div>
    <p class="muted" style="text-align:center">ทำงานนี้ให้เสร็จก่อน แล้วกดส่งให้คนขายตรวจ<br>ถ้าผ่าน เงินจะเข้า Wallet ทันที</p>
    <div class="row" style="margin-top:10px"><button class="btn ghost" data-act="close">ยังก่อน</button>
      <button class="btn green grow" data-sendjob="${j.id}" ${pending ? 'disabled' : ''}>${pending ? '⏳ ส่งตรวจแล้ว' : '✅ ทำเสร็จแล้ว ส่งตรวจ'}</button></div>`);
}
function vJobsBuyer() {
  const jobs = S.jobs || [], mine = myTopups();
  return `${jobs.length ? `<div class="jobs">${jobs.map(j => {
      const pending = mine.some(t => t.job_id === j.id && t.status === 'pending');
      return `<button class="job ${pending ? 'sent' : ''}" data-job="${j.id}"><span class="emo">${esc(j.emoji || '💪')}</span><b>${esc(j.title)}</b><span class="reward">${pending ? '⏳ รอตรวจ' : '+' + fmt(j.reward) + ' ฿'}</span></button>`; }).join('')}</div>`
    : '<div class="empty"><div class="big">💪</div>ร้านนี้ยังไม่มีงานให้ทำ</div>'}
    ${mine.length ? `<details class="fold" data-key="sentjobs" ${mine.some(t => t.status === 'pending') ? 'open' : ''}><summary>งานที่ส่งไปแล้ว (${mine.length})</summary><div class="list">${mine.slice(0, 10).map(t => topupRow(t)).join('')}</div></details>` : ''}`;
}
function dailyText() {
  return myWallet()?.last_daily >= bkkToday() ? `รับแล้ว · รอบต่อไป ${new Date().getHours() < 8 ? 'วันนี้' : 'พรุ่งนี้'} 08:00` : 'กำลังเติมให้…';
}
function tiles(list) {
  return `<div class="tiles">${list.map(([act, ico, label, sub]) => `<button class="tile" data-act="${act}"><span class="ico">${ico}</span><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</button>`).join('')}</div>`;
}
function vWallet() {
  const w = myWallet();
  return `<div class="wcard">
      <div class="who big"><span class="avatar md">${avatarHtml(S.me.avatar, '🧒')}</span><div><b>${esc(S.me.name)}</b><br><small>NFC Wallet · เงินจำลอง</small></div></div>
      <div class="lbl">ยอดเงินคงเหลือ</div><div class="bal">${fmt(w?.balance)} ฿</div>
      <div class="daily-chip">🎁 ค่าขนม ${fmt(DAILY_AMOUNT)} ฿/วัน · ${dailyText()}</div></div>
    <div class="walhist">${salesFrame('wallet')}</div>
    <p class="ver">${verText()}</p>`;
}

/* ================= SELLER ================= */
function shopStatusStrip() {
  const live = shopLive(S.shop);
  if (S.shop?.sched_on) return `<p class="shop-line ${live ? 'on' : 'off'}">${live ? '🟢 ร้านเปิดอยู่' : '🔴 ร้านปิดอยู่'} <small>${schedText(S.shop)}</small></p>`;   // ตั้งเวลาที่แท็บร้าน
  return live
    ? `<div class="strip on"><span>🟢 ร้านเปิดอยู่ รอลูกค้า…</span><button class="btn sm ghost" data-act="close-shop">🔒 ปิดร้าน</button></div>`
    : `<div class="strip off"><span>🔴 ร้านปิดอยู่</span><button class="btn sm green" data-act="open-shop">🔓 เปิดร้าน</button></div>`;
}
function vIncoming() {
  const by = st => S.orders.filter(o => o.status === st);
  const billing = by('billing').reverse(), ordered = by('ordered').reverse(), served = by('served');
  const doneToday = S.orders.filter(o => (PAID.includes(o.status) || o.status === 'cancelled') && isToday(o.created_at)).slice(0, 30);
  const jobs = pendingTopups().length;
  const section = (title, list, acts) => list.length ? `<h4>${title} <span class="count">${list.length}</span></h4><div class="list orders-grid">${list.map(o => orderCard(o, acts(o)).replace('<div class="order ', `<div class="order ${o.status === 'ordered' && waitMin(o) < 1 ? 'fresh ' : ''}`)).join('')}</div>` : '';
  const empty = !billing.length && !ordered.length && !served.length;
  return `${notifyBanner()}${shopStatusStrip()}
    ${!S.products.length ? `<div class="strip warn"><span>🍽 ยังไม่มีเมนู ลูกค้าสั่งไม่ได้</span><button class="btn sm" data-act="go-manage">+ เพิ่มเมนู</button></div>` : ''}
    ${jobs ? `<button class="strip info" data-act="go-jobs"><span>💪 มีงานรอตรวจ ${jobs} งาน</span><b>ไปตรวจ ›</b></button>` : ''}
    ${section('รอรับเงิน', billing, o => `<button class="btn sm green grow" data-confirm="${o.id}">ยืนยันรับเงิน ${fmt(o.total)} ฿</button>`)}
    ${section('ต้องทำ', ordered, o => `<button class="btn sm ghost" data-cancel="${o.id}">ยกเลิก</button><button class="btn sm grow" data-serve="${o.id}">ทำเสร็จ เสิร์ฟ</button>`)}
    ${section('เสิร์ฟแล้ว · รอเก็บเงิน', served, o => `<button class="btn sm ghost" data-cancel="${o.id}">ยกเลิก</button>${dueAt(o) ? '' : '<small class="muted grow">รอลูกค้ากด “เรียกเก็บเงิน”</small>'}`)}
    ${empty ? `<div class="empty"><div class="big">😴</div>ยังไม่มีออเดอร์${shopLive(S.shop) ? ' รอลูกค้าอยู่นะ' : ''}${!shopLive(S.shop) && !S.shop?.sched_on ? '<br><button class="btn sm" data-act="open-shop">เปิดร้าน</button>' : ''}${!S.products.length ? '' : ''}</div>` : ''}
    ${foldList('เสร็จแล้ววันนี้', doneToday)}`;
}
function vJobsSeller() {
  const pend = pendingTopups(), jobs = S.jobs || [];
  return `${pend.length ? `<h4>📥 รอตรวจ <span class="count">${pend.length}</span></h4><div class="list orders-grid">${pend.map(t => topupRow(t, true)).join('')}</div>` : ''}
    <div class="row mgr-top"><h4 class="grow">💪 งานในร้าน <span class="count">${jobs.length}</span></h4><button class="btn sm" data-act="new-job">+ เพิ่มงาน</button></div>
    ${jobs.length ? `<div class="list">${jobs.map(j => `<button class="item job-row" data-editjob="${j.id}"><div class="thumb">${esc(j.emoji || '💪')}</div>
        <div class="body"><b>${esc(j.title)}</b><small>ค่าจ้าง ${fmt(j.reward)} ฿</small></div><span class="muted">แก้ไข ›</span></button>`).join('')}</div>`
      : '<div class="empty"><div class="big">💪</div>ยังไม่มีงาน<br><small>ลูกค้าทำงานเสร็จแล้วส่งตรวจ คนขายกดจ่ายค่าจ้าง</small><br><button class="btn sm" data-act="new-job">+ เพิ่มงานแรก</button></div>'}`;
}
function vManage() {
  const row = p => `
      <div class="item mrow ${p.available ? '' : 'item-off'}" data-pid="${p.id}"><div class="thumb zoomable" data-zoom="${p.id}" role="button" aria-label="ซูมดูรูป">${pic(p)}</div>
        <div class="body"><b>${esc(p.name)}</b><small>${fmt(p.price)} ฿</small></div>
        <button class="switch ${p.available ? 'on' : ''}" data-avail="${p.id}" role="switch" aria-checked="${p.available}" title="${p.available ? 'กดเพื่อปิดขาย' : 'กดเพื่อเปิดขาย'}">
          <span class="knob"></span><span class="lbl">${p.available ? 'เปิด' : 'ปิด'}</span></button>
        <button class="btn sm soft" data-edit="${p.id}">แก้ไข</button></div>`;
  const groups = menuGroups();   // หมวดเดียวกับหน้าลูกค้า: เปิดขายก่อน ปิดขายท้ายหมวด
  S.mgrClosed ||= {};
  const on = S.products.filter(p => p.available).length;
  return `<div class="row mgr-top"><h4 class="grow">🍽 เมนูทั้งหมด <span class="count">${on}/${S.products.length}</span></h4><button class="btn sm" data-act="new-prod">+ เพิ่มเมนู</button></div>
    ${S.products.length > 1 ? '<p class="hint-drag">✋ กดค้างที่เมนูหรือหัวหมวดแล้วลาก เพื่อสลับตำแหน่ง</p>' : ''}
    ${S.products.length ? groups.map(g => {
        const n = g.items.filter(p => p.available).length;
        return `<details class="mgr" data-mcat="${esc(g.cat)}" ${S.mgrClosed[g.cat] ? '' : 'open'}>
          <summary><span class="grow">${esc(g.cat)}</span><small>${n}/${g.items.length} เปิดขาย</small>
            <button class="btn sm ghost" data-newin="${esc(g.cat)}">+ เพิ่ม</button></summary>
          <div class="list">${g.items.map(row).join('')}</div></details>`; }).join('')
      : `<div class="empty"><div class="big">🍽️</div>ยังไม่มีเมนู<br><button class="btn sm" data-act="new-prod">+ เพิ่มเมนูแรก</button></div>`}`;
}
// จำว่าหมวดไหนพับไว้ (รีเฟรชแล้วไม่เด้งเปิดเอง)
document.addEventListener('toggle', e => { const d = e.target; if (d.matches?.('details.mgr')) S.mgrClosed[d.dataset.mcat] = !d.open; }, true);
function productSheet(p, draft) {
  S.editing = draft || (p ? { ...p } : { name: '', price: '', category: S.cat !== 'ทั้งหมด' ? S.cat : '', emoji: '🍗', image: null, available: true });
  const e = S.editing;
  const cats = [...new Set(S.products.map(x => x.category).filter(Boolean))];
  openSheet(`<h2>${p ? '✏️ แก้ไขเมนู' : '➕ เพิ่มเมนูใหม่'}</h2>
    <div class="imgpick"><div class="preview" id="pv">${pic(e)}</div>
      <div class="grow"><button class="btn soft" data-act="pick-img">📷 ใส่รูป / ถ่ายรูป</button>
      ${e.image ? `<button class="btn sm ghost" style="margin-top:8px" data-act="rm-img">ลบรูป ใช้อีโมจิแทน</button>` : ''}
      <div class="muted" style="font-size:12px;margin-top:6px">หรือเลือกอีโมจิ</div></div></div>
    <div class="emojis">${EMOJIS.map(x => `<button data-emoji="${x}">${x}</button>`).join('')}</div>
    <label class="field"><span>ชื่อเมนู</span><input id="p-name" maxlength="40" value="${esc(e.name)}" placeholder="เช่น ไก่ทอดสูตรน้องเชฟ" /></label>
    <div class="row"><label class="field grow"><span>ราคา (บาทจำลอง)</span><input id="p-price" type="number" min="0" inputmode="numeric" value="${esc(e.price)}" /></label>
      <label class="field grow"><span>หมวด</span><input id="p-cat" maxlength="20" value="${esc(e.category)}" placeholder="พิมพ์หมวดใหม่" autocomplete="off" /></label></div>
    ${cats.length ? `<div class="catpick"><small class="muted">แตะเลือกหมวดที่มีอยู่</small><div class="chips">${cats.map(c =>
      `<button class="chip-btn ${c === e.category ? 'on' : ''}" data-pickcat="${esc(c)}">${esc(c)}</button>`).join('')}</div></div>` : ''}
    <label class="toggle"><input type="checkbox" id="p-avail" ${e.available ? 'checked' : ''}/> เปิดขาย</label>
    <div class="row" style="margin-top:10px">
      ${p ? `<button class="btn ghost" data-act="del-prod">🗑 ลบ</button>` : ''}
      <button class="btn ghost" data-act="close">ยกเลิก</button>
      <button class="btn green grow" data-act="save-prod">💾 บันทึก</button></div>`);
}
function syncForm() {
  const e = S.editing; if (!e) return;
  e.name = $('#p-name').value; e.price = $('#p-price').value; e.category = $('#p-cat').value; e.available = $('#p-avail').checked;
}
async function saveProduct() {
  if (S.savingProd) return;   // กันกดบันทึกซ้ำระหว่างอัปโหลดรูป (เคยทำให้เกิดเมนูซ้ำ)
  syncForm();
  const e = S.editing; if (!e) return;
  const price = Math.round(Number(e.price));
  if (!e.name.trim()) { shake($('#p-name')); return toast('ใส่ชื่อเมนูก่อนนะ'); }
  if (!(price >= 0) || e.price === '') { shake($('#p-price')); return toast('ใส่ราคาก่อนนะ'); }
  const row = { name: e.name.trim(), price, category: e.category.trim() || 'ทั่วไป', emoji: e.emoji, available: e.available };
  if (!e.id || e.picSet) row.image = e.image ?? null;   // ส่งรูปเฉพาะตอนเปลี่ยน (รูปเดิมอาจยังโหลดไม่เสร็จ ห้ามทับ)
  if ('image_hd' in e) row.image_hd = e.image_hd;
  if (e.id) row.id = e.id;
  const btn = document.querySelector('[data-act="save-prod"]'), label = btn?.innerHTML;
  S.savingProd = true;
  if (btn) { btn.disabled = true; btn.innerHTML = row.image_hd?.startsWith?.('data:') ? '⏳ กำลังอัปโหลดรูป…' : '⏳ กำลังบันทึก…'; }
  try { await saveProductRow(row); }
  finally { S.savingProd = false; if (btn?.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}
async function saveProductRow(row) {
  try { await S.store.upsertProduct(row); closeSheet(); toast('บันทึกเมนูแล้ว ✅', 'good'); await refresh(); }
  catch (err) {
    if (String(err?.message || err).includes('image_hd')) {   // ยังไม่ได้รัน SQL อัปเดต 15 → บันทึกแบบรูปปกติไปก่อน
      delete row.image_hd;
      try { await S.store.upsertProduct(row); closeSheet(); toast('บันทึกแล้ว (รูปซูมชัดต้องรัน SQL อัปเดต 15)', 'good'); return refresh(); } catch (e2) { err = e2; }
    }
    toast(errMsg(err), 'bad');
  }
}
// photo → square, max 360px JPEG (keeps the database small)
/* ---------- ตัวจัดรูป (cropper): ลากเลื่อน, ซูมสองนิ้ว/ล้อเมาส์/แถบเลื่อน, ได้รูปสี่เหลี่ยมจัตุรัส ---------- */
function cropImage(file, { size = 360, round = false, title = '✂️ จัดรูป', hd = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = $('#crop-img'), stage = $('#crop-stage'), range = $('#crop-range');
    const box = $('#crop'), mask = $('#crop-mask');
    $('#crop-title').textContent = title; mask.classList.toggle('round', round);
    const st = { x: 0, y: 0, z: 1, base: 1, w: 0, h: 0, V: 0 };
    const pointers = new Map(); let pinch = null;
    const clamp = () => {                         // ห้ามมีขอบว่างในกรอบ
      const sw = st.w * st.base * st.z, sh = st.h * st.base * st.z;
      st.x = Math.min(0, Math.max(st.V - sw, st.x)); st.y = Math.min(0, Math.max(st.V - sh, st.y));
    };
    const draw = () => { clamp(); img.style.transform = `translate(${st.x}px, ${st.y}px) scale(${st.base * st.z})`; range.value = st.z; };
    const zoomAt = (z, cx = st.V / 2, cy = st.V / 2) => {      // ซูมรอบจุดที่นิ้ว/เมาส์อยู่
      z = Math.min(4, Math.max(1, z));
      const k = z / st.z; st.x = cx - (cx - st.x) * k; st.y = cy - (cy - st.y) * k; st.z = z; draw();
    };
    const reset = () => { st.z = 1; st.x = (st.V - st.w * st.base) / 2; st.y = (st.V - st.h * st.base) / 2; draw(); };
    const local = e => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const down = e => { stage.setPointerCapture(e.pointerId); pointers.set(e.pointerId, local(e));
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: st.z }; } };
    const move = e => {
      if (!pointers.has(e.pointerId)) return;
      const prev = pointers.get(e.pointerId), cur = local(e); pointers.set(e.pointerId, cur);
      if (pointers.size === 1) { st.x += cur.x - prev.x; st.y += cur.y - prev.y; draw(); }
      else if (pinch) { const [a, b] = [...pointers.values()]; zoomAt(pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, (a.x + b.x) / 2, (a.y + b.y) / 2); }
    };
    const up = e => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; };
    const wheel = e => { e.preventDefault(); const p = local(e); zoomAt(st.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1), p.x, p.y); };
    const onRange = () => zoomAt(+range.value);
    const cleanup = () => {
      box.classList.remove('on'); URL.revokeObjectURL(url);
      stage.removeEventListener('pointerdown', down); stage.removeEventListener('pointermove', move);
      ['pointerup', 'pointercancel'].forEach(ev => stage.removeEventListener(ev, up));
      stage.removeEventListener('wheel', wheel); range.removeEventListener('input', onRange);
      $('#crop-ok').onclick = $('#crop-cancel').onclick = $('#crop-reset').onclick = null;
    };
    img.onload = () => {
      box.classList.add('on');
      st.V = stage.clientWidth; st.w = img.naturalWidth; st.h = img.naturalHeight;
      st.base = st.V / Math.min(st.w, st.h);     // ซูม 1 = รูปเต็มกรอบพอดี
      img.style.width = st.w + 'px'; img.style.height = st.h + 'px';
      reset();
      stage.addEventListener('pointerdown', down); stage.addEventListener('pointermove', move);
      ['pointerup', 'pointercancel'].forEach(ev => stage.addEventListener(ev, up));
      stage.addEventListener('wheel', wheel, { passive: false }); range.addEventListener('input', onRange);
    };
    img.onerror = () => { cleanup(); reject(new Error('อ่านรูปไม่ได้')); };
    $('#crop-reset').onclick = reset;
    $('#crop-cancel').onclick = () => { cleanup(); resolve(null); };
    $('#crop-ok').onclick = () => {
      const scale = st.base * st.z, sx = -st.x / scale, sy = -st.y / scale, sSize = st.V / scale;
      const render = (max, q) => {
        const out = Math.round(Math.min(max, sSize));
        const c = document.createElement('canvas'); c.width = c.height = out;
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out, out);
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, out, out);
        return c.toDataURL('image/jpeg', q);
      };
      const data = render(size, 0.85);
      const big = hd ? render(hd, 0.82) : null;   // รูปละเอียดสำหรับซูม (โหลดเฉพาะตอนกดซูม)
      cleanup(); resolve(hd ? { img: data, hd: big } : data);
    };
    img.src = url;
  });
}
function resizeImage(file, max = 360) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(img.width, img.height), size = Math.min(max, s);
      const c = document.createElement('canvas'); c.width = c.height = size;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
      ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = rej; img.src = url;
  });
}
$('#file-pick').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (S.pickFor === 'avatar') {
    S.pickFor = null;
    try {
      const av = await cropImage(f, { size: 240, round: true, title: '📷 จัดรูปของฉัน' }); if (!av) return;
      S.me.avatar = av; saveMe(); renderLoginAvatar();
      if ($('#pf-av')) $('#pf-av').innerHTML = avatarHtml(av, '🙂');
      S.store?.updateAccount?.({ name: S.me.name || null, avatar: av }).catch(() => {});
      if (S.store && S.me.role) await syncAvatar();
      toast('ใส่รูปของฉันแล้ว ✅', 'good');
    } catch (err) { toast(err?.message ? errMsg(err) : 'อ่านรูปไม่ได้ ลองรูปอื่นนะ', 'bad'); }
    return;
  }
  if (S.pickFor === 'logo') {
    S.pickFor = null;
    try { const logo = await cropImage(f, { size: 320, round: true, title: '🏪 จัดโลโก้ร้าน' }); if (!logo) return; await S.store.updateShop({ logo }); sfx.ching(); toast('ใส่โลโก้ร้านแล้ว ✅', 'good'); await refresh(); if ($('#overlay').classList.contains('on')) shopInfoSheet(); }
    catch (err) { toast(err?.message ? errMsg(err) : 'อ่านรูปไม่ได้ ลองรูปอื่นนะ', 'bad'); }
    return;
  }
  if (!S.editing) return;
  try { syncForm(); const pic = await cropImage(f, { size: 360, hd: 1600, title: '🍽 จัดรูปเมนู' }); if (!pic) return; S.editing.picSet = true; S.editing.picWait = false; S.editing.image = pic.img; S.editing.image_hd = pic.hd; reopenEditing(); }
  catch { toast('อ่านรูปไม่ได้ ลองรูปอื่นนะ', 'bad'); }
});
// re-render keeps typed values
function reopenEditing() { const keep = S.editing; productSheet(keep.id ? product(keep.id) : null, keep); }

function withdrawSheet() {
  const till = myWallet()?.balance || 0;
  openSheet(`<h2>💸 ถอนเงินร้าน</h2>
    <p class="muted">ในลิ้นชักร้านมี <b>${fmt(till)} ฿</b> · ถอนเข้า Wallet ส่วนตัวของ ${esc(S.me.name)}</p>
    <div class="topups">${[50, 100, 200].filter(a => a <= till).map(a => `<button class="btn ghost" data-wdset="${a}">${a}</button>`).join('')}
      <button class="btn ghost" data-wdset="${till}">ทั้งหมด</button></div>
    <label class="field"><span>จำนวนที่ถอน (บาท)</span><input id="wd-amt" type="number" min="1" max="${till}" inputmode="numeric" value="${till}" /></label>
    <div class="row" style="margin-top:10px"><button class="btn ghost" data-act="close">ยกเลิก</button>
      <button class="btn green grow" data-act="do-withdraw">ถอนเงิน</button></div>`);
}
function shopStats() {
  const todays = S.orders.filter(o => PAID.includes(o.status) && soldDay(o) === thaiDay());
  const best = {}; todays.forEach(o => o.items.forEach(i => (best[i.name] = (best[i.name] || 0) + i.qty)));
  const top = Object.entries(best).sort((a, b) => b[1] - a[1])[0];
  return { sales: todays.reduce((s, o) => s + o.total, 0), count: todays.length, top };
}
const customers = () => S.wallets.filter(w => w.role === 'buyer' && w.id !== buyerWalletId(deviceId));
function vShopInfo() {
  const till = myWallet(), st = shopStats();
  return `<div class="wcard slim"><div><div class="lbl">เงินในลิ้นชักร้าน</div><div class="bal">${fmt(till?.balance)} ฿</div></div>
      <button class="btn sm ghost" data-act="withdraw" ${till?.balance > 0 ? '' : 'disabled'}>💸 ถอน</button></div>
    <div class="stats mini">
      <div class="stat"><small>ขายวันนี้</small><b>${fmt(st.sales)} ฿</b></div>
      <div class="stat"><small>ออเดอร์</small><b>${st.count}</b></div>
      <div class="stat"><small>ขายดี</small><b class="sm">${st.top ? `${esc(st.top[0])}` : '-'}</b></div>
    </div>
    ${tiles([['sheet-hours', '⏰', shopLive(S.shop) ? 'ร้านเปิดอยู่' : 'ร้านปิดอยู่', S.shop.sched_on ? schedText(S.shop) : 'ตั้งเวลาเปิด-ปิด'],
             ['sheet-customers', '👥', 'ลูกค้า', customers().length + ' คน'], ['sheet-sales', '📊', 'สรุปยอดขาย', 'วันนี้ · 7 วัน'], ['sheet-till', '💰', 'เงินเข้า-ออก', 'ลิ้นชักร้าน']])}
    <p class="ver">${verText()} · ${S.store.mode === 'cloud' ? '☁️ ออนไลน์' : '💾 ในเครื่อง'}</p>`;
}
function shopInfoSheet() {
  openSheet(`<h2>🏪 ข้อมูลร้าน</h2>
    <div class="imgpick"><div class="preview logo-prev">${S.shop.logo ? `<img src="${esc(S.shop.logo)}" alt="">` : '<img src="assets/icon-192.png" alt="">'}</div>
      <div class="grow"><b>โลโก้ร้าน</b><br><small class="muted">ขึ้นในรายการร้านให้คนซื้อเห็น</small><br>
      <button class="btn sm soft" style="margin-top:6px" data-act="pick-logo">📷 ใส่โลโก้</button>
      ${S.shop.logo ? '<button class="btn sm ghost" style="margin-top:6px" data-act="rm-logo">ใช้โลโก้ NFC</button>' : ''}</div></div>
    <label class="field"><span>ชื่อร้าน</span><input id="s-name" maxlength="40" value="${esc(S.shop.name)}" /></label>
    <p class="muted" style="font-size:13px;margin-top:-4px">รหัสร้าน <b>${esc(S.me.shop)}</b></p>
    ${S.store.cleanupImages ? '<button class="btn danger-out block" data-act="clean-imgs">🧹 ลบไฟล์รูปที่ไม่ได้ใช้แล้ว</button>' : ''}
    <div class="row">${backBtn()}<button class="btn green grow" data-act="save-shopinfo">💾 บันทึก</button></div>`);
}
function hoursSheet() {
  openSheet(`<h2>⏰ เวลาเปิด-ปิดร้าน</h2>
    <label class="toggle"><input type="checkbox" id="s-sched" ${S.shop.sched_on ? 'checked' : ''}/> <b>เปิด-ปิดอัตโนมัติทุกวัน</b></label>
    <div class="row"><label class="field grow"><span>เปิด</span><input id="s-open" type="time" value="${hm(S.shop.sched_open) || '08:00'}" /></label>
      <label class="field grow"><span>ปิด</span><input id="s-close" type="time" value="${hm(S.shop.sched_close) || '17:00'}" /></label></div>
    <p class="muted" style="font-size:13px">เวลาไทย ลูกค้าสั่งได้แม้เครื่องคนขายไม่ได้เปิดแอป · ปิดเลยเที่ยงคืนได้ (เช่น 18:00–02:00)<br>ไม่ติ๊ก = ใช้ปุ่ม 🔓 เปิดร้าน / 🔒 ปิดร้าน เอง</p>
    <div class="row"><button class="btn ghost" data-act="close">ปิด</button><button class="btn green grow" data-act="save-hours">💾 บันทึก</button></div>`);
}
function customersSheet() {
  const list = customers();
  openSheet(`<h2>👥 ลูกค้า (${list.length})</h2>
    ${list.length ? `<div class="list">${list.map(w => `<div class="item"><div class="thumb avatar-thumb">${avatarHtml(w.avatar, '🧒')}</div>
      <div class="body"><b>${esc(w.name)}</b><small>คงเหลือ ${fmt(w.balance)} ฿</small></div></div>`).join('')}</div>`
      : '<p class="muted">ยังไม่มีลูกค้า เปิดร้านแล้วให้เพื่อนเลือก “คนซื้อ”</p>'}
    <button class="btn ghost block" style="margin-top:12px" data-act="close">ปิด</button>`);
}
/* ================= สรุปยอดขาย (v1.72): วันนี้ / 7 วัน / เลือกวัน · mode 'wallet' (v1.74) = ประวัติ Wallet คนซื้อ ทุกร้านรวมกัน · 'till' (v1.76) = เงินเข้า-ออกลิ้นชักร้าน ================= */
// range = '1' | '7' | 'YYYY-MM-DD' · cache = ช่วงที่โหลดแล้ว (ล้างทุกครั้งที่เปิดหน้า) ออเดอร์ใหม่เติมจาก S.orders ไม่ต้องโหลดซ้ำ
// host = 'sheet' (หน้าต่างเด้ง) | 'tab' (อยู่ในแท็บ “ฉัน” เลย · v1.79)
const sales = { host: null, mode: 'sales', side: 'in', range: '1', cache: new Map(), err: null };
const salesOpen = () => !!$('#sales-body') && (sales.host === 'tab' ? !!$('#main #sales-body') : $('#overlay').classList.contains('on')) && S.me.role === (sales.mode === 'wallet' ? 'buyer' : 'seller');
function salesSpan() {
  const today = thaiDay(), n = +sales.range;
  return n ? { from: addDays(today, 1 - n), to: today, n } : { from: sales.range, to: sales.range, n: 1 };
}
const salesKey = ({ from, to }) => `${sales.mode}|${myWalletId()}|${from}|${to}`;
const dayLabel = (day, opt) => new Date(day + 'T00:00:00Z').toLocaleDateString('th-TH', { timeZone: 'UTC', ...opt });
const D_LONG = { weekday: 'short', day: 'numeric', month: 'short', year: '2-digit' }, D_SHORT = { day: 'numeric', month: 'short' };
const salesFrame = mode => `<div class="shead"><h2>${{ sales: '📊 สรุปยอดขาย', wallet: '📜 ประวัติ Wallet', till: '💰 เงินเข้า-ออกร้าน' }[mode]}</h2><small id="sales-day" aria-live="polite"></small></div>
    <div class="srange">${[['1', 'วันนี้'], ['7', '7 วัน']].map(([v, t]) => `<button data-srange="${v}">${t}</button>`).join('')}
      <label class="scal" title="เลือกวัน"><span aria-hidden="true">📅</span><input type="date" id="sales-date" aria-label="เลือกวัน" max="${thaiDay()}"></label></div>
    <div id="sales-body"${mode !== 'sales' ? ' class="wal"' : ''}></div>`;
function startSales(host, mode) { Object.assign(sales, { host, mode, side: 'in', range: '1', err: null }); sales.cache.clear(); }
function salesSheet(mode = 'sales') {
  startSales('sheet', mode);
  openSheet(`${salesFrame(mode)}
    <button class="btn ghost block" style="margin-top:8px" data-act="close">ปิด</button>`);
  bindSales(); paintSales();
}
// แท็บ “ฉัน” ถูกวาดใหม่ → ต่อปุ่มและเติมข้อมูลเดิมทันที (ช่วงที่เลือกไว้ไม่หาย)
function mountWallet() { if (sales.host !== 'tab') startSales('tab', 'wallet'); bindSales(); paintSales(); }
function bindSales() {
  const inp = $('#sales-date');
  inp.onclick = () => { try { inp.showPicker(); } catch {} };   // คอมพิวเตอร์: แตะตรงไหนของไอคอนก็เปิดปฏิทิน
  inp.onchange = () => {
    if (inp.value && inp.value <= thaiDay()) pickSales(inp.value);
    if (!/iPhone|iPad/.test(navigator.userAgent)) inp.blur();   // ไม่ค้างโฟกัส หน้าจะได้อัปเดตต่อ (iOS: ปฏิทินยังเปิดอยู่ ปล่อยไว้)
  };
}
function pickSales(range) { sales.range = range === thaiDay() ? '1' : range; sales.err = null; clearDirty('sales-date'); paintSales(); }
async function loadSales() {
  const span = salesSpan(), key = salesKey(span);
  sales.err = null; sales.cache.set(key, null); paintSales();   // null = กำลังโหลด
  try { sales.cache.set(key, sales.mode !== 'sales' ? await S.store.listTxnsIn(myWalletId(), span.from, span.to) : await S.store.listSales(span.from, span.to)); }
  catch (e) { sales.cache.delete(key); if (key === salesKey(salesSpan())) sales.err = errMsg(e); }
  paintSales();
}
function paintSales() {
  if (!salesOpen()) return;
  const span = salesSpan(), key = salesKey(span), custom = !+sales.range;
  document.querySelectorAll('[data-srange]').forEach(b => { b.classList.toggle('on', b.dataset.srange === sales.range); b.setAttribute('aria-pressed', b.dataset.srange === sales.range); });
  $('.scal').classList.toggle('on', custom);
  if (document.activeElement !== $('#sales-date')) $('#sales-date').value = custom ? sales.range : '';
  setText($('#sales-day'), span.n > 1 ? `${dayLabel(span.from, D_SHORT)} – ${dayLabel(span.to, { ...D_SHORT, year: '2-digit' })}` : dayLabel(span.to, D_LONG));
  const rows = sales.cache.get(key);
  if (!rows && sales.err) return setHTML($('#sales-body'), `<div class="sbox empty">${esc(sales.err)}<br><button class="btn sm" data-act="sales-retry">ลองใหม่</button></div>`);
  if (rows === undefined) return loadSales();
  if (rows === null) return setHTML($('#sales-body'), `<div class="sk-bar" style="height:74px"></div><div class="sk-bar" style="height:150px"></div>`);
  if (sales.mode !== 'sales') return setHTML($('#sales-body'), walletBody(span, rows, custom));
  // ข้อมูลสด: ออเดอร์ล่าสุดใน S.orders ทับของที่โหลดไว้
  const all = new Map(rows.map(o => [o.id, o])); S.orders.forEach(o => all.set(o.id, o));
  const list = [...all.values()].filter(o => PAID.includes(o.status) && soldDay(o) >= span.from && soldDay(o) <= span.to);
  const total = list.reduce((s, o) => s + o.total, 0), menu = {};
  list.forEach(o => (o.items || []).forEach(i => { const m = menu[i.name] ||= { name: i.name, emoji: i.emoji, qty: 0, sum: 0 }; m.qty += i.qty; m.sum += i.price * i.qty; }));
  const top = Object.values(menu).sort((a, b) => b.qty - a.qty || b.sum - a.sum), qty = top.reduce((s, m) => s + m.qty, 0);
  setHTML($('#sales-body'), `<div class="sbox shero"><div><small>ยอดขายรวม</small><b>${fmt(total)} ฿</b></div>
      <div class="smini"><span><b>${fmt(list.length)}</b> ออเดอร์</span><span><b>${fmt(qty)}</b> ชิ้น</span><span>เฉลี่ย <b>${fmt(list.length ? Math.round(total / list.length) : 0)} ฿</b></span></div></div>
    ${span.n > 1 ? salesChart(span, list) : ''}
    ${top.length ? `<h4>ขายดี</h4><div class="sbox stop">${top.slice(0, span.n > 1 ? 3 : 5).map((m, i) => `<div><i>${i + 1}</i><span>${esc(m.emoji || '🍽️')} ${esc(m.name)}</span><small>${fmt(m.qty)} ชิ้น</small><b>${fmt(m.sum)} ฿</b></div>`).join('')}</div>`
      : `<div class="sbox empty">ยังไม่มียอดขาย${span.n > 1 ? 'ในช่วงนี้' : custom ? 'ในวันที่เลือก' : 'วันนี้'}</div>`}`);
}
function walletBody(span, rows, custom) {
  const all = new Map(rows.map(t => [t.id, t])); S.txns.forEach(t => all.set(t.id, t));   // รายการใหม่เติมจาก S.txns
  const list = [...all.values()].filter(t => thaiDay(t.created_at) >= span.from && thaiDay(t.created_at) <= span.to).sort((a, b) => b.id - a.id);
  const wallet = sales.mode === 'wallet', max = 200;
  const part = { in: list.filter(t => t.amount > 0), out: list.filter(t => t.amount < 0) };
  const name = wallet ? { in: 'รายรับ', out: 'รายจ่าย' } : { in: 'เงินเข้า', out: 'เงินออก' };
  const box = k => `<small><i class="${k}"></i>${name[k]}</small><b>${fmt(Math.abs(part[k].reduce((s, t) => s + t.amount, 0)))} ฿</b>`;
  const show = part[sales.side], label = name[sales.side];   // แยกดูทีละฝั่ง
  const when = span.n > 1 ? 'ในช่วงนี้' : custom ? 'ในวันที่เลือก' : 'วันนี้';
  return `<div class="wside">${['in', 'out'].map(k => `<button class="sbox ${k}${sales.side === k ? ' on' : ''}" data-side="${k}" aria-pressed="${sales.side === k}">${box(k)}</button>`).join('')}</div>
    ${span.n > 1 ? walletChart(span, list) : ''}
    ${show.length ? `<h4>${label} <span class="count">${show.length}</span></h4>${txnList(max, show)}${show.length > max ? `<p class="muted center">แสดง ${max} รายการล่าสุด ดูที่เหลือโดยแตะแท่งหรือเลือกวัน</p>` : ''}`
      : `<div class="sbox empty">ไม่มี${label}${when}</div>`}`;
}
// แท่งขึ้น = เงินเข้า แท่งลง = เงินออก (สเกลเดียวกัน) แตะ = ดูวันนั้น
function walletChart({ from, n }, list) {
  const days = Array.from({ length: n }, (_, i) => ({ day: addDays(from, i), in: 0, out: 0 }));
  const by = new Map(days.map(d => [d.day, d])); list.forEach(t => { by.get(thaiDay(t.created_at))[t.amount > 0 ? 'in' : 'out'] += Math.abs(t.amount); });
  const max = Math.max(...days.map(d => Math.max(d.in, d.out))); if (!max) return '';
  const bar = (d, k) => `<span class="bar ${k}"><i style="height:${d[k] ? Math.max(4, d[k] / max * 100).toFixed(1) : 0}%">${d[k] ? `<em>${fmtShort(d[k])}</em>` : ''}</i></span>`;
  return `<div class="sbox schart wchart">${days.map(d => {
    const tip = `${dayLabel(d.day, { weekday: 'short', ...D_SHORT })} · เข้า ${fmt(d.in)} ฿ · ออก ${fmt(d.out)} ฿`;
    return `<button data-srange="${d.day}" title="${tip}" aria-label="${tip}">${bar(d, 'in')}${bar(d, 'out')}
      <small>${dayTick(d.day)}</small></button>`; }).join('')}</div>`;
}
const dayTick = day => `${dayLabel(day, { weekday: 'short' })}<br>${dayLabel(day, { day: 'numeric' })}`;
// แท่งยอดขายรายวัน แตะแท่ง = ดูวันนั้น
function salesChart({ from, n }, list) {
  const days = Array.from({ length: n }, (_, i) => ({ day: addDays(from, i), sum: 0, cnt: 0 }));
  const by = new Map(days.map(d => [d.day, d])); list.forEach(o => { const d = by.get(soldDay(o)); d.sum += o.total; d.cnt++; });
  const max = Math.max(...days.map(d => d.sum)); if (!max) return '';
  return `<div class="sbox schart">${days.map(d => {
    const tip = `${dayLabel(d.day, { weekday: 'short', ...D_SHORT })} · ${fmt(d.sum)} ฿ · ${d.cnt} ออเดอร์`;
    return `<button data-srange="${d.day}" title="${tip}" aria-label="${tip}"><span class="bar"><i style="height:${d.sum ? Math.max(3, d.sum / max * 100).toFixed(1) : 0}%">${d.sum ? `<em>${fmtShort(d.sum)}</em>` : ''}</i></span>
      <small>${dayTick(d.day)}</small></button>`; }).join('')}</div>`;
}

/* ---------------- event delegation ---------------- */
document.addEventListener('click', async e => {
  const go = e.target.closest('[data-goorder]');
  if (go) { e.preventDefault(); return goTo('myorders', go.dataset.goorder); }
  const z = e.target.closest('[data-zoom]');
  if (z) { e.preventDefault(); e.stopPropagation(); return openZoom(+z.dataset.zoom); }
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;

  if (d.shop) { await enterShop(d.shop); return; }
  if (d.add) {
    const p = product(+d.add);
    if (!p?.available) return toast('เมนูนี้หมดแล้ว 😢');
    sfx.tap(); return openZoom(p.id);   // แตะเมนู = เปิดดูก่อน ต้องกด “ใส่ตะกร้า” อีกที (กันเผลอกด)
  }
  if (d.cart) {
    S.cart[d.cart] = Math.max(0, (S.cart[d.cart] || 0) + +d.d); if (!S.cart[d.cart]) delete S.cart[d.cart];
    sfx.tap(); render();
    if ($('#overlay').classList.contains('on')) return Object.keys(S.cart).length ? cartSheet() : closeSheet();
    return;
  }
  if (d.wdset) { $('#wd-amt').value = d.wdset; return; }
  if (d.side) { sfx.tap(); sales.side = d.side; paintSales(); document.querySelector(`[data-side="${d.side}"]`)?.focus({ preventScroll: true }); return; }
  if (d.srange) { sfx.tap(); return pickSales(d.srange); }
  if (d.user) return userSheet(S.users?.[+d.user]);
  if (d.deluser) return deleteUser(t);
  if (d.job) return jobSheet(S.jobs.find(j => j.id === +d.job));
  if (d.sendjob) {
    try {
      await S.store.submitJob({ jobId: +d.sendjob, walletId: myWalletId(), buyerName: S.me.name });
      closeSheet(); sfx.tap(); toast('📨 ส่งงานแล้ว รอคนขายตรวจนะ', 'good'); await refresh();
    } catch (err) { toast(String(err.message).includes('ALREADY_SENT') ? 'ส่งงานนี้ไปแล้ว รอตรวจอยู่' : errMsg(err), 'bad'); } return;
  }
  if (d.idea) { const [emoji, title, reward] = d.idea.split('|'); await S.store.upsertJob({ emoji, title, reward: +reward }); closeSheet(); toast('เพิ่มงานแล้ว ✅', 'good'); return refresh(); }
  if (d.deljob) { if (!(await ask('ลบงานนี้?', { ok: 'ลบงาน', danger: true }))) return; await S.store.deleteJob(+d.deljob); closeSheet(); toast('ลบงานแล้ว'); return refresh(); }
  if (d.editjob) return editJobSheet(S.jobs.find(j => j.id === +d.editjob));
  if (d.pickcat !== undefined && S.editing) {
    $('#p-cat').value = d.pickcat; S.editing.category = d.pickcat;
    document.querySelectorAll('[data-pickcat]').forEach(b => b.classList.toggle('on', b.dataset.pickcat === d.pickcat));
    sfx.tap(); return;
  }
  if (d.jemoji && S.editJob) { S.editJob.emoji = d.jemoji; $('#ej-emo').textContent = d.jemoji; return; }
  if (d.approve || d.deny) {
    try { await S.store.decideTopup(+(d.approve || d.deny), !!d.approve); if (d.approve) { sfx.ching(); toast('✅ จ่ายค่าจ้างแล้ว เงินเข้า Wallet ลูกค้า', 'good'); } else toast('ส่งกลับให้ทำใหม่แล้ว'); await refresh(); }
    catch (err) { toast(errMsg(err), 'bad'); } return;
  }
  if (d.serve) {
    if (await S.store.setOrderStatus(+d.serve, 'served')) sfx.bell();
    else { sfx.bad(); toast(`ออเดอร์ #${d.serve} เปลี่ยนสถานะไปแล้ว ไม่ได้เสิร์ฟ`, 'bad'); }
    return refresh();
  }
  if (d.bill) { if (await S.store.setOrderStatus(+d.bill, 'billing')) { sfx.tap(); toast('🧾 เรียกเก็บเงินแล้ว รอคนขายยืนยันนะ'); } return refresh(); }
  if (d.confirm) {
    tapPaid.add(+d.confirm);
    try { await S.store.confirmPayment(+d.confirm); sfx.ching(); toast('✅ รับเงินแล้ว เงินเข้าลิ้นชักร้าน', 'good'); }
    catch (err) { tapPaid.delete(+d.confirm); sfx.bad(); toast(errMsg(err) + (String(err.message).includes('NOT_ENOUGH') ? ' (ลูกค้าต้องหาเงินเพิ่มก่อน)' : ''), 'bad'); }
    return refresh();
  }
  if (d.cancel) {
    if (!(await ask(`ยกเลิกออเดอร์ #${d.cancel}?<br><small>ยังไม่ได้เก็บเงิน ลูกค้าจะได้รับแจ้ง</small>`, { ok: 'ยกเลิกออเดอร์', cancel: 'ไม่ยกเลิก', danger: true }))) return;
    tapCancel.add(+d.cancel);
    await S.store.cancelOrder(+d.cancel); toast('ยกเลิกออเดอร์แล้ว'); return refresh();
  }
  if (d.mycancel) {   // ลูกค้ายกเลิกเอง ก่อนร้านเสิร์ฟ
    const id = +d.mycancel;
    if (!(await ask(`ยกเลิกออเดอร์ #${id}?<br><small>ยังไม่ได้ตัดเงิน ร้านจะได้รับแจ้ง</small>`, { ok: 'ยกเลิกออเดอร์', cancel: 'ไม่ยกเลิก', danger: true }))) return;
    tapCancel.add(id);
    try {
      if (await S.store.buyerCancelOrder(id) === 'cancelled') toast('ยกเลิกออเดอร์แล้ว');
      else { tapCancel.delete(id); sfx.bad(); toast('ร้านเสิร์ฟแล้ว ยกเลิกไม่ได้', 'bad'); }
    } catch (err) { tapCancel.delete(id); sfx.bad(); toast(errMsg(err), 'bad'); }
    return refresh();
  }
  if (d.avail) { const p = product(+d.avail); await S.store.upsertProduct({ id: p.id, available: !p.available }); return refresh(); }
  if (d.edit) return productSheet(product(+d.edit));
  if (d.newin !== undefined) { e.preventDefault(); return productSheet(null, { name: '', price: '', category: d.newin, emoji: '🍗', image: null, available: true }); }
  if (d.emoji && S.editing) { syncForm(); S.editing.emoji = d.emoji; S.editing.picSet = true; S.editing.picWait = false; S.editing.image = null; S.editing.image_hd = null; return reopenEditing(); }

  switch (d.act) {
    case 'close': return closeSheet();
    case 'open-shop': return setShopOpen(true);
    case 'close-shop': if (await ask('ปิดร้านตอนนี้?<br><small>คนซื้อจะสั่งเพิ่มไม่ได้</small>', { ok: 'ปิดร้าน', danger: true })) return setShopOpen(false); return;
    case 'own-shop': sfx.bad(); return toast('นี่คือร้านของคุณเอง ซื้อเองไม่ได้นะ 🙅 สลับเป็น “ขาย” เพื่อจัดการร้าน', 'bad');
    case 'pick-shop': return $('#btn-shops').click();
    case 'retry': S.loadErr = null; render(); refreshing = null; return refresh();   // กดเองแล้ว → ไม่รอรอบเก่าที่อาจค้างอยู่
    case 'go-menu': S.tab = 'menu'; return render();
    case 'my-shop': return document.querySelector('#btn-switch [data-r="seller"]')?.click();
    case 'open-cart': return cartSheet();
    case 'sheet-shopinfo': return shopInfoSheet();
    case 'sheet-hours': return hoursSheet();
    case 'sheet-customers': return customersSheet();
    case 'sheet-history': return salesSheet('wallet');
    case 'sheet-sales': return salesSheet();
    case 'sheet-till': return salesSheet('till');
    case 'sales-retry': return loadSales();
    case 'new-job': return editJobSheet({ emoji: '💪' });
    case 'go-jobs': S.tab = 'jobs'; $('#main').scrollTop = 0; return render();
    case 'save-shopinfo':
      await S.store.updateShop({ name: $('#s-name').value.trim() || S.shop.name });
      settingsSheet(); toast('บันทึกแล้ว ✅', 'good'); await refresh(); return refreshSettings();
    case 'save-hours': {
      const o = $('#s-open').value || '08:00', c = $('#s-close').value || '17:00', on = $('#s-sched').checked;
      if (on && o === c) { shake($('#s-open')); return toast('เวลาเปิดกับปิดต้องไม่เหมือนกัน'); }
      try { await S.store.updateShop({ sched_on: on, sched_open: o, sched_close: c }); }
      catch (err) { return toast(String(err.message).includes('sched') ? 'ต้องรัน SQL อัปเดต 12 ก่อน' : errMsg(err), 'bad'); }
      closeSheet(); toast(on ? `⏰ ตั้งเวลา ${o}–${c} แล้ว` : 'ปิดการตั้งเวลาแล้ว', 'good'); return refresh();
    }
    case 'go-hours': return hoursSheet();
    case 'notify-on': return askNotify();
    case 'notify-test': return notify({ title: '🔔 ทดสอบแจ้งเตือน', body: 'แจ้งเตือนทำงานปกติ 👍', silent: false });
    case 'notify-skip': localStorage.setItem('nfc_notify_skip', '1'); return render();
    case 'profile': return profileSheet();
    case 'settings': return settingsSheet();
    case 'sheet-users': return usersSheet();
    case 'share-app': return shareSheet();
    case 'share-send': return shareApp();
    case 'share-copy': return copyShare();
    case 'pf-avatar': S.pickFor = 'avatar'; return $('#file-pick').click();
    case 'pf-save': {
      const name = $('#pf-name').value.trim();
      if (!name) { shake($('#pf-name')); return toast('ใส่ชื่อก่อนนะ 😊'); }
      S.me.name = name; saveMe(); $('#in-name').value = name;
      S.store.updateAccount?.({ name, avatar: S.me.avatar || null }).catch(() => {});
      try {
        if (S.me.role === 'seller') await S.store.updateShop({ owner_name: name });
        else await S.store.ensureWallet({ id: myWalletId(), name, role: 'buyer' });
      } catch (err) { return toast(errMsg(err), 'bad'); }
      settingsSheet(); toast('บันทึกชื่อแล้ว ✅', 'good'); await refresh(); return refreshSettings();
    }
    case 'clean-imgs': {
      toast('กำลังตรวจไฟล์รูป…');
      try {
        const keep = S.products.map(p => p.image_hd).filter(Boolean);
        const cnt = await S.store.cleanupImages(keep, true);
        if (!cnt) return toast('ไม่มีไฟล์รูปที่ไม่ได้ใช้ ✨', 'good');
        if (!(await ask(`พบไฟล์รูปที่ไม่มีเมนูไหนใช้ <b>${cnt} ไฟล์</b><br><small>ลบทิ้งถาวร รูปเมนูที่ใช้อยู่ไม่หาย</small>`, { ok: 'ลบไฟล์', danger: true }))) return;
        const n = await S.store.cleanupImages(keep);
        sfx.ching(); toast(`🧹 ลบไฟล์รูปที่ไม่ใช้แล้ว ${n} ไฟล์`, 'good');
      } catch (err) { toast(/row-level|policy|permission|not found/i.test(String(err.message)) ? 'ต้องรัน SQL อัปเดต 17 ก่อน' : errMsg(err), 'bad'); }
      return;
    }
    case 'pf-logout': closeSheet(); return $('#btn-logout').click();
    case 'pf-setup': closeSheet(); return openProfile();
    case 'save-job': {
      const title = $('#ej-title').value.trim(), reward = Math.round(+$('#ej-reward').value || 0);
      if (!title) { shake($('#ej-title')); return toast('ใส่ชื่องานก่อนนะ'); }
      if (reward <= 0 || reward > 5000) { shake($('#ej-reward')); return toast('ค่าตอบแทน 1–5,000 บาท'); }
      try { const row = { title, reward, emoji: S.editJob.emoji || '💪' }; if (S.editJob.id) row.id = S.editJob.id;
        await S.store.upsertJob(row); closeSheet(); toast(S.editJob.id ? 'บันทึกงานแล้ว ✅' : 'เพิ่มงานแล้ว ✅', 'good'); await refresh(); }
      catch (err) { toast(errMsg(err), 'bad'); } return;
    }
    case 'add-job': {
      const title = $('#job-title').value.trim(), reward = Math.round(+$('#job-reward').value || 0);
      if (!title) { shake($('#job-title')); return toast('ใส่ชื่องานก่อนนะ'); }
      if (reward <= 0) { shake($('#job-reward')); return toast('ใส่ค่าจ้างก่อนนะ'); }
      await S.store.upsertJob({ emoji: '💪', title, reward }); clearDirty('job-title', 'job-reward');
      $('#job-title').value = ''; $('#job-reward').value = ''; document.activeElement?.blur?.();
      toast('เพิ่มงานแล้ว'); return refresh();
    }
    case 'withdraw': return withdrawSheet();
    case 'do-withdraw': {
      const amt = Math.round(+$('#wd-amt').value || 0), till = myWallet()?.balance || 0;
      if (amt <= 0 || amt > till) { shake($('#wd-amt')); return toast(amt > till ? 'เงินในลิ้นชักร้านไม่พอ' : 'ใส่จำนวนเงินก่อนนะ'); }
      try { await S.store.withdraw({ to: buyerWalletId(deviceId), name: S.me.name, amount: amt }); closeSheet(); sfx.ching(); toast(`💸 ถอน ${fmt(amt)} ฿ เข้า Wallet ส่วนตัวแล้ว`, 'good'); await refresh(); }
      catch (err) { toast(errMsg(err), 'bad'); } return;
    }
    case 'go-manage': S.dirty = {}; S.tab = 'manage'; $('#main').scrollTop = 0; return render();
    case 'clear-cart': S.cart = {}; return render();
    case 'pay': return payCart();
    case 'new-prod': return productSheet(null);
    case 'pick-img': S.pickFor = 'product'; return $('#file-pick').click();
    case 'pick-avatar': S.pickFor = 'avatar'; return $('#file-pick').click();
    case 'pick-logo': S.pickFor = 'logo'; return $('#file-pick').click();
    case 'rm-logo': await S.store.updateShop({ logo: null }); toast('กลับไปใช้โลโก้ NFC แล้ว'); await refresh(); return shopInfoSheet();
    case 'rm-img': syncForm(); S.editing.picSet = true; S.editing.picWait = false; S.editing.image = null; S.editing.image_hd = null; return reopenEditing();
    case 'save-prod': return saveProduct();
    case 'del-prod':
      if (!(await ask(`ลบเมนู “${esc(S.editing.name)}”?`, { ok: 'ลบเมนู', danger: true }))) return;
      await S.store.deleteProduct(S.editing.id); closeSheet(); toast('ลบเมนูแล้ว'); return refresh();
  }
});

let resizeT, lastWide = null;
window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (isWide() !== lastWide) { lastWide = isWide(); render(); } }, 150); });

/* ---------------- auth + boot ---------------- */
function show(id) { document.querySelectorAll('.view').forEach(v => v.classList.toggle('on', v.id === id)); }
let signupMode = false, signupOk = false;
function showPass(on) {   // ปุ่มตา: ดู/ซ่อนรหัสผ่าน
  $('#auth-pass').type = on ? 'text' : 'password';
  $('#auth-eye').textContent = on ? '🙈' : '👁️';
  $('#auth-eye').setAttribute('aria-label', on ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน');
}
$('#auth-eye').onclick = () => showPass($('#auth-pass').type === 'password');
function authMode(signup) {
  signupMode = signup;
  $('#auth-title').textContent = $('#auth-btn').textContent = signup ? 'สมัครสมาชิก' : 'เข้าสู่ระบบ';
  $('#auth-pass').autocomplete = signup ? 'new-password' : 'current-password';
  $('#auth-pass').minLength = signup ? 6 : 0;
  $('#auth-hint').hidden = !signup;
  $('#auth-toggle').textContent = signup ? 'มีบัญชีแล้ว เข้าสู่ระบบ' : 'ยังไม่มีบัญชี สมัครสมาชิก';
  $('#auth-msg').textContent = '';
}
$('#auth-toggle').onclick = () => authMode(!signupMode);
// หน้าเข้าสู่ระบบ: ปุ่มสมัครขึ้นเมื่อฐานข้อมูลแยกร้านของแต่ละคนแล้ว (SQL อัปเดต 25)
function showAuth() {
  show('v-auth');
  if (!signupOk) S.store.signupReady?.().then(ok => { signupOk = ok; $('#auth-toggle').hidden = !ok; }).catch(() => {});
}
function authErr(err) {
  const c = err.code || '', m = err.message || '';
  if (/NET_TIMEOUT|Failed to fetch|Load failed|NetworkError/i.test(m)) return 'เน็ตช้าหรือหลุด ลองใหม่อีกครั้ง';
  if (c === 'invalid_credentials' || m === 'Invalid login credentials') return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง';
  if (c === 'email_not_confirmed') return 'ยังไม่ได้ยืนยันอีเมล เปิดอีเมลแล้วกดลิงก์ยืนยันก่อน';
  if (c === 'user_already_exists' || c === 'email_exists') return 'อีเมลนี้มีบัญชีแล้ว เข้าสู่ระบบด้วยรหัสผ่านเดิมได้เลย';
  if (c === 'signup_disabled') return 'ตอนนี้ยังไม่เปิดรับสมัคร';
  if (c === 'weak_password') return 'รหัสผ่านเดาง่ายไป ลองให้ยาวขึ้นหรือผสมตัวเลข';
  if (c === 'email_address_invalid' || c === 'validation_failed') return 'อีเมลไม่ถูกต้อง';
  if (c === 'email_address_not_authorized') return 'ระบบยังส่งอีเมลยืนยันให้อีเมลนี้ไม่ได้ แจ้งคนดูแลแอป';
  if (/rate_limit/.test(c)) return 'มีคนสมัครหลายครั้งเกินไป รอสักครู่แล้วลองใหม่';
  return (signupMode ? 'สมัครไม่สำเร็จ: ' : 'เข้าสู่ระบบไม่สำเร็จ: ') + m;
}
$('#auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#auth-btn'), say = t => { $('#auth-msg').textContent = t; }, email = $('#auth-email').value.trim(), pass = $('#auth-pass').value;
  btn.disabled = $('#auth-toggle').disabled = true; say(signupMode ? 'กำลังสมัคร…' : 'กำลังเข้าสู่ระบบ…');
  try {
    const r = signupMode ? await S.store.signUp(email, pass) : (await S.store.signIn(email, pass), 'in');
    if (r === 'in') { $('#auth-pass').value = ''; showPass(false); say(''); afterAuth(); }
    else if (r === 'exists') { authMode(false); say('อีเมลนี้มีบัญชีแล้ว เข้าสู่ระบบด้วยรหัสผ่านเดิมได้เลย'); }
    else { authMode(false); say(`ส่งลิงก์ยืนยันไปที่ ${email} แล้ว กดลิงก์ในอีเมลเพื่อเริ่มใช้งาน`); }
  } catch (err) { say(authErr(err)); shake($('#auth-form')); }
  btn.disabled = $('#auth-toggle').disabled = false;
});
$('#btn-logout').onclick = async () => {
  if (!(await ask('ออกจากระบบ?', { ok: 'ออกจากระบบ', danger: true }))) return;
  if (S.me.role === 'seller' && shopLive(S.shop)) await S.store.setOpen(false).catch(() => {});
  await dropPush();
  await S.store.signOut();
  localStorage.removeItem('nfc_me'); localStorage.removeItem('nfc_device'); localStorage.removeItem('nfc_splash');   // เครื่องนี้ไม่ผูกกับบัญชีเดิมแล้ว
  location.reload();
};
async function afterAuth() {
  if (S.store.mode === 'cloud' && S.store.claimAccount) {
    show('v-splash');
    try {   // ผูกเครื่องนี้กับบัญชีอีเมล: เครื่องแรกที่เข้าระบบ = ร้าน/กระเป๋าของบัญชี เครื่องอื่นใช้ร้านเดียวกัน
      const acc = await S.store.claimAccount({ device: deviceId, name: S.me.name || null, avatar: S.me.avatar || null });
      if (acc?.device_id) {
        if (acc.device_id !== deviceId) {
          deviceId = acc.device_id; localStorage.setItem('nfc_device', deviceId);
          if (S.me.role === 'seller') S.me.shop = mySellerShop();
          if (S.me.role === 'buyer' && S.me.shop === mySellerShop()) S.me.shop = null;
        }
        if (acc.name) S.me.name = acc.name;
        if (acc.avatar) S.me.avatar = acc.avatar;
        saveMe(); $('#in-name').value = S.me.name || ''; renderLoginAvatar();
      }
    } catch (e) {
      console.warn('account', e);
      if (!/could not find the function|does not exist|schema cache/i.test(e.message)) return splashStuck(errMsg(e));   // ไม่รู้ว่าเป็นบัญชีไหน → อย่าเพิ่งเข้าร้าน
    }   // ยังไม่ได้รัน SQL อัปเดต 16 → ใช้แบบผูกกับเครื่องไปก่อน
  }
  $('#btn-logout').hidden = S.store.mode !== 'cloud';
  S.isAdmin = false; S.store.isAdmin?.().then(v => { S.isAdmin = v; }).catch(() => {});   // ปุ่มจัดการสมาชิกในตั้งค่า
  // เปิดแอปทุกครั้ง: เข้าร้านตัวเอง (โหมดคนขาย) ก่อนเสมอ
  if (S.me.name) { S.me.role = 'seller'; S.me.shop = mySellerShop(); saveMe(); }
  if (S.me.name && S.me.role) {   // ไม่ใช่ครั้งแรก: ข้ามหน้าเริ่มต้น เข้าแอปเลย
    show('v-splash');
    const dog = setTimeout(() => splashStuck('เน็ตช้าหรือเชื่อมต่อไม่ได้'), 12000);   // กันค้างที่หน้าโหลด
    try { await enter(); clearTimeout(dog); if (OPEN.tab) goTo(OPEN.tab, OPEN.shop, OPEN.role); return; }
    catch (e) { clearTimeout(dog); console.warn('enter', e); splashStuck(errMsg(e)); return; }
  }
  show('v-login');   // ครั้งแรก: ตั้งชื่อ รูป แล้วเลือกเปิดร้าน/เป็นคนซื้อ
}
function splashStuck(msg) {
  if (!$('#v-splash').classList.contains('on')) return;
  $('#splash-msg').innerHTML = `${esc(msg)}<br><button class="btn sm" style="margin-top:8px" onclick="location.reload()">ลองใหม่</button>`;
  $('.splash .dots')?.remove();
}
// กลับมาจากลิงก์ยืนยันในอีเมล: #access_token=… (ไลบรารีจัดการเอง) หรือ #error=…
const linkErr = /[#&]error(_code)?=/.test(location.hash);
let fromLink = /[#&](access_token|error)=/.test(location.hash);
async function boot() {
  S.store = await createStore();
  S.store.onPics = onPics;
  if (S.store.mode === 'cloud') {
    S.store.onAuth(ev => { if (ev === 'SIGNED_OUT') { clearInterval(heartbeatT); showAuth(); } });
    if (!(await S.store.session())) {
      if (S.me.avatar) { $('#auth-av').hidden = false; $('#auth-av img').src = S.me.avatar; }
      showAuth();
      if (linkErr) $('#auth-msg').textContent = 'ลิงก์ยืนยันหมดอายุหรือถูกใช้แล้ว ลองเข้าสู่ระบบ ถ้าไม่ได้ให้สมัครใหม่';
      return;
    }
  }
  afterAuth();
}
/* ---------------- ปุ่มย้อนกลับ (ปัดขอบจอ Android) ----------------
   วาง "จุดกัน" ไว้บนประวัติเสมอ: กดย้อนกลับ → ทำทีละขั้นในแอป (หน้าย่อย → ตั้งค่า → ปิดหน้าต่าง → กลับแท็บหลัก → ออกจากร้าน)
   ถ้าอยู่หน้าแรกสุดแล้ว ต้องกดซ้ำภายใน 2 วินาทีถึงจะออกจากแอป */
let lastBackAt = 0, exiting = false;
const pushGuard = () => { try { history.pushState({ nfc: 'guard' }, ''); } catch {} };
function handleBack() {
  if ($('#zoom')?.classList.contains('on')) { closeZoom(); return true; }
  if ($('#ask')?.classList.contains('on')) { $('#ask [data-ask="0"]').click(); return true; }
  if ($('#overlay').classList.contains('on')) { const b = $('#sheet [data-back]'); if (b) b.click(); else closeSheet(); return true; }   // หน้าย่อย → ย้อนทีละหน้า
  if ($('#help-overlay')?.classList.contains('show')) { $('#help-overlay').classList.remove('show'); return true; }
  if ($('#v-login').classList.contains('on') && S.store && S.me.role) { show('v-app'); render(); return true; }  // หน้าโปรไฟล์ → กลับเข้าแอป
  if (!$('#v-app').classList.contains('on')) return false;
  const home = S.me.role === 'seller' ? 'incoming' : 'menu';
  if (inShop() && S.tab && S.tab !== home) { S.tab = home; S.dirty = {}; $('#main').scrollTop = 0; render(); return true; }
  if (S.me.role === 'buyer' && S.me.shop) { $('#btn-shops').click(); return true; }  // ในร้าน → กลับไปหน้าเลือกร้าน
  return false;
}
window.addEventListener('popstate', () => {
  if (exiting) return;
  if (fromLink) { fromLink = false; pushGuard(); return; }   // ไลบรารีเพิ่งล้าง # ออกจากที่อยู่ ไม่ใช่การกดย้อนกลับ
  if (handleBack()) { pushGuard(); return; }
  if (Date.now() - lastBackAt < 2000) { exiting = true; history.back(); return; }
  lastBackAt = Date.now(); toast('กดย้อนกลับอีกครั้งเพื่อออกจากแอป'); pushGuard();
});
// เปิดจากการแตะแจ้งเตือนตอนแอปปิดอยู่: /?tab=…&shop=…&role=… → ไปหน้านั้นหลังโหลดเสร็จ แล้วเอาออกจากที่อยู่
const OPEN = Object.fromEntries(new URLSearchParams(location.search));
try { history.replaceState({ nfc: 'root' }, '', OPEN.tab ? location.pathname : undefined); } catch {}
pushGuard();

boot();


/* ================= zoom viewer (v1.39): tap 🔍 on a menu photo ================= */
const BLANK = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22360%22 height=%22360%22/%3E';
const Z = { s: 1, x: 0, y: 0, pts: new Map(), start: null, lastTap: 0, pid: null };
function zApply(anim) {
  const img = $('#zoom-img'); if (!img) return;
  img.style.transition = anim ? 'transform .2s' : 'none';
  img.style.transform = `translate(${Z.x}px, ${Z.y}px) scale(${Z.s})`;
}
function zClamp() {
  const st = $('#zoom-stage'), img = $('#zoom-img'); if (!st || !img) return;
  Z.s = Math.min(5, Math.max(1, Z.s));
  const mx = Math.max(0, (img.offsetWidth * Z.s - st.clientWidth) / 2), my = Math.max(0, (img.offsetHeight * Z.s - st.clientHeight) / 2);
  Z.x = Math.min(mx, Math.max(-mx, Z.x)); Z.y = Math.min(my, Math.max(-my, Z.y));
}
function openZoom(id) {
  const p = product(id); if (!p) return;
  Z.s = 1; Z.x = 0; Z.y = 0; Z.pts.clear(); Z.pid = id;
  let el = $('#zoom');
  if (!el) { el = document.createElement('div'); el.id = 'zoom'; el.className = 'zoom-overlay'; document.body.appendChild(el); zBind(el); }
  const hd = p.image_hd, ready = hd && HD.get(hd)?.ok;
  el.innerHTML = `<button class="zoom-x" data-zclose aria-label="ปิด">✕</button>
    <div class="zoom-stage" id="zoom-stage">${p.image || p.picWait ? `<img id="zoom-img" src="${esc(ready ? hdSrc(hd) : p.image || BLANK)}" alt="" draggable="false" class="${!ready && (hd || !p.image) ? 'wait' : ''}${!p.image && !ready ? ' nopic' : ''}">` : `<div id="zoom-img" class="zoom-emoji">${esc(p.emoji || '🍽️')}</div>`}
      ${!ready && (hd || p.picWait) ? '<div class="zoom-spin" id="zoom-spin"></div>' : ''}</div>
    <div class="zoom-bar"><div><b>${esc(p.name)}</b><span>${fmt(p.price)} ฿</span></div>
      ${S.me.role === 'seller' ? `<button class="btn" data-zedit="${p.id}">✏️ แก้ไขเมนู</button>`
        : p.available ? `<div class="zq"><button data-zq="-1" aria-label="ลด">−</button><b id="zq-n">1</b><button data-zq="1" aria-label="เพิ่ม">+</button></div>` : '<span class="zoom-off">หมดแล้ว</span>'}</div>
    ${S.me.role !== 'seller' && p.available ? `<div class="zoom-add"><button class="btn green" data-zadd="${p.id}" id="zadd">🛒 ใส่ตะกร้า · ${fmt(p.price)} ฿</button>${S.cart[p.id] ? `<small>ในตะกร้าแล้ว ${S.cart[p.id]} ชิ้น</small>` : ''}</div>` : ''}`;
  Z.qty = 1;
  el.classList.add('on'); zApply();
  if (hd && !ready) {   // ยังโหลดรูปละเอียดไม่เสร็จ: ซ่อนรูปย่อ โชว์วงหมุน แล้วค่อยแสดงรูปชัดทีเดียว
    const show = src => { if (Z.pid !== id) return; const im = $('#zoom-img'); if (im) { im.src = src; im.classList.remove('wait'); } $('#zoom-spin')?.remove(); };
    const t = setTimeout(() => show(product(id)?.image || p.image || BLANK), 8000);          // เน็ตช้ามาก → ใช้รูปย่อไปก่อน
    loadHd(hd, true).then(ok => { clearTimeout(t); show(ok ? hdSrc(hd) : product(id)?.image || p.image || BLANK); });
  }
}
/* โหลดรูปละเอียดล่วงหน้าแบบเงียบๆ เพื่อให้กดซูมแล้วชัดทันที */
const HD = new Map();   // url → { ok, src, promise }  (ในรอบนี้โหลดแล้วไม่โหลดซ้ำ)
const HD_CACHE = 'nfc-hd-v1';   // เก็บไฟล์รูปไว้ในเครื่อง ปิดแอปแล้วเปิดใหม่ก็ไม่ต้องโหลดอีก
try { navigator.storage?.persist?.(); } catch {}
async function hdBlobUrl(url, urgent) {
  if (url.startsWith('data:') || !('caches' in window)) return url;
  const c = await caches.open(HD_CACHE);
  let res = await c.match(url);
  if (!res) {
    res = await fetch(url, { mode: 'cors', priority: urgent ? 'high' : 'low' });
    if (!res.ok) throw new Error('hd ' + res.status);
    await c.put(url, res.clone());
  }
  return URL.createObjectURL(await res.blob());
}
function loadHd(url, urgent) {
  let e = HD.get(url);
  if (!e) {
    e = { ok: false, src: url };
    e.promise = hdBlobUrl(url, urgent).catch(() => url).then(src => new Promise(res => {
      const im = new Image(); im.decoding = 'async';
      im.onload = () => { e.ok = true; e.src = src; res(true); };
      im.onerror = () => { HD.delete(url); res(false); };
      im.src = src;
    }));
    HD.set(url, e);
  }
  return e.promise;
}
const hdSrc = url => HD.get(url)?.src || url;
// ลบรูปในเครื่องที่ร้านนี้ไม่ได้ใช้แล้ว (เปลี่ยนรูป/ลบเมนู)
let pruneAt = 0;
async function pruneHd(list) {
  if (!('caches' in window) || !S.me.shop || Date.now() - pruneAt < 60000) return;
  pruneAt = Date.now();
  try {
    const keep = new Set((list || []).map(p => p.image_hd).filter(Boolean));
    const c = await caches.open(HD_CACHE), tag = `/nfc-images/${S.me.shop}/`;
    for (const req of await c.keys()) if (req.url.includes(tag) && !keep.has(req.url)) {
      await c.delete(req);
      const e = HD.get(req.url); if (e?.src?.startsWith('blob:')) URL.revokeObjectURL(e.src); HD.delete(req.url);
    }
  } catch {}
}
let hdQ = [];
function prefetchHd(list) {
  hdQ = (list || []).filter(p => p.image_hd && p.available !== false && !HD.has(p.image_hd)).map(p => p.image_hd);
  const next = () => { const u = hdQ.shift(); if (!u) return; loadHd(u).then(() => (window.requestIdleCallback || setTimeout)(next)); };
  next(); next();   // ทีละ 2 รูป
}
function closeZoom() { $('#zoom')?.classList.remove('on'); Z.pid = null; }
function zBind(el) {
  el.addEventListener('click', e => {
    if (e.target.closest('[data-zclose]') || e.target === el) return closeZoom();
    const ed = e.target.closest('[data-zedit]');
    if (ed) { closeZoom(); document.querySelector(`[data-edit="${ed.dataset.zedit}"]`)?.click(); return; }
    const q = e.target.closest('[data-zq]');
    if (q) {
      const p = product(Z.pid); Z.qty = Math.max(1, Math.min(20, (Z.qty || 1) + +q.dataset.zq)); sfx.tap();
      $('#zq-n').textContent = Z.qty; $('#zadd').textContent = `🛒 ใส่ตะกร้า ${Z.qty > 1 ? Z.qty + ' ชิ้น ' : ''}· ${fmt(p.price * Z.qty)} ฿`;
      return;
    }
    const a = e.target.closest('[data-zadd]');
    if (a) {
      const p = product(+a.dataset.zadd);
      if (!shopLive(S.shop)) return toast('ร้านปิดแล้ว 🔒');
      S.cart[p.id] = (S.cart[p.id] || 0) + (Z.qty || 1); sfx.tap(); closeZoom(); render();
      toast(`🛒 ใส่ ${p.name} ×${Z.qty || 1} แล้ว`, 'good');
    }
  });
  el.addEventListener('pointerdown', e => {
    if (!e.target.closest('#zoom-stage')) return;
    e.target.setPointerCapture?.(e.pointerId);
    Z.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (Z.pts.size === 1) {
      const now = Date.now();
      if (now - Z.lastTap < 300) {               // double tap → toggle 2.5×
        if (Z.s > 1) { Z.s = 1; Z.x = 0; Z.y = 0; }
        else { const r = $('#zoom-stage').getBoundingClientRect(); Z.s = 2.5; Z.x = -(e.clientX - r.left - r.width / 2) * 1.5; Z.y = -(e.clientY - r.top - r.height / 2) * 1.5; }
        zClamp(); zApply(true); Z.lastTap = 0; return;
      }
      Z.lastTap = now;
    }
    const [a, b] = [...Z.pts.values()];
    Z.start = { s: Z.s, x: Z.x, y: Z.y, a: { ...a }, d: b ? Math.hypot(a.x - b.x, a.y - b.y) : 0, m: b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null };
  });
  el.addEventListener('pointermove', e => {
    if (!Z.pts.has(e.pointerId) || !Z.start) return;
    Z.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const [a, b] = [...Z.pts.values()];
    if (b && Z.start.d) {
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      Z.s = Z.start.s * Math.hypot(a.x - b.x, a.y - b.y) / Z.start.d;
      Z.x = Z.start.x + (m.x - Z.start.m.x); Z.y = Z.start.y + (m.y - Z.start.m.y);
    } else if (Z.s > 1) { Z.x = Z.start.x + (a.x - Z.start.a.x); Z.y = Z.start.y + (a.y - Z.start.a.y); }
    zClamp(); zApply();
  });
  const up = e => { Z.pts.delete(e.pointerId); const [a] = [...Z.pts.values()]; Z.start = a ? { s: Z.s, x: Z.x, y: Z.y, a: { ...a }, d: 0, m: null } : null; if (Z.s < 1.05) { Z.s = 1; Z.x = 0; Z.y = 0; zApply(true); } };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', e => { e.preventDefault(); Z.s *= e.deltaY < 0 ? 1.15 : 1 / 1.15; zClamp(); zApply(); }, { passive: false });
}


/* ================= long-press drag to reorder menu (v1.40) ================= */
(() => {
  const HOLD = 420, SLOP = 10;
  let timer = null, start = null, row = null, list = null, grabDy = 0, lastY = 0, scrollT = null, suppress = false;
  const pt = e => e.touches ? e.touches[0] || e.changedTouches[0] : e;
  const isBlocked = t => t.closest('.switch, [data-edit], button');
  function down(e) {
    if (S.me.role !== 'seller' || S.tab !== 'manage' || S.drag) return;
    if (isBlocked(e.target)) return;
    const sum = e.target.closest('details.mgr > summary');
    const r = sum ? sum.parentElement : e.target.closest('.mrow'); if (!r) return;
    if (e.type === 'mousedown' && e.button !== 0) return;
    const q = pt(e); start = { x: q.clientX, y: q.clientY }; row = r;
    timer = setTimeout(() => activate(q.clientY), HOLD);
  }
  function activate(y) {
    timer = null; if (!row) return;
    list = row.parentElement; S.drag = true; suppress = true;
    navigator.vibrate?.(25);
    if (row.matches('details.mgr')) {             // ลากหมวด: พับทุกหมวดชั่วคราวให้ลากง่าย
      const before = row.getBoundingClientRect().top;
      list.classList.add('cat-sorting');
      const after = row.getBoundingClientRect().top;
      $('#main').scrollTop += after - before;     // ให้หมวดที่จับอยู่ใต้นิ้วเหมือนเดิม
    }
    const rect = row.getBoundingClientRect(); grabDy = Math.min(y - rect.top, rect.height - 4); lastY = y;
    row.classList.add('dragging'); list.classList.add('sorting');
    document.body.classList.add('no-select');
    scrollT = setInterval(autoScroll, 16);
  }
  function move(e) {
    if (!row) return;
    const q = pt(e);
    if (!S.drag) {   // ยังไม่ครบเวลา: ขยับนิ้วเยอะ = ตั้งใจเลื่อนจอ → ยกเลิก
      if (Math.hypot(q.clientX - start.x, q.clientY - start.y) > SLOP) cancel();
      return;
    }
    e.preventDefault(); lastY = q.clientY; place();
  }
  function place() {
    row.style.transform = '';
    const sibs = [...list.querySelectorAll(row.matches('details.mgr') ? ':scope > details.mgr' : ':scope > .mrow')];
    const i = sibs.indexOf(row);
    const prev = sibs[i - 1], next = sibs[i + 1];
    const top = lastY - grabDy;
    if (prev && top < prev.getBoundingClientRect().top + prev.offsetHeight / 2) list.insertBefore(row, prev);
    else if (next && top + row.offsetHeight > next.getBoundingClientRect().top + next.offsetHeight / 2) list.insertBefore(next, row);
    row.style.transform = `translateY(${top - row.getBoundingClientRect().top}px)`;
  }
  function autoScroll() {
    const m = $('#main'), r = m.getBoundingClientRect(), edge = 70;
    let v = 0;
    if (lastY < r.top + edge) v = -Math.ceil((r.top + edge - lastY) / 6);
    else if (lastY > r.bottom - edge) v = Math.ceil((lastY - (r.bottom - edge)) / 6);
    if (v) { m.scrollTop += v; place(); }
  }
  function cancel() { clearTimeout(timer); timer = null; row = null; start = null; }
  async function up() {
    clearTimeout(timer); timer = null;
    if (!S.drag) { row = null; return; }
    clearInterval(scrollT);
    const isCat = row.matches('details.mgr');
    let ids;
    if (isCat) {                                  // ลำดับหมวดใหม่ → เรียงเมนูทั้งร้านตามหมวด
      const cats = [...list.querySelectorAll(':scope > details.mgr')].map(el => el.dataset.mcat);
      const cur = [...S.products].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id);
      ids = cats.flatMap(c => cur.filter(p => (p.category || 'ทั่วไป') === c).map(p => p.id));
      cur.forEach(p => { if (!ids.includes(p.id)) ids.push(p.id); });
      list.classList.remove('cat-sorting');
    } else ids = [...list.querySelectorAll(':scope > .mrow')].map(el => +el.dataset.pid);
    row.classList.remove('dragging'); row.style.transform = ''; list.classList.remove('sorting');
    document.body.classList.remove('no-select');
    row = null; list = null;
    setTimeout(() => { suppress = false; }, 50);
    // ลำดับใหม่ทั้งร้าน: แทนที่เมนูของหมวดนี้ด้วยลำดับที่ลาก
    const set = new Set(ids), all = [...S.products].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id);
    let k = 0; const order = all.map(p => set.has(p.id) ? ids[k++] : p.id);
    const changed = order.map((id, i) => ({ id, sort: i })).filter(({ id, sort }) => S.products.find(p => p.id === id)?.sort !== sort);
    order.forEach((id, i) => { const p = S.products.find(x => x.id === id); if (p) p.sort = i; });
    S.products.sort((a, b) => a.sort - b.sort);
    S.drag = false;
    if (changed.length) {
      try { await S.store.reorderProducts(changed); sfx.tap(); toast(isCat ? 'จัดลำดับหมวดแล้ว ✅' : 'จัดลำดับเมนูแล้ว ✅', 'good'); }
      catch (err) { toast(errMsg(err), 'bad'); }
    }
    S.renderLater = false; await refresh();
  }
  document.addEventListener('touchstart', down, { passive: true });
  document.addEventListener('touchmove', move, { passive: false });
  document.addEventListener('touchend', up); document.addEventListener('touchcancel', up);
  document.addEventListener('mousedown', down);
  document.addEventListener('mousemove', e => { if (row) move(e); });
  document.addEventListener('mouseup', up);
  document.addEventListener('contextmenu', e => { if (e.target.closest('.mrow, details.mgr > summary')) e.preventDefault(); });
  document.addEventListener('click', e => { if (suppress) { e.stopPropagation(); e.preventDefault(); } }, true);
})();


/* ================= profile sheet (v1.42): ชื่อคน แยกจากชื่อร้าน ================= */
function profileSheet() {
  const w = S.me.role === 'seller' ? S.personalW : myWallet();
  openSheet(`<h2>👤 โปรไฟล์ของฉัน</h2>
    <div class="pf-head"><button class="avatar big" id="pf-av" data-act="pf-avatar" type="button">${avatarHtml(S.me.avatar, '🙂')}</button>
      <div><small class="muted">แตะรูปเพื่อเปลี่ยน</small><div class="pf-wallet">👛 Wallet ส่วนตัว <b>${fmt(w?.balance)} ฿</b></div></div></div>
    <label class="field"><span>ชื่อของฉัน (ชื่อคน)</span><input id="pf-name" maxlength="20" value="${esc(S.me.name || '')}" placeholder="เช่น น้องปุ้ย" /></label>
    <p class="muted" style="font-size:13px;margin-top:-4px">ใช้เป็นชื่อลูกค้าตอนสั่งของ และชื่อเจ้าของร้าน${S.me.role === 'seller' ? ` · ชื่อร้าน “${esc(S.shop?.name || '')}” แก้ที่ <b>⚙️ ตั้งค่า › ข้อมูลร้าน</b>` : ''}</p>
    <div class="row">${backBtn()}<button class="btn green grow" data-act="pf-save">💾 บันทึก</button></div>
`);
}

/* ================= ตั้งค่า (v1.70): ปุ่ม ⚙️ บนหัวแอป ================= */
function settingsSheet() {
  const seller = S.me.role === 'seller';
  openSheet(`<div class="set-head"><h2>⚙️ ตั้งค่า</h2><small class="ver">${verText()}</small><button class="set-x" data-act="close" aria-label="ปิด">✕</button></div><div id="set-list">${tiles([
    seller && S.shop && ['sheet-shopinfo', '🏪', 'ข้อมูลร้าน', 'ชื่อ · โลโก้'],
    ['profile', '👤', 'โปรไฟล์', `${esc(S.me.name || 'ชื่อของฉัน')} · ${fmt((seller ? S.personalW : myWallet())?.balance)} ฿`],
    [notifyOn() ? 'notify-test' : 'notify-on', notifyOn() ? '🔔' : '🔕', 'แจ้งเตือน', notifyOn() ? (S.pushOn ? 'เตือนแม้ปิดแอป' : 'เปิดอยู่ · แตะทดสอบ') : 'ปิดอยู่ · แตะเปิด'],
    S.isAdmin && ['sheet-users', '🛡️', 'จัดการสมาชิก', 'เฉพาะผู้ดูแล'],
    ['share-app', '📤', 'แชร์แอป', 'QR · ลิงก์'],
    S.store?.mode === 'cloud' && ['pf-logout', '🚪', 'ออกจากระบบ', 'บัญชีนี้'],
  ].filter(Boolean))}</div>`);
}
const backBtn = (to = 'settings', cls = '') => `<button class="btn ghost ${cls}" data-act="${to}" data-back>‹ กลับ</button>`;   // หน้าย่อย: ปุ่มย้อนกลับของมือถือก็กดปุ่มนี้ให้
const refreshSettings = () => { if ($('#set-list') && $('#overlay').classList.contains('on')) settingsSheet(); };   // สถานะแจ้งเตือนเปลี่ยนขณะเปิดอยู่

/* ================= จัดการสมาชิก (v1.70): เฉพาะผู้ดูแล · ต้องรัน SQL อัปเดต 31 ================= */
const dayText = t => t ? new Date(t).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' }) : '-';
const userTitle = u => esc(u.shop || u.name || 'ยังไม่มีร้าน');
async function usersSheet() {
  const head = n => `<h2>🛡️ สมาชิก${n === undefined ? '' : ` (${n})`}</h2>`, foot = `<div style="margin-top:12px">${backBtn('settings', 'block')}</div>`;
  openSheet(`${head()}<p class="muted" id="users-wait">กำลังโหลด…</p>${foot}`);
  const here = () => $('#users-wait') && $('#overlay').classList.contains('on');   // ปิดหรือไปหน้าอื่นระหว่างรอ → ไม่เด้งกลับมา
  try {
    S.users = await S.store.adminUsers();
    if (!here()) return;
    openSheet(`${head(S.users.length)}<div class="list">${S.users.map((u, i) => `<button class="item urow" data-user="${i}"><div class="body"><b>${userTitle(u)}${u.me ? ' <small>(คุณ)</small>' : ''}</b>
      <small>${esc(u.email || 'ไม่มีอีเมล')}</small><small>👛 ${fmt(u.wallet)} ฿ · ${u.orders} ออเดอร์ · สมัคร ${dayText(u.created_at)}</small></div><span class="muted">›</span></button>`).join('')}</div>${foot}`);
  } catch (err) { if (here()) $('#users-wait').textContent = errMsg(err); }
}
function userSheet(u) {
  if (!u) return;
  const row = (k, v) => `<div class="urow-line"><span>${k}</span><b>${v}</b></div>`;
  const lock = u.me || u.admin ? 'บัญชีผู้ดูแลลบไม่ได้' : u.other.length ? `ลบไม่ได้ เพราะมีข้อมูลใน ${u.other.map(esc).join(', ')}` : '';
  openSheet(`<h2>${userTitle(u)}</h2>
    <p class="muted" style="overflow-wrap:anywhere">${esc(u.email || 'ไม่มีอีเมล')}</p>
    <div class="ubox">${row('ร้าน', u.shop ? `${esc(u.shop)} · ${u.menus} เมนู` : 'ไม่มี')}${row('Wallet', fmt(u.wallet) + ' ฿')}${row('ลิ้นชักร้าน', fmt(u.till) + ' ฿')}
      ${row('ออเดอร์', u.orders + (u.open ? ` (ค้าง ${u.open})` : ''))}${row('เข้าระบบล่าสุด', dayText(u.last_at))}</div>
    ${lock ? `<p class="muted">🔒 ${lock}</p>` : `<p class="muted" style="font-size:13px">ลบแล้วบัญชี ร้าน เมนู รูป และ Wallet จะหายถาวร และใช้บัญชีนี้กับแอปอื่นไม่ได้ · ออเดอร์ที่ทำกับคนอื่นยังอยู่${u.open ? ' ออเดอร์ที่ค้างจะถูกยกเลิก' : ''}</p>`}
    <div class="row">${backBtn('sheet-users', 'grow')}${lock ? '' : `<button class="btn grow" data-deluser="${esc(u.id)}">🗑 ลบสมาชิก</button>`}</div>`);
}
async function deleteUser(btn) {
  const u = (S.users || []).find(x => x.id === btn.dataset.deluser);
  if (!u || !(await ask(`ลบ <b>${esc(u.email || '')}</b><br>${u.shop ? `และร้าน “${esc(u.shop)}” ` : ''}ถาวร?<br><small>กู้คืนไม่ได้</small>`, { ok: 'ลบถาวร', danger: true }))) return;
  btn.disabled = true; btn.textContent = 'กำลังลบ…';
  try { await S.store.adminDeleteUser(u); toast('ลบสมาชิกแล้ว', 'good'); if (btn.isConnected) await usersSheet(); refresh(); }
  catch (err) { sfx.bad(); toast(errMsg(err), 'bad'); if (btn.isConnected) { btn.disabled = false; btn.textContent = '🗑 ลบสมาชิก'; } }
}

/* ================= แชร์แอป (v1.64): การ์ด QR + ลิงก์ที่เปิดด้วยเบราว์เซอร์ตาม OS ================= */
// openExternalBrowser=1 = บอก LINE ให้เปิดเบราว์เซอร์นอกแอป · ลิงก์นี้ต้องตรงกับใน assets/share-qr.svg
const SHARE_URL = 'https://nfc-shop-sigma.vercel.app/install?openExternalBrowser=1';
function shareSheet() {
  openSheet(`<h2>📤 แชร์แอป</h2>
    <a class="qrcard" href="/install" target="_blank" rel="noopener"><b>NFC</b><img src="assets/share-qr.svg" alt="QR เปิดแอป NFC"><span>สแกน หรือแตะการ์ดเพื่อเปิด</span></a>
    <p class="muted qrnote">Android เปิดด้วย Chrome · iPhone เปิดด้วย Safari</p>
    <div class="row">${backBtn()}<button class="btn ghost grow" data-act="share-copy">คัดลอกลิงก์</button><button class="btn grow" data-act="share-send">ส่งลิงก์</button></div>`);
}
async function copyShare() {
  try { await navigator.clipboard.writeText(SHARE_URL); toast('คัดลอกลิงก์แล้ว ✅', 'good'); }
  catch { toast('คัดลอกไม่ได้ ให้สแกน QR แทน', 'bad'); }
}
async function shareApp() {
  if (!navigator.share) return copyShare();
  try { await navigator.share({ title: 'NFC – ร้านจำลอง', url: SHARE_URL }); }
  catch (e) { if (e.name !== 'AbortError') copyShare(); }
}
