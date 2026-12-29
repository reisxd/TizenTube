# Voice-over translation (VoT)

VoT adds a translated audio track to on-demand YouTube videos. It is off by default.

## Enable the player button

1. Open **TizenTube Settings → Video Player Settings → Patch Video Player UI**.
2. Turn on **Enable Video Player UI Patching** and **Show Voice-over Translation (VoT) Button**.
3. Open a video, show the player controls and select **VoT**. If the controls were already open, reopen them. Restart the app if you just enabled UI patching.
4. Choose the video and translation languages, then select **Translate**. Press **Back** to close the dialog without stopping the voice-over.

Turning off the VoT button also stops the current translation and prevents automatic requests. Your preferences remain on this device.

## Controls

Use Up and Down to move between rows. Press OK on a language to open the list. Use Left and Right to adjust the two volumes independently.

- **Video language** defaults to automatic detection. You can also choose one of ten source languages.
- **Translate to** offers Russian, English and Kazakh. Availability varies by video and language pair.
- **Voice type** offers standard and lively voices for Russian. VoT retries with a standard voice if the service reports that the lively voice is unavailable or requires authentication. Changing language or voice during playback requests a new translation.
- **More settings** includes automatic translation, pause until ready, status notifications and voice delay. Adjust delay by 100 ms per step, up to three seconds in either direction. Press OK to reset it.

Automatic translation is off by default. When enabled it starts on the watch screen during playback. Manually stopping it prevents an automatic restart on the same video. VoT skips previews, live streams and videos known to match the target language.

## Privacy and requirements

Starting translation sends the YouTube video URL, duration and language settings to Yandex through `vot-worker.vtrans.eu.cc`. Enabling automatic translation does this for each eligible video. VoT does not upload source audio, so videos that require an audio upload cannot be translated.

Playback requires internet access, Web Crypto and support for simultaneous HTML video and audio playback. The client uses [vot.js](https://github.com/FOSWLY/vot.js) and follows the language and voice options of [Voice Over Translation](https://github.com/ilyhalight/voice-over-translation).

## Development

From the repository root, build the player before the Standalone service. The service embeds the local player script at build time. Rebuild both after changing the player.

```sh
(cd mods && npm ci && npm run build)
(cd service && npm ci && npx rollup -c)
(cd standalone/service && npm install && npm run build)
```

Run `npm run dev` in `mods` to open YouTube TV in Chromium with a separate persistent profile. Set `CHROMIUM` if your browser executable is not at `/usr/bin/chromium`.

Run `npm test` in `mods` with FFmpeg and Chromium. The test drives TizenTube settings and playback against a mock TV action panel, silent media and simulated service responses. Use `VOT_TEST_LOCALE=ru` to check the Russian UI instead of English. Set `VOT_LIVE=1` to request real Russian voice-overs for the public clip *Me at the zoo*. The unsupported language cases always use simulated responses.
