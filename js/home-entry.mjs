// Old query/hash links stay in the public playback entry, never the companion.
await import('../prototypes/rider-first/app.mjs');
// Update only an existing registration at our exact former worker URL/scope.
// No new offline product, unregister, origin-wide cache or private-data cleanup.
if ('serviceWorker' in navigator) {
  try {
    const base = new URL('../',import.meta.url);
    const registration = await navigator.serviceWorker.getRegistration(base.href);
    if (registration?.scope === base.href &&
        [registration.active,registration.waiting,registration.installing].some(worker=>
          worker?.scriptURL === new URL('offline-worker.js',base).href))
      await registration.update();
  } catch {
    for (const id of ['storage-notice','route-storage-notice','player-storage-notice'])
      document.getElementById(id).textContent =
        'Old offline playback could not be updated. Reconnect and reload.';
  }
}
