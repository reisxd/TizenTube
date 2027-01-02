import test from 'node:test';
import assert from 'node:assert/strict';

const localStorage = {'ytaf-configuration': JSON.stringify({enableShorts: false})};
globalThis.window = {localStorage, _yttv: {}, JSON, queuedVideos: {videos: []}, addEventListener() {}};
globalThis.document = {cookie: '', querySelector: () => null, addEventListener() {}};
globalThis.location = {hash: '#/', href: 'https://www.youtube.com/tv'};
// The app's own timers must not keep the test running.
const every = globalThis.setInterval;
globalThis.setInterval = (...args) => every(...args).unref();
globalThis.MutationObserver = class { observe() {} };

const {configWrite} = await import('../config.js');
await import('../features/adblock.js');
await import('../ui/customGuideAction.js');
const receive = value => JSON.parse(JSON.stringify(value));

const video = id => ({tileRenderer: {contentId: id, contentType: 'TILE_CONTENT_TYPE_VIDEO', onSelectCommand: {watchEndpoint: {videoId: id}}}});
const short = id => ({tileRenderer: {contentId: id, contentType: 'TILE_CONTENT_TYPE_SHORTS', onSelectCommand: {reelWatchEndpoint: {videoId: id}}}});
const lockup = id => ({lockupViewModel: {contentId: id, contentType: 'LOCKUP_CONTENT_TYPE_SHORT'}});
const shelf = (items, type) => ({shelfRenderer: {tvhtml5ShelfRendererType: type, content: {horizontalListRenderer: {items}}}});
const shorts = (...items) => shelf(items, 'TVHTML5_SHELF_RENDERER_TYPE_SHORTS');
const ids = items => items.map(item => (item.tileRenderer || item.lockupViewModel).contentId);
const rows = response => response.contents.sectionListRenderer.contents
  .map(row => ids(row.shelfRenderer.content.horizontalListRenderer.items));

test('the row after a removed Shorts row is checked too', () => {
  const response = receive({contents: {sectionListRenderer: {contents: [
    shorts(short('a')), shorts(short('b')), shelf([video('c')]), shorts(short('d')), shelf([lockup('e'), video('f'), short('g')])
  ]}}});
  assert.deepEqual(rows(response), [['c'], ['f']]);
});

test('a normal row of only Shorts is removed instead of left empty', () => {
  const response = receive({contents: {sectionListRenderer: {contents: [shelf([lockup('a'), lockup('b')]), shelf([video('c')])]}}});
  assert.deepEqual(rows(response), [['c']]);
});

test('Shorts loaded while scrolling a row are removed', () => {
  const response = receive({continuationContents: {horizontalListContinuation: {items: [video('a'), lockup('b'), short('c')]}}});
  assert.deepEqual(ids(response.continuationContents.horizontalListContinuation.items), ['a']);
});

test('Shorts stay when they are enabled', () => {
  configWrite('enableShorts', true);
  const response = receive({contents: {sectionListRenderer: {contents: [shorts(short('a')), shelf([lockup('b')])]}}});
  configWrite('enableShorts', false);
  assert.deepEqual(rows(response), [['a'], ['b']]);
});

const entry = (title, navigationEndpoint, iconType) => ({guideEntryRenderer: {formattedTitle: {simpleText: title}, icon: {iconType}, navigationEndpoint}});
const guide = () => receive({items: [{guideSectionRenderer: {items: [
  entry('Search', {searchEndpoint: {}}, 'SEARCH'),
  entry('Home', {browseEndpoint: {browseId: 'FEhome'}}, 'HOME'),
  entry('Shorts', {reelWatchEndpoint: {}}, 'SHORTS'),
  entry('Live', {browseEndpoint: {browseId: 'FElive'}}, 'LIVE'),
  entry('Other', {signalServiceEndpoint: {}}, 'OTHER')
]}}]}).items[0].guideSectionRenderer.items.map(item => item.guideEntryRenderer.formattedTitle.simpleText);

test('the sidebar keeps Shorts in its place', () => {
  configWrite('sidebarContentsOrder', []);
  guide();
  assert.deepEqual(guide(), ['Search', 'Home', 'Shorts', 'Live', 'Other']);
});

test('each sidebar entry is hidden on its own', () => {
  const hide = (...keys) => {
    configWrite('disabledSidebarContents', keys);
    return guide();
  };
  assert.deepEqual(hide('shorts'), ['Search', 'Home', 'Live', 'Other']);
  assert.deepEqual(hide('search'), ['Home', 'Shorts', 'Live', 'Other']);
  assert.deepEqual(hide('OTHER', 'FElive'), ['Search', 'Home', 'Shorts']);
  assert.deepEqual(hide(), ['Search', 'Home', 'Shorts', 'Live', 'Other']);
});
