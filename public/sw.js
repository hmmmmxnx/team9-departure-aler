// 알림을 받아서 보여 주는 서비스 워커
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || '출발 알림', {
    body: d.body || '', tag: d.tag, renotify: !!d.tag,
    icon: '/icon-192.png', badge: '/icon-192.png', data: { url: d.url || '/', map: d.map, id: d.id, dev: d.dev },
    actions: d.map ? [{ action: 'map', title: '카카오맵에서 경로 보기' }] : [] // 아이폰은 버튼을 지원하지 않아 알림을 누르면 앱에서 경로를 보여 줌
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const map = e.notification.data && e.notification.data.map;
  if (e.action === 'map' && String(map).startsWith('https://map.kakao.com/')) {
    const { id, dev } = e.notification.data;
    const log = dev ? fetch('/api/log', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: dev, type: 'map_open', sw: true, data: { id, from: 'alert' } }) }).catch(() => {}) : null;
    e.waitUntil(Promise.all([self.clients.openWindow(map), log])); return;
  }
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    for (const w of ws) { if ('focus' in w) { w.navigate(url); return w.focus(); } }
    return self.clients.openWindow(url);
  }));
});
