import test from 'node:test';
import assert from 'node:assert/strict';
import {createUploaderIndex, uploaderKey} from '../utils/aiChannels.js';

test('Home can reuse the exact video ID but never a conflicting match or a playlist', () => {
  const index = createUploaderIndex();
  const videoId = 'a-b_1234567';
  const id = 'UC' + 'x'.repeat(22);
  const card = {tileRenderer:{contentId:videoId,contentType:'TILE_CONTENT_TYPE_VIDEO'}};
  assert.equal(uploaderKey(card,index),null);
  index.remember(videoId,id);
  assert.equal(uploaderKey(card,index),id);
  card.tileRenderer.onSelectCommand={watchEndpoint:{videoId,playlistId:'PL1'}};
  assert.equal(uploaderKey(card,index),null);
  delete card.tileRenderer.onSelectCommand;
  index.remember(videoId,'UC'+'y'.repeat(22));
  assert.equal(uploaderKey(card,index),null);
});

test('moderate list switches do not affect the other surfaces', async () => {
  const { moderateSetting } = await import('../utils/aiChannels.js');
  assert.equal(moderateSetting({}, '#/search'), 'aiChannelWarnSearch');
  assert.equal(moderateSetting({}, '#/'), 'aiChannelWarnHome');
  assert.equal(moderateSetting({}, '#/watch?v=x'), 'aiChannelWarnSuggestions');
});

test('exceptions persist, recent channels stay in memory and daily statistics expire', async t => {
  const id = 'UC'+'d'.repeat(22);
  const localStorage = {'ytaf-configuration':'{}'};
  globalThis.window = {localStorage};
  t.after(()=>{delete globalThis.window;});
  const {recordHidden, toggleAllowed, filterStatus} = await import('../features/aiChannelFilter.js');
  let now = 1700000000000;
  t.mock.method(Date,'now',()=>now);
  recordHidden(new Map([[id,'Uploader']]),2);
  assert.equal(filterStatus().daily,2);
  assert.equal(JSON.stringify(localStorage).includes(id),false);
  toggleAllowed(id);
  assert.equal(filterStatus().allowed[0].key,id);
  now+=86400000;
  assert.equal(filterStatus().daily,0);
  assert.equal(filterStatus().total,2);
  toggleAllowed(id);
  assert.equal(filterStatus().allowed.length,0);
});

const channelId = 'UC' + 'e'.repeat(22);
const link = {browseId:channelId, canonicalBaseUrl:'/@SampleChannel'};
const card = (text, browseEndpoint) => ({lockupViewModel:{contentType:'LOCKUP_CONTENT_TYPE_VIDEO',
  metadata:{lockupMetadataViewModel:{metadata:{contentMetadataViewModel:{metadataRows:[{metadataParts:[
    {text:{content:text, commandRuns:browseEndpoint && [{onTap:{innertubeCommand:{browseEndpoint}}}]}}
  ]}]}}}}
}});

test('a channel ID and handle are paired only while the evidence agrees', () => {
  const index = createUploaderIndex();
  assert.equal(uploaderKey(card('Sample', link), index), channelId);
  assert.equal(index.alias(channelId), '@samplechannel');
  assert.equal(index.alias('@samplechannel'), channelId);
  uploaderKey(card('Other', {...link, browseId:'UC' + 'f'.repeat(22)}), index);
  assert.equal(index.alias('@samplechannel'), undefined);
  assert.equal(index.alias(channelId), undefined);
});

test('a handle-only card is paired through a video whose channel ID is known', () => {
  const index = createUploaderIndex();
  const video = card('@SampleChannel');
  video.lockupViewModel.contentId = 'a-b_1234567';
  index.remember('a-b_1234567', channelId);
  assert.equal(uploaderKey(video, index), '@samplechannel');
  assert.equal(index.alias('@samplechannel'), channelId);
});
