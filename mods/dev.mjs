import {chromium} from 'playwright-core';
import {resolve} from 'node:path';
import {homedir} from 'node:os';
import {mkdir} from 'node:fs/promises';
const userAgent = 'Mozilla/5.0 (Linux armeabi-v7a; Android 14) Cobalt/25.lts.30.1034958-gold (unlike Gecko) v8/8.8.278.17-jit gles Starboard/15, Google_ATV_sabrina_2020/UTTC.250917.004 (google, Chromecast) com.google.android.youtube.tv/5.30.301';
const profile = resolve(process.env.XDG_DATA_HOME || resolve(homedir(), '.local/share'), 'tizentube-vot', 'chromium');
await mkdir(profile, {recursive: true, mode: 0o700});
const context = await chromium.launchPersistentContext(profile, {
    viewport: null, userAgent, bypassCSP: true, locale: 'ru-RU',
    executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
    headless: false, args: ['--start-maximized', '--autoplay-policy=no-user-gesture-required']
});
const page = context.pages()[0] || await context.newPage();
page.on('pageerror', e=>console.error(e.message.slice(0,200),e.stack?.split('\n')[1]?.slice(0,130)));
page.on('close', () => context.close().catch(() => {}));
page.on('domcontentloaded',async()=>{
    if(new URL(page.url()).hostname==='www.youtube.com' && new URL(page.url()).pathname.startsWith('/tv')){
        await page.waitForFunction(() => window._yttv && document.querySelector('video'));
        await page.addScriptTag({path:resolve('../dist/userScript.js')});
        console.log('TizenTube loaded');
    }
});
await page.goto('https://www.youtube.com/tv#/watch?v=jNQXAC9IVRw',{waitUntil:'domcontentloaded',timeout:60000});

await page.waitForFunction(() => Object.values(window._yttv || {}).some(
    fn => typeof fn === 'function' && fn.toString().includes('TRANSPORT_CONTROLS_BUTTON_TYPE_VOT')
), null, {timeout: 60000}).then(() => console.log('VoT player patch active')).catch(() => console.warn('Player patch not detected'));
