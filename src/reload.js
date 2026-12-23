// Main menu → Reload app: loads the newest version. There is no service worker, but the browser's HTTP cache can
// hand back old modules on a plain reload, so every file this page loaded from its own site is fetched again
// past the cache first (which refreshes the cache), then the page reloads.
import { VERSION } from './version.js';

/** The version on the server (version.js fetched past the cache), or null when offline. */
async function serverVersion() {
  try {
    const t = await (await fetch(new URL('./version.js', import.meta.url), { cache: 'no-store' })).text();
    return /VERSION\s*=\s*'([^']+)'/.exec(t)?.[1] || null;
  } catch { return null; }
}

/** Refresh the cached files and reload the page; toast says which version comes. */
export async function reloadApp(app) {
  const v = await serverVersion();
  app.toast(v && v !== VERSION ? `Loading v${v} (this is v${VERSION})…` : v ? `Reloading v${VERSION} (the newest)…` : 'Reloading (offline? the server did not answer)…', '', 3000);
  const own = (u) => { try { return new URL(u).origin === location.origin; } catch { return false; } };
  const urls = new Set([location.href.split('#')[0], ...performance.getEntriesByType('resource').map((e) => e.name).filter(own)]);
  await Promise.allSettled([...urls].filter((u) => !/\.(glb|gltf|obj|fbx|stl|ply|3dm|usdz|jpg|jpeg|png|webp|hdr|exr)(\?|$)/i.test(u)).map((u) => fetch(u, { cache: 'reload' })));
  location.reload();
}
