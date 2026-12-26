import { t } from 'i18next';
import { configChangeEmitter, configRead } from '../config.js';
import { onPlayer } from '../utils/Player.js';
import { displayCount, createDislikeClient, playingVideo } from '../utils/dislikeCounts.js';

const setting = 'enableReturnYouTubeDislike';
const getCount = createDislikeClient();

function dislikeButton(watch) {
  const button = watch.querySelector(
    'ytlr-dislike-button-renderer, [idomkey="TRANSPORT_CONTROLS_BUTTON_TYPE_DISLIKE"], ' +
    '[idomkey="dislike-button"], ytlr-like-button-renderer [idomkey="dislike"]'
  );
  if (button) return button;

  // Some layouts render both actions in one Like control without individual keys.
  const group = watch.querySelector('ytlr-like-button-renderer, ytlr-redux-connect-ytlr-like-button-renderer');
  const containers = group?.querySelectorAll('yt-button-container');
  const buttons = containers?.length === 2 ? containers : group?.querySelectorAll('ytlr-button');
  return buttons?.length === 2 && !buttons[0].contains(buttons[1]) ? buttons[1] : null;
}

onPlayer(player => {
  let activeId = null;
  let anchor = null;
  let observer = null;
  let generation = 0;
  let estimate = null;

  function clearLabel() {
    if (!anchor) return;
    anchor.removeAttribute('data-tt-ryd-count');
    anchor.removeAttribute('data-tt-ryd-static');
    anchor.removeAttribute('data-tt-ryd-summary');
    anchor = null;
  }

  function show() {
    if (estimate === null) return;
    const count = displayCount(estimate, configRead('fullDislikeCount'));
    const watch = document.querySelector('ytlr-watch-default') || document;
    const button = dislikeButton(watch);
    const target = button || watch.querySelector('ytlr-watch-metadata [idomkey="title-text"], ytlr-video-title-tray [idomkey="title-text"]');
    if (target === anchor && target?.hasAttribute(button ? 'data-tt-ryd-count' : 'data-tt-ryd-summary')) return;
    clearLabel();
    if (!target) return;
    anchor = target;
    if (button) {
      if (getComputedStyle(button).position === 'static') button.setAttribute('data-tt-ryd-static', '');
      button.setAttribute('data-tt-ryd-count', '≈' + count);
    } else {
      target.setAttribute('data-tt-ryd-summary', t('settings.options.ryd.estimate', { count }));
    }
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
        if (anchor?.hasAttribute('data-tt-ryd-count') && document.body.contains(anchor)) return;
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
