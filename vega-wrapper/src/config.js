// vega-wrapper/src/config.js
// Wrapper configuration for the Amazon Fire TV webview host.
// Mirrors mods/config.js feature defaults where sensible.
//
// NOTE: mods/config.js sets enableFixedUI based on window.h5vcc presence:
//   enableFixedUI: (window.h5vcc) ? false : true
// Since vega-wrapper defines window.h5vcc (via shim.js), enableFixedUI will
// resolve to false unless the wrapper explicitly overrides it. Set
// features.enableFixedUI to true here if you want the fixed UI on Fire TV.

export const config = {
  // YouTube TV URL loaded directly in the WebView (no proxy, no CORS bypass).
  youtubeTVUrl: 'https://www.youtube.com/tv',

  // Feature flags mirrored for the wrapper host. The injected userScript.js
  // reads these via window.localStorage['ytaf-configuration'] (mods/config.js).
  features: {
    enableAdBlock: true,
    enableSponsorBlock: true,
    enableSponsorBlockToasts: true,
    sponsorBlockManualSkips: ['intro', 'outro', 'filler'],
    enableSponsorBlockSponsor: true,
    enableSponsorBlockIntro: true,
    enableSponsorBlockOutro: true,
    enableSponsorBlockInteraction: true,
    enableSponsorBlockSelfPromo: true,
    enableSponsorBlockPreview: true,
    enableSponsorBlockMusicOfftopic: true,
    enableSponsorBlockFiller: false,
    enableSponsorBlockHighlight: true,
    videoSpeed: 1,
    preferredVideoQuality: 'auto',
    enableDeArrow: true,
    enableDeArrowThumbnails: false,
    focusContainerColor: '#0f0f0f',
    routeColor: '#0f0f0f',
    enableFixedUI: true, // window.h5vcc is shimmed → mods/config.js would set false; override to true
    enableHqThumbnails: false,
    enableChapters: true,
    enableLongPress: true,
    enableShorts: true,
    dontCheckUpdateUntil: 0,
    enableWhoIsWatchingMenu: false,
    permanentlyEnableWhoIsWatchingMenu: false,
    enableWhosWatchingMenuOnAppExit: false,
    enableShowUserLanguage: true,
    enableShowOtherLanguages: false,
    enableCaptionStylePersistence: true,
    captionStyleSettings: null,
    captionRawKeyBackups: {},
    showWelcomeToast: true,
    enablePreviousNextButtons: true,
    enableSuperThanksButton: false,
    enableAIAskButton: false,
    enableSpeedControlsButton: true,
    enablePatchingVideoPlayer: true,
    enableMPButton: true,
    enableSwapMPWithPIP: false,
    enablePreviews: true,
    enableHideWatchedVideos: false,
    hideWatchedVideosThreshold: 80,
    hideWatchedVideosPages: [],
    enableHideEndScreenCards: false,
    enableYouThereRenderer: true,
    lastAnnouncementCheck: 0,
    enableScreenDimming: false,
    dimmingTimeout: 60,
    dimmingOpacity: 0.5,
    enablePaidPromotionOverlay: true,
    speedSettingsIncrement: 0.25,
    videoPreferredCodec: 'any',
    launchToOnStartup: null,
    reloadHomeOnStartup: true,
    disabledSidebarContents: [],
    sidebarContentsOrder: [],
    disableChannelsOnSidebar: false,
    enableUpdater: false, // no Tizen app update mechanism in webview
    autoFrameRate: false,
    autoFrameRatePauseVideoFor: 0,
    enableSigninReminder: false,
    sortSubscriptionsByAlphabet: false,
    enableClock: false,
    isClock12HourFormat: false,
    clockShowSeconds: false,
    clockHideWhenVideoPlaying: false,
    disableEnlargingThumbnails: false,
    enableShrinkingThumbnails: false,
    hideRelatedVideosPlayer: false,
  },

  // WebView configuration.
  webview: {
    userAgent: null, // null = platform default; set a Cobalt/Android TV UA string if desired
    javaScriptEnabled: true,
    domStorageEnabled: true,
    mediaPlaybackRequiresUserAction: false,
    allowFileAccessFromFileURLs: false,
    allowUniversalAccessFromFileURLs: false,
    originWhitelist: ['*'],
  },

  // Bridge configuration (page → host via window.ReactNativeWebView.postMessage).
  bridge: {
    source: 'tizentube',
    timeoutMs: 5000,
  },
};

export default config;
