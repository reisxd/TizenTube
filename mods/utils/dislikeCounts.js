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

// A watch-page preview can use the same player as the actual video.
export function playingVideo(hash, player) {
  if (!/^#\/watch\?/.test(hash)) return null;
  const match = hash.match(/[?&]v=([\w-]{11})(?:&|$)/);
  if (!match || player.getVideoData?.()?.video_id !== match[1]) return null;
  const state = player.getPlayerStateObject?.();
  return state?.isPlaying || state?.isPaused ? match[1] : null;
}

export function createDislikeClient(request = fetch, now = Date.now) {
  const cache = new Map();
  const pending = new Map();
  const recent = [];
  let dayStart = now();
  let dailyRequests = 0;
  let retryAt = 0;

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
      if (response?.status === 429) {
        const retry = response.headers.get('Retry-After');
        const delay = Number(retry) * 1000 || Date.parse(retry) - now();
        retryAt = Math.max(retryAt, now() + Math.max(MINUTE, delay || 0));
      }
      if (!response?.ok) return null;

      const data = await Promise.race([expired, response.json()]);
      if (data?.id !== id || data.deleted || !Number.isSafeInteger(data.dislikes) || data.dislikes < 0) return null;
      if (cache.size >= 50) cache.delete(cache.keys().next().value);
      cache.set(id, { count: data.dislikes, expires: now() + 5 * MINUTE });
      return data.dislikes;
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return async function getCount(id) {
    if (typeof id !== 'string' || !VIDEO_ID.test(id)) return null;
    const time = now();
    const entry = cache.get(id);
    if (entry && entry.expires > time) return entry.count;
    if (pending.has(id)) return pending.get(id);

    while (recent.length && recent[0] <= time - MINUTE) recent.shift();
    if (time - dayStart >= DAY) {
      dayStart = time;
      dailyRequests = 0;
    }
    if (time < retryAt || recent.length >= 100 || dailyRequests >= 10000) return null;
    recent.push(time);
    dailyRequests++;
    const result = lookup(id);
    pending.set(id, result);
    try {
      return await result;
    } finally {
      pending.delete(id);
    }
  };
}
