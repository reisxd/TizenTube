import { configChangeEmitter, configRead } from '../config.js';
import { createAiList, REFRESH_MS } from '../utils/aiLists.js';
import { filterFeed } from '../utils/aiChannels.js';

const highConfidence = [createAiList('blocklist_channelids'), createAiList('blocklist')];
const moderateConfidence = [createAiList('warnlist_channelids'), createAiList('warnlist')];
let active = [];
let timer;
let revision = 0;

async function updateLists() {
  clearTimeout(timer);
  const current = ++revision;
  active = [];
  if (!configRead('enableAiChannelFilter')) return;
  if (!configRead('aiChannelHome') && !configRead('aiChannelSearch') && !configRead('aiChannelSuggestions')) return;
  active = configRead('aiChannelIncludeWarnlist') ? highConfidence.concat(moderateConfidence) : highConfidence;

  await Promise.all(active.map(list => list.load(() => active.indexOf(list) !== -1)));
  if (revision !== current) return;
  // Schedule from the original download time, including when restoring a cached list.
  const next = Math.min(...active.map(list => list.remaining() || REFRESH_MS));
  timer = setTimeout(updateLists, next);
}

configChangeEmitter.addEventListener('configChange', event => {
  const key = event.detail.key;
  if (key === 'enableAiChannelFilter' || key.startsWith('aiChannel')) updateLists();
});
updateLists();

export function filterAiChannels(response) {
  if (!active.length) return;
  try {
    filterFeed(response, location.hash, configRead, key => active.some(list => list.has(key)));
  } catch (_) {
    // An unfamiliar renderer must not interrupt YouTube's response parser.
  }
}
