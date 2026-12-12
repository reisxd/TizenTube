import assert from 'node:assert/strict';
import test from 'node:test';
import { cardExceedsSession, filterSessionCards, durationSeconds } from '../features/watchSessionCards.js';

test('duration badges require a complete clock value', () => {
    assert.equal(durationSeconds('1:02:03'), 3723);
    for (const value of [undefined, 'Live', '10:99', 'At 4:20']) assert.equal(durationSeconds(value), Infinity);
});

test('nested shelves retain an exact fit and channel, remove long and unbounded videos', () => {
    const tile = length => ({ tileRenderer: { onSelectCommand: { watchEndpoint: {} },
        header: { tileHeaderRenderer: { thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: {
            text: { simpleText: length }
        } }] } } } });
    const keep = [tile('10:00'), { tileRenderer: { onSelectCommand: { browseEndpoint: {} } } }];
    const items = [...keep, tile('10:01'), tile('LIVE'),
        { lockupViewModel: { contentType: 'LOCKUP_CONTENT_TYPE_VIDEO' } }];
    filterSessionCards({ gridContinuation: { items } }, 600);
    assert.deepEqual(items, keep);
});

test('shelves find the runtime after a quality badge and ignore clock formatting marks', () => {
    const video = text => ({ lockupViewModel: {
        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
        contentImage: { thumbnailViewModel: { overlays: [{ thumbnailOverlayBadgeViewModel: {
            thumbnailBadges: ['4K', text].map(text => ({ thumbnailBadgeViewModel: { text } }))
        } }] } }
    } });
    const short = video('\u200e 9 : 59\u200f');
    const items = [short, video('10:01')];
    filterSessionCards(items, 600);
    assert.deepEqual(items, [short]);
});

test('rendered tiles wait for a runtime and recheck it as time passes or the tile is reused', () => {
    const labels = ['HD'];
    const card = { data: { videoId: 'test' }, querySelectorAll: () => labels.map(textContent => ({ textContent })) };
    assert.equal(cardExceedsSession(card, 600), false);
    labels.push('10:00');
    assert.equal(cardExceedsSession(card, 600), false);
    assert.equal(cardExceedsSession(card, 599), true);
    labels[1] = '2:05';
    assert.equal(cardExceedsSession(card, 599), false);
    labels[1] = 'LIVE';
    assert.equal(cardExceedsSession(card, 599), true);
    labels.pop();
    card.data.lengthSeconds = '601';
    assert.equal(cardExceedsSession(card, 600), true);
});
