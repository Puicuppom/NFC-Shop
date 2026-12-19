// NFC – Nong's Fried Chicken · POS shop game

/* ================= DATA ================= */
const MENU = [
  { id: 'chicken', emo: '🍗', name: 'ไก่ทอด',        price: 35,  unlock: 0 },
  { id: 'fries',   emo: '🍟', name: 'เฟรนช์ฟรายส์',   price: 29,  unlock: 0 },
  { id: 'cola',    emo: '🥤', name: 'โคล่า',          price: 20,  unlock: 0 },
  { id: 'burger',  emo: '🍔', name: 'เบอร์เกอร์ไก่',   price: 59,  unlock: 0 },
  { id: 'rice',    emo: '🍚', name: 'ข้าวไก่ทอด',      price: 49,  unlock: 150 },
  { id: 'icecream',emo: '🍦', name: 'ไอศกรีม',        price: 25,  unlock: 200 },
  { id: 'nugget',  emo: '🧆', name: 'ไก่ป๊อป',         price: 45,  unlock: 300 },
  { id: 'corn',    emo: '🌽', name: 'ข้าวโพดคลุก',     price: 30,  unlock: 350 },
  { id: 'wrap',    emo: '🌯', name: 'ไก่แรป',         price: 55,  unlock: 500 },
  { id: 'pie',     emo: '🥧', name: 'พายเผือก',        price: 32,  unlock: 600 },
  { id: 'bucket',  emo: '🪣', name: 'บักเก็ตครอบครัว', price: 199, unlock: 1200 },
];
const UPGRADES = [
  { id: 'chair',  emo: '🪑', name: 'เก้าอี้นุ่ม',        desc: 'ลูกค้ารอได้นานขึ้น +4 วิ/ระดับ', base: 250, max: 3 },
  { id: 'neon',   emo: '💡', name: 'ป้ายไฟ NFC',        desc: 'ทิป +25%/ระดับ',              base: 300, max: 3 },
  { id: 'clock',  emo: '⏰', name: 'ขยายเวลาเปิดร้าน', desc: 'เวลาต่อวัน +15 วิ/ระดับ',      base: 400, max: 2 },
  { id: 'drawer', emo: '🗄️', name: 'ลิ้นชักเงินอัจฉริยะ', desc: 'แสดงยอดที่ต้องทอนให้เห็น',   base: 600, max: 1 },
  { id: 'heart',  emo: '💖', name: 'พนักงานยิ้มหวาน',   desc: 'หัวใจเริ่มต้น +1',            base: 800, max: 1 },
];
const FACES = ['🙂','😀','🧑','👩','👨','👧','👦','👵','👴','🧔','👩‍🦱','👨‍🦰','🧕','👲','🤠','🥸','🤓','😎'];
const CASH = [1, 2, 5, 10, 20, 50, 100, 500];
const CASH_COLOR = { 20: '#3d9a4f', 50: '#3b6fd1', 100: '#d1453b', 500: '#7a4bc2' };

/* ================= SAVE / CLOUD ================= */
const LS_KEY = 'nfc_save_v1';
const deviceId = (() => {
  let id = localStorage.getItem('nfc_device');
  if (!id) { id = crypto.randomUUID(); localStorage.setItem('nfc_device', id); }
  return id;
})();
const defaultSave = () => ({ name: '', day: 1, money: 0, best: 0, unlocked: MENU.filter(m => !m.unlock).map(m => m.id), upgrades: {}, updatedAt: 0 });
let save = { ...defaultSave(), ...(JSON.parse(localStorage.getItem(LS_KEY) || 'null') || {}) };

const cfg = window.NFC_CONFIG || {};
let sb = null;
async function initSupabase() {
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY || cfg.SUPABASE_URL.includes('YOUR_')) return;
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    sb = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY);
  } catch { sb = null; }
}

function persist() {
  save.updatedAt = Date.now();
  localStorage.setItem(LS_KEY, JSON.stringify(save));
  pushCloud();
}
let pushTimer;
function pushCloud() {
  if (!sb) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(async () => {
    const { error } = await sb.from('nfc_saves').upsert({
      device_id: deviceId, player_name: save.name || 'เชฟนิรนาม', day: save.day, money: save.money,
      best: save.best, unlocked: save.unlocked, upgrades: save.upgrades, updated_at: new Date(save.updatedAt).toISOString(),
    });
    setCloud(error ? '⚠️ บันทึกคลาวด์ไม่สำเร็จ (เก็บในเครื่องแล้ว)' : '☁️ บันทึกขึ้น Supabase แล้ว');
  }, 600);
}
async function pullCloud() {
  if (!sb) { setCloud('💾 โหมดออฟไลน์ (ยังไม่ได้ตั้งค่า Supabase ใน config.js)'); return; }
  const { data, error } = await sb.from('nfc_saves').select('*').eq('device_id', deviceId).maybeSingle();
  if (error) { setCloud('⚠️ เชื่อม Supabase ไม่ได้ – เล่นแบบออฟไลน์'); return; }
  if (data && new Date(data.updated_at).getTime() > (save.updatedAt || 0)) {
    save = { ...save, name: data.player_name, day: data.day, money: data.money, best: data.best,
      unlocked: data.unlocked || save.unlocked, upgrades: data.upgrades || {}, updatedAt: new Date(data.updated_at).getTime() };
    localStorage.setItem(LS_KEY, JSON.stringify(save));
  }
  setCloud('☁️ เชื่อมต่อ Supabase แล้ว');
  renderTitle();
}
async function submitScore(score, day, served) {
  const local = JSON.parse(localStorage.getItem('nfc_board') || '[]');
  local.push({ player_name: save.name || 'เชฟนิรนาม', score, day });
  local.sort((a, b) => b.score - a.score);
  localStorage.setItem('nfc_board', JSON.stringify(local.slice(0, 10)));
  if (sb) await sb.from('nfc_scores').insert({ device_id: deviceId, player_name: save.name || 'เชฟนิรนาม', score, day, served });
}
async function loadBoard() {
  if (sb) {
    const { data, error } = await sb.from('nfc_scores').select('player_name,score,day').order('score', { ascending: false }).limit(10);
    if (!error) return data;
  }
  return JSON.parse(localStorage.getItem('nfc_board') || '[]');
}
const setCloud = t => ($('#cloud-status').textContent = t);

/* ================= HELPERS ================= */
const $ = s => document.querySelector(s);
const rand = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const pick = a => a[Math.floor(Math.random() * a.length)];
const fmt = n => n.toLocaleString('th-TH');
const lvl = id => save.upgrades[id] || 0;
const item = id => MENU.find(m => m.id === id);

function show(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  $(id).classList.add('active');
}
let toastT;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg; t.className = `toast show ${kind}`;
  clearTimeout(toastT); toastT = setTimeout(() => (t.className = 'toast'), 1400);
}
function shake(el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

/* --- tiny sound fx --- */
let actx;
function beep(freq = 660, dur = 0.08, type = 'square', vol = 0.06, when = 0) {
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.value = freq; g.gain.value = vol;
    o.connect(g); g.connect(actx.destination);
    const t = actx.currentTime + when;
    o.start(t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.stop(t + dur);
  } catch {}
}
const sfx = {
  tap: () => beep(880, 0.05),
  ching: () => { beep(1046, 0.1, 'triangle', 0.1); beep(1568, 0.25, 'triangle', 0.1, 0.08); },
  bad: () => { beep(200, 0.2, 'sawtooth', 0.08); beep(150, 0.25, 'sawtooth', 0.08, 0.15); },
  bell: () => beep(1318, 0.3, 'sine', 0.1),
};

/* ================= TITLE ================= */
function renderTitle() {
  $('#player-name').value = save.name || '';
  $('#save-line').textContent = save.day > 1 || save.money
    ? `ต่อจากวันที่ ${save.day} · เงินสะสม ${fmt(save.money)} ฿ · สถิติ ${fmt(save.best)} ฿/วัน` : 'ร้านใหม่เอี่ยม! พร้อมเปิดร้านวันแรก';
}
$('#player-name').addEventListener('change', e => { save.name = e.target.value.trim(); persist(); });

/* ================= GAME STATE ================= */
let G = null;
function startDay() {
  save.name = $('#player-name').value.trim() || save.name;
  const dayLen = 90 + lvl('clock') * 15;
  G = {
    time: dayLen, hearts: 3 + lvl('heart'), maxHearts: 3 + lvl('heart'),
    queue: [], current: null, ticket: {}, served: 0, missed: 0, sales: 0, tips: 0, wrong: 0,
    spawnIn: 1.5, paused: false, paying: null, over: false,
  };
  renderMenu(); renderTicket(); renderHud(); renderCustomer(); renderQueue();
  show('#screen-game');
  last = performance.now();
  cancelAnimationFrame(loopId); loopId = requestAnimationFrame(loop);
}

function makeCustomer() {
  const day = save.day;
  const pool = save.unlocked;
  const lines = Math.min(1 + Math.floor(Math.random() * Math.min(4, 1 + day / 2)), pool.length);
  const order = {};
  const ids = [...pool].sort(() => Math.random() - 0.5).slice(0, lines);
  ids.forEach(id => (order[id] = item(id).price >= 150 ? 1 : rand(1, day >= 3 ? 3 : 2)));
  const patience = Math.max(14, 30 - day * 1.2) + lvl('chair') * 4 + lines * 3;
  return { face: pick(FACES), order, patience, left: patience };
}
const orderTotal = o => Object.entries(o).reduce((s, [id, q]) => s + item(id).price * q, 0);

let last = 0, loopId;
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (G && !G.paused && !G.over) tick(dt);
  loopId = requestAnimationFrame(loop);
}
function tick(dt) {
  G.time -= dt;
  // spawn
  G.spawnIn -= dt;
  const maxQ = 2 + Math.min(3, Math.floor(save.day / 2));
  if (G.spawnIn <= 0 && G.queue.length < maxQ && G.time > 8) {
    G.queue.push(makeCustomer());
    G.spawnIn = Math.max(3.5, 9 - save.day * 0.5) + Math.random() * 3;
    renderQueue();
  }
  if (!G.current && G.queue.length) { G.current = G.queue.shift(); renderCustomer(true); renderQueue(); sfx.bell(); }
  // patience (waiting queue also loses a little patience)
  G.queue.forEach(c => (c.left -= dt * 0.35));
  if (G.current && !G.paying) {
    G.current.left -= dt;
    if (G.current.left <= 0) customerLeaves();
  }
  renderHud(); renderPatience();
  if (G.time <= 0 || G.hearts <= 0) endDay();
}
function customerLeaves() {
  G.missed++; G.hearts--; sfx.bad();
  toast('😤 ลูกค้ารอนานเกินไป เดินออกแล้ว!', 'bad');
  G.current = null; G.ticket = {}; renderTicket(); renderCustomer();
}

/* ================= RENDER GAME ================= */
function renderHud() {
  $('#hud-day').textContent = save.day;
  $('#hud-time').textContent = Math.max(0, Math.ceil(G.time));
  $('#hud-money').textContent = fmt(G.sales + G.tips);
  $('#hud-hearts').textContent = '❤️'.repeat(Math.max(0, G.hearts)) + '🤍'.repeat(Math.max(0, G.maxHearts - G.hearts));
}
function renderQueue() { $('#queue').innerHTML = G.queue.map(c => `<span>${c.face}</span>`).join(''); }
function renderCustomer(pop) {
  const c = G.current, face = $('#cust-face');
  if (!c) { face.textContent = '🚪'; $('#cust-bubble').innerHTML = 'รอลูกค้าสักครู่…'; return; }
  face.textContent = c.face;
  if (pop) { face.classList.remove('pop'); void face.offsetWidth; face.classList.add('pop'); }
  renderBubble();
}
function renderBubble() {
  const c = G.current; if (!c) return;
  $('#cust-bubble').innerHTML = 'ขอ ' + Object.entries(c.order).map(([id, q]) => {
    const ok = (G.ticket[id] || 0) === q;
    return `<span class="ord ${ok ? 'done' : ''}">${item(id).emo} ${item(id).name} ×${q}</span>`;
  }).join('') + 'ค่ะ/ครับ 🙏';
}
function renderPatience() {
  const bar = $('#patience-bar');
  const c = G.current;
  const p = c ? Math.max(0, c.left / c.patience) : 0;
  bar.style.width = p * 100 + '%';
  bar.style.background = p > 0.5 ? 'var(--green)' : p > 0.25 ? 'var(--gold)' : 'var(--red)';
  if (c) $('#cust-face').textContent = p < 0.25 ? '😠' : p < 0.5 ? '😐' : c.face;
}
function renderMenu() {
  $('#pos-menu').innerHTML = MENU.filter(m => save.unlocked.includes(m.id)).map(m =>
    `<button class="menu-btn" data-id="${m.id}"><span class="emo">${m.emo}</span><span class="nm">${m.name}</span><span class="pr">${m.price}฿</span></button>`).join('');
}
function renderTicket() {
  const entries = Object.entries(G.ticket).filter(([, q]) => q > 0);
  $('#ticket-lines').innerHTML = entries.length
    ? entries.map(([id, q]) => `<div class="tline" data-id="${id}"><span>${item(id).emo} ${item(id).name} ×${q}</span><b>${item(id).price * q}</b></div>`).join('')
    : '<div class="empty">แตะเมนูเพื่อเพิ่ม</div>';
  $('#ticket-total').textContent = fmt(orderTotal(G.ticket));
  renderBubble();
}

/* ================= POS ACTIONS ================= */
$('#pos-menu').addEventListener('click', e => {
  const b = e.target.closest('.menu-btn'); if (!b || !G) return;
  G.ticket[b.dataset.id] = (G.ticket[b.dataset.id] || 0) + 1; sfx.tap(); renderTicket();
});
$('#ticket-lines').addEventListener('click', e => {
  const l = e.target.closest('.tline'); if (!l) return;
  const id = l.dataset.id; G.ticket[id]--; if (G.ticket[id] <= 0) delete G.ticket[id]; sfx.tap(); renderTicket();
});
$('#btn-clear').onclick = () => { G.ticket = {}; renderTicket(); };
$('#btn-checkout').onclick = () => {
  const c = G.current;
  if (!c) return toast('ยังไม่มีลูกค้าเลย 😅');
  const want = c.order, have = Object.fromEntries(Object.entries(G.ticket).filter(([, q]) => q > 0));
  const same = Object.keys(want).length === Object.keys(have).length && Object.entries(want).every(([id, q]) => have[id] === q);
  if (!same) { sfx.bad(); shake($('.pos-ticket')); c.left -= 2; return toast('❌ ออเดอร์ไม่ตรง ลองเช็คอีกที!', 'bad'); }
  openPay(orderTotal(want));
};

/* ================= PAYMENT / CHANGE ================= */
function customerPays(total) {
  const r = Math.random();
  if (r < 0.15) return total; // exact
  const opts = [20, 50, 100, 500, 1000].filter(n => n >= total);
  const roundUp = Math.ceil(total / 100) * 100;
  if (r < 0.4 && roundUp > total) return roundUp;
  if (r < 0.55 && total % 10) return Math.ceil(total / 10) * 10;
  return opts[Math.min(opts.length - 1, rand(0, 1))] || Math.ceil(total / 1000) * 1000;
}
function openPay(total) {
  const given = customerPays(total);
  G.paying = { total, given, change: 0, need: given - total };
  $('#pay-total').textContent = fmt(total);
  $('#pay-given').textContent = fmt(given);
  $('#pay-need').textContent = lvl('drawer') ? fmt(given - total) : '?';
  $('#pay-hint').textContent = given === total ? 'ลูกค้าจ่ายพอดี ไม่ต้องทอน กด “ทอนเงิน” ได้เลย' : 'คิดเลขในใจแล้วกดแบงก์/เหรียญเพื่อทอน';
  updateChange();
  $('#pay-overlay').classList.add('show');
}
function updateChange() { $('#pay-change').textContent = fmt(G.paying.change); }
$('#cash-buttons').innerHTML = CASH.map(v =>
  `<button data-v="${v}" class="${v < 20 ? 'coin' : ''}" style="${CASH_COLOR[v] ? `background:${CASH_COLOR[v]}` : ''}">${v}</button>`).join('');
$('#cash-buttons').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !G.paying) return;
  G.paying.change += +b.dataset.v; sfx.tap(); updateChange();
});
$('#btn-change-reset').onclick = () => { G.paying.change = 0; updateChange(); };
$('#btn-change-ok').onclick = () => {
  const p = G.paying, c = G.current;
  $('#pay-overlay').classList.remove('show');
  G.paying = null;
  if (p.change !== p.need) {
    G.wrong++; G.hearts--; sfx.bad();
    toast(p.change < p.need ? `😡 ทอนขาด! ต้องทอน ${p.need} ฿` : `😅 ทอนเกิน! ต้องทอน ${p.need} ฿`, 'bad');
    G.sales += p.change > p.need ? p.total - (p.change - p.need) : 0;
  } else {
    const speed = Math.max(0, c.left / c.patience);
    const tip = Math.round(p.total * 0.2 * speed * (1 + lvl('neon') * 0.25));
    G.sales += p.total; G.tips += tip; G.served++; sfx.ching();
    toast(tip ? `✅ ขอบคุณค่ะ! +${p.total} ฿ ทิป ${tip} ฿` : `✅ ขอบคุณค่ะ! +${p.total} ฿`, 'good');
  }
  G.current = null; G.ticket = {}; renderTicket(); renderCustomer(); renderHud();
};

/* ================= PAUSE / END ================= */
$('#btn-pause').onclick = () => { G.paused = true; $('#pause-overlay').classList.add('show'); };
$('#btn-resume').onclick = () => { G.paused = false; $('#pause-overlay').classList.remove('show'); };
$('#btn-quit').onclick = () => { $('#pause-overlay').classList.remove('show'); endDay(); };

function endDay() {
  if (G.over) return;
  G.over = true;
  $('#pay-overlay').classList.remove('show');
  const total = Math.max(0, G.sales + G.tips);
  const playedDay = save.day;
  const stars = G.hearts <= 0 ? 1 : total >= 400 + playedDay * 150 ? 3 : total >= 200 + playedDay * 80 ? 2 : 1;
  save.money += total;
  save.best = Math.max(save.best, total);
  if (G.hearts > 0) save.day++;
  persist();
  submitScore(total, playedDay, G.served);
  $('#sum-day').textContent = playedDay;
  $('#sum-stars').textContent = '⭐'.repeat(stars) + '☆'.repeat(3 - stars);
  $('#sum-served').textContent = G.served;
  $('#sum-missed').textContent = G.missed;
  $('#sum-sales').textContent = fmt(G.sales) + ' ฿';
  $('#sum-tips').textContent = fmt(G.tips) + ' ฿';
  $('#sum-wrong').textContent = G.wrong;
  $('#sum-total').textContent = fmt(total) + ' ฿';
  $('#btn-next').textContent = G.hearts > 0 ? `➡️ เปิดร้านวันที่ ${save.day}` : `🔁 ลองวันที่ ${save.day} อีกครั้ง`;
  show('#screen-summary');
}

/* ================= SHOP ================= */
let shopReturn = '#screen-title';
function openShop(from) { shopReturn = from; renderShop(); show('#screen-shop'); }
function upCost(u) { return u.base * (lvl(u.id) + 1); }
function renderShop() {
  $('#shop-money').textContent = fmt(save.money);
  $('#shop-menu').innerHTML = MENU.filter(m => m.unlock).map(m => {
    const owned = save.unlocked.includes(m.id);
    return `<div class="shop-item"><span class="emo">${m.emo}</span><div class="info"><b>${m.name}</b><br>ขาย ${m.price} ฿</div>
      ${owned ? '<span>✅ มีแล้ว</span>' : `<button class="btn" data-menu="${m.id}" ${save.money < m.unlock ? 'disabled' : ''}>${fmt(m.unlock)} ฿</button>`}</div>`;
  }).join('');
  $('#shop-upgrades').innerHTML = UPGRADES.map(u => {
    const l = lvl(u.id), maxed = l >= u.max;
    return `<div class="shop-item"><span class="emo">${u.emo}</span><div class="info"><b>${u.name}</b> (${l}/${u.max})<br>${u.desc}</div>
      ${maxed ? '<span>✅ สูงสุด</span>' : `<button class="btn" data-up="${u.id}" ${save.money < upCost(u) ? 'disabled' : ''}>${fmt(upCost(u))} ฿</button>`}</div>`;
  }).join('');
}
$('#screen-shop').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.menu) {
    const m = item(b.dataset.menu);
    if (save.money < m.unlock) return;
    save.money -= m.unlock; save.unlocked.push(m.id);
  } else if (b.dataset.up) {
    const u = UPGRADES.find(x => x.id === b.dataset.up), cost = upCost(u);
    if (save.money < cost) return;
    save.money -= cost; save.upgrades[u.id] = lvl(u.id) + 1;
  } else return;
  sfx.ching(); persist(); renderShop();
});
$('#btn-shop-back').onclick = () => { renderTitle(); show(shopReturn); };

/* ================= BOARD ================= */
async function openBoard() {
  show('#screen-board');
  $('#board-list').innerHTML = '<li>กำลังโหลด…</li>';
  const rows = await loadBoard();
  $('#board-list').innerHTML = rows.length
    ? rows.map(r => `<li>${escapeHtml(r.player_name)} <small>(วันที่ ${r.day})</small><span>${fmt(r.score)} ฿</span></li>`).join('')
    : '<li>ยังไม่มีสถิติ ไปเปิดร้านกันเลย!</li>';
}
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================= NAV ================= */
$('#btn-play').onclick = startDay;
$('#btn-next').onclick = startDay;
$('#btn-sum-home').onclick = () => { renderTitle(); show('#screen-title'); };
$('#btn-shop-title').onclick = () => openShop('#screen-title');
$('#btn-sum-shop').onclick = () => openShop('#screen-summary');
$('#btn-board').onclick = openBoard;
$('#btn-board-back').onclick = () => show('#screen-title');
$('#btn-help').onclick = () => $('#help-overlay').classList.add('show');
$('#btn-help-close').onclick = () => $('#help-overlay').classList.remove('show');
document.addEventListener('visibilitychange', () => {
  if (document.hidden && G && !G.over && $('#screen-game').classList.contains('active')) $('#btn-pause').click();
});

renderTitle();
initSupabase().then(pullCloud);
if (!localStorage.getItem('nfc_seen_help')) { $('#help-overlay').classList.add('show'); localStorage.setItem('nfc_seen_help', '1'); }
