// Recent searches: remembers what you searched for on this TV and lets you run it again
// with one click, instead of typing it on the on-screen keyboard.
//
// Open the list with the yellow button on the remote, or from TizenTube Settings → Recent searches
// (for remotes without colour buttons).
//
// Searches are captured from the search requests the YouTube TV client sends
// (/youtubei/v1/search with a "query"), so typed, voice and suggestion searches are all caught.
// Paging requests (continuations) have no query and are ignored. The list is stored only in
// this TV's localStorage.

import { configRead } from '../config.js';
import { showModal, buttonItem, overlayPanelItemListRenderer, overlayMessageRenderer } from '../ui/ytUI.js';
import { t } from 'i18next';

const STORE_KEY = 'tt-recent-searches';
const MAX_ITEMS = 20;
const SEARCH_PATH = '/youtubei/v1/search';

export function getRecentSearches() {
  try {
    const list = JSON.parse(window.localStorage[STORE_KEY] || '[]');
    return Array.isArray(list) ? list.filter((q) => typeof q === 'string' && q) : [];
  } catch (_) {
    return [];
  }
}

function setRecentSearches(list) {
  try { window.localStorage[STORE_KEY] = JSON.stringify(list.slice(0, MAX_ITEMS)); } catch (_) { }
}

/** Adds a query to the top of the list (case-insensitive duplicates move to the top). */
export function rememberSearch(query) {
  if (typeof query !== 'string' || !configRead('enableRecentSearches')) return;
  const q = query.replace(/\s+/g, ' ').trim();
  if (!q) return;
  const key = q.toLocaleLowerCase();
  const list = getRecentSearches().filter((x) => x.toLocaleLowerCase() !== key);
  list.unshift(q);
  setRecentSearches(list);
}

export function clearRecentSearches() {
  setRecentSearches([]);
}

function queryFromBody(url, body) {
  if (typeof url !== 'string' || url.indexOf(SEARCH_PATH) === -1 || typeof body !== 'string') return null;
  try {
    const data = JSON.parse(body);
    return data && typeof data.query === 'string' ? data.query : null;
  } catch (_) {
    return null;
  }
}

// ── capture: XMLHttpRequest and fetch ──

const origOpen = XMLHttpRequest.prototype.open;
const origSend = XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.open = function (method, url) {
  this.__ttUrl = url;
  return origOpen.apply(this, arguments);
};
XMLHttpRequest.prototype.send = function (body) {
  try {
    const q = queryFromBody(String(this.__ttUrl || ''), body);
    if (q) rememberSearch(q);
  } catch (_) { }
  return origSend.apply(this, arguments);
};

if (typeof window.fetch === 'function') {
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      const q = queryFromBody(url, init && init.body);
      if (q) rememberSearch(q);
    } catch (_) { }
    return origFetch.apply(this, arguments);
  };
}

// ── list ──

export function showRecentSearches() {
  const list = getRecentSearches();
  const items = list.map((q) =>
    buttonItem({ title: q }, { icon: 'SEARCH' }, [
      { signalAction: { signal: 'POPUP_BACK' } },
      { searchEndpoint: { query: q } }
    ])
  );

  if (items.length) {
    items.push(
      buttonItem({ title: t('recentSearches.clear') }, { icon: 'CLEAR_COOKIES' }, [
        { customAction: { action: 'CLEAR_RECENT_SEARCHES' } },
        { signalAction: { signal: 'POPUP_BACK' } }
      ])
    );
  } else {
    items.push(overlayMessageRenderer(t('recentSearches.empty')));
  }

  showModal(
    { title: t('recentSearches.title'), subtitle: t('recentSearches.subtitle') },
    overlayPanelItemListRenderer(items, 0),
    'tt-recent-searches'
  );
}
