import { t } from 'i18next';
import * as playback from '../features/votPlayback.js';
import { languages, settings, save, votEnabled } from '../features/votSettings.js';
import styles from './vot.css';

const held = new Set();
window.addEventListener('keyup', event => {
    if (held.delete(event.keyCode)) {
        event.preventDefault();
        event.stopImmediatePropagation();
    }
}, true);

const main = ['start', 'language', 'target', 'lively', 'background', 'voice', 'more', 'close'];
const advanced = ['autoTranslate', 'pause', 'notify', 'offset', 'back'];
const label = code => t('vot.languages.' + code);

function value(name) {
    if (languages[name]) return label(settings[name]);
    if (name === 'lively') return settings.lively ? t('vot.lively') : t('vot.standard');
    if (name === 'offset') return (settings.offset > 0 ? '+' : '') + settings.offset + ' ' + t('vot.ms');
    if (name === 'voice' || name === 'background') return settings[name] + '%';
    if (name === 'more') return '›';
    if (typeof settings[name] === 'boolean') return settings[name] ? t('vot.on') : t('vot.off');
    return '';
}

export function openVot() {
    if (!votEnabled() || document.getElementById('tt-vot')) return;
    playback.prepareMenu();
    const previous = document.activeElement;
    const overlay = document.createElement('div');
    overlay.id = 'tt-vot';
    // Cobalt enforces Trusted Types on YouTube TV. Construct the dialog without HTML strings.
    const style = document.createElement('style');
    const pageStyle = document.querySelector('style[nonce]');
    if (pageStyle) style.nonce = pageStyle.nonce;
    style.textContent = styles;
    overlay.appendChild(style);
    const panel = document.createElement('section');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'tt-vot-title');
    panel.appendChild(document.createElement('small'));
    panel.appendChild(document.createElement('h2')).id = 'tt-vot-title';
    panel.appendChild(document.createElement('div')).setAttribute('role', 'status');
    const list = panel.appendChild(document.createElement('div'));
    list.className = 'vot-rows';
    panel.appendChild(document.createElement('footer'));
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    let screen = 'main';
    let index = 0;
    let rows;

    function refresh() {
        if (!votEnabled()) return close();
        const picker = languages[screen];
        overlay.querySelector('small').textContent = 'VoT   /   ' + (settings.autoTranslate ? t('vot.automatic') : t('vot.manual'));
        overlay.querySelector('h2').textContent = screen === 'main' ? t('vot.title') : t('vot.rows.' + screen);
        overlay.querySelector('[role=status]').textContent = playback.message() ||
            (picker ? t('vot.pick') : label(settings.language) + ' → ' + label(settings.target));
        const selected = rows[index];
        overlay.querySelector('footer').textContent = picker ? t('vot.pickerHelp') : t(['vot.hints.' + selected, 'vot.privacy']);
        rows.forEach((name, i) => {
            const button = list.children[i];
            button.classList.toggle("vot-selected", i === index);
            const title = name === 'start'
                ? playback.active() ? t('vot.stop') : t('vot.start.' + settings.target)
                : picker ? label(name) : t('vot.rows.' + name);
            button.firstChild.textContent = title;
            const detail = picker ? (name === settings[screen] ? '✓' : '') : value(name);
            button.lastChild.textContent = detail && !picker && name !== 'more' ? '‹  ' + detail + '  ›' : detail;
        });
        list.children[index].focus();
    }

    function show(next, focus) {
        screen = next;
        rows = languages[next] || (next === 'more' ? advanced :
            main.filter(name => name !== 'lively' || settings.target === 'ru'));
        index = Math.max(0, rows.indexOf(focus));
        list.textContent = '';
        rows.forEach((name, i) => {
            const button = document.createElement('button');
            button.dataset.row = name;
            button.appendChild(document.createElement('span'));
            button.appendChild(document.createElement('b'));
            button.onclick = event => {
                index = i;
                const rect = button.lastChild.getBoundingClientRect();
                const arrow = event.target === button.lastChild && rect.width > 0;
                const step = arrow && event.clientX < rect.left + rect.width / 2 ? -1 : 1;
                activate(step, !arrow || !(name in settings));
            };
            list.appendChild(button);
        });
        refresh();
    }
    function close() {
        window.removeEventListener('keydown', key, true);
        playback.onChange(null);
        overlay.remove();
        previous?.focus?.();
    }
    function back() {
        if (screen === 'main') return close();
        show('main', screen);
    }
    function changeTranslation(name, next) {
        if (settings[name] !== next) {
            const restart = playback.active();
            playback.resetStatus();
            settings[name] = next;
            save();
            if (restart) playback.start();
        }
        show('main', name);
    }
    function activate(step, confirm = false) {
        const name = rows[index];
        if (languages[screen]) {
            if (confirm) changeTranslation(screen, name);
            return;
        }
        if (languages[name]) {
            if (confirm || playback.active()) return show(name, settings[name]);
            const choices = languages[name];
            return changeTranslation(name, choices[(choices.indexOf(settings[name]) + step + choices.length) % choices.length]);
        }
        if (name === 'lively') return changeTranslation(name, !settings.lively);
        if (name === 'more') return show('more');
        if (name === 'close' || name === 'back') return back();
        if (name === 'start') {
            if (playback.active()) playback.stop();
            else playback.start();
            return;
        }
        if (typeof settings[name] === 'boolean') {
            settings[name] = !settings[name];
            if (name === 'autoTranslate') playback.configureAuto();
        } else if (name === 'offset') {
            settings.offset = confirm ? 0 : Math.max(-3000, Math.min(3000, settings.offset + step * 100));
            playback.mix(true);
        } else {
            settings[name] = Math.min(100, Math.max(0, settings[name] + step * 10));
            playback.mix();
        }
        save();
        refresh();
    }
    function key(event) {
        const code = event.keyCode;
        if (![9, 13, 27, 32, 37, 38, 39, 40, 461, 10009].includes(code)) return;
        held.add(code);
        event.preventDefault();
        event.stopImmediatePropagation();
        if ([27, 461, 10009].includes(code)) return back();
        if (code === 13 || code === 32) {
            if (!event.repeat) activate(1, true);
        } else if (code === 37 || code === 39) {
            const name = rows[index];
            if (name in settings && (!event.repeat || typeof settings[name] === 'number')) activate(code === 37 ? -1 : 1);
            else if (code === 39 && name === 'more') show('more');
        } else {
            index = (index + (code === 38 || event.shiftKey ? -1 : 1) + rows.length) % rows.length;
            refresh();
        }
    }
    overlay.onclick = event => { if (event.target === overlay) close(); };
    window.addEventListener('keydown', key, true);
    playback.onChange(refresh);
    show('main');
}
