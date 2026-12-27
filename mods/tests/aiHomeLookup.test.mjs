import test, { after } from 'node:test';
import assert from 'node:assert/strict';

const channelId = 'UC' + 'c'.repeat(22);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
// Ordinary TV Home cards carry a video ID and no channel link or handle.
const card = videoId => ({tileRenderer:{
  contentId:videoId, contentType:'TILE_CONTENT_TYPE_VIDEO',
  onSelectCommand:{watchEndpoint:{videoId}},
  metadata:{tileMetadataRenderer:{lines:[{lineRenderer:{items:[{lineItemRenderer:{text:{simpleText:'1M views'}}}]}}]}}
}});
const page = (...ids) => ({contents:{tvBrowseRenderer:{content:{tvSurfaceContentRenderer:{content:{
  sectionListRenderer:{contents:[{shelfRenderer:{content:{horizontalListRenderer:{items:ids.map(card)}}}}]}
}}}}}});
const shown = response => (response.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content
  .sectionListRenderer.contents[0]?.shelfRenderer.content.horizontalListRenderer.items || []).map(item => item.tileRenderer.contentId);

let next, home;
const subscription = {unsubscribe() {}};
const sent = [];
const answers = {};
const localStorage = {'ytaf-configuration':JSON.stringify({enableAiChannelFilter:true})};
// The app's client returns an observable that sends one response and completes.
const createClient = () => ({fetch: () => ({subscribe(observer, error, complete) {
  const target = typeof observer === 'function' ? {next:observer, error, complete} : observer;
  target.next?.(next);
  target.complete?.();
  return subscription;
}})});
const client = createClient();
let listDelay = 0;
globalThis.window = {localStorage, _yttv:{app:{mappings:{get:name => name === 'KabukiInnerTubeClient' ? {type:'mapping', value:client} : undefined}}}};
globalThis.location = {hash:'#/'};
globalThis.fetch = async (url, options) => {
  url = new URL(url);
  if (url.hostname === 'raw.githubusercontent.com') {
    if (listDelay) await wait(listDelay);
    return new Response(url.pathname.includes('channelids') ? channelId : '@Blocked\n@caf%C3%A9');
  }
  assert.equal(url.origin + url.pathname, 'https://www.youtube.com/oembed');
  assert.equal(options.credentials, 'omit');
  const id = new URL(url.searchParams.get('url')).searchParams.get('v');
  sent.push(id);
  const answer = await answers[id]?.();
  if (typeof answer === 'number') return new Response('', {status:answer});
  return Response.json({author_url:'https://www.youtube.com/' + (answer || '@Safe'), author_name:'Sample Name'});
};

// YouTube requests the first Home page before its own client exists.
let sendEarly;
window.pendingEarlyBrowse = new Promise(resolve => { sendEarly = resolve; });
const {holdEarlyBrowse} = await import('../utils/uploaderLookup.js');
const {updateLists, filterStatus} = await import('../features/aiChannelFilter.js');
const {configWrite} = await import('../config.js');
await updateLists();
// Turning the filter off also stops its refresh timer.
after(() => configWrite('enableAiChannelFilter', false));

function browse(response, path = '/youtubei/v1/browse', source = client) {
  next = response;
  sent.length = 0;
  const events = [];
  return new Promise(resolve => source.fetch({path}).subscribe({
    next: value => { events.push('next'); home = value; },
    complete: () => { events.push('complete'); resolve(events); }
  }));
}

test('filter the first Home page that YouTube requests before its app starts', async () => {
  answers.earlyvid001 = () => '@Blocked';
  answers.earlyvid002 = () => '@Safe';
  const response = page('earlyvid001', 'earlyvid002');
  const early = {response, identity:'kept'};
  sendEarly(early);
  assert.equal(await window.pendingEarlyBrowse, early);
  assert.deepEqual(shown(response), ['earlyvid002']);
});

test('a hidden Short without a name is listed by its channel name', async () => {
  const short = videoId => {
    const item = card(videoId);
    item.tileRenderer.contentType = 'TILE_CONTENT_TYPE_SHORTS';
    item.tileRenderer.channelId = channelId;
    delete item.tileRenderer.metadata;
    return item;
  };
  const listed = () => filterStatus().recent.find(item => item.key === channelId);
  const response = page('ordinary009');
  response.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents[0]
    .shelfRenderer.content.horizontalListRenderer.items.push(short('shortvid001'));
  answers.shortvid001 = () => '@SampleChannel';
  await browse(response);
  assert.deepEqual(shown(home), ['ordinary009']);
  await wait(20);
  assert.deepEqual(listed(), {key:channelId, label:'Sample Name', handle:'@samplechannel'});
});

test('Home waits for missing uploaders and hides listed ones before the page receives them', async () => {
  answers.blocked0001 = () => '@Blocked';
  answers.blocked0002 = () => '@caf%C3%A9';
  answers.blocked0003 = () => 'channel/' + channelId;
  const before = filterStatus().total;
  assert.deepEqual(await browse(page('blocked0001', 'ordinary001', 'blocked0002', 'blocked0003')), ['next', 'complete']);
  assert.deepEqual(shown(home), ['ordinary001']);
  assert.equal(filterStatus().total - before, 3);
  assert.equal(sent.length, 4);
  await browse(page('blocked0001', 'ordinary001'));
  assert.deepEqual(shown(home), ['ordinary001']);
  assert.deepEqual(sent, [], 'known videos are not looked up again');
});

test('a music video with its own radio queue is looked up, but playlists and other mixes are not', async () => {
  answers.musicvid001 = () => '@Blocked';
  const response = page('musicvid001', 'musicvid002', 'musicvid003');
  const items = response.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents[0]
    .shelfRenderer.content.horizontalListRenderer.items;
  ['RDmusicvid001', 'PLsaved', 'RDordinary001'].forEach((playlistId, i) => {
    items[i].tileRenderer.onSelectCommand.watchEndpoint.playlistId = playlistId;
  });
  await browse(response);
  assert.deepEqual(sent, ['musicvid001']);
  assert.deepEqual(shown(home), ['musicvid002', 'musicvid003']);
});

test('a function subscriber still receives the response', async () => {
  next = page('blocked0001', 'ordinary001');
  await new Promise(resolve => client.fetch({path:'/youtubei/v1/browse'}).subscribe(value => { home = value; resolve(); }));
  assert.deepEqual(shown(home), ['ordinary001']);
});

test('a subscriber that cancels is still linked to the request', () => {
  const linked = [];
  next = {};
  client.fetch({path:'/youtubei/v1/browse'}).subscribe({next() {}, add: value => linked.push(value)});
  assert.deepEqual(linked, [subscription]);
});

test('a slow lookup shows Home anyway and applies next time', async () => {
  let answer;
  answers.slowvideo01 = () => new Promise(resolve => { answer = resolve; });
  const started = Date.now();
  await browse(page('slowvideo01'));
  assert.ok(Date.now() - started < 2500);
  assert.deepEqual(shown(home), ['slowvideo01']);
  answer('@Blocked');
  await wait(20);
  await browse(page('slowvideo01', 'ordinary001'));
  assert.deepEqual(shown(home), ['ordinary001']);
});

test('Home waits for lists that are still loading, within the same limit', async t => {
  const app = window._yttv;
  t.after(() => { window._yttv = app; listDelay = 0; });
  for (const [delay, expected] of [[200, ['ordinary001']], [2500, ['blocked0001', 'ordinary001']]]) {
    const source = createClient();
    window._yttv = {app:{mappings:{get:() => source}}};
    listDelay = delay;
    await import('../features/aiChannelFilter.js?delay=' + delay);
    const started = Date.now();
    await browse(page('blocked0001', 'ordinary001'), undefined, source);
    assert.deepEqual(shown(home), expected);
    assert.ok(Date.now() - started < 2000);
  }
});

test('other pages, other requests and a disabled filter send no lookups', async t => {
  t.after(() => { location.hash = '#/'; });
  for (const hash of ['#/browse?c=FEsubscriptions', '#/browse?c=FElibrary', '#/search?q=a', '#/watch?v=a-b_1234567']) {
    location.hash = hash;
    await browse(page('unasked0001'));
    assert.deepEqual(shown(home), ['unasked0001']);
    assert.deepEqual(sent, []);
  }
  location.hash = '#/';
  await browse(page('unasked0001'), '/youtubei/v1/next');
  assert.deepEqual(sent, []);
  for (const key of ['aiChannelHome', 'enableAiChannelFilter']) {
    configWrite(key, false);
    await browse(page('unasked0001'));
    assert.deepEqual(sent, []);
    configWrite(key, true);
    await updateLists();
  }
});

test('unavailable videos stay visible, network errors retry and rate limits pause lookups', async () => {
  answers.private0001 = () => 401;
  answers.offline0001 = () => { throw Error('offline'); };
  await browse(page('private0001', 'offline0001'));
  assert.deepEqual(shown(home), ['private0001', 'offline0001']);
  answers.offline0001 = () => '@Blocked';
  await browse(page('private0001', 'offline0001'));
  assert.deepEqual(sent, ['offline0001']);
  assert.deepEqual(shown(home), ['private0001']);
  answers.limited0001 = () => 429;
  await browse(page('limited0001'));
  await browse(page('limited0001', 'another0001'));
  assert.deepEqual(sent, []);
  assert.deepEqual(shown(home), ['limited0001', 'another0001']);
});

test('an unfamiliar YouTube client leaves normal filtering working', async t => {
  const app = window._yttv;
  t.after(() => { window._yttv = app; });
  for (const [name, value] of Object.entries({
    missing:undefined, plain:{app:{mappings:{}}}, throwing:{app:{mappings:{get() { throw Error('changed'); }}}}
  })) {
    window._yttv = value;
    const other = await import('../features/aiChannelFilter.js?' + name);
    await other.updateLists();
    const response = page('ordinary001');
    const handle = {simpleText:'@Blocked'};
    const list = response.contents.tvBrowseRenderer.content.tvSurfaceContentRenderer.content.sectionListRenderer.contents[0]
      .shelfRenderer.content.horizontalListRenderer;
    const listed = card('listed00001');
    listed.tileRenderer.metadata.tileMetadataRenderer.lines[0].lineRenderer.items[0].lineItemRenderer.text = handle;
    list.items.push(listed);
    other.filterAiChannels(response);
    assert.deepEqual(shown(response), ['ordinary001']);
  }
});

test('pass on a failed first request and ignore a failed lookup', async () => {
  const failure = new Error('offline');
  window.pendingEarlyBrowse = Promise.reject(failure);
  holdEarlyBrowse(() => {});
  await assert.rejects(window.pendingEarlyBrowse, failure);

  const early = {response:page('earlyvid003')};
  window.pendingEarlyBrowse = Promise.resolve(early);
  holdEarlyBrowse(() => { throw new Error('lookup'); });
  assert.equal(await window.pendingEarlyBrowse, early);

  delete window.pendingEarlyBrowse;
  holdEarlyBrowse(() => {});
  assert.equal(window.pendingEarlyBrowse, undefined);
});
