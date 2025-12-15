self.addEventListener('install', event => {
  console.log('Service Worker installing.');
});

self.addEventListener('activate', event => {
  console.log('Service Worker activating.');
});

self.addEventListener('fetch', event => {
  // No-op for now. This is where caching strategies would go.
  event.respondWith(fetch(event.request));
});

// Listen for push notifications from the server
self.addEventListener('push', event => {
  const data = event.data.json();
  console.log('Push notification received:', data);

  const title = data.title || 'DAAD Manager';
  const options = {
    body: data.body,
    icon: data.icon || 'https://i.ibb.co/spk67RPK/image.png'
  };

  event.waitUntil(self.registration.showNotification(title, options));
});