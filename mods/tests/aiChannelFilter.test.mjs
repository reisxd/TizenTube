import test from 'node:test';
import assert from 'node:assert/strict';
import { filterFeed, uploaderKey } from '../utils/aiChannels.js';
import { parseList, createAiList, REFRESH_MS } from '../utils/aiLists.js';

const flagged = 'UC' + 'a'.repeat(22);
const safe = 'UC' + 'b'.repeat(22);
const link = browseId => ({ browseEndpoint: { browseId } });
const tile = (channelId = flagged) => ({
  tileRenderer: {
    onSelectCommand: { watchEndpoint: { videoId: 'a-b_1234567' } },
    metadata: { tileMetadataRenderer: { lines: [{ lineRenderer: { items: [
      { lineItemRenderer: { text: { runs: [{ text: 'Channel', navigationEndpoint: link(channelId) }] } } }
    ] } }] } }
  }
});
const video = text => ({
  lockupViewModel: {
    contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
    metadata: { lockupMetadataViewModel: {
      metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text }] }] } }
    } }
  }
});
const shelf = items => ({ shelfRenderer: { content: { horizontalListRenderer: { items } } } });
const blocked = key => key === flagged || key === '@example';
const yes = () => true;

test('comments, channel IDs and exact UTF-8 handles are normalized', async () => {
  const handles = await parseList('! Total Channels: 3\r\n@Example\r\n@caf%C3%A9\n' + flagged + '\n', false);
  assert.deepEqual([...handles], ['@example', '@café', flagged]);
  assert.deepEqual([...(await parseList('! Total Channels: 1 (unique channel IDs)\n' + flagged, true))], [flagged]);
  assert.equal(uploaderKey(video({ content: '@caf%C3%A9' })), '@café');
  assert.equal(uploaderKey(video({ content: '@exAMPLe' })), '@example');
  for (const invalid of ['', '! Empty', '<html>', 'UCshort', '@Example', '! Total Channels: 2\n' + safe]) {
    assert.equal(await parseList(invalid, true), null);
  }
});

test('matches only unambiguous uploader links and exact handles', () => {
  const runs = id => ({ onTap: { innertubeCommand: link(id) } });
  assert.equal(uploaderKey(tile()), flagged);
  assert.equal(uploaderKey(video({ content: 'Channel', commandRuns: [runs(flagged)] })), flagged);
  assert.equal(uploaderKey(video({ content: '@example', commandRuns: [runs(safe)] })), safe);
  assert.equal(uploaderKey(video({ commandRuns: [runs(safe), runs(flagged)] })), null);
  assert.equal(uploaderKey(video({ content: 'Example' })), null);
  assert.equal(uploaderKey(video({ content: '@bad%xx' })), null);
  const unrelated = tile(safe);
  unrelated.tileRenderer.onLongPressCommand = link(flagged);
  unrelated.tileRenderer.metadata.tileMetadataRenderer.title = { simpleText: '@example' };
  const playlist = tile();
  playlist.tileRenderer.onSelectCommand.watchEndpoint.playlistId = 'PL1';
  const other = { lockupViewModel: { ...video({ content: '@example' }).lockupViewModel, contentType: 'LOCKUP_CONTENT_TYPE_CHANNEL' } };
  const kept = [unrelated, playlist, other, video({ content: '@example2' }), video({}), {}, null];
  const gridRenderer = { items: [...kept, tile(), video({ content: '@example' })] };
  filterFeed({ contents: { gridRenderer } }, '#/search?q=a', yes, blocked);
  assert.deepEqual(gridRenderer.items, kept);
});

test('filters Home and Search on their own switches, preserving navigation and unknown pages', () => {
  for (const [hash, setting] of [['#/', 'aiChannelHome'], ['#/browse?c=FEwhat_to_watch', 'aiChannelHome'], ['#/search?q=test', 'aiChannelSearch']]) {
    const row = shelf([tile(), tile(safe)]);
    const list = row.shelfRenderer.content.horizontalListRenderer;
    list.selectedIndex = 1;
    const sectionListRenderer = { contents: [row, shelf([tile()]), { continuationItemRenderer: {} }] };
    const response = { contents: { tvBrowseRenderer: { content: { tvSurfaceContentRenderer: { content: { sectionListRenderer } } } } } };
    filterFeed(response, hash, key => key !== setting, blocked);
    assert.equal(list.items.length, 2);
    filterFeed(response, hash, key => key === setting, blocked);
    assert.deepEqual(list.items, [tile(safe)]);
    assert.equal(list.selectedIndex, 0);
    assert.equal(sectionListRenderer.contents.length, 2);
  }
  for (const hash of ['#/browse?c=FEsubscriptions', '#/browse?c=FElibrary', '#/history', '#/playlist?list=WL', '#/channel', '#/other', '']) {
    const gridRenderer = { items: [tile()] };
    filterFeed({ contents: { gridRenderer } }, hash, yes, blocked);
    assert.equal(gridRenderer.items.length, 1);
  }
});

test('playback suggestions are separate from the current video and playlist', () => {
  const list = { contents: [shelf([tile()])] };
  const results = { pivot: { sectionListRenderer: list }, playlist: { contents: [tile()] }, results: { contents: [tile()] } };
  const response = { contents: { singleColumnWatchNextResults: results } };
  filterFeed(response, '#/watch?v=a-b_1234567', key => key !== 'aiChannelSuggestions', blocked);
  assert.equal(list.contents.length, 1);
  filterFeed(response, '#/watch?v=a-b_1234567', yes, blocked);
  assert.deepEqual(list.contents, []);
  assert.equal(results.playlist.contents.length, 1);
  assert.equal(results.results.contents.length, 1);
});

test('nested search results use canonical uploader handles and leave playlist entries alone', () => {
  const item = video({ commandRuns: [{ onTap: { innertubeCommand: {
    browseEndpoint: { canonicalBaseUrl: '/@Example' }
  } } }] });
  const playlist = video({ content: '@example' });
  playlist.lockupViewModel.rendererContext = {
    commandContext: { onTap: { innertubeCommand: { watchEndpoint: { playlistId: 'PL1' } } } }
  };
  const section = { contents: [item, playlist] };
  const contents = { sectionListRenderer: { contents: [{ itemSectionRenderer: section }] } };
  filterFeed({ contents }, '#/search?q=test', yes, blocked);
  assert.deepEqual(section.contents, [playlist]);
});

test('filters continuation pages without losing continuation tokens', () => {
  const token = { continuationItemRenderer: { token: 'next' } };
  for (const type of ['horizontalListContinuation', 'gridContinuation']) {
    const page = { items: [tile(), token], continuations: ['next'] };
    const response = { continuationContents: { [type]: page } };
    filterFeed(response, '#/browse?c=FEsubscriptions', yes, blocked);
    assert.equal(page.items.length, 2);
    filterFeed(response, '#/watch?v=a-b_1234567', yes, blocked);
    assert.deepEqual(page, { items: [token], continuations: ['next'] });
  }
  const row = shelf([tile()]);
  row.shelfRenderer.content.horizontalListRenderer.continuations = ['next'];
  const section = { contents: [row] };
  filterFeed({ continuationContents: { sectionListContinuation: section } }, '#/', yes, blocked);
  assert.equal(section.contents.length, 1);
  assert.deepEqual(row.shelfRenderer.content.horizontalListRenderer.items, []);
  const append = { continuationItems: [tile(), token] };
  filterFeed({ onResponseReceivedActions: [{ appendContinuationItemsAction: append }] }, '#/search', yes, blocked);
  assert.deepEqual(append.continuationItems, [token]);
});

test('TV menu channel links identify videos without relying on translated labels', () => {
  const card = video({ content: 'Example' });
  const context = card.lockupViewModel.rendererContext = {commandContext: {}};
  const items = [flagged, safe].map(id => ({menuNavigationItemRenderer:{navigationEndpoint:link(id)}}));
  context.commandContext.onLongPress = {innertubeCommand:{showMenuCommand:{menu:{menuRenderer:{items}}}}};
  assert.equal(uploaderKey(card),null);
  items.pop();
  for (const suffix of ['VIDEO','MUSIC','SHORT']) {
    card.lockupViewModel.contentType = 'LOCKUP_CONTENT_TYPE_' + suffix;
    assert.equal(uploaderKey(card),flagged);
  }
  const videoId = '12345678901';
  card.lockupViewModel.contentType = 'LOCKUP_CONTENT_TYPE_MUSIC';
  card.lockupViewModel.contentId = videoId;
  const watchEndpoint = {videoId, playlistId:'RD'+videoId};
  context.commandContext.onTap = {innertubeCommand:{commandExecutorCommand:{commands:[{watchEndpoint}]}}};
  assert.equal(uploaderKey(card),flagged);
  watchEndpoint.playlistId = 'PL1';
  assert.equal(uploaderKey(card),null);
});

test('cache refresh can be forced and reports stale data while offline', async t => {
  const list = createAiList('blocklist_channelids');
  let offline = false;
  t.mock.method(globalThis, 'fetch', async () => offline ? new Response('',{status:500}) : new Response(flagged));
  await list.load();
  assert.equal(list.status().state,'ready');
  offline = true;
  await list.load(()=>true,true);
  assert.equal(list.status().state,'stale');
  assert.ok(list.has(flagged));
});

test('four-hour cache survives restart, malformed updates, network failure and quota errors', async t => {
  let time = 1700000000000;
  let saved, calls = 0;
  let next = flagged;
  const cache = {
    match: async () => saved?.clone(),
    put: async (key, value) => { saved = value; }
  };
  const fetch = async () => {
    calls++;
    if (!next) throw Error('offline');
    return new Response(next);
  };
  const original = globalThis.fetch;
  globalThis.window = { caches: { open: async () => cache } };
  globalThis.fetch = fetch;
  t.mock.method(Date, 'now', () => time);
  t.after(() => { globalThis.fetch = original; delete globalThis.window; });
  const first = createAiList('blocklist_channelids');
  await first.load(() => false);
  assert.equal(calls, 0);
  await Promise.all([first.load(), first.load()]);
  assert.ok(first.has(flagged));
  time += REFRESH_MS - 1000;
  const second = createAiList('blocklist_channelids');
  await second.load();
  assert.equal(second.remaining(), 1000);
  assert.ok(second.has(flagged));
  assert.equal(calls, 1);
  time += 1000;
  for (next of ['<html>', null, '! Total Channels: 2\n' + safe]) {
    await second.load();
    assert.ok(second.has(flagged));
    assert.equal(await saved.clone().text(), flagged);
  }
  assert.equal(calls, 4);
  next = safe;
  cache.put = async () => { throw Error('quota'); };
  await second.load();
  assert.ok(second.has(safe));
  assert.equal(second.has(flagged), false);
  delete window.caches;
  const memoryOnly = createAiList('blocklist_channelids');
  await memoryOnly.load();
  assert.ok(memoryOnly.has(safe));
});

test('a few unreadable lines or a slightly wrong total do not discard a list', async () => {
  const ids = Array.from({length:20}, (_, i) => 'UC' + String(i).padStart(22, '0'));
  const parse = (total, lines) => parseList('! Total Channels: ' + total + '\n' + lines.join('\n'), true);
  assert.deepEqual([...await parse(21, ids)], ids);
  assert.deepEqual([...await parse(20, ids.concat('# note'))], ids);
  assert.equal(await parse(40, ids), null, 'a truncated download is still rejected');
  assert.equal(await parse(20, ids.concat(Array(20).fill('<p>'))), null, 'a mostly unreadable file is still rejected');
});
