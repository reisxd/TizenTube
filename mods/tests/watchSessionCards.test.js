import assert from 'node:assert/strict';
import test from 'node:test';
import { filterSessionCards, durationSeconds } from '../features/watchSessionCards.js';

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
