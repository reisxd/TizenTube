const API = 'https://returnyoutubedislikeapi.com';
const USER_KEY = 'tt-ryd-user-v1';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// Each extra bit doubles the work, so do not let a response tie up a TV.
const MAX_DIFFICULTY = 20;
const VALUES = { like: 1, dislike: -1, removelike: 0 };

function leadingZeroBits(bytes) {
  let bits = 0;
  for (const byte of bytes) {
    if (byte) return bits + Math.clz32(byte) - 24;
    bits += 8;
  }
  return bits;
}

// Find four bytes that, placed before the challenge, give a hash with enough leading zero bits.
async function solve(puzzle, crypto, isActive) {
  const { challenge, difficulty } = puzzle || {};
  if (!(difficulty >= 0 && difficulty <= MAX_DIFFICULTY)) throw Error('Unsupported puzzle');
  const input = new Uint8Array(20);
  input.set(Array.from(atob(challenge), char => char.charCodeAt(0)), 4);
  const counter = new DataView(input.buffer);
  const attempts = Math.pow(2, difficulty) * 3;
  for (let i = 0; i < attempts; i++) {
    // Leave time for the remote and the player.
    if (i && i % 256 === 0) {
      await new Promise(resolve => setTimeout(resolve, 0));
      if (!isActive()) return null;
    }
    counter.setUint32(0, i, true);
    const hash = await crypto.subtle.digest('SHA-512', input);
    if (leadingZeroBits(new Uint8Array(hash)) >= difficulty) {
      return btoa(String.fromCharCode.apply(null, input.subarray(0, 4)));
    }
  }
  return null;
}

// Votes carry a random ID instead of anything from the YouTube account.
export function createVoteClient(isEnabled, request = fetch, storage = window.localStorage, crypto = window.crypto) {
  const latest = new Map();
  let queue = Promise.resolve();

  async function call(path, body) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    const expired = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort();
        reject(Error('Timed out'));
      }, 8000);
    });
    try {
      const response = await Promise.race([expired, request(API + path, {
        method: body ? 'POST' : 'GET',
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body && JSON.stringify(body),
        credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller?.signal
      })]);
      if (!response.ok) throw Object.assign(Error('Rejected'), { status: response.status });
      return await Promise.race([expired, response.json()]);
    } finally {
      clearTimeout(timer);
    }
  }

  // An unlucky search can miss, so ask for a new puzzle a few times.
  async function prove(ask, confirm, isActive) {
    for (let i = 0; i < 3 && isActive(); i++) {
      const solution = await solve(await ask(), crypto, isActive);
      if (!isActive()) return false;
      if (solution) return await confirm(solution) === true;
    }
    return false;
  }

  async function register(isActive) {
    const values = crypto.getRandomValues(new Uint32Array(36));
    const userId = Array.from(values, value => LETTERS[value % LETTERS.length]).join('');
    const path = '/puzzle/registration?userId=' + userId;
    if (!await prove(() => call(path), solution => call(path, { solution }), isActive)) return null;
    try { storage[USER_KEY] = userId; } catch (_) { /* Storage is full. Register again next time. */ }
    return userId;
  }

  async function submit(videoId, value, isActive) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const userId = storage[USER_KEY] || await register(isActive);
      if (!userId) return;
      try {
        await prove(() => call('/interact/vote', { userId, videoId, value }),
          solution => call('/interact/confirmVote', { userId, videoId, solution }), isActive);
        return;
      } catch (error) {
        // The provider no longer knows this ID.
        if (error.status !== 401) throw error;
        delete storage[USER_KEY];
      }
    }
  }

  // Send votes one at a time. A newer vote on the same video replaces a waiting one.
  return (videoId, value) => {
    if (!/^[\w-]{11}$/.test(videoId) || [-1, 0, 1].indexOf(value) === -1 || !isEnabled()) return queue;
    const vote = {};
    latest.set(videoId, vote);
    const isActive = () => isEnabled() && latest.get(videoId) === vote;
    queue = queue.then(() => isActive() && submit(videoId, value, isActive))
      .catch(() => { /* A missed estimate vote must not affect the YouTube vote. */ })
      .then(() => { if (latest.get(videoId) === vote) latest.delete(videoId); });
    return queue;
  };
}

// YouTube sends likes, dislikes and their removal as separate requests.
// Signed-out presses open the sign-in prompt and send none of them.
export function watchVotes(onVote, Request = window.XMLHttpRequest) {
  const { open, send } = Request.prototype;
  Request.prototype.open = function (method, url) {
    const match = String(url).match(/\/youtubei\/v1\/like\/(like|dislike|removelike)(?:\?|$)/);
    this.ttVote = match && VALUES[match[1]];
    return open.apply(this, arguments);
  };
  Request.prototype.send = function (body) {
    const value = this.ttVote;
    if (typeof value === 'number') {
      // Older engines have no one-time listeners, and a request can be reused.
      const loaded = () => {
        this.removeEventListener('load', loaded);
        if (this.status !== 200) return;
        try {
          const id = JSON.parse(body).target.videoId;
          if (id) onVote(id, value);
        } catch (_) { /* Not a vote on a video. */ }
      };
      this.addEventListener('load', loaded);
    }
    return send.apply(this, arguments);
  };
}
