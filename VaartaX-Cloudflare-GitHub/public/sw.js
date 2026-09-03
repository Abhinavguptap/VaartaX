const VERSION = "vaartax-pwa-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("vaartax-pwa-") && key !== VERSION).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

// Authentication, transcripts and recordings are deliberately network-only.
// This fetch listener establishes the app service-worker scope without placing
// private meeting content in a shared browser cache.
self.addEventListener("fetch", () => undefined);
