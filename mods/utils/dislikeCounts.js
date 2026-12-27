const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const VIDEO_ID = /^[\w-]{11}$/;

export function compactCount(count) {
  let value = count;
  let unit = 0;
  const units = ['', 'K', 'M', 'B'];
  while (value >= 999.95 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return Number(value.toFixed(1)) + units[unit];
}

export function displayCount(count, full, locale) {
  return full ? count.toLocaleString(locale) : compactCount(count);
}

// A watch-page preview can use the same player as the actual video.
export function playingVideo(hash, player) {
  if (!/^#\/watch\?/.test(hash)) return null;
  const match = hash.match(/[?&]v=([\w-]{11})(?:&|$)/);
  if (!match || player.getVideoData?.()?.video_id !== match[1]) return null;
  const state = player.getPlayerStateObject?.();
  return state?.isPlaying || state?.isPaused ? match[1] : null;
}

export function createDislikeClient(request = fetch, now = Date.now,
  wait = () => new Promise(resolve => setTimeout(resolve, 1500))) {
  const cache = new Map();
  const pending = new Map();
  const recent = [];
  let dayStart = now();
  let dailyRequests = 0;
  let retryAt = 0;

  const transient = {};
  async function lookup(id) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    try {
      const expired = new Promise(resolve => {
        timer = setTimeout(() => {
          controller?.abort();
          resolve(null);
        }, 8000);
      });
      const response = await Promise.race([expired, request(
        'https://returnyoutubedislikeapi.com/votes?videoId=' + id,
        { credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller?.signal }
      )]);
      if (!response || response.status >= 500 || response.status === 408) return transient;
      if (response.status === 429) {
        const retry = response.headers.get('Retry-After');
        const delay = Number(retry) * 1000 || Date.parse(retry) - now();
        retryAt = Math.max(retryAt, now() + Math.max(MINUTE, delay || 0));
      }
      if (!response?.ok) return null;

      const data = await Promise.race([expired, response.json()]);
      if (data?.id !== id || data.deleted || !Number.isSafeInteger(data.dislikes) || data.dislikes < 0) return null;
      if (cache.size >= 50) cache.delete(cache.keys().next().value);
      const likes = Number.isSafeInteger(data.likes) && data.likes >= 0 ? data.likes : null;
      const counts = { likes, dislikes: data.dislikes };
      cache.set(id, { counts, expires: now() + 5 * MINUTE });
      return counts;
    } catch (_) {
      return transient;
    } finally {
      clearTimeout(timer);
    }
  }

  function attempt(id) {
    const time = now();

    while (recent.length && recent[0] <= time - MINUTE) recent.shift();
    if (time - dayStart >= DAY) {
      dayStart = time;
      dailyRequests = 0;
    }
    if (time < retryAt || recent.length >= 100 || dailyRequests >= 10000) return null;
    recent.push(time);
    dailyRequests++;
    return lookup(id);
  }

  async function load(id, stillPlaying) {
    let value = await attempt(id);
    if (value === transient && stillPlaying()) {
      await wait();
      if (stillPlaying()) value = await attempt(id);
    }
    return value === transient ? null : value;
  }

  return async function getCount(id, stillPlaying) {
    if (typeof id !== 'string' || !VIDEO_ID.test(id)) return null;
    const entry = cache.get(id);
    if (entry && entry.expires > now()) return entry.counts;
    const shared = pending.get(id);
    if (shared) {
      shared.callers.push(stillPlaying);
      return shared.result;
    }
    // Any caller still watching keeps the shared request eligible for a retry.
    const callers = [stillPlaying];
    const result = load(id, () => callers.some(caller => caller?.()));
    pending.set(id, { result, callers });
    try {
      return await result;
    } finally {
      pending.delete(id);
    }
  };
}
