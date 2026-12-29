import assert from 'node:assert/strict';
import { test } from 'node:test';

const actionsKey = 'yt.leanback.default::recurring_actions';
const stored = lastFired => JSON.stringify({ data: { data: { whos_watching_fullscreen_zero_accounts: { lastFired } } } });
const lastFired = () => JSON.parse(globalThis.localStorage[actionsKey]).data.data.whos_watching_fullscreen_zero_accounts.lastFired;

test('the permanent account-picker timer follows both options', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    globalThis.window = globalThis;
    Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: {
            'ytaf-configuration': JSON.stringify({ enableWhoIsWatchingMenu: true, permanentlyEnableWhoIsWatchingMenu: true }),
            [actionsKey]: stored(0),
        },
    });
    console.info = () => {};
    const { configWrite } = await import('../config.js');
    await import('../ui/disableWhosWatching.js');

    globalThis.localStorage[actionsKey] = stored(Date.now());
    t.mock.timers.tick(61 * 1000);
    assert.ok(lastFired() < Date.now() - 6 * 24 * 60 * 60 * 1000, 'while both options are on, the timer backdates what YouTube saved');

    configWrite('permanentlyEnableWhoIsWatchingMenu', false);
    globalThis.localStorage[actionsKey] = stored(5);
    t.mock.timers.tick(61 * 1000);
    assert.equal(lastFired(), 5, 'switching the permanent option off stops the timer');

    configWrite('permanentlyEnableWhoIsWatchingMenu', true);
    configWrite('enableWhoIsWatchingMenu', false);
    globalThis.localStorage[actionsKey] = stored(5);
    t.mock.timers.tick(61 * 1000);
    assert.equal(lastFired(), 5, 'switching the menu off stops the timer');
});
