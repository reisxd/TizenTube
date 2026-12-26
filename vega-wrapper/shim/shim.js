// vega-wrapper/shim/shim.js
// Injected via injectedJavaScriptBeforeContentLoaded into the Amazon WebView.
// Defines the Tizen host surface (window.h5vcc.tizentube) and YouTube TV config
// surface (window.tectonicConfig) that the TizenTube patches expect.
// Page-to-host bridge uses window.ReactNativeWebView.postMessage(JSON.stringify(...)).
//
// This file is duplicated inline in src/webview-host.js for convenience.
// Keep both in sync.

(function () {
  'use strict';

  // Avoid re-defining if the shim runs multiple times
  if (window.__vegaShimInstalled) return;
  window.__vegaShimInstalled = true;

  // ── Bridge: page → host ──────────────────────────────────────────────
  // All messages are JSON strings sent via React Native WebView's postMessage.
  function postToHost(message) {
    try {
      if (
        window.ReactNativeWebView &&
        typeof window.ReactNativeWebView.postMessage === 'function'
      ) {
        window.ReactNativeWebView.postMessage(JSON.stringify(message));
      }
    } catch (e) {
      // Silently ignore if the host isn't ready yet
    }
  }

  // ── window.tectonicConfig shim (used by mods/ui/ui.js) ───────────────
  window.tectonicConfig = window.tectonicConfig || {
    featureSwitches: {
      isLimitedMemory: false,
      enableAnimations: true,
      enableOnScrollLinearAnimation: true,
      enableListAnimations: true,
      supportsLongPress: true,
      enableCaptionsPersistence: true,
    },
    clientData: {
      legacyApplicationQuality: 'full-animation',
    },
  };

  // ── window.h5vcc.tizentube shim ──────────────────────────────────────
  // The TizenTube patches check `window.h5vcc && window.h5vcc.tizentube` before
  // calling Tizen-specific APIs. We provide no-op or default-returning shims so
  // the patches load without errors. Tizen-only actions (install APK, enter PIP,
  // update check) are bridged to the host via postToHost.
  const tizentube = {
    // Used by mods/features/userAgentSpoofing.js
    SetUserAgent: function (ua) {
      postToHost({ source: 'tizentube', method: 'SetUserAgent', args: [ua] });
    },

    // Used by mods/features/autoFrameRate.js
    SetFrameRate: function (fps) {
      postToHost({ source: 'tizentube', method: 'SetFrameRate', args: [fps] });
    },

    // Used by mods/features/updater.js, mods/ui/settings.js
    GetVersion: function () {
      return '1.15.2-vega';
    },

    // Used by mods/features/updater.js
    GetArchitecture: function () {
      return 'arm64-v8a';
    },

    // Used by mods/resolveCommand.js (UPDATE_DOWNLOAD)
    InstallAppFromURL: function (url) {
      postToHost({
        source: 'tizentube',
        method: 'InstallAppFromURL',
        args: [url],
      });
    },

    // Used by mods/resolveCommand.js (ENTER_PIP)
    EnterPIP: function () {
      postToHost({ source: 'tizentube', method: 'EnterPIP', args: [] });
    },

    // Used by mods/resolveCommand.js (PiP menu item visibility)
    HasSystemFeature: function (feature) {
      // Amazon Fire TV does not expose Android's picture_in_picture feature flag
      return false;
    },
  };

  if (!window.h5vcc) {
    window.h5vcc = {};
  }
  window.h5vcc.tizentube = tizentube;

  // Expose bridge for use by other injected scripts
  window.__vegaBridge = {
    postToHost: postToHost,
    pendingRequests: new Map(),
  };
})();
