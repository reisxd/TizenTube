import { isChannelId, normalizeHandle } from './aiLists.js';

export function moderateSetting(response, hash) {
  if (response.contents?.singleColumnWatchNextResults?.pivot || /^#\/watch\?/.test(hash)) return 'aiChannelWarnSuggestions';
  return /^#\/search(?:[/?]|$)/.test(hash) ? 'aiChannelWarnSearch' : 'aiChannelWarnHome';
}

function inPlaylist(command, contentId) {
  const watch = command?.watchEndpoint;
  // A single music video can start its own auto-generated radio queue.
  const radio = contentId && watch?.videoId === contentId && watch.playlistId === 'RD' + contentId;
  if ((watch?.playlistId && !radio) || command?.watchPlaylistEndpoint) return true;
  const commands = command?.commandExecutorCommand?.commands;
  return Array.isArray(commands) && commands.some(child => inPlaylist(child, contentId));
}

// Some Home cards have only a video ID. Reuse exact associations seen or looked
// up during this session, without matching display names.
export function createUploaderIndex() {
  const seen = new Map();
  const aliases = new Map();
  const looked = new Map();
  const names = new Map();
  // Conflicting evidence leaves an entry unusable instead of picking a side.
  function save(map, id, key) {
    if (!map.has(id) && map.size >= 1500) map.delete(map.keys().next().value);
    map.set(id, map.has(id) && map.get(id) !== key ? null : key);
  }
  // Cards can identify the same channel by ID or by handle.
  function link(id, handle) {
    save(aliases, id, handle);
    save(aliases, handle, id);
  }
  return {
    // Videos without any uploader metadata in the latest filtered response.
    missing: new Set(),
    get: id => seen.get(id) || looked.get(id),
    name: id => names.get(id) || '',
    answer(id, url, name) {
      if (typeof name === 'string') save(names, id, name.slice(0,60));
      const path = String(url || '').split('youtube.com/')[1] || '';
      const key = path.startsWith('channel/') ? path.slice(8) : normalizeHandle(path);
      if (isChannelId(key)) save(seen, id, key);
      else if (key && key[0] === '@') {
        save(looked, id, key);
        if (seen.get(id)) link(seen.get(id), key);
      }
    },
    remember(id, key) {
      if (/^[\w-]{11}$/.test(id || '') && isChannelId(key)) save(seen, id, key);
    },
    link,
    alias(key) {
      const other = aliases.get(key);
      return other && aliases.get(other) === key ? other : undefined;
    }
  };
}

export function uploaderKey(item, index) {
  const tile = item?.tileRenderer;
  const lockup = item?.lockupViewModel;
  const metadata = tile?.metadata?.tileMetadataRenderer;
  const lockupMetadata = lockup?.metadata?.lockupMetadataViewModel;
  const context = lockup?.rendererContext?.commandContext;
  const command = tile?.onSelectCommand || context?.onTap?.innertubeCommand;
  if (inPlaylist(command, (tile || lockup)?.contentId)) return null;
  const videoId = command?.watchEndpoint?.videoId || tile?.contentId || lockup?.contentId;
  if (tile) {
    if (!videoId || (tile.contentType && !/^TILE_CONTENT_TYPE_(VIDEO|SHORTS|MUSIC)$/.test(tile.contentType))) return null;
  } else if (!/^LOCKUP_CONTENT_TYPE_(VIDEO|MUSIC|SHORT)$/.test(lockup?.contentType)) return null;

  const byline = tile
    ? metadata?.lines?.[0]?.lineRenderer?.items?.[0]?.lineItemRenderer?.text
    : lockupMetadata?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text;
  const ids = new Set();
  const handles = new Set();
  function addHandle(text) {
    const handle = normalizeHandle(text);
    if (handle) handles.add(handle);
  }
  function readLink(link) {
    const browse = link?.browseEndpoint;
    if (isChannelId(browse?.browseId)) ids.add(browse.browseId);
    if (typeof browse?.canonicalBaseUrl === 'string' && browse.canonicalBaseUrl.startsWith('/@')) {
      addHandle(browse.canonicalBaseUrl.slice(1));
    }
  }
  // TV Search exposes the uploader in the channel navigation item. Ignore
  // unrelated commands and leave conflicting channel IDs visible.
  const press = tile?.onLongPressCommand || context?.onLongPress?.innertubeCommand;
  const menu = press?.showMenuCommand?.menu?.menuRenderer?.items;
  if (Array.isArray(menu)) {
    for (const entry of menu) readLink(entry?.menuNavigationItemRenderer?.navigationEndpoint);
  }
  const channelId = tile?.channelId || lockup?.channelId;
  if (isChannelId(channelId)) ids.add(channelId);
  readLink(tile?.channelNavigationEndpoint);
  readLink(byline?.navigationEndpoint);
  readLink(lockupMetadata?.image?.decoratedAvatarViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand);
  addHandle(typeof byline === 'string' ? byline : byline?.simpleText || byline?.content);
  if (Array.isArray(byline?.runs)) {
    for (const run of byline.runs) {
      readLink(run?.navigationEndpoint);
      addHandle(run?.text);
    }
  }
  if (Array.isArray(byline?.commandRuns)) {
    for (const run of byline.commandRuns) readLink(run?.onTap?.innertubeCommand);
  }
  if (ids.size > 1 || handles.size > 1) return null;
  const id = ids.values().next().value;
  const handle = handles.values().next().value;
  if (id) index?.remember(videoId, id);
  const known = id || index?.get(videoId);
  if (isChannelId(known) && handle) index?.link(known, handle);
  const key = id || handle || known || null;
  if (!key && /^[\w-]{11}$/.test(videoId || '')) index?.missing.add(videoId);
  return key;
}

export function uploaderLabel(row) {
  const text = row.tileRenderer?.metadata?.tileMetadataRenderer?.lines?.[0]?.lineRenderer?.items?.[0]?.lineItemRenderer?.text
    || row.lockupViewModel?.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text;
  const label = text?.content || text?.runs?.[0]?.text || text?.simpleText;
  return typeof label === 'string' ? label.slice(0,60) : '';
}

function filterRows(rows, blocked, index) {
  if (!Array.isArray(rows)) return rows;
  return rows.filter(row => {
    const section = row?.itemSectionRenderer;
    if (Array.isArray(section?.contents)) {
      const before = section.contents.length;
      section.contents = filterRows(section.contents, blocked, index);
      return !before || section.contents.length || section.continuations?.length;
    }
    const content = row?.shelfRenderer?.content;
    const list = content?.horizontalListRenderer || content?.gridRenderer || row?.gridRenderer;
    if (Array.isArray(list?.items)) {
      const before = list.items.length;
      list.items = filterRows(list.items, blocked, index);
      if (before && !list.items.length && !list.continuations?.length) return false;
      if (list.selectedIndex >= list.items.length && before !== list.items.length) list.selectedIndex = 0;
      return true;
    }
    if (!row?.tileRenderer && !row?.lockupViewModel) return true;
    const key = uploaderKey(row, index);
    return !key || !blocked(key, row);
  });
}

export function isHome(hash) {
  return hash === '#/' || /^#\/browse\?c=FEwhat_to_watch(?:&|$)/.test(hash);
}

export function filterFeed(response, hash, enabled, blocked, index) {
  index?.missing.clear();
  const contents = response.contents;
  const pivot = contents?.singleColumnWatchNextResults?.pivot?.sectionListRenderer;
  if (pivot) {
    if (enabled('aiChannelSuggestions')) pivot.contents = filterRows(pivot.contents, blocked, index);
    return;
  }

  const continuation = response.continuationContents;
  const actions = response.onResponseReceivedActions;
  const surface = contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer;
  if (surface?.header?.channelHeaderRenderer) return;
  if (/^#\/search(?:[/?]|$)/.test(hash)) {
    if (!enabled('aiChannelSearch')) return;
  } else if (isHome(hash)) {
    if (!enabled('aiChannelHome')) return;
  } else if (/^#\/watch\?/.test(hash) && (continuation || actions)) {
    if (!enabled('aiChannelSuggestions')) return;
  } else {
    return;
  }

  const page = surface?.content || contents;
  const sections = page?.sectionListRenderer || continuation?.sectionListContinuation;
  if (sections) sections.contents = filterRows(sections.contents, blocked, index);
  const list = page?.gridRenderer || continuation?.gridContinuation || continuation?.horizontalListContinuation;
  if (list) {
    list.items = filterRows(list.items, blocked, index);
    if (list.items && list.selectedIndex >= list.items.length) list.selectedIndex = 0;
  }
  if (Array.isArray(actions)) {
    for (const action of actions) {
      const append = action?.appendContinuationItemsAction;
      if (append) append.continuationItems = filterRows(append.continuationItems, blocked, index);
    }
  }
}
