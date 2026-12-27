import test from 'node:test';
import assert from 'node:assert/strict';
import { compactCount, createDislikeClient, playingVideo } from '../utils/dislikeCounts.js';

const a = 'a-b_1234567';
const b = 'b-b_1234567';
const votes = (id, dislikes, deleted = false) => ({
  ok: true, json: async () => ({ id, likes:7900, dislikes, deleted })
});

test('only the currently playing or paused watch video is eligible', () => {
  let state = { isPlaying: true };
  const player = { getVideoData: () => ({ video_id: a }), getPlayerStateObject: () => state };
  for (const hash of ['#/', '#/search?v=' + a, '#/watch?v=' + b, '#/watch?v=unknown', '#/shorts?v=' + a]) {
    assert.equal(playingVideo(hash, player), null);
  }
  const hash = '#/watch?list=1&v=' + a + '&index=2';
  assert.equal(playingVideo(hash, player), a);
  state = { isPaused: true };
  assert.equal(playingVideo(hash, player), a);
  state = { isEnded: true };
  assert.equal(playingVideo(hash, player), null);
});

test('compact estimates keep zero and round to the next unit', () => {
  assert.deepEqual([0, 12, 999, 1000, 12390, 999999, 4000000000].map(compactCount),
    ['0', '12', '999', '1K', '12.4K', '1M', '4B']);
});

test('full estimates use locale separators', async () => {
  const { displayCount } = await import('../utils/dislikeCounts.js');
  assert.equal(displayCount(454128,true,'en-US'), '454,128');
  assert.equal(displayCount(454128,false), '454.1K');
});

test('one bounded retry on a transient failure, cancelled on navigation', async () => {
  let attempts = 0;
  const request = async id => ++attempts % 2 ? {ok:false,status:503} : votes(id.slice(-11), 7);
  const read = createDislikeClient(request,Date.now,async () => {});
  assert.deepEqual(await read(a,()=>true), {likes:7900, dislikes:7});
  assert.equal(await read(b,()=>false), null);
  assert.equal(attempts,3);
});

test('a shared request still retries when only a later caller is watching', async () => {
  let attempts = 0;
  const read = createDislikeClient(async () => ++attempts === 1 ? {ok:false,status:503} : votes(a, 7), Date.now, async () => {});
  const results = await Promise.all([read(a, () => false), read(a, () => true)]);
  assert.equal(attempts, 2);
  assert.deepEqual(results[1], {likes:7900, dislikes:7});
});

test('deduplicates requests and caches valid results for five minutes', async () => {
  let clock = 0;
  const requests = [];
  const read = createDislikeClient(async (url, options) => {
    requests.push([url, options]);
    return votes(a, 0);
  }, () => clock);
  assert.equal(await read('bad&param=1'), null);
  const counts = {likes:7900, dislikes:0};
  assert.deepEqual(await Promise.all([read(a), read(a)]), [counts, counts]);
  clock = 299999;
  assert.deepEqual(await read(a), counts);
  assert.equal(requests.length, 1);
  const [url, options] = requests[0];
  assert.equal(url, 'https://returnyoutubedislikeapi.com/votes?videoId=' + a);
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.method || 'GET', 'GET');
  clock++;
  await read(a);
  assert.equal(requests.length, 2);
});

test('missing, mismatched, deleted and malformed data never become an estimate', async () => {
  const cases = [
    { ok: false, status: 403 }, { ok: false, status: 404 }, votes(b, 12), votes(a, 5, true),
    votes(a, -1), votes(a, 1.2), votes(a, '42'), votes(a, null),
    { ok: true, json() { throw Error('invalid JSON'); } }
  ];
  const read = createDislikeClient(() => {
    if (!cases.length) throw Error('offline');
    return cases.shift();
  });
  while (cases.length) assert.equal(await read(a), null);
  assert.equal(await read(a), null);
});

test('honors rate limiting across videos and resumes after Retry-After', async () => {
  let clock = 0;
  let requests = 0;
  const read = createDislikeClient(() => ++requests === 1
    ? { ok: false, status: 429, headers: { get: () => '120' } }
    : votes(b, 32), () => clock);
  assert.equal(await read(a), null);
  clock = 119999;
  assert.equal(await read(b), null);
  assert.equal(requests, 1);
  clock++;
  assert.deepEqual(await read(b), {likes:7900, dislikes:32});
});

test('caps requests per minute even without server backoff', async () => {
  let time = 0;
  let calls = 0;
  const read = createDislikeClient(() => {
    calls++;
    return { ok: false, status: 404 };
  }, () => time);
  for (let i = 0; i < 105; i++) await read(a);
  assert.equal(calls, 100);
  time = 60000;
  await read(b);
  assert.equal(calls, 101);
});

test('a late response cannot follow navigation, disabling removes just the count', async t => {
  let id = a;
  const player = Object.assign(new EventTarget(), {
    getVideoData: () => ({ video_id: id }),
    getPlayerStateObject: () => ({ isPlaying: true })
  });
  const attrs = new Map();
  const button = {
    setAttribute: (key, value) => attrs.set(key, value),
    removeAttribute: key => attrs.delete(key)
  };
  const other = new Map();
  const like = {setAttribute:(k,v)=>other.set(k,v),removeAttribute:k=>other.delete(k)};
  const watch = { querySelector: selector =>
    selector.includes('like-dislike-container') ? null : selector.includes('dislike') ? button : like };
  const respond = new Map();
  const win = Object.assign(new EventTarget(), { localStorage: { 'ytaf-configuration': '{}' } });
  const globals = {
    window: win,
    document: { querySelector: selector => selector === '.html5-video-player' ? player : watch },
    location: { hash: '#/watch?v=' + id },
    getComputedStyle: () => ({ position: 'static' }),
    fetch: url => new Promise(resolve => respond.set(url.slice(-11), resolve))
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  const { configWrite } = await import('../config.js');
  await import('../features/returnYouTubeDislike.js');
  assert.equal(respond.size, 0);
  configWrite('enableReturnYouTubeDislike', true);
  id = b;
  location.hash = '#/watch?v=' + b;
  win.dispatchEvent(new Event('hashchange'));
  respond.get(b)(votes(b, 4200));
  await new Promise(setImmediate);
  assert.equal(attrs.get('data-tt-ryd-count'), '4.2K');
  assert.equal(other.get('data-tt-ryd-count'), '7.9K');
  respond.get(a)(votes(a, 50));
  await new Promise(setImmediate);
  assert.equal(attrs.get('data-tt-ryd-count'), '4.2K');
  configWrite('enableReturnYouTubeDislike', false);
  assert.equal(attrs.size, 0);
  assert.equal(other.size, 0);
});
