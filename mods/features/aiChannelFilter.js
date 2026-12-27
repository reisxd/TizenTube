import { configChangeEmitter, configRead, configWrite } from '../config.js';
import { createAiList, REFRESH_MS } from '../utils/aiLists.js';
import { createUploaderIndex, filterFeed, isHome, moderateSetting, uploaderLabel } from '../utils/aiChannels.js';
import { createUploaderLookup, holdBrowseResponses, holdEarlyBrowse } from '../utils/uploaderLookup.js';

const highConfidence = [createAiList('blocklist_channelids'), createAiList('blocklist')];
const moderateConfidence = [createAiList('warnlist_channelids'), createAiList('warnlist')];
const RETRY_MS = 60 * 1000;
let active = [];
let timer;
let revision = 0;
let uploaders = createUploaderIndex();
let lookUp = createUploaderLookup(uploaders.answer);
let holding = false;
let heldEarly = false;
let loading;
const recent = new Map();
const statsKey = 'tt-aislist-counts-v1';
let stats = { total: 0, minutes: {} };
try {
  const saved = JSON.parse(window.localStorage[statsKey] || 'null');
  if (Number.isSafeInteger(saved?.total) && saved.minutes && typeof saved.minutes === 'object') stats = saved;
} catch (_) { /* Counting still works when storage is unavailable. */ }

function trimStats() {
  const now = Math.floor(Date.now() / 60000);
  for (const minute of Object.keys(stats.minutes)) {
    if (minute <= now - 1440 || minute > now) delete stats.minutes[minute];
  }
  return now;
}

export function recordHidden(channels, count) {
  for (const [key, label] of channels) {
    recent.delete(key);
    recent.set(key, label);
    if (recent.size > 30) recent.delete(recent.keys().next().value);
  }
  const minute = trimStats();
  stats.minutes[minute] = (stats.minutes[minute] || 0) + count;
  stats.total += count;
  try { window.localStorage[statsKey] = JSON.stringify(stats); } catch (_) {}
}

function isAllowed(key, allowed) {
  const other = uploaders.alias(key);
  return allowed.some(entry => [entry.key, entry.alias].some(value => value && (value === key || value === other)));
}

export function toggleAllowed(key) {
  const allowed = configRead('aiAllowedUploaders');
  if (allowed.some(entry => entry.key === key)) {
    configWrite('aiAllowedUploaders', allowed.filter(entry => entry.key !== key));
  } else if (recent.has(key)) {
    configWrite('aiAllowedUploaders', allowed.concat({key, alias:uploaders.alias(key), label:recent.get(key)}));
  }
}

const handleOf = ({key, alias}) => [key, alias, uploaders.alias(key)].find(value => value && value[0] === '@') || '';

export function filterStatus() {
  const lists = active.map(list => list.status());
  const state = ['loading','unavailable','stale'].find(s => lists.some(list => list.state === s));
  const allowed = configRead('aiAllowedUploaders');
  trimStats();
  return {
    state: state || (lists.length ? 'ready' : 'off'),
    updated: lists.length ? Math.min(...lists.map(list => list.updated)) : 0,
    allowed: allowed.map(item => ({...item, handle:handleOf(item)})),
    recent: Array.from(recent, ([key,label]) => ({key,label})).reverse()
      .filter(item => !isAllowed(item.key, allowed))
      .map(item => ({...item, handle:handleOf(item)})),
    daily: Object.values(stats.minutes).reduce((sum,n) => sum+n,0),
    total: stats.total
  };
}

export async function updateLists(force = false, attempt = 0) {
  clearTimeout(timer);
  const current = ++revision;
  active = [];
  if (!configRead('enableAiChannelFilter')) {
    recent.clear();
    uploaders = createUploaderIndex();
    lookUp = createUploaderLookup(uploaders.answer);
    return;
  }
  if (!configRead('aiChannelHome') && !configRead('aiChannelSearch') && !configRead('aiChannelSuggestions')) return;
  active = configRead('aiChannelIncludeWarnlist') ? highConfidence.concat(moderateConfidence) : highConfidence;

  holdHome();
  loading = Promise.all(active.map(list => list.load(() => active.indexOf(list) !== -1, force)));
  await loading;
  if (revision !== current) return;
  // Schedule from the original download time, including when restoring a cached list.
  // A failed list has no time left, so retry it after 1, 2, 4... minutes.
  const retry = Math.min(REFRESH_MS, RETRY_MS * Math.pow(2, attempt));
  const failed = active.some(list => !list.remaining());
  const next = Math.min(...active.map(list => list.remaining() || retry));
  timer = setTimeout(() => updateLists(false, failed ? attempt + 1 : 0), next);
}

configChangeEmitter.addEventListener('configChange', event => {
  const key = event.detail.key;
  if (key === 'enableAiChannelFilter' || key.startsWith('aiChannel')) updateLists();
});
updateLists();

// Home cards usually omit the uploader, and Home can arrive before the lists.
// Returns a promise only when something is missing, so nothing else is delayed.
function completeHome(response) {
  if (!active.length || !isHome(location.hash) || !configRead('aiChannelHome')) return;
  filterAiChannels(response);
  const lists = active.every(list => list.status().updated) ? null : loading;
  if (!uploaders.missing.size && !lists) return;
  return lookUp(Array.from(uploaders.missing), lists).then(() => filterAiChannels(response));
}

// YouTube's client may not exist yet when this script starts, so try again later.
function holdHome() {
  if (!heldEarly) holdEarlyBrowse(completeHome);
  heldEarly = true;
  if (holding) return;
  try {
    holding = holdBrowseResponses(completeHome);
  } catch (_) { /* Without the hook, Home keeps videos from unknown uploaders. */ }
}

// Shorts name their channel only by ID, which means nothing in the exceptions list.
function nameHidden(videoId, key) {
  if (recent.get(key) !== key || !/^[\w-]{11}$/.test(videoId || '')) return;
  lookUp([videoId]).then(() => {
    const name = uploaders.name(videoId);
    if (name && recent.has(key)) recent.set(key, name);
  });
}

export function filterAiChannels(response) {
  if (!active.length) return;
  holdHome();
  try {
    const video = response.videoDetails;
    if (video) uploaders.remember(video.videoId, video.channelId);
    const hidden = new Map();
    const unnamed = new Map();
    const lists = configRead(moderateSetting(response, location.hash)) ? active : highConfidence;
    let count = 0;
    const allowed = configRead('aiAllowedUploaders');
    filterFeed(response, location.hash, configRead, (key, row) => {
      if (!lists.some(list => list.has(key)) || isAllowed(key, allowed)) return false;
      const videoId = (row.tileRenderer || row.lockupViewModel).contentId;
      const label = uploaders.name(videoId) || uploaderLabel(row);
      if (!label) unnamed.set(key, videoId);
      if (label || !hidden.has(key)) hidden.set(key, label || recent.get(key) || key);
      count++;
      return true;
    }, uploaders);
    if (count) recordHidden(hidden, count);
    unnamed.forEach(nameHidden);
  } catch (_) {
    // An unfamiliar renderer must not interrupt YouTube's response parser.
  }
}
