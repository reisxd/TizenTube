import { t } from 'i18next';
import { configRead, configChangeEmitter } from '../config.js';
import resolveCommand from '../resolveCommand.js';
import { durationSeconds, modelSeconds } from './watchSessionCards.js';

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
    const date = new Date(timestamp);
    const hours = date.getHours();
    const mm = String(date.getMinutes()).padStart(2, '0');
    if (configRead('isClock12HourFormat')) return (hours % 12 || 12) + ':' + mm + (hours < 12 ? ' AM' : ' PM');
    return String(hours).padStart(2, '0') + ':' + mm;
}

const pillStyle = 'background-color:#123d51;color:#e9fffa;border-radius:2rem;padding:.6rem 1.3rem;';
const arrowStyle = 'display:block;font-size:1.2rem;color:#267989;';

function openScreen(done) {
    if (screen?.parentNode) screen.parentNode.removeChild(screen);
    screen = document.createElement('div');
    screen.className = 'tt-session' + (done ? ' tt-session-done' : '');
    screen.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0;z-index:99999;' +
        'display:flex;align-items:center;justify-content:center;text-align:center;color:#082d45;' +
        (done ? 'background-color:#f5d19d;background-image:radial-gradient(ellipse at 28% 18%,#fff0bc,#df9d82);'
            : 'background-color:#84dedc;background-image:radial-gradient(ellipse at 75% 20%,#c8fadc,#5bb6db);');
    // Samsung Cobalt lays out absolute elements with auto height at their content height.
    screen.style.width = window.innerWidth + 'px';
    screen.style.height = window.innerHeight + 'px';
    screen.tabIndex = -1;
    screen.setAttribute('role', 'dialog');
    screen.setAttribute('aria-labelledby', 'tt-session-heading');
    const content = document.createElement('div');
    content.style.width = '86%';
    content.className = 'tt-session-content';
    screen.appendChild(content);
    const title = document.createElement('h1');
    title.style.cssText = 'margin:0 0 2rem;font-size:3.4rem;font-weight:600;';
    title.id = 'tt-session-heading';
    title.textContent = t(done ? 'watchSession.done' : 'watchSession.choose');
    content.appendChild(title);
    if (done) {
        const invitation = document.createElement('p');
        invitation.style.cssText = 'max-width:26em;margin:0 auto;font-size:1.6rem;';
        invitation.textContent = t('watchSession.invitation');
        content.appendChild(invitation);
    } else {
        const row = document.createElement('div');
        row.className = 'tt-session-row';
        row.style.cssText = 'display:flex;justify-content:space-around;align-items:center;';
        const start = document.createElement('span');
        start.style.cssText = pillStyle;
        const dial = document.createElement('div');
        dial.style.cssText = 'background-color:#cef8ed;padding:.5rem 1.5rem;border-radius:1rem;font-size:3rem;';
        const up = document.createElement('div');
        up.style.cssText = arrowStyle;
        up.textContent = '▴';
        const down = up.cloneNode(false);
        down.textContent = '▾';
        dial.appendChild(up);
        dial.appendChild(document.createElement('strong'));
        dial.appendChild(down);
        row.appendChild(start);
        row.appendChild(dial);
        row.appendChild(start.cloneNode(false));
        content.appendChild(row);
    }
    const controls = document.createElement('div');
    controls.style.cssText = pillStyle + 'display:inline-block;margin-top:2rem;';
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
        const unavailable = !!video && Math.min(cardSeconds(card), modelDuration ?? Infinity) > remaining;
        if (unavailable && !card.classList.contains(blocked)) {
            card.classList.add(blocked);
            card.style.setProperty('opacity', '0.28', 'important');
        } else if (!unavailable && card.classList.contains(blocked)) {
            card.classList.remove(blocked);
            card.style.removeProperty('opacity');
        }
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
        const focusedTile = event.type === 'click' ? null : document.querySelector('.' + blocked + '.zylon-focus');
        if (!focusedTile && !selectionBlocked(event.target) && !selectionBlocked(document.activeElement)) return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!screen || event.type !== 'keydown') return;
    heldKey = key;
    if (key === 27 || key === 10009 || (key === 13 && deadline)) {
        // Samsung suspends Cobalt on EXIT_APP and resumes the same document.
        // Prepare the next session before handing control back to the TV.
        deadline = 0;
        openScreen(false);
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
    for (let i = 0; i < cards.length; i++) {
        cards[i].classList.remove(blocked);
        cards[i].style.removeProperty('opacity');
    }
}

configChangeEmitter.addEventListener('configChange', ({ detail }) => {
    if (detail.key === 'enableWatchSessions') detail.value ? enable() : disable();
});
if (configRead('enableWatchSessions')) enable();
