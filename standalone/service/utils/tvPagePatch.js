"use strict";

// Injected into the /tv page. Runs before TizenTube's userscript and the YouTube TV app initializes.
const TV_PAGE_PATCH = `
(function () {
  if (window.__tizenTubeTvPagePatch) return;
  window.__tizenTubeTvPagePatch = true;

  // Cobalt's player probes MSE capabilities with width/height/framerate/bitrate constraints.
  // Cobalt's MSE ignores those numeric parameters, so honour them here (up to 7680x4320, 60 fps,
  // 200 Mbps) instead of letting the player reject high-frame-rate and high-resolution formats.
  var originalIsTypeSupported = null;
  try {
    if (window.MediaSource && MediaSource.isTypeSupported) {
      originalIsTypeSupported = MediaSource.isTypeSupported.bind(MediaSource);
      var limits = { width: 7680, height: 4320, framerate: 60, bitrate: 200000000 };
      var wrappedIsTypeSupported = function (type) {
        try {
          var value = String(type);
          var parts = value.split(';');
          var base = parts[0];
          for (var i = 1; i < parts.length; i++) {
            var part = parts[i].trim();
            if (part.toLowerCase().indexOf('codecs=') === 0) base += '; ' + part;
          }
          for (var j = 1; j < parts.length; j++) {
            var keyValue = parts[j].trim().split('=');
            var key = keyValue[0].toLowerCase();
            var numericValue = parseFloat(keyValue[1]);
            if (Object.prototype.hasOwnProperty.call(limits, key) && !isNaN(numericValue) && numericValue > limits[key]) {
              return false;
            }
          }
          return originalIsTypeSupported(base);
        } catch (error) {
          try { return originalIsTypeSupported(type); } catch (error2) { return false; }
        }
      };
      try { MediaSource.isTypeSupported = wrappedIsTypeSupported; } catch (error3) {}
      if (MediaSource.isTypeSupported !== wrappedIsTypeSupported) {
        try {
          Object.defineProperty(MediaSource, 'isTypeSupported', {
            value: wrappedIsTypeSupported,
            configurable: true,
            writable: true
          });
        } catch (error4) {}
      }
    }
  } catch (error5) {}

  // Prefer 2160p (2160s60) when available, falling back to 4320p and then the best listed quality.
  // Applied once per video so manual changes from the quality menu are kept. Skipped when TizenTube's
  // preferredVideoQuality setting is set to a specific quality (its own mod applies that instead).
  var lastPlayer = null;
  var lastVideoId = null;
  var applied = false;
  var attempts = 0;

  function hasManualQualityPreference() {
    try {
      var config = JSON.parse(window.localStorage['ytaf-configuration'] || '{}');
      var preference = config.preferredVideoQuality;
      return !!(preference && preference !== 'auto');
    } catch (error) {
      return false;
    }
  }

  function pickQuality(available) {
    for (var i = 0; i < available.length; i++) {
      var quality = available[i];
      if (quality && (quality.quality === 'hd2160' || String(quality.qualityLabel || '').indexOf('2160') === 0)) {
        return quality;
      }
    }
    for (var j = 0; j < available.length; j++) {
      if (available[j] && (available[j].quality === 'highres' || String(available[j].qualityLabel || '').indexOf('4320') === 0)) {
        return available[j];
      }
    }
    return available.length ? available[0] : null;
  }

  function tick() {
    try {
      var player = document.querySelector('.html5-video-player');
      if (player && player.getAvailableQualityData && player.getPlaybackQuality) {
        if (player !== lastPlayer) {
          lastPlayer = player;
          lastVideoId = null;
          applied = false;
          attempts = 0;
        }
        var videoData = player.getVideoData ? player.getVideoData() : null;
        var videoId = videoData && videoData.video_id;
        if (videoId !== lastVideoId) {
          lastVideoId = videoId;
          applied = false;
          attempts = 0;
        }
        if (!applied && videoId && player.setPlaybackQualityRange && !hasManualQualityPreference()) {
          var available = player.getAvailableQualityData() || [];
          var wanted = pickQuality(available);
          var current = player.getPlaybackQuality();
          if (wanted) {
            if (current === wanted.quality) {
              applied = true;
            } else if (attempts < 8) {
              attempts++;
              player.setPlaybackQualityRange(wanted.quality, wanted.quality);
            } else {
              applied = true;
            }
          }
        }
      }
    } catch (error) {}
    setTimeout(tick, 2000);
  }
  setTimeout(tick, 4000);
})();
`;

module.exports = TV_PAGE_PATCH;
