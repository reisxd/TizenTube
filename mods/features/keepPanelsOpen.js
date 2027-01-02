// When a video ends while a side panel (comments, description, ...) is open, YouTube closes the
// panel after 15 seconds without a key press. This keeps it open until the user closes it.
// Autoplay waits for as long as the panel is open: the next video starts once it's closed.
import { configRead } from '../config.js';

const MAX_TRIES = 240;

// The overlay root has a method that takes a timeout and either arms the auto-close timer or, for
// values <= 0, cancels it: a>0?(this.A=a,this.H()):(clearTimeout(this.B),this.A=-1)
const AUTO_CLOSE = />\s*0\s*\?[^]*clearTimeout\(this\.[\w$]+\)\s*,\s*this\.[\w$]+\s*=\s*-1/;

function findAutoCloseMethod(overlayService) {
    for (const key of Object.keys(overlayService)) {
        const root = overlayService[key];
        if (!root || typeof root !== 'object' || typeof root.template !== 'function') continue;
        const proto = Object.getPrototypeOf(root);
        const name = Object.getOwnPropertyNames(proto).find(method => {
            if (method === 'constructor') return false; // its source is the whole class
            const descriptor = Object.getOwnPropertyDescriptor(proto, method);
            return typeof descriptor.value === 'function' && AUTO_CLOSE.test(descriptor.value.toString());
        });
        if (name && typeof overlayService[name] === 'function') return name;
    }
    return null;
}

function patchAutoClose(tries = 0) {
    const retry = () => tries < MAX_TRIES && setTimeout(() => patchAutoClose(tries + 1), 500);
    if (!window._yttv) return retry();

    const yttvValues = Object.values(window._yttv);
    const services = yttvValues.find(a => a && a.mappings && typeof a.get === 'function');
    const overlayServiceId = yttvValues.find(a => a && a.serviceId && a.toString() === 'OverlayService');
    if (!services || !overlayServiceId) return retry();

    const overlayService = services.get(overlayServiceId);
    // The overlay root registers itself with the service once it's on the page.
    const method = overlayService && findAutoCloseMethod(overlayService);
    if (!method) return retry();

    const origAutoClose = overlayService[method];
    overlayService[method] = function (timeoutMs) {
        if (timeoutMs > 0 && configRead('enableKeepPanelsOpen')) return;
        return origAutoClose.apply(this, arguments);
    };
}

if (document.readyState === 'complete') {
    patchAutoClose();
} else window.addEventListener('load', () => patchAutoClose());
