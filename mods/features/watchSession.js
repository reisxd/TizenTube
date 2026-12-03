import { t } from 'i18next';
import { configRead, configChangeEmitter } from '../config.js';
import resolveCommand from '../resolveCommand.js';
import { durationSeconds, modelSeconds } from './watchSessionCards.js';
import css from '../ui/watchSession.css';

const cardSelector = [
    'ytlr-tile', 'ytlr-tile-renderer', 'ytlr-video-renderer',
    'ytlr-compact-video-renderer', 'yt-lockup-view-model', 'ytlr-lockup-view-model'
].join(',');
const badgeSelector = [
    'ytlr-thumbnail-overlay-time-status-renderer', 'yt-thumbnail-badge-view-model',
    '[class*="duration"]', '[class*="time-status"]'
].join(',');
const blocked = 'tt-session-blocked';
let deadline = 0;
let minutes = 30;
let screen;
let interval;
let observer;
let heldKey;

function clock(timestamp) {
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function openScreen(done) {
    if (screen) screen.parentNode.removeChild(screen);
    screen = document.createElement('section');
    screen.className = 'tt-session' + (done ? ' tt-session-done' : '');
    screen.tabIndex = -1;
    screen.setAttribute('role', 'dialog');
    screen.setAttribute('aria-labelledby', 'tt-session-heading');
    screen.innerHTML = '<div class="tt-session-content"><h1 id="tt-session-heading"></h1>' +
        (done ? '<p></p>' : '<div class="tt-session-row"><span></span><strong></strong><span></span></div>') +
        '<div class="tt-session-controls"></div></div>';
    screen.querySelector('h1').textContent = t(done ? 'watchSession.done' : 'watchSession.choose');
    screen.querySelector('.tt-session-controls').textContent = t(done ? 'watchSession.exit' : 'watchSession.controls');
    if (done) screen.querySelector('p').textContent = t('watchSession.invitation');
    document.body.appendChild(screen);
    screen.focus();
    if (!done) updatePicker();
}

function updatePicker() {
    const now = Date.now();
    const labels = screen.querySelectorAll('span');
    labels[0].textContent = t('watchSession.start') + '  ' + clock(now);
    labels[1].textContent = t('watchSession.finish') + '  ' + clock(now + minutes * 60000);
    screen.querySelector('strong').textContent = t('watchSession.minutes', { count: minutes });
}

function cardSeconds(card) {
    const badge = card.querySelector(badgeSelector);
    const label = badge ? badge.textContent.trim() : '';
    return durationSeconds(label);
}

export function remainingSessionSeconds() {
    return deadline ? Math.max(0, (deadline - Date.now()) / 1000) : null;
}

function refreshCards() {
    if (!deadline || screen) return;
    const remaining = (deadline - Date.now()) / 1000;
    for (const card of document.querySelectorAll(cardSelector)) {
        // Tiles also represent channels and playlists. Keep navigation available.
        const model = card.data || card.__data?.data;
        const modelDuration = modelSeconds(model);
        const video = modelDuration !== null || card.querySelector(badgeSelector) || model?.onSelectCommand?.watchEndpoint ||
            model?.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO' || card.querySelector('a[href*="watch?v="]') ||
            card.tagName.toLowerCase().includes('video-renderer');
        card.classList.toggle(blocked, !!video && Math.min(cardSeconds(card), modelDuration ?? Infinity) > remaining);
    }
}

function guardMedia(video) {
    if (screen || (video.readyState >= 1 && !Number.isFinite(video.duration)) || Date.now() >= deadline ||
        (video.duration - video.currentTime) / (video.playbackRate || 1) > (deadline - Date.now()) / 1000 + 1) {
        if (!video.paused) video.pause();
    }
}

function tick() {
    if (deadline && Date.now() >= deadline && !screen) openScreen(true);
    if (!deadline && screen) updatePicker();
    refreshCards();
    for (const video of document.querySelectorAll('video')) guardMedia(video);
}

function onMedia(event) {
    if (event.target.tagName === 'VIDEO') guardMedia(event.target);
}

function selectionBlocked(target) {
    while (target && target !== document) {
        if (target.classList?.contains(blocked)) return true;
        target = target.parentNode;
    }
    return false;
}

function onInput(event) {
    const key = event.keyCode;
    if (event.type === 'keyup' && heldKey === key) {
        heldKey = null;
    } else if (!screen) {
        if (event.type !== 'click' && key !== 13) return;
        refreshCards();
        if (!selectionBlocked(event.target) && !selectionBlocked(document.activeElement)) return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!screen || event.type !== 'keydown') return;
    heldKey = key;
    if (key === 27 || key === 10009 || (key === 13 && deadline)) {
        resolveCommand({ signalAction: { signal: 'EXIT_APP' } });
    } else if (key === 38 || key === 40) {
        minutes = Math.max(10, Math.min(1440, minutes + (key === 38 ? 10 : -10)));
        updatePicker();
    } else if (key === 13) {
        deadline = Date.now() + minutes * 60000;
        screen.parentNode.removeChild(screen);
        screen = null;
        refreshCards();
    }
}

function enable() {
    if (interval) return;
    if (!document.getElementById('tt-session-style')) {
        const style = document.createElement('style');
        style.id = 'tt-session-style';
        const nonce = document.querySelector('style[nonce]');
        if (nonce) style.setAttribute('nonce', nonce.nonce || nonce.getAttribute('nonce'));
        style.textContent = css;
        document.head.appendChild(style);
    }
    openScreen(false);
    ['keydown', 'keyup', 'click'].forEach(type => window.addEventListener(type, onInput, true));
    ['play', 'playing', 'loadedmetadata', 'seeked', 'ratechange'].forEach(type => document.addEventListener(type, onMedia, true));
    if (window.MutationObserver) {
        observer = new MutationObserver(refreshCards);
        observer.observe(document.body, { childList: true, subtree: true });
    }
    document.addEventListener('visibilitychange', tick);
    interval = setInterval(tick, 1000);
    tick();
}

function disable() {
    clearInterval(interval);
    interval = deadline = 0;
    heldKey = null;
    if (observer) observer.disconnect();
    document.removeEventListener('visibilitychange', tick);
    ['keydown', 'keyup', 'click'].forEach(type => window.removeEventListener(type, onInput, true));
    ['play', 'playing', 'loadedmetadata', 'seeked', 'ratechange'].forEach(type => document.removeEventListener(type, onMedia, true));
    if (screen) screen.parentNode.removeChild(screen);
    screen = null;
    for (const card of document.querySelectorAll('.' + blocked)) card.classList.remove(blocked);
}

configChangeEmitter.addEventListener('configChange', ({ detail }) => {
    if (detail.key === 'enableWatchSessions') detail.value ? enable() : disable();
});
if (configRead('enableWatchSessions')) enable();
