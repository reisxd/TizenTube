import { isChannelId, normalizeHandle } from './aiLists.js';

// Only inspect the uploader byline and its links. Other browse endpoints can
// identify a playlist, a collaborator, or an entirely unrelated channel.
export function uploaderKey(item) {
  const tile = item?.tileRenderer;
  const lockup = item?.lockupViewModel;
  const metadata = tile?.metadata?.tileMetadataRenderer;
  const lockupMetadata = lockup?.metadata?.lockupMetadataViewModel;
  if (tile) {
    const watch = tile.onSelectCommand?.watchEndpoint;
    if (!watch?.videoId || watch.playlistId || (tile.contentType && tile.contentType !== 'TILE_CONTENT_TYPE_VIDEO')) return null;
  } else if (lockup?.contentType !== 'LOCKUP_CONTENT_TYPE_VIDEO' ||
      lockup.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.playlistId) {
    return null;
  }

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
  if (ids.size) return ids.values().next().value;
  return handles.size ? handles.values().next().value : null;
}

function filterRows(rows, blocked) {
  if (!Array.isArray(rows)) return rows;
  return rows.filter(row => {
    const section = row?.itemSectionRenderer;
    if (Array.isArray(section?.contents)) {
      const before = section.contents.length;
      section.contents = filterRows(section.contents, blocked);
      return !before || section.contents.length || section.continuations?.length;
    }
    const content = row?.shelfRenderer?.content;
    const list = content?.horizontalListRenderer || content?.gridRenderer || row?.gridRenderer;
    if (Array.isArray(list?.items)) {
      const before = list.items.length;
      list.items = filterRows(list.items, blocked);
      if (before && !list.items.length && !list.continuations?.length) return false;
      if (list.selectedIndex >= list.items.length && before !== list.items.length) list.selectedIndex = 0;
      return true;
    }
    if (!row?.tileRenderer && !row?.lockupViewModel) return true;
    const key = uploaderKey(row);
    return !key || !blocked(key);
  });
}

export function filterFeed(response, hash, enabled, blocked) {
  const contents = response.contents;
  const pivot = contents?.singleColumnWatchNextResults?.pivot?.sectionListRenderer;
  if (pivot) {
    if (enabled('aiChannelSuggestions')) pivot.contents = filterRows(pivot.contents, blocked);
    return;
  }

  const continuation = response.continuationContents;
  const actions = response.onResponseReceivedActions;
  const surface = contents?.tvBrowseRenderer?.content?.tvSurfaceContentRenderer;
  if (surface?.header?.channelHeaderRenderer) return;
  if (/^#\/search(?:[/?]|$)/.test(hash)) {
    if (!enabled('aiChannelSearch')) return;
  } else if (hash === '#/' || /^#\/browse\?c=FEwhat_to_watch(?:&|$)/.test(hash)) {
    if (!enabled('aiChannelHome')) return;
  } else if (/^#\/watch\?/.test(hash) && (continuation || actions)) {
    if (!enabled('aiChannelSuggestions')) return;
  } else {
    return;
  }

  const page = surface?.content || contents;
  const sections = page?.sectionListRenderer || continuation?.sectionListContinuation;
  if (sections) sections.contents = filterRows(sections.contents, blocked);
  const list = page?.gridRenderer || continuation?.gridContinuation || continuation?.horizontalListContinuation;
  if (list) list.items = filterRows(list.items, blocked);
  if (Array.isArray(actions)) {
    for (const action of actions) {
      const append = action?.appendContinuationItemsAction;
      if (append) append.continuationItems = filterRows(append.continuationItems, blocked);
    }
  }
}
