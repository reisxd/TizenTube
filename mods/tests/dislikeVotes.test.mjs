import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { createVoteClient, watchVotes } from '../utils/dislikeVotes.js';

const a = 'a-b_1234567';
const b = 'b-b_1234567';

// Follows the provider's protocol: register a random ID, then prove work for every vote.
function createProvider({ difficulty = 4 } = {}) {
  const users = new Set();
  const puzzles = new Map();
  const provider = { users, votes: [], calls: [], fail: null, difficulty };
  const issue = key => {
    const challenge = randomBytes(16);
    puzzles.set(key, challenge);
    return { challenge: challenge.toString('base64'), difficulty: provider.difficulty };
  };
  const solved = (key, solution) => {
    const answer = Buffer.from(solution, 'base64');
    const hash = createHash('sha512').update(answer).update(puzzles.get(key)).digest();
    const bits = Array.from(hash, byte => byte.toString(2).padStart(8, '0')).join('');
    return answer.length === 4 && bits.startsWith('0'.repeat(provider.difficulty));
  };
  provider.request = async (url, options = {}) => {
    const { origin, pathname, searchParams } = new URL(url);
    assert.equal(origin, 'https://returnyoutubedislikeapi.com');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    const body = options.body && JSON.parse(options.body);
    provider.calls.push(pathname);
    const failure = await provider.fail?.(pathname);
    if (failure) return new Response('', { status: failure });
    if (pathname === '/puzzle/registration') {
      const id = searchParams.get('userId');
      if (options.method !== 'POST') return Response.json(issue(id));
      if (solved(id, body.solution)) users.add(id);
      return Response.json(users.has(id));
    }
    if (!users.has(body.userId)) return new Response('', { status: 401 });
    const key = body.userId + body.videoId;
    if (pathname === '/interact/vote') {
      assert.deepEqual(Object.keys(body).sort(), ['userId', 'value', 'videoId']);
      provider.value = body.value;
      return Response.json(issue(key));
    }
    assert.equal(pathname, '/interact/confirmVote');
    assert.ok(solved(key, body.solution));
    provider.votes.push([body.videoId, provider.value]);
    return Response.json(true);
  };
  return provider;
}

const setup = options => {
  const provider = createProvider(options);
  const storage = {};
  const state = { enabled: true };
  const vote = createVoteClient(() => state.enabled, provider.request, storage, webcrypto);
  return { provider, storage, state, vote };
};

test('register one random ID, then prove the work for each vote', async () => {
  const { provider, storage, vote } = setup();
  await vote(a, -1);
  await vote(b, 1);
  await vote(a, 0);
  assert.deepEqual(provider.votes, [[a, -1], [b, 1], [a, 0]]);
  assert.equal(provider.users.size, 1);
  assert.match([...provider.users][0], /^[A-Za-z0-9]{36}$/);
  assert.deepEqual(Object.values(storage), [...provider.users]);
});

test('reuse the saved ID, and register again when the provider rejects it', async () => {
  const { provider, storage, vote } = setup();
  await vote(a, 1);
  const again = createVoteClient(() => true, provider.request, storage, webcrypto);
  await again(b, 1);
  assert.equal(provider.users.size, 1);
  provider.users.clear();
  await again(a, -1);
  assert.deepEqual(provider.votes.at(-1), [a, -1]);
  assert.deepEqual(Object.values(storage), [...provider.users]);

  provider.calls.length = 0;
  provider.fail = path => path.startsWith('/interact') && 401;
  await again(a, 1);
  assert.equal(provider.calls.filter(path => path === '/interact/vote').length, 2);
});

test('quick changes to one video send only the latest vote', async () => {
  const { provider, vote } = setup();
  await Promise.all([vote(a, 1), vote(a, 0), vote(b, 1), vote(a, -1)]);
  assert.deepEqual(provider.votes, [[b, 1], [a, -1]]);
});

test('send nothing when voting is off, including when it is turned off midway', async () => {
  const { provider, storage, state, vote } = setup();
  state.enabled = false;
  await vote(a, -1);
  assert.deepEqual(provider.calls, []);
  assert.deepEqual(storage, {});
  state.enabled = true;
  provider.fail = path => { if (path === '/interact/vote') state.enabled = false; };
  await vote(a, -1);
  assert.deepEqual(provider.votes, []);
  assert.ok(!provider.calls.includes('/interact/confirmVote'));
});

test('ignore invalid votes, refuse excessive work and recover from failures', async () => {
  const { provider, vote } = setup();
  await vote('short', 1);
  await vote(a, 2);
  assert.deepEqual(provider.calls, []);
  provider.difficulty = 60;
  await vote(a, 1);
  assert.deepEqual(provider.votes, []);
  provider.difficulty = 4;
  for (const failure of [() => 500, () => { throw Error('offline'); }]) {
    provider.fail = failure;
    await vote(a, 1);
  }
  provider.fail = null;
  await vote(a, 1);
  assert.deepEqual(provider.votes, [[a, 1]]);
});

test('report a vote only after YouTube accepts it', () => {
  const sent = [];
  class Request extends EventTarget {
    open(method, url) { this.url = url; }
    send(body) { sent.push([this.url, body]); }
    finish(status) { this.status = status; this.dispatchEvent(new Event('load')); }
  }
  const seen = [];
  watchVotes((id, value) => seen.push([id, value]), Request);
  const send = (path, body, status = 200) => {
    const request = new Request();
    request.open('POST', path);
    request.send(body);
    assert.equal(sent.at(-1)[1], body);
    request.finish(status);
  };
  const target = JSON.stringify({ target: { videoId: a } });
  send('/youtubei/v1/like/like?t=1', target);
  send('https://www.youtube.com/youtubei/v1/like/dislike', target);
  send('/youtubei/v1/like/removelike?t=2', target);
  assert.deepEqual(seen, [[a, 1], [a, -1], [a, 0]]);

  send('/youtubei/v1/like/like', target, 401);
  send('/youtubei/v1/like/like', JSON.stringify({ target: { playlistId: 'PLsample' } }));
  send('/youtubei/v1/like/like', 'not json');
  send('/youtubei/v1/like/like', undefined);
  send('/youtubei/v1/like/likes', target);
  send('/youtubei/v1/browse', target);
  assert.equal(seen.length, 3);

  // A reused request must not repeat its earlier vote.
  const reused = new Request();
  reused.open('POST', '/youtubei/v1/like/like');
  reused.send(target);
  reused.finish(200);
  reused.open('POST', '/youtubei/v1/browse');
  reused.send(target);
  reused.finish(200);
  assert.equal(seen.length, 4);
});
