import { t } from 'i18next';
import { translate } from './votClient.js';
import { configChangeEmitter } from '../config.js';
import { settings, votEnabled } from './votSettings.js';

let session, attempted, notice, timer;
let currentId, status = '';
let render;
export function onChange(callback) { render = callback; }
export function active() { return Boolean(session); }
export function message() { return status; }
export function stop() { session?.stop(); }
export function mix(seek) { session?.mix(seek); }

function playerData() {
    const player = document.querySelector('.html5-video-player');
    const data = player?.getVideoData?.();
    const id = data?.video_id;
    const video = player?.querySelector('video') || document.querySelector('video');
    if (id && id !== currentId) {
        currentId = id;
        attempted = false;
        status = '';
        session?.stop();
        notice?.remove();
    }
    if (!id || !video || video.ended || data.isLive || player.classList.contains('ad-showing') ||
        !Number.isFinite(video.duration) || video.duration <= 0) return null;
    return { player, video, id, data };
}

function update(text, done, quiet) {
    status = text;
    if (done) session = null;
    if (render) return render();
    if (quiet || !settings.notify || !text) return;
    if (!notice) {
        notice = document.createElement('div');
        notice.setAttribute('role', 'status');
        notice.style.cssText = 'position:fixed;top:6vh;right:4vw;z-index:2147483646;background:#191c21;color:white;font:2.4vh sans-serif;padding:1.6vh 2.4vh;border-radius:1.5vh;pointer-events:none;max-width:45vw';
    }
    notice.textContent = 'VoT · ' + text;
    document.body.appendChild(notice);
    clearTimeout(timer);
    timer = setTimeout(() => notice.remove(), 3500);
}

export function start(info = playerData()) {
    if (!votEnabled() || session) return;
    if (!info) return update(t('vot.videoRequired'));
    const { video, id } = info;
    attempted = true;
    if (settings.language === settings.target) return update(t('vot.sameLanguage'));
    if (!window.crypto?.subtle || typeof Audio !== 'function') return update(t('vot.unsupported'));
    session = translate(video, id, settings, update);
    update(t('vot.requesting'));
}

export function resetStatus() {
    stop();
    status = '';
}

// Wait for a stable watch route and a playing video. TV also plays previews in the guide.
let monitor, candidate;
function check() {
    const info = playerData();
    if (!info || attempted || session || info.video.paused || info.video.readyState < 3 || document.hidden) {
        candidate = null;
        return;
    }
    const route = new URL(location.hash.substring(1), location.href);
    if (route.pathname !== '/watch' || route.searchParams.get('v') !== info.id) {
        candidate = null;
        return;
    }
    if (candidate !== info.id) {
        candidate = info.id;
        return;
    }
    let track;
    try { track = info.player.getAudioTrack?.(); } catch { /* Optional on older players. */ }
    const source = String(track?.languageCode || track?.id || info.data.language || '').split(/[.-]/)[0];
    if (source === settings.target || settings.language === settings.target) {
        attempted = true;
        status = t('vot.skipped');
        render?.();
        return;
    }
    start(info);
}

export function configureAuto() {
    clearInterval(monitor);
    candidate = null;
    if (votEnabled() && settings.autoTranslate) monitor = setInterval(check, 650);
}
configChangeEmitter.addEventListener('configChange', ({ detail: { key } }) => {
    if (key !== 'enableVoTButton' && key !== 'enablePatchingVideoPlayer') return;
    configureAuto();
    if (!votEnabled()) {
        resetStatus();
        notice?.remove();
        render?.();
    }
});
configureAuto();

export function prepareMenu() {
    playerData();
    notice?.remove();
}
