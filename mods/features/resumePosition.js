// Resume playback from the last watched position, even when the video is opened
// from a tile that was loaded before you watched it.
//
// Why: a tile's watchEndpoint carries the resume time (startTimeSeconds) that YouTube
// knew when the page was fetched. If you watch part of a video and go back to the same,
// not-yet-refreshed page, selecting that tile again starts the video from the old
// position (usually 0:00). The History page works because it is fetched again.
// See https://github.com/reisxd/TizenTubeCobalt/issues/127.
//
// How: while a video plays we remember its position locally. When a watchEndpoint for
// that video is resolved, we put the remembered position into startTimeSeconds, the same
// field Picture-in-Picture already uses to resume (features/pictureInPicture.js).

import { configRead } from '../config.js';
import { onPlayer } from '../utils/Player.js';

const STORE_KEY = 'tt-resume-positions';
const MAX_ENTRIES = 200;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;   // forget positions older than 30 days
const SAVE_EVERY_MS = 5000;
const MIN_POSITION_S = 10;                      // too early to be worth resuming
const END_MARGIN_S = 20;                        // near the end counts as finished
const END_RATIO = 0.95;

function load() {
  try {
    const raw = window.localStorage[STORE_KEY];
    const data = raw ? JSON.parse(raw) : {};
    return data && typeof data === 'object' ? data : {};
  } catch (_) {
    return {};
  }
}

function save(data) {
  try {
    const now = Date.now();
    const ids = Object.keys(data).filter((id) => now - data[id].ts < MAX_AGE_MS);
    ids.sort((a, b) => data[b].ts - data[a].ts);
    const trimmed = {};
    for (const id of ids.slice(0, MAX_ENTRIES)) trimmed[id] = data[id];
    window.localStorage[STORE_KEY] = JSON.stringify(trimmed);
  } catch (_) { /* storage full or unavailable: resuming is best effort */ }
}

/** Store the position of a video, or drop it when it is (almost) finished or barely started. */
export function rememberPosition(videoId, time, duration) {
  if (!videoId || !isFinite(time)) return;
  // A very early position is not stored, and does not erase an existing one either: while the
  // player is closing it can briefly report 0 for the video it is leaving.
  if (time < MIN_POSITION_S) return;
  const data = load();
  const finished = isFinite(duration) && duration > 0 &&
    (duration - time < END_MARGIN_S || time / duration > END_RATIO);
  if (finished) delete data[videoId];
  else data[videoId] = { t: Math.floor(time), ts: Date.now() };
  save(data);
}

/**
 * Put the remembered position into a watchEndpoint before it is played.
 * An explicit startTimeSeconds of 0 is left alone, so "play from the beginning" style
 * commands keep working. Returns true when the endpoint was changed.
 */
export function applyRememberedPosition(watchEndpoint) {
  if (!watchEndpoint?.videoId || !configRead('enableResumeFix')) return false;
  if (watchEndpoint.startTimeSeconds === 0) return false;
  const entry = load()[watchEndpoint.videoId];
  if (!entry || Date.now() - entry.ts > MAX_AGE_MS) return false;
  const current = Number(watchEndpoint.startTimeSeconds) || 0;
  if (entry.t <= current) return false;   // the tile already knows a later position
  watchEndpoint.startTimeSeconds = entry.t;
  return true;
}

function readPlayer(player) {
  const data = player.getVideoData?.();
  const video = document.querySelector('video');
  const time = player.getCurrentTime?.() ?? video?.currentTime;
  const duration = player.getDuration?.() ?? video?.duration;
  return { videoId: data?.video_id, time, duration };
}

onPlayer((player) => {
  let timer = null;
  let isShort = false;

  const snapshot = () => {
    if (!configRead('enableResumeFix') || isShort) return;
    const { videoId, time, duration } = readPlayer(player);
    rememberPosition(videoId, time, duration);
  };

  const onState = () => {
    const state = player.getPlayerStateObject?.();
    try {
      isShort = !!Object.values(player.getVideoStats?.() || {}).find((v) => v === 'shortspage');
    } catch (_) { isShort = false; }
    if (state?.isPlaying) {
      if (!timer) timer = setInterval(snapshot, SAVE_EVERY_MS);
    } else {
      if (timer) { clearInterval(timer); timer = null; }
      snapshot();   // paused, ended or closed: keep the exact spot
    }
  };

  player.addEventListener('onStateChange', onState);
  onState();
});
