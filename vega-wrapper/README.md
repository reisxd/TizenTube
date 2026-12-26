# @tizentube/vega-wrapper

Amazon Fire TV webview wrapper for TizenTube. Piggybacks on the TizenTube
SponsorBlock / DeArrow / ad-blocking JS patches via
`@amazon-devices/webview` (`injectJavaScript` + `onMessage`).

## What this is

A minimal React Native host that loads **https://www.youtube.com/tv** directly in an
Amazon WebView and injects the TizenTube userscript bundle (the same `mods/`
source that runs on Tizen) so SponsorBlock, DeArrow, ad-blocking, and TV-web UI
patches work on Fire TV — **without** the Tizen host/runtime layer
(`tizen.*`, `h5vcc.tizentube` native APIs, DIAL service, CORS proxy, MITM proxy).

## What is NOT included (Tizen-only, replaced by the wrapper)

| Tizen-only component | Replaced by |
|---|---|
| `service/service.js` (DIAL server) | Not needed — webview loads YouTube TV directly |
| `standalone/service/index.js` (CORS proxy) | Not needed — same-origin fetch in webview |
| `standalone/service/utils/cobaltProxyServer.js` (MITM HTTPS proxy) | Not needed |
| `standalone/service/utils/cobaltSetup.js` (CA cert / content copy) | Not needed |
| `standalone/service/utils/injector.js` (CDP injector) | `injectJavaScriptBeforeContentLoaded` + `injectedJavaScript` |
| `standalone/index.html` (Tizen launch page) | React Native WebView (`src/webview-host.js`) |
| `tizen.tvinputdevice` key registration | Handled natively by Android/Fire TV |
| `tizen.application.*` API | Shimmed via `window.h5vcc.tizentube` (see below) |

## Folder layout

```
vega-wrapper/
├── package.json              # deps: @amazon-devices/webview, react, react-native
├── rollup.config.js          # bundles ../mods/userScript.js -> userscript/userScript.js
├── README.md                 # this file
├── src/
│   ├── entry.js              # React Native AppRegistry entry
│   ├── webview-host.js       # WebView: loads youtube.com/tv, injects deps + shim + userscript
│   ├── bridge.js             # Page↔host message protocol (postMessage JSON)
│   └── config.js             # Wrapper config (feature flags, webview opts, bridge opts)
├── shim/
│   └── shim.js               # Defines window.h5vcc.tizentube + window.tectonicConfig
└── userscript/
    └── userScript.js         # GENERATED bundle of the TizenTube patches (see build)
```

## Build

1. Install dependencies:
   ```
   cd vega-wrapper
   npm install
   ```

2. Build the userscript bundle from the unmodified `mods/` source:
   ```
   npm run build:userscript
   ```
   This runs rollup with `rollup.config.js`, taking `../mods/userScript.js` as input and
   outputting `userscript/userScript.js`. **`mods/` is never modified.**

3. Use `src/webview-host.js` as the WebView in your React Native app. It loads
   `https://www.youtube.com/tv` and injects:
   - Dependency libraries (i18next, esprima, estraverse, qrcode, whatwg-fetch)
     from CDN via synchronous `<script>` tags in `injectedJavaScriptBeforeContentLoaded`
   - `shim/shim.js` (window.h5vcc.tizentube, window.tectonicConfig) in `injectedJavaScriptBeforeContentLoaded`
   - `userscript/userScript.js` (the TizenTube patches) in `injectedJavaScript`

## Shim / host surface

The injected shim defines `window.h5vcc.tizentube` so the unmodified TizenTube
patches load without errors:

| Method | Patch that uses it | Shim behavior |
|---|---|---|
| `SetUserAgent(ua)` | `mods/features/userAgentSpoofing.js` | `postMessage` to host |
| `SetFrameRate(fps)` | `mods/features/autoFrameRate.js` | `postMessage` to host |
| `GetVersion()` | `mods/features/updater.js`, `settings.js` | returns `'1.15.2-vega'` |
| `GetArchitecture()` | `mods/features/updater.js` | returns `'arm64-v8a'` |
| `InstallAppFromURL(url)` | `mods/resolveCommand.js` (UPDATE_DOWNLOAD) | `postMessage` to host |
| `EnterPIP()` | `mods/resolveCommand.js` (ENTER_PIP) | `postMessage` to host |
| `HasSystemFeature(f)` | `mods/resolveCommand.js` (PiP menu) | returns `false` |

`window.tectonicConfig` is also shimmed (used by `mods/ui/ui.js`).

## Page→host bridge

The page sends messages to the React Native host via:

```js
window.ReactNativeWebView.postMessage(JSON.stringify({
  source: 'tizentube',
  method: 'SetUserAgent',
  args: ['...'],
}));
```

The host receives them on `WebView.onMessage` and dispatches through `src/bridge.js`
(`Bridge.handle(messageRaw)`). Register handlers with
`bridge.register(method, handler)`.

## Important note on config.js

`mods/config.js` sets `enableFixedUI` based on the presence of `window.h5vcc`:

```js
enableFixedUI: (window.h5vcc) ? false : true,
```

Because `vega-wrapper/shim/shim.js` defines `window.h5vcc`, `enableFixedUI`
resolves to `false` unless the wrapper explicitly overrides it. The wrapper
config (`src/config.js`) sets `features.enableFixedUI: true` so the fixed UI
is enabled on Fire TV. If you want the Tizen default behavior (fixed UI off),
set `enableFixedUI: false` in `src/config.js` and pre-populate
`window.localStorage['ytaf-configuration']` accordingly before the userscript
runs.

## What still needs Tizen

The following features are Tizen-specific and are **no-ops** in this wrapper:
- Update checking / APK install (`InstallAppFromURL`, `GetVersion`, `GetArchitecture`)
- Picture-in-Picture via `EnterPIP()` / `HasSystemFeature('android.software.picture_in_picture')`
- User-agent spoofing via `SetUserAgent()` (set the WebView UA natively instead)
- Auto frame rate via `SetFrameRate()`

All SponsorBlock, DeArrow, ad-blocking, subtitle, quality, speed, and UI patches
run unchanged because they operate on the YouTube TV DOM and `window._yttv`
internals, which are available in the webview.

## License

GPL-3.0-only (same as TizenTube).
