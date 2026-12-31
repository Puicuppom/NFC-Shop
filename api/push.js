// ตัวส่ง Web Push: ฐานข้อมูล (SQL อัปเดต 21) เรียกผ่าน pg_net พร้อมกุญแจและรายชื่อเครื่องที่จะส่ง
// ไฟล์นี้ไม่เก็บความลับใดๆ: คนที่ไม่มีกุญแจในฐานข้อมูล ส่งถึงผู้ใช้ของเราไม่ได้
const crypto = require('crypto');

// คีย์สาธารณะชุดเดียวกับ config.js
const SUPABASE_URL = 'https://fmbympgecspgqtnazrbm.supabase.co';
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZtYnltcGdlY3NwZ3F0bmF6cmJtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTA3NDkwOTksImV4cCI6MjA2NjMyNTA5OX0.rqOrNDNRTF7WnDS6utTTKfFoNZKPiMZV_ttqYzYCaJs';
const SUBJECT = 'https://nfc-shop-sigma.vercel.app';
const PUSH_HOST = /^(fcm\.googleapis\.com|[\w.-]+\.push\.apple\.com|[\w.-]+\.push\.services\.mozilla\.com|[\w.-]+\.notify\.windows\.com)$/;
const TTL = 4 * 3600;   // เครื่องออฟไลน์อยู่: เก็บไว้ส่งไม่เกิน 4 ชม.

const b64 = b => Buffer.from(b).toString('base64url');
const unb64 = s => Buffer.from(String(s), 'base64url');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();

function publicKey(priv) {
  const d = unb64(priv); if (d.length !== 32) throw new Error('BAD_KEY');
  const e = crypto.createECDH('prime256v1'); e.setPrivateKey(d);
  return e.getPublicKey();   // 65 ไบต์ (uncompressed)
}

const jwts = new Map();   // ใช้ใบรับรองเดิมซ้ำ (Apple ไม่ให้ออกใหม่ถี่กว่าชั่วโมงละครั้ง)
function vapid(aud, priv) {
  const now = Math.floor(Date.now() / 1000), id = crypto.createHash('sha256').update(aud + priv).digest('hex'), old = jwts.get(id);
  if (old && old.exp - now > 3600) return old.header;
  const pub = publicKey(priv), exp = now + 12 * 3600;
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: b64(unb64(priv)), x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } });
  const body = b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) + '.' + b64(JSON.stringify({ aud, exp, sub: SUBJECT }));
  const sig = crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' });
  const header = `vapid t=${body}.${b64(sig)}, k=${b64(pub)}`;
  if (jwts.size > 50) jwts.clear();
  jwts.set(id, { exp, header });
  return header;
}

// เข้ารหัสข้อความตาม RFC 8291 (aes128gcm) มีแค่เครื่องปลายทางที่อ่านได้
function encrypt(text, p256dh, auth) {
  const ua = unb64(p256dh), e = crypto.createECDH('prime256v1'); e.generateKeys();
  const me = e.getPublicKey(), salt = crypto.randomBytes(16);
  const ikm = hmac(hmac(unb64(auth), e.computeSecret(ua)), Buffer.concat([Buffer.from('WebPush: info\0'), ua, me, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const head = Buffer.alloc(21); salt.copy(head); head.writeUInt32BE(4096, 16); head[20] = me.length;
  return Buffer.concat([head, me, c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
}

const rpc = (fn, args) => fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
  method: 'POST', headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(args), signal: AbortSignal.timeout(5000),
});

async function sendOne(sub, key, text) {
  const url = new URL(sub.e);
  if (url.protocol !== 'https:' || url.port || !PUSH_HOST.test(url.hostname)) return 'skip';
  const r = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000), body: encrypt(text, sub.p, sub.a),
    headers: { Authorization: vapid(url.origin, key), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(TTL), Urgency: 'high' },
  });
  // เครื่องนี้ถอนแอป/ปิดแจ้งเตือนแล้ว → เอาออกจากรายชื่อ
  if (r.status === 404 || r.status === 410) await rpc('nfc_push_gone', { p_endpoint: sub.e, p_auth: sub.a }).catch(() => {});
  else if (!r.ok) console.warn('push', url.hostname, r.status, (await r.text()).slice(0, 200));
  return r.status;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  let b; try { b = req.body; } catch {}
  let pub; try { pub = b64(publicKey(b.key)); } catch { return res.status(400).json({ error: 'bad request' }); }
  if (b.init) {   // ครั้งแรก: คำนวณกุญแจสาธารณะให้ฐานข้อมูล (API ของ Supabase อาจยังไม่รู้จัก function ใหม่ → ลองซ้ำ)
    for (let i = 0; i < 4; i++) {
      const r = await rpc('nfc_push_set_public', { p_key: b.key, p_public: pub }).catch(() => null);
      if (r?.ok) return res.status(200).json({ ok: true });
      await new Promise(f => setTimeout(f, 1500));
    }
    return res.status(502).json({ error: 'init failed' });
  }
  const text = JSON.stringify(b.msg || null);
  if (!Array.isArray(b.subs) || !b.msg || Buffer.byteLength(text) > 3000) return res.status(400).json({ error: 'bad request' });
  const sent = await Promise.all(b.subs.slice(0, 10).map(s => sendOne(s, b.key, text).catch(e => { console.warn('push', e.message); return 'error'; })));
  res.status(200).json({ sent });
};
Object.assign(module.exports, { encrypt, vapid, publicKey });
