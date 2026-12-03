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
    if (screen?.parentNode) screen.parentNode.removeChild(screen);
    screen = document.createElement('div');
    screen.className = 'tt-session' + (done ? ' tt-session-done' : '');
    screen.tabIndex = -1;
    screen.setAttribute('role', 'dialog');
    screen.setAttribute('aria-labelledby', 'tt-session-heading');
    const content = document.createElement('div');
    content.className = 'tt-session-content';
    screen.appendChild(content);
    const title = document.createElement('h1');
    title.id = 'tt-session-heading';
    title.textContent = t(done ? 'watchSession.done' : 'watchSession.choose');
    content.appendChild(title);
    if (done) {
        const invitation = document.createElement('p');
        invitation.textContent = t('watchSession.invitation');
        content.appendChild(invitation);
    } else {
        const row = document.createElement('div');
        row.className = 'tt-session-row';
        for (const tag of ['span', 'strong', 'span']) row.appendChild(document.createElement(tag));
        content.appendChild(row);
    }
    const controls = document.createElement('div');
    controls.className = 'tt-session-controls';
    controls.textContent = t(done ? 'watchSession.exit' : 'watchSession.controls');
    content.appendChild(controls);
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
    const cards = document.querySelectorAll(cardSelector);
    for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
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
    if (screen && !screen.parentNode) document.body.appendChild(screen);
    if (deadline && Date.now() >= deadline && !screen) openScreen(true);
    if (!deadline && screen) updatePicker();
    refreshCards();
    const videos = document.querySelectorAll('video');
    for (let i = 0; i < videos.length; i++) guardMedia(videos[i]);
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
        if (nonce) nonce.textContent += css;
        else style.textContent = css;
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
    if (screen?.parentNode) screen.parentNode.removeChild(screen);
    screen = null;
    const cards = document.querySelectorAll('.' + blocked);
    for (let i = 0; i < cards.length; i++) cards[i].classList.remove(blocked);
}

configChangeEmitter.addEventListener('configChange', ({ detail }) => {
    if (detail.key === 'enableWatchSessions') detail.value ? enable() : disable();
});
if (configRead('enableWatchSessions')) enable();
