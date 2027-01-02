/*
 * EZPipeline's service worker (2.1.0, design f186): alerts on a phone.
 *
 * It only shows what the server pushes (encrypted for this phone: services/phone/webpush.ts)
 * and opens what a tap asks for. It caches nothing and does not stand between the page and
 * the server: no fetch handler.
 *
 * Approve on an alert works without opening the app: the alert carries a token good for
 * that run alone (POST /api/phone/act), since a service worker cannot read the sign-in.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'EZPipeline', body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'EZPipeline';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    icon: '/icon-192.png',
    badge: '/favicon-32.png',
    actions: Array.isArray(d.actions) ? d.actions.slice(0, 2) : [],
    data: { url: d.url || '/', act: d.act || null, title },
  }));
});

async function open(url) {
  const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of all) {
    if (new URL(c.url).origin !== self.location.origin) continue;
    await c.focus();
    if ('navigate' in c) { try { await c.navigate(url); return; } catch { /* not controlled yet */ } }
    c.postMessage({ type: 'ezp-open', url });
    return;
  }
  await self.clients.openWindow(url);
}

self.addEventListener('notificationclick', (e) => {
  const n = e.notification;
  const { url = '/', act = null, title = 'EZPipeline' } = n.data || {};
  n.close();
  if (e.action === 'approve' && act) {
    e.waitUntil((async () => {
      try {
        const r = await fetch('/api/phone/act', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: act, action: 'approve' }) });
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          await self.registration.showNotification(`Approved: ${title.replace(/ is waiting for you$/, '')}`, { body: j.message || 'The run goes on.', tag: n.tag || undefined, icon: '/icon-192.png', data: { url } });
          return;
        }
        await self.registration.showNotification('Not approved', { body: j.message || j.error || 'Open the run to see why.', tag: n.tag || undefined, icon: '/icon-192.png', data: { url } });
      } catch {
        await open(url);
      }
    })());
    return;
  }
  e.waitUntil(open(url));
});
