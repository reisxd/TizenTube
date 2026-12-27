import { t } from 'i18next';
import { configChangeEmitter, configRead } from '../config.js';
import { onPlayer } from '../utils/Player.js';
import { displayCount, createDislikeClient, playingVideo } from '../utils/dislikeCounts.js';
import { createVoteClient, watchVotes } from '../utils/dislikeVotes.js';

const setting = 'enableReturnYouTubeDislike';
const voteSetting = 'sendDislikeVotes';
const getCount = createDislikeClient();

const sendsVotes = () => configRead(voteSetting);
let watchingVotes = false;
function startVoting() {
  if (watchingVotes || !sendsVotes()) return;
  watchingVotes = true;
  watchVotes(createVoteClient(sendsVotes));
}
startVoting();
configChangeEmitter.addEventListener('configChange', startVoting);

function votePair(watch) {
  const group = watch.querySelector('[idomkey="like-dislike-container"]') || watch;
  let down = group.querySelector('[idomkey="dislike-button"], [idomkey="TRANSPORT_CONTROLS_BUTTON_TYPE_DISLIKE"], ytlr-dislike-button-renderer');
  let up = group.querySelector('[idomkey="like-button"], [idomkey="TRANSPORT_CONTROLS_BUTTON_TYPE_LIKE"]');
  if (!up || !down) {
    const renderer = watch.querySelector('ytlr-like-button-renderer, ytlr-redux-connect-ytlr-like-button-renderer');
    const containers = renderer?.querySelectorAll('yt-button-container');
    const buttons = containers?.length === 2 ? containers : renderer?.querySelectorAll('ytlr-button');
    if (buttons?.length !== 2) return null;
    [up, down] = buttons;
  }
  if (up === down || up.parentElement !== down.parentElement) return null;
  return [up, down];
}

// TV creates the visual tooltip on focus and can refresh its text in place.
// Leave the native button, accessible name and tooltip styling alone.
function labelLikeAction(button) {
  if (button.tagName !== 'YT-ICON-BUTTON') return;
  const label = t('settings.options.ryd.like');
  let original;
  let text;
  function sync() {
    const tooltip = button.querySelector('div[aria-hidden="true"] > yt-formatted-string');
    const node = tooltip?.firstChild;
    if (node?.nodeType !== 3 || node.nextSibling || !/[0-9]/.test(node.data)) return;
    original = node.data;
    text = node;
    node.data = label;
  }
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(button, { childList: true, characterData: true, subtree: true });
  return () => {
    observer.disconnect();
    if (text && text.data === label) text.data = original;
  };
}

onPlayer(player => {
  let activeId = null;
  const marked = [];
  let observer = null;
  let generation = 0;
  let estimate = null;
  let restoreTooltip;

  function mark(element, attribute, value) {
    element.setAttribute(attribute, value);
    marked.push([element, attribute]);
  }

  function clearLabel() {
    restoreTooltip?.();
    restoreTooltip = null;
    for (const [element, attribute] of marked) element.removeAttribute(attribute);
    marked.length = 0;
  }

  function show() {
    if (estimate === null) return;
    const pair = votePair(document.querySelector('ytlr-watch-default') || document);
    if (!pair) return;
    const full = configRead('fullDislikeCount');
    if (estimate.likes !== null) restoreTooltip = labelLikeAction(pair[0]);
    const labels = [estimate.likes, estimate.dislikes].map(value =>
      value === null ? '' : displayCount(value, full));
    const group = pair[0].parentElement;
    if (group) {
      mark(group, 'data-tt-ryd-pair', full ? 'full' : 'compact');
      if (labels.join('').length > (full ? 17 : 11)) mark(group, 'data-tt-ryd-dense', '');
      // YouTube puts the vote pair and ancillary buttons on one shared background.
      const host = group.closest('ytlr-redux-connect-ytlr-like-button-renderer');
      if (host?.parentElement?.tagName === 'DIV' && host.nextElementSibling) {
        mark(host, 'data-tt-ryd-host', '');
        mark(host.parentElement, 'data-tt-ryd-bar', '');
      }
    }
    pair.forEach((button, i) => {
      const target = button.querySelector?.('yt-button-container') || button;
      mark(button, 'data-tt-ryd-side', i ? 'down' : 'up');
      if (labels[i]) mark(target, 'data-tt-ryd-count', labels[i]);
    });
  }

  async function update() {
    const id = configRead(setting) ? playingVideo(location.hash, player) : null;
    if (activeId === id) return;
    activeId = id;
    const current = ++generation;
    estimate = null;
    observer?.disconnect();
    clearLabel();
    if (!id) return;

    const active = () => current === generation && playingVideo(location.hash, player) === id;
    const count = await getCount(id, active);
    if (!active() || count === null) return;
    estimate = count;
    show();
    // The whole watch view can remount without a playback event. Skip unrelated
    // DOM updates while the button still has its label.
    if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        if (marked.length && marked.every(([element, attr]) =>
          document.body.contains(element) && element.hasAttribute(attr))) return;
        clearLabel();
        show();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
  }

  player.addEventListener('onStateChange', update);
  player.addEventListener('onPlaybackStartExternal', update);
  window.addEventListener('hashchange', update);
  configChangeEmitter.addEventListener('configChange', event => {
    if (event.detail.key === setting) update();
    if (event.detail.key === 'fullDislikeCount') {
      clearLabel();
      show();
    }
  });
  update();
});
