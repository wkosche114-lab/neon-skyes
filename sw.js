"use strict";

const scope = self.registration.scope;
const cachePrefix = "neon-skyes:" + scope + ":";
const cacheName = cachePrefix + "31aafd2ce7896b4f";
const files = [
  "app.webmanifest",
  "engine.js",
  "flight-7906befcbd7df7ad.bin",
  "game.js",
  "geometry.js",
  "home.css",
  "home.js",
  "icon-180.png",
  "icon-192.png",
  "icon-512.png",
  "index.html",
  "race-feedback.js",
  "renderer.js",
  "style.css",
  "terrain-demo.js"
];
const resources = new Set(files.map(name => new URL(name, scope).href));

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    const pack = files.find(name => name.endsWith(".bin"));
    // Keep an active race and its files intact until the next launch.
    const requests = files.filter(name => name !== pack)
      .map(name => new Request(new URL(name, scope), {cache: "reload"}));
    await cache.addAll(requests);
    const packURL = new URL(pack, scope);
    const existing = await caches.match(packURL);
    if (existing) {
      await cache.put(packURL, existing);
    } else {
      await cache.add(packURL);
    }
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(cachePrefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const target = new URL(event.request.url);
  if (target.origin !== self.location.origin) return;
  if (target.pathname === new URL(scope).pathname) {
    target.pathname += "index.html";
  }
  target.search = "";
  if (!resources.has(target.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const hit = await cache.match(target);
    if (hit) return hit;
    const reply = await fetch(target);
    if (reply.ok) event.waitUntil(cache.put(target, reply.clone()).catch(() => {}));
    return reply;
  })());
});
