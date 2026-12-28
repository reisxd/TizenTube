import { configChangeEmitter, configRead } from '../config.js';

configChangeEmitter.addEventListener('configChange', (event) => {
    const { key, value } = event.detail;
    if (key === 'enableWhoIsWatchingMenu') {
        disableWhosWatching(value);
    } else if (key === 'permanentlyEnableWhoIsWatchingMenu') {
        disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
    }
});

let interval;

const ACTIONS_KEY = 'yt.leanback.default::recurring_actions';
const ACCOUNT_PICKER_ACTIONS = [
    'startup-screen-account-selector-with-guest',
    'whos_watching_fullscreen_zero_accounts',
    'startup-screen-signed-out-welcome-back'
];

function readRecurringActions() {
    const storedActions = localStorage[ACTIONS_KEY];
    if (!storedActions) return null;

    try {
        const recurringActions = JSON.parse(storedActions);
        return recurringActions?.data?.data ? recurringActions : null;
    } catch (e) {
        console.warn('Unable to read YouTube recurring actions:', e);
        return null;
    }
}

// YouTube keeps saving its own actions, so every write starts from what is stored now.
function setLastFired(time) {
    const recurringActions = readRecurringActions();
    if (!recurringActions) return;
    for (const action of ACCOUNT_PICKER_ACTIONS) {
        recurringActions.data.data[action] && (recurringActions.data.data[action].lastFired = time);
    }
    localStorage[ACTIONS_KEY] = JSON.stringify(recurringActions);
}

function disableWhosWatching(value) {
    if (interval) {
        clearInterval(interval);
        interval = null;
    }
    const shouldPermanentlyEnable = configRead('permanentlyEnableWhoIsWatchingMenu');
    const date = new Date();
    if (!value) {
        // Setting it after 7 days should be enough, as it'll get executed every time the app launches.
        date.setDate(date.getDate() + 7);
        setLastFired(date.getTime());
    } else {
        // Do nothing if the last fired action is less than 2 hours ago.
        const lastFired = readRecurringActions()?.data.data["startup-screen-account-selector-with-guest"]?.lastFired;
        if (date.getTime() - lastFired > 0 && date.getTime() - lastFired < 2 * 60 * 60 * 1000
        && !shouldPermanentlyEnable) {
            return;
        }
        setLastFired(date.getTime());
        if (shouldPermanentlyEnable) {
            date.setDate(date.getDate() - 7);
            setLastFired(date.getTime());
            interval = setInterval(() => setLastFired(date.getTime()), 60 * 1000);
        }
    }
}

disableWhosWatching(configRead('enableWhoIsWatchingMenu'));
