import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

// Start-up must survive every on/off option at every moment TizenBrew can inject the
// script, because one statement that throws at injection stops everything after it.
const bundle = new vm.Script(readFileSync(
    process.env.TIZENTUBE_TEST_BUNDLE || new URL('../../dist/userScript.js', import.meta.url),
    'utf8'
));
const actionsKey = 'yt.leanback.default::recurring_actions';
const configSource = readFileSync(new URL('../config.js', import.meta.url), 'utf8');
const defaults = configSource.slice(configSource.indexOf('const defaultConfig = {'), configSource.indexOf('\n};'));
const booleanOptions = [...defaults.matchAll(/^\s*(\w+):\s*(true|false|\(window\.h5vcc\)[^,]*),?\s*$/gm)].map(match => match[1]);

function eventTarget() {
    const listeners = new Map();
    return {
        addEventListener(type, listener) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(listener);
        },
        removeEventListener() {},
        dispatch(type) {
            for (const listener of listeners.get(type) || []) listener({ type });
        },
    };
}

function element() {
    return {
        ...eventTarget(),
        style: { setProperty() {}, removeProperty() {} },
        children: [],
        classList: { contains: () => false, add() {}, remove() {} },
        appendChild(child) { this.children.push(child); return child; },
        setAttribute() {},
        getAttribute: () => null,
        remove() {},
        focus() {},
        blur() {},
    };
}

function page(stage, config, storedActions) {
    const document = {
        ...eventTarget(),
        readyState: stage === 'loaded' ? 'complete' : 'loading',
        documentElement: stage === 'empty' ? null : element(),
        head: stage === 'empty' ? null : element(),
        body: ['empty', 'head'].includes(stage) ? null : element(),
        createElement: element,
        querySelector: () => null,
        querySelectorAll: () => [],
        getElementById: () => null,
    };
    const timers = [];
    const context = vm.createContext({
        ...eventTarget(),
        document,
        navigator: { language: 'en-US', userAgent: 'Tizen' },
        location: { hostname: 'www.youtube.com', href: 'https://www.youtube.com/tv', hash: '' },
        localStorage: storedActions === undefined
            ? { 'ytaf-configuration': JSON.stringify(config) }
            : { 'ytaf-configuration': JSON.stringify(config), [actionsKey]: storedActions },
        console: { log() {}, info() {}, warn() {}, error() {} },
        setTimeout(callback) { timers.push(callback); },
        setInterval(callback) { timers.push(callback); },
        clearTimeout() {},
        clearInterval() {},
        fetch: () => new Promise(() => {}),
        MutationObserver: class {
            observe(target) { assert.ok(target, 'MutationObserver needs a DOM node'); }
            disconnect() {}
        },
        Element: class {},
        CSS: { registerProperty() {} },
        getComputedStyle(target) {
            assert.ok(target, 'getComputedStyle needs a DOM element');
            return { getPropertyValue: () => '' };
        },
    });
    vm.runInContext('window = self = globalThis;', context);
    bundle.runInContext(context);
    return { context, document, timers };
}

function adsStripped(context) {
    const parsed = vm.runInContext('JSON.parse(\'{"adPlacements":[{}],"playerAds":[{}],"adSlots":[{}]}\')', context);
    return parsed.adPlacements.length === 0 && parsed.playerAds === false && parsed.adSlots.length === 0;
}

// The DOM arrives, the page finishes loading, and every timer the script queued runs once.
function finishLoading({ context, document, timers }) {
    document.documentElement = document.documentElement || element();
    document.head = document.head || element();
    document.body = document.body || element();
    document.readyState = 'interactive';
    document.dispatch('DOMContentLoaded');
    document.readyState = 'complete';
    context.dispatch('load');
    for (const callback of timers.splice(0)) callback();
}

assert.ok(booleanOptions.length > 20, 'the on/off options were read from config.js');

for (const stage of ['empty', 'head', 'body', 'loaded']) {
    for (const option of booleanOptions) {
        for (const value of [true, false]) {
            test(`start-up at ${stage} with ${option} ${value ? 'on' : 'off'}`, () => {
                const loaded = page(stage, { [option]: value });
                if (option !== 'enableAdBlock' || value) assert.ok(adsStripped(loaded.context), 'ads are stripped from the moment of injection');
                finishLoading(loaded);
                assert.ok(loaded.context.queuedVideos, 'the script ran to its end');
            });
        }
    }
}

test('the permanent account picker keeps the actions YouTube saves later', () => {
    const { context, timers } = page('body', { enableWhoIsWatchingMenu: true, permanentlyEnableWhoIsWatchingMenu: true }, '{"data":{"data":{}}}');
    const saved = { data: { data: {
        whos_watching_fullscreen_zero_accounts: { lastFired: 5 },
        'another-youtube-action': { lastFired: 7 },
    } } };
    context.localStorage[actionsKey] = JSON.stringify(saved);
    for (const callback of timers.splice(0)) callback();
    const actions = JSON.parse(context.localStorage[actionsKey]).data.data;
    assert.equal(actions['another-youtube-action'].lastFired, 7, 'an action YouTube saved after injection is kept');
    assert.notEqual(actions.whos_watching_fullscreen_zero_accounts.lastFired, 5, 'the account-picker action is still rewritten');
});

test('the command hook is installed once on a resolver when a later registry entry throws once', () => {
    const { context, document, timers } = page('loaded', {});
    document.querySelector = selector => selector === 'video' ? element() : null;
    let failures = 1;
    const first = { instance: { resolveCommand() {} } };
    const second = { instance: { get resolveCommand() {
        if (failures-- > 0) throw new Error('not ready');
        return undefined;
    } } };
    context._yttv = { first, second };
    const hooks = new Set();
    for (let round = 0; round < 4; round++) {
        for (const callback of timers.splice(0)) {
            try { callback(); } catch (e) {}
        }
        hooks.add(first.instance.resolveCommand);
    }
    assert.ok(failures < 1, 'the second entry threw while the hook was being installed');
    assert.ok(first.instance.resolveCommand.tizentubePatched, 'the hook is installed');
    assert.equal(hooks.size, 1, 'a retry leaves an installed hook as it is');
});
