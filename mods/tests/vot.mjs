import { VideoTranslationRequest, VideoTranslationResponse, YandexSessionResponse } from '@vot.js/shared/protos';
import { chromium } from 'playwright-core';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// Only request real voice-overs for the public clip "Me at the zoo" when opted in.
const live = process.env.VOT_LIVE === '1';
const dir = mkdtempSync(join(tmpdir(), 'vot-'));
const file = join(dir, 'video.webm');
let body, audio;
try {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i',
        'color=black:s=128x72:d=19', '-c:v', 'libvpx', file]);
    body = readFileSync(file);
    if (!live) {
        const wav = join(dir, 'voice.wav');
        execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i',
            'anullsrc=r=8000:cl=mono', '-t', '19', wav]);
        audio = readFileSync(wav);
    }
} finally {
    rmSync(dir, { recursive: true });
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium' });
try {
    const locale = process.env.VOT_TEST_LOCALE === 'ru' ? 'ru' : 'en';
    const resources = JSON.parse(readFileSync(new URL('../translations/resources/' + locale + '.json', import.meta.url)));
    const strings = resources.vot;
    const page = await browser.newPage({ locale });
    page.setDefaultTimeout(15000);
    const errors = [];
    const requests = [];
    page.on('request', request => {
        if (request.method() === 'POST' && request.url().endsWith('/video-translation/translate')) {
            requests.push(VideoTranslationRequest.decode(request.postDataBuffer()));
        }
    });
    page.on('pageerror', console.error);
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://www.youtube.com/tv', route => route.fulfill({
        contentType: 'text/html', body: '<video></video>'
    }));
    await page.route('**/video.webm', route => route.fulfill({ body, contentType: 'video/webm' }));
    const sessionFixture = route => route.fulfill({
        contentType: 'application/x-protobuf',
        body: Buffer.from(YandexSessionResponse.encode({ secretKey: 'fixture', expires: 3600 }).finish())
    });
    if (!live) {
        const url = 'https://www.youtube.com/fixture.wav';
        await page.route(url, route => {
            const start = Number(route.request().headers().range?.match(/bytes=(\d+)-/)?.[1] || 0);
            return route.fulfill({
                status: 206, contentType: 'audio/wav', body: audio.subarray(start),
                headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${audio.length - 1}/${audio.length}` }
            });
        });
        await page.route('**/session/create', sessionFixture);
        await page.route('**/video-translation/translate', async route => {
            // Keep the pending state observable before automatic resume.
            await new Promise(resolve => setTimeout(resolve, 150));
            await route.fulfill({
                contentType: 'application/x-protobuf',
                body: Buffer.from(VideoTranslationResponse.encode(VideoTranslationResponse.fromPartial({
                    status: 1, url
                })).finish())
            });
        });
    }
    await page.goto('https://www.youtube.com/tv');
    await page.evaluate(() => {
        localStorage['ytaf-configuration'] = '{}';
        localStorage['yt.leanback.default::recurring_actions'] = JSON.stringify({
            data: { data: { whos_watching_fullscreen_zero_accounts: {} } }
        });
        window._yttv = {
            services: { mappings: {}, get() { return {}; } },
            commands: { instance: { resolveCommand(command) {
                if (command.openPopupAction?.popupType === 'MODAL') {
                    const overlay = command.openPopupAction.popup.overlaySectionRenderer.overlay;
                    window.menuItems = overlay.overlayTwoPanelRenderer.actionPanel.overlayPanelRenderer
                        .content.overlayPanelItemListRenderer.items.map(item => item.compactLinkRenderer);
                }
            } } },
            Actions: function Actions() {
                this.kind = 'TRANSPORT_CONTROLS_BUTTON_TYPE_FEATURED_ACTION';
                this.props = { data: { engagementActions: [] } };
                this.render = function () { return this.props.data.engagementActions; };
            }
        };
        _yttv.Actions.prototype.template = function () { return this.render(); };
        window.cachedActions = _yttv.Actions;
        window.preexisting = new cachedActions();
        window.video = document.querySelector('video');
        video.className = 'html5-video-player';
        window.id = 'jNQXAC9IVRw';
        video.getVideoData = () => ({ video_id: id });
        video.getVideoStats = () => ({});
        window.Audio = class extends Audio {
            constructor() { super(); window.track = this; }
        };
    });
    await page.addScriptTag({ path: '../dist/userScript.js' });
    await page.waitForFunction(() => _yttv.commands.instance.resolveCommand.toString().includes('setClientSettingEndpoint'));
    await page.evaluate(async player => {
        video.volume = .8;
        video.src = URL.createObjectURL(await (await fetch('/video.webm')).blob());
        await video.play();
        window.actions = new _yttv.Actions();
        window.toggleVot = enabled => {
            const dispatch = cmd => _yttv.commands.instance.resolveCommand(cmd);
            const select = title => dispatch(window.menuItems.find(item => item.title.simpleText === title).serviceEndpoint);
            dispatch({ customAction: { action: 'TT_SETTINGS_SHOW' } });
            select(player.title);
            select(player.options.patching.title);
            select(player.options.patching.options.showVoTBtn);
            if (JSON.parse(localStorage['ytaf-configuration']).enableVoTButton !== enabled) {
                throw Error('The player setting was not persisted');
            }
        };
        if (actions.render().some(x => x.type.endsWith('_VOT'))) throw Error('VoT must be opt-in');
        _yttv.commands.instance.resolveCommand({ customAction: { action: 'TT_VOT_SHOW' } });
        if (document.querySelector('#tt-vot')) throw Error('Disabled VoT command opened the dialog');
        toggleVot(true);
        for (const panel of [preexisting, new cachedActions(), actions]) {
            panel.template();
            const types = panel.template().map(item => item.type);
            if (types.filter(type => type.endsWith('_VOT')).length !== 1) {
                throw Error('Expected one VoT button even when YouTube cached the constructor');
            }
        }
        const buttons = actions.render().filter(x => x.type.endsWith('_VOT'));
        if (buttons.length !== 1) throw Error('Expected one VoT button');
        window.openMenu = () => _yttv.commands.instance.resolveCommand(buttons[0].button.buttonRenderer.command);
        openMenu();
    }, resources.settings.options.videoPlayer);
    const press = key => page.keyboard.press(key);
    const dialog = page.locator('#tt-vot');
    await dialog.waitFor();
    assert.equal(await dialog.locator('h2').innerText(), strings.title);
    assert.equal(requests.length, 0);
    if (!live) {
        const commands = [];
        const bridge = 'http://127.0.0.1:39761';
        await page.evaluate(() => { window.h5vcc = { tizentube: {} }; });
        await page.route(bridge + '/version', route => route.fulfill({ body: 'tt-vot/1' }));
        await page.route(bridge + '/audio', route => {
            commands.push(route.request().postData().split('\n'));
            return route.fulfill({ body: 'ok' });
        });
        const received = command => page.waitForResponse(response =>
            response.url() === bridge + '/audio' && response.request().postData()?.startsWith(command + '\n'));
        await Promise.all([received('sync'), press('Enter')]);
        assert.equal(commands[0][0], 'load');
        assert.equal(commands[0][1], commands[1][1]);
        await Promise.all([received('stop'), press('Enter')]);
        assert.equal(commands.at(-1)[0], 'stop');
        await page.route(bridge + '/version', route => route.abort());
        requests.length = 0;
    }
    await press('Enter');
    await page.waitForFunction(() => window.track && !track.paused);
    await page.evaluate(() => { delete window.h5vcc; });
    const row = name => dialog.locator('[data-row="' + name + '"]');
    assert.equal(requests[0].language, 'auto');
    assert.equal(requests[0].responseLanguage, 'ru');
    assert.equal(requests[0].useLivelyVoice, false);
    await row('lively').click();
    await page.waitForFunction(text => !track.paused && document.querySelector('#tt-vot [role=status]').textContent === text, strings.livelyActive);
    assert.equal(requests.at(-1).useLivelyVoice, true);
    await press('ArrowDown');
    await press('ArrowRight');
    await press('Escape');
    assert.equal(await dialog.count(), 0);
    assert.ok(await page.evaluate(() => Math.abs(video.volume - .24) < .001));
    await page.evaluate(() => { video.pause(); video.currentTime = 10; });
    await page.waitForFunction(() => !video.seeking && track.paused && Math.abs(track.currentTime - 10) < .4);
    await page.evaluate(() => video.playbackRate = 1.5);
    await page.waitForFunction(() => track.playbackRate === 1.5);
    await page.evaluate(() => video.play());
    await page.waitForFunction(() => !track.paused);
    await page.evaluate(() => toggleVot(false));
    await page.waitForFunction(() => track.paused && video.volume === .8);
    assert.equal(await page.evaluate(() => actions.render().some(x => x.type.endsWith('_VOT'))), false);
    await page.evaluate(() => {
        toggleVot(true);
        openMenu();
    });
    await row('start').click();
    await page.waitForFunction(() => !track.paused);
    await press('Escape');
    await page.evaluate(() => window.id = 'other');
    await page.waitForFunction(() => track.paused && video.volume === .8);
    await page.evaluate(() => openMenu());
    await press('Enter');
    await press('Enter');
    assert.equal(await dialog.locator('button').first().innerText(), strings.start.ru);
    await row('target').click();
    await row('en').click();
    assert.equal(await row('lively').count(), 0);
    assert.equal(await row('start').innerText(), strings.start.en);
    await row('target').click();
    await row('kk').click();
    assert.equal(await row('start').innerText(), strings.start.kk);
    await row('target').click();
    await row('ru').click();
    assert.ok((await row('lively').innerText()).includes(strings.lively));
    await row('more').click();
    assert.ok((await row('autoTranslate').innerText()).includes(strings.off));
    await row('autoTranslate').click();
    await row('pause').click();
    await press('Escape');
    assert.equal(await row('more').evaluate(el => el === document.activeElement), true);
    await press('Escape');
    assert.ok(await page.evaluate(() => JSON.parse(localStorage['tt-vot']).autoTranslate));
    const count = requests.length;
    await page.evaluate(() => {
        video.currentTime = 0;
        window.id = 'jNQXAC9IVRw';
        history.replaceState(null, '', '#/watch?v=' + id);
    });
    await page.waitForFunction(() => video.paused);
    await page.waitForFunction(() => !video.paused && !track.paused);
    assert.equal(requests.length, count + 1);
    await page.evaluate(() => openMenu());
    await row('start').click();
    await page.waitForTimeout(1600);
    assert.equal(requests.length, count + 1, 'manual stop should suppress auto-restart');
    assert.equal(await page.evaluate(() => video.volume), .8);

    // Check unsupported directions without contacting the provider.
    if (live) await page.route('**/session/create', sessionFixture);
    await page.route('**/video-translation/translate', route => route.fulfill({
        contentType: 'application/x-protobuf',
        body: Buffer.from(VideoTranslationResponse.encode(VideoTranslationResponse.fromPartial({
            status: 6
        })).finish())
    }));
    await row('target').click();
    await row('en').click();
    await row('start').click();
    await page.waitForFunction(text => document.querySelector('#tt-vot [role=status]').textContent === text, strings.needsAudio);
    await page.waitForFunction(() => !video.paused);
    assert.equal(requests.at(-1).responseLanguage, 'en');
    assert.equal(requests.at(-1).useLivelyVoice, false);
    await row('target').click();
    await row('kk').click();
    await row('start').click();
    await page.waitForFunction(text => document.querySelector('#tt-vot [role=status]').textContent === text, strings.needsAudio);
    assert.equal(requests.at(-1).responseLanguage, 'kk');
    assert.equal(requests.at(-1).useLivelyVoice, false);
    await row('more').click();
    await row('autoTranslate').click();
    await press('ArrowDown');
    await press('ArrowDown');
    await press('ArrowDown');
    await press('ArrowRight');
    assert.ok((await row('offset').innerText()).includes('100 ' + strings.ms));
    await press('Enter');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage['tt-vot']).offset), 0);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage['tt-vot']).autoTranslate), false);
    assert.deepEqual(errors, []);
    console.log('VoT player checks passed');
} finally {
    await browser.close();
}
