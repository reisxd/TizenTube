import assert from 'node:assert/strict';
import test from 'node:test';
import { cardExceedsSession, durationSeconds } from '../features/watchSessionCards.js';

test('duration badges require a complete clock value', () => {
    assert.equal(durationSeconds('1:02:03'), 3723);
    for (const value of [undefined, 'Live', '10:99', 'At 4:20']) assert.equal(durationSeconds(value), Infinity);
});

function card(data) {
    return { data, querySelectorAll: () => [] };
}

test('a row of over-limit videos stays in place and a later short tile remains available', () => {
    const tile = length => card({ onSelectCommand: { watchEndpoint: {} },
        header: { tileHeaderRenderer: { thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: {
            text: { simpleText: length }
        } }] } } });
    const firstPage = [tile('10:01'), tile('45:00'), tile('LIVE')];
    const nextPage = [tile('0:30'), card({ onSelectCommand: { browseEndpoint: {} } })];
    const rows = [...firstPage, ...nextPage];
    const original = JSON.stringify(rows);
    assert.deepEqual(rows.map(item => cardExceedsSession(item, 30)), [true, true, true, false, false]);
    assert.equal(JSON.stringify(rows), original);
    assert.equal(cardExceedsSession(nextPage[0], 29), true);
    assert.equal(cardExceedsSession(nextPage[0], 600), false);
});

test('shelves find the runtime after a quality badge and ignore clock formatting marks', () => {
    const video = text => card({
        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
        contentImage: { thumbnailViewModel: { overlays: [{ thumbnailOverlayBadgeViewModel: {
            thumbnailBadges: ['4K', text].map(text => ({ thumbnailBadgeViewModel: { text } }))
        } }] } }
    });
    const short = video('\u200e 9 : 59\u200f');
    assert.equal(cardExceedsSession(short, 600), false);
    assert.equal(cardExceedsSession(video('10:01'), 600), true);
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
