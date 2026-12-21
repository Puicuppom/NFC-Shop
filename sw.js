// NFC service worker: แสดงแจ้งเตือนของระบบ และพากลับเข้าแอปเมื่อแตะแจ้งเตือน
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const tab = e.notification.data?.tab, shop = e.notification.data?.shop;
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = list.find(c => new URL(c.url).origin === self.location.origin);
    if (client) { await client.focus(); if (tab) client.postMessage({ nfcTab: tab, nfcShop: shop }); return; }
    await self.clients.openWindow('/' + (tab ? '?tab=' + tab : ''));
  })());
});
