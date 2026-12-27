const LOOKUP_WAIT_MS = 1500;
const RATE_LIMIT_MS = 10 * 60 * 1000;

// YouTube's public oEmbed endpoint names the channel behind a video ID.
export function createUploaderLookup(save) {
  const asked = new Map();
  let pausedUntil = 0;

  async function ask(id) {
    try {
      const watch = 'https://www.youtube.com/watch?v=' + id;
      const response = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(watch), {
        credentials: 'omit'
      });
      if (response.ok) {
        const { author_url: url, author_name: name } = await response.json();
        return save(id, url, name);
      }
      // Private videos and those without embedding keep failing, so ask only once.
      if (response.status < 500 && response.status !== 429) return;
      if (response.status === 429) pausedUntil = Date.now() + RATE_LIMIT_MS;
    } catch (_) { /* Retry when the video appears again. */ }
    asked.delete(id);
  }

  // Slow answers still count the next time the video appears.
  return (ids, other) => {
    if (Date.now() < pausedUntil) ids = [];
    for (const id of ids) {
      if (asked.has(id)) continue;
      if (asked.size >= 1500) asked.delete(asked.keys().next().value);
      asked.set(id, ask(id));
    }
    let timer;
    const expired = new Promise(resolve => { timer = setTimeout(resolve, LOOKUP_WAIT_MS); });
    return Promise.race([expired, Promise.all(ids.map(id => asked.get(id)).concat(other))]).then(() => clearTimeout(timer));
  };
}

// YouTube requests the first page before its client exists and leaves the promise here.
export function holdEarlyBrowse(prepare) {
  const pending = window.pendingEarlyBrowse;
  if (typeof pending?.then !== 'function') return;
  const held = pending.then(result => Promise.resolve(result?.response).then(prepare)
    .catch(() => {}).then(() => result));
  // YouTube handles a failed request itself.
  held.catch(() => {});
  window.pendingEarlyBrowse = held;
}

// Let prepare() finish with a browse response before YouTube's interface receives it.
export function holdBrowseResponses(prepare) {
  const app = Object.values(window._yttv || {}).find(value => value && value.mappings);
  const entry = app?.mappings.get('KabukiInnerTubeClient');
  const client = entry?.value || entry;
  if (typeof client?.fetch !== 'function') return false;

  const request = client.fetch;
  client.fetch = function (options) {
    const result = request.apply(this, arguments);
    if (options?.path !== '/youtubei/v1/browse' || typeof result?.subscribe !== 'function') return result;
    const subscribe = result.subscribe;
    result.subscribe = function (observer, error, complete) {
      const target = typeof observer === 'function' ? { next: observer, error, complete } : observer || {};
      // Keep the original order when a response has to wait.
      let queue;
      const deliver = (type, value) => {
        if (queue) queue = queue.then(() => target[type]?.(value));
        else target[type]?.(value);
      };
      const subscription = subscribe.call(this, {
        next(response) {
          const waiting = prepare(response);
          if (waiting) queue = Promise.resolve(queue).then(() => waiting);
          deliver('next', response);
        },
        error: value => deliver('error', value),
        complete: () => deliver('complete')
      });
      // Cancelling the subscriber must still cancel the request.
      if (typeof target.add === 'function') target.add(subscription);
      return subscription;
    };
    return result;
  };
  return true;
}
