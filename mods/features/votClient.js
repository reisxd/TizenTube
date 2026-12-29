import { t } from 'i18next';
import 'core-js/stable/global-this.js';
import 'core-js/stable/promise/finally.js';
import 'core-js/stable/string/pad-start.js';
import VOTClient, { VOTTypes } from '@vot.js/core';
import { VOTNextWorkerProvider } from '@vot.js/core/providers/votworker';

const endpoint = 'http://127.0.0.1:39761';

async function hasAndroidBridge(signal) {
    if (!window.h5vcc?.tizentube) return false;
    try {
        const response = await fetch(endpoint + '/version', { method: 'POST', body: 'version', signal });
        return response.ok && await response.text() === 'tt-vot/1';
    } catch {
        return false;
    }
}

function createClient(signal, native) {
    return new VOTClient({
        provider: VOTNextWorkerProvider,
        fetchFn: (url, opts) => native ? fetch(endpoint + new URL(url).pathname, {
            method: 'POST', signal, body: opts.body,
            headers: { 'X-VOT-Headers': opts.headers['X-VOT-Headers'] }
        }) : fetch(url, { ...opts, signal }),
        host: 'vot-worker.vtrans.eu.cc'
    });
}

export function translate(video, id, settings, update) {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let client, native = false;
    const audio = new Audio();
    const { VideoTranslationStatus } = VOTTypes.YandexType;
    const wantsLively = settings.target === 'ru' && settings.lively;
    let useLivelyVoice = wantsLively;
    let original;
    let active = true;
    let playing = !video.paused && video.readyState >= 3;
    let ready = false;
    let retry, timeout, deadline;
    const events = ['pause', 'playing', 'waiting', 'seeking', 'seeked', 'ratechange', 'volumechange', 'timeupdate'];
    const current = () => document.querySelector('.html5-video-player')?.getVideoData?.()?.video_id;
    // Only resume playback if this session paused it, never on a different video.
    let pausedForTranslation = settings.pause && !video.paused;
    function userResumed() { pausedForTranslation = false; }
    if (pausedForTranslation) {
        video.pause();
        video.addEventListener('play', userResumed);
    }
    function resume() {
        video.removeEventListener('play', userResumed);
        if (!pausedForTranslation) return;
        pausedForTranslation = false;
        if (current() === id && video.isConnected && video.paused && !video.ended && video.readyState) {
            video.play()?.catch(() => { /* The viewer can resume with Play. */ });
        }
    }
    const session = Date.now().toString();
    let pending = false;
    async function command(name, value = '') {
        const response = await fetch(endpoint + '/audio', {
            method: 'POST', body: [name, session, value].join('\n')
        });
        if (!response.ok || await response.text() !== 'ok') throw Error('Android audio failed');
    }
    const monitor = setInterval(() => {
        if (current() !== id || !video.isConnected) stop();
        else if (native) sync();
    }, 500);

    function stop(message = '') {
        if (!active) return;
        active = false;
        controller?.abort();
        clearInterval(monitor);
        clearTimeout(retry);
        clearTimeout(deadline);
        clearTimeout(timeout);
        events.forEach(name => video.removeEventListener(name, sync));
        video.removeEventListener('ended', finish);
        video.removeEventListener('emptied', finish);
        audio.onerror = audio.oncanplay = null;
        if (native) command('stop').catch(() => {});
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
        if (ready) video.volume = original;
        resume();
        update(message, true);
    }
    function finish() { pausedForTranslation = false; stop(); }
    function mix(forceSeek = false) {
        if (!ready || !active) return;
        video.volume = original * settings.background / 100;
        audio.volume = settings.voice / 100;
        sync(undefined, forceSeek);
    }
    function sync(event, forceSeek = false) {
        if (!active || !ready) return;
        if (current() !== id) return stop();
        if (event?.type === 'waiting' || video.paused) playing = false;
        if (event?.type === 'playing') playing = true;
        if (native) {
            if (pending) return;
            pending = true;
            const ms = Math.round(video.currentTime * 1000 - settings.offset);
            const play = ms >= 0 && playing && !video.seeking && !video.ended;
            command('sync', [Math.max(0, ms), play ? 1 : 0, video.muted ? 0 : settings.voice / 100,
                video.playbackRate].join(',')).catch(() => stop(t('vot.playFailed')))
                .finally(() => { pending = false; });
            return;
        }
        audio.muted = video.muted;
        audio.playbackRate = video.playbackRate;
        const position = video.currentTime - settings.offset / 1000;
        if (Math.abs(audio.currentTime - position) > 0.35 || event?.type === 'seeked' || forceSeek) {
            audio.currentTime = Math.max(0, position);
        }
        if (position < 0 || !playing || video.seeking || video.ended) audio.pause();
        else if (audio.paused && !audio.ended) {
            audio.play()?.catch(error => {
                if (error.name !== 'AbortError') stop(t('vot.playFailed'));
            });
        }
    }

    async function request() {
        if (!active) return;
        try {
            deadline = setTimeout(() => stop(t('vot.noResponse')), 30000);
            const result = await client.translateVideo({
                videoData: { videoId: id, url: 'https://www.youtube.com/watch?v=' + id, duration: Math.ceil(video.duration) },
                requestLang: settings.language,
                responseLang: settings.target,
                extraOpts: { useLivelyVoice },
                shouldSendFailedAudio: false
            });
            clearTimeout(deadline);
            if (!active) return;
            if (current() !== id) return stop();
            // AUDIO_REQUESTED requires uploading source audio, unsupported on TV.
            if (result.status === VideoTranslationStatus.AUDIO_REQUESTED) return stop(t('vot.needsAudio'));
            if (!result.translated) {
                const seconds = result.remainingTime;
                update(seconds > 0 ? t('vot.remaining', { seconds }) : t('vot.preparing'), false, true);
                retry = setTimeout(request, Math.min(30, Math.max(5, seconds || 5)) * 1000);
                return;
            }
            if (!/^https:\/\//.test(result.url)) throw Error('Missing audio URL');
            update(t('vot.loading'));
            clearTimeout(timeout);
            timeout = setTimeout(() => stop(t('vot.loadTimeout')), 30000);
            audio.onerror = () => stop(t('vot.loadError'));
            audio.oncanplay = () => {
                audio.oncanplay = null;
                clearTimeout(timeout);
                original = video.volume;
                ready = true;
                events.forEach(name => video.addEventListener(name, sync));
                playing = !video.paused && video.readyState >= 3;
                update(useLivelyVoice ? t('vot.livelyActive') :
                    wantsLively ? t('vot.fallback') : t('vot.ready'));
                mix(true);
                resume();
            };
            if (native) {
                await command('load', result.url);
                if (active) audio.oncanplay();
                return;
            }
            audio.src = result.url;
            audio.preload = 'auto';
            audio.load();
        } catch (error) {
            clearTimeout(deadline);
            if (!active) return;
            if (useLivelyVoice && (error.data?.status === VideoTranslationStatus.SESSION_REQUIRED ||
                /обычная озвучка|auth required/i.test(error.data?.message || error.message))) {
                useLivelyVoice = false;
                update(t('vot.retryStandard'));
                return request();
            }
            stop(t('vot.unavailable'));
        }
    }
    video.addEventListener('ended', finish);
    video.addEventListener('emptied', finish);
    timeout = setTimeout(() => stop(t('vot.timeout')), 900000);
    hasAndroidBridge(controller?.signal).then(available => {
        if (!active) return;
        native = available;
        client = createClient(controller?.signal, native);
        request();
    });
    return { stop, mix };
}
