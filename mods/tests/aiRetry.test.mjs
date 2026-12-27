import test from 'node:test';
import assert from 'node:assert/strict';

const channelId = 'UC' + 'e'.repeat(22);
const link = {browseId:channelId, canonicalBaseUrl:'/@SampleChannel'};
const card = (text, browseEndpoint) => ({lockupViewModel:{contentType:'LOCKUP_CONTENT_TYPE_VIDEO',
  metadata:{lockupMetadataViewModel:{metadata:{contentMetadataViewModel:{metadataRows:[{metadataParts:[
    {text:{content:text, commandRuns:browseEndpoint && [{onTap:{innertubeCommand:{browseEndpoint}}}]}}
  ]}]}}}}
}});

test('failed downloads retry soon with backoff, and one exception covers both the ID and handle', async t => {
  const localStorage = {'ytaf-configuration':JSON.stringify({enableAiChannelFilter:true})};
  globalThis.window = {localStorage};
  globalThis.location = {hash:'#/'};
  t.after(() => { delete globalThis.window; delete globalThis.location; });
  let online = false;
  t.mock.method(globalThis, 'fetch', async url => {
    if (!online) throw Error('offline');
    return new Response(url.includes('channelids') ? channelId : '@SampleChannel');
  });
  const delays = [];
  let retry;
  const realTimeout = setTimeout;
  t.mock.method(globalThis, 'setTimeout', (run, ms) => {
    if (ms === 30000) return realTimeout(() => {}, 0);
    delays.push(ms);
    retry = run;
  });
  const {updateLists, filterAiChannels, filterStatus, toggleAllowed} = await import('../features/aiChannelFilter.js');

  await updateLists();
  assert.equal(filterStatus().state, 'unavailable');
  await retry();
  await retry();
  assert.deepEqual(delays.slice(-3), [60000, 120000, 240000]);
  await updateLists(true);
  assert.equal(delays.pop(), 60000, 'a manual refresh restarts the backoff');
  online = true;
  await retry();
  assert.equal(filterStatus().state, 'ready');
  assert.ok(delays.pop() > 3 * 60 * 60 * 1000, 'a successful download waits for the normal refresh');

  const shown = (...items) => {
    const gridRenderer = {items};
    filterAiChannels({contents:{gridRenderer}});
    return gridRenderer.items.length;
  };
  assert.equal(shown(card('Sample', link), card('@SampleChannel')), 0);
  assert.equal(filterStatus().recent.length, 2);
  toggleAllowed(channelId);
  assert.equal(shown(card('Sample', link), card('@SampleChannel')), 2);
  assert.equal(filterStatus().recent.length, 0);
  assert.equal(JSON.parse(localStorage['ytaf-configuration']).aiAllowedUploaders[0].alias, '@samplechannel');

  // The saved alias still works after a restart, before any card pairs them again.
  const restarted = await import('../features/aiChannelFilter.js?restart');
  await restarted.updateLists();
  const gridRenderer = {items:[card('@SampleChannel')]};
  restarted.filterAiChannels({contents:{gridRenderer}});
  assert.equal(gridRenderer.items.length, 1);
  toggleAllowed(channelId);
  assert.equal(shown(card('@SampleChannel')), 0);
});
