// NFC service worker: แสดงแจ้งเตือนของระบบ (รวมตอนปิดแอป) และพากลับเข้าแอปเมื่อแตะแจ้งเตือน
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true });
// ถามหน้าแอปที่เปิดดูอยู่ว่าจะเตือนเรื่องนี้ในแอปเองไหม (ไม่ตอบใน 1 วินาที = ไม่)
const covered = (client, msg) => new Promise(res => {
  const ch = new MessageChannel(); setTimeout(() => res(false), 1000);
  ch.port1.onmessage = e => res(!!e.data);
  client.postMessage({ nfcPush: msg }, [ch.port2]);
});
self.addEventListener('push', e => e.waitUntil((async () => {
  let m = {}; try { m = e.data.json(); } catch {}
  const seen = (await windows()).filter(c => c.visibilityState === 'visible');
  const inApp = (await Promise.all(seen.map(c => covered(c, m)))).some(Boolean);
  // iPhone/iPad/Safari บังคับให้แสดงทุกครั้ง ไม่งั้นถูกถอนสิทธิ์แจ้งเตือน → แสดงแบบเงียบ
  const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent) && !/Chrome|Firefox/.test(navigator.userAgent);
  if (inApp && !apple) return;
  await self.registration.showNotification(m.title || 'NFC', {
    body: m.body || 'มีความเคลื่อนไหวใหม่ แตะเพื่อเปิดแอป', icon: 'assets/icon-192.png', badge: 'assets/badge.png',
    tag: 'nfc-' + (m.key || Date.now()), data: { tab: m.tab, shop: m.shop, role: m.role },   // tag เดียวกับในแอป → ไม่ขึ้นซ้ำ
    ...(inApp ? { silent: true } : { vibrate: [200, 80, 200] }),
  });
})()));

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const { tab, shop, role } = e.notification.data || {};
  e.waitUntil((async () => {
    const client = (await windows()).find(c => new URL(c.url).origin === self.location.origin && !/^\/(install|game)/.test(new URL(c.url).pathname));
    if (client) { await client.focus(); if (tab) client.postMessage({ nfcTab: tab, nfcShop: shop, nfcRole: role }); return; }
    await self.clients.openWindow('/' + (tab ? '?' + new URLSearchParams({ tab, ...(shop && { shop }), ...(role && { role }) }) : ''));
  })());
});
