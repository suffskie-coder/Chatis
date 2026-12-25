// Saat notif ditekan: kembali ke web dan buka chat pengirimnya
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    if (!list.length) return clients.openWindow('/');
    list[0].postMessage(e.notification.data);
    return list[0].focus();
  }));
});