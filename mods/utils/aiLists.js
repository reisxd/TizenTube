const BASE = 'https://raw.githubusercontent.com/Override92/AiSList/main/AiSList/aislist_';
const CACHE_NAME = 'tizentube-aislist-v1';
export const REFRESH_MS = 4 * 60 * 60 * 1000;

export function normalizeHandle(value) {
  if (typeof value !== 'string') return null;
  let handle = value.trim();
  if (handle.indexOf('%') !== -1) {
    try { handle = decodeURIComponent(handle); } catch (_) { return null; }
  }
  return /^@[^@\s/?#]+$/.test(handle) ? handle.toLowerCase() : null;
}

export function isChannelId(value) {
  return typeof value === 'string' && /^UC[\w-]{22}$/.test(value);
}

export async function parseList(text, ids) {
  const lines = text.split('\n');
  const entries = new Set();
  const total = text.match(/^! Total Channels:\s*(\d+)/m);
  let count = 0;
  let skipped = 0;
  for (let i = 0; i < lines.length; i++) {
    // Large lists can take several frames to index on a TV.
    if (i && i % 4096 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    const value = lines[i].trim();
    if (!value || value[0] === '!') continue;
    const entry = isChannelId(value) ? value : !ids && normalizeHandle(value);
    if (entry) {
      entries.add(entry);
      count++;
    } else skipped++;
  }
  // Tolerate a few bad lines, but not a truncated or unrelated download.
  const expected = Math.max(count + skipped, total ? Number(total[1]) : 0);
  if (!count || count < expected * 0.9) return null;
  return entries;
}

// Store raw provider data separately from settings. Some TVs have no Cache Storage.
export function createAiList(name) {
  const url = BASE + name + '.txt';
  const ids = name.endsWith('_channelids');
  let entries = new Set();
  let updated = 0;
  let loading = null;

  let failed = false;
  async function refresh(isActive, force) {
    const current = () => entries.size && Date.now() >= updated && Date.now() - updated < REFRESH_MS;
    if (!force && current()) return;
    let cache;
    try {
      cache = await window.caches.open(CACHE_NAME);
      if (!entries.size) {
        const saved = await cache.match(url);
        if (saved) {
          const parsed = await parseList(await saved.text(), ids);
          if (parsed) {
            entries = parsed;
            updated = Number(saved.headers.get('X-TT-Fetched')) || 0;
          }
        }
      }
    } catch (_) { /* Use the in-memory index when storage is unavailable. */ }

    if ((!force && current()) || !isActive()) return;
    failed = true;

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    try {
      const expired = new Promise(resolve => {
        timer = setTimeout(() => {
          controller?.abort();
          resolve(null);
        }, 30000);
      });
      const response = await Promise.race([expired, fetch(url, {
        credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller?.signal,
        cache: force ? 'reload' : 'default'
      })]);
      if (!response?.ok) return;
      const text = await Promise.race([expired, response.text()]);
      if (!text) return;
      const parsed = await parseList(text, ids);
      if (!parsed) return;
      entries = parsed;
      updated = Date.now();
      failed = false;
      if (cache) {
        await cache.put(url, new Response(text, { headers: { 'X-TT-Fetched': String(updated) } }));
      }
    } catch (_) { /* Keep the last valid list on network or quota errors. */ }
    finally { clearTimeout(timer); }
  }

  return {
    has: key => entries.has(key),
    status() {
      const state = loading ? 'loading' : !entries.size ? 'unavailable' : failed ? 'stale' : 'ready';
      return {state, updated};
    },
    load(isActive = () => true, force = false) {
      if (!loading) loading = refresh(isActive, force).then(() => { loading = null; });
      return loading;
    },
    remaining() {
      return Math.max(0, Math.min(REFRESH_MS, REFRESH_MS - (Date.now() - updated)));
    }
  };
}
