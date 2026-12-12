import { t } from 'i18next';
import { configRead, configChangeEmitter } from '../config.js';
import resolveCommand from '../resolveCommand.js';
import { cardExceedsSession } from './watchSessionCards.js';

const cardSelector = [
    'ytlr-tile', 'ytlr-tile-renderer', 'ytlr-video-renderer',
    'ytlr-compact-video-renderer', 'yt-lockup-view-model', 'ytlr-lockup-view-model'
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

// The picker also opens at startup, before YouTube can resolve a modal command.
function pickerElement(parent, tag, style, text) {
    const element = document.createElement(tag);
    element.style.cssText = style;
    if (text) element.textContent = text;
    parent.appendChild(element);
    return element;
}

function addPicker(content) {
    // Cobalt collapses the heading margin against the dial. Reserve space inside the row.
    const row = pickerElement(content, 'div', 'display:flex;align-items:center;justify-content:center;padding-top:2em;');
    function addClock(label) {
        const column = pickerElement(row, 'div', 'width:10em;');
        pickerElement(column, 'div', 'font-size:1.15em;color:#aaa;margin-bottom:.4em;', t(label));
        pickerElement(column, 'span', 'font-size:1.65em;font-weight:500;');
    }
    addClock('watchSession.start');
    const dial = pickerElement(row, 'div', 'width:13em;');
    const arrow = 'width:.85em;height:.85em;margin:0 auto;border-top:.2em solid #aaa;border-left:.2em solid #aaa;';
    pickerElement(dial, 'div', arrow + 'transform:rotate(45deg);');
    pickerElement(dial, 'strong', 'display:block;font-size:2.8em;line-height:1.25;font-weight:600;margin:.25em 0;');
    pickerElement(dial, 'div', arrow + 'transform:rotate(225deg);');
    addClock('watchSession.finish');
    pickerElement(content, 'p', 'margin:0;padding:1.5em 0;color:#aaa;font-size:1.1em;', t('watchSession.controls'));
    const button = pickerElement(content, 'button',
        'background-color:#fff;color:#0f0f0f;border:none;border-radius:2em;padding:.7em 1.6em;' +
        'font-family:inherit;font-size:1.3em;font-weight:600;line-height:1.2;outline:none;',
        t('watchSession.begin'));
    button.type = 'button';
}

function openScreen(done) {
    if (screen?.parentNode) screen.parentNode.removeChild(screen);
    screen = document.createElement('div');
    screen.className = 'tt-session' + (done ? ' tt-session-done' : '');
    screen.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0;z-index:99999;' +
        'display:flex;align-items:center;justify-content:center;text-align:center;color:#082d45;' +
        (done ? 'background-color:#f5d19d;background-image:radial-gradient(ellipse at 28% 18%,#fff0bc,#df9d82);'
            : 'background-color:#0f0f0f;color:#fff;');
    // Samsung Cobalt lays out absolute elements with auto height at their content height.
    screen.style.width = window.innerWidth + 'px';
    screen.style.height = window.innerHeight + 'px';
    screen.tabIndex = -1;
    screen.setAttribute('role', 'dialog');
    screen.setAttribute('aria-labelledby', 'tt-session-heading');
    const content = document.createElement('div');
    if (done) content.style.width = '86%';
    else {
        // Scale with the Cobalt viewport, independently of the page's root font size.
        content.style.cssText = 'width:34em;padding:2.5em 3em;background-color:#212121;border-radius:1.5em;' +
            'box-sizing:content-box;line-height:1.2;font-size:' + Math.min(window.innerWidth / 80, window.innerHeight / 45) + 'px;';
    }
    content.className = 'tt-session-content';
    screen.appendChild(content);
    const title = document.createElement('h1');
    title.style.cssText = done ? 'margin:0 0 2rem;font-size:3.4rem;font-weight:600;'
        : 'margin:0;font-size:2em;line-height:1.2;font-weight:600;';
    title.id = 'tt-session-heading';
    title.textContent = t(done ? 'watchSession.done' : 'watchSession.choose');
    content.appendChild(title);
    if (done) {
        const invitation = document.createElement('p');
        invitation.style.cssText = 'max-width:26em;margin:0 auto;font-size:1.6rem;';
        invitation.textContent = t('watchSession.invitation');
        content.appendChild(invitation);
        const controls = document.createElement('div');
        controls.style.cssText = 'background-color:#123d51;color:#e9fffa;border-radius:2rem;padding:.6rem 1.3rem;' +
            'display:inline-block;margin-top:2rem;';
        controls.className = 'tt-session-controls';
        controls.textContent = t('watchSession.exit');
        content.appendChild(controls);
    } else addPicker(content);
    document.body.appendChild(screen);
    if (done) screen.focus();
    else {
        updatePicker();
        screen.querySelector('button').focus();
    }
}

function updatePicker() {
    const now = Date.now();
    const labels = screen.querySelectorAll('span');
    labels[0].textContent = clock(now);
    labels[1].textContent = clock(now + minutes * 60000);
    screen.querySelector('strong').textContent = t('watchSession.minutes', { count: minutes });
}

// Keep YouTube's shelves and continuation pages intact. Removing every tile
// from a page can leave the row showing loading placeholders indefinitely.
function refreshCards() {
    if (!deadline || screen) return;
    const remaining = (deadline - Date.now()) / 1000;
    const cards = document.querySelectorAll(cardSelector);
    for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        // Tiles also represent channels and playlists. Keep navigation available.
        const unavailable = cardExceedsSession(card, remaining);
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
    if (screen && !deadline && event.type === 'click' && event.target === screen.querySelector('button')) {
        startSession();
        return;
    }
    if (!screen || event.type !== 'keydown') return;
    heldKey = key;
    if (key === 27 || key === 10009 || (key === 13 && deadline)) {
        // Samsung suspends Cobalt on EXIT_APP and resumes the same document.
        // Prepare the next session before handing control back to the TV.
        deadline = 0;
        openScreen(false);
        resolveCommand({ signalAction: { signal: 'EXIT_APP' } });
    } else if (!deadline && (key === 38 || key === 40)) {
        minutes = Math.max(10, Math.min(1440, minutes + (key === 38 ? 10 : -10)));
        updatePicker();
    } else if (key === 13) startSession();
}

function startSession() {
    deadline = Date.now() + minutes * 60000;
    screen.parentNode.removeChild(screen);
    screen = null;
    refreshCards();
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
