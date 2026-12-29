# Optional Cobalt integration for VoT

YouTube TV can restrict direct connections to the translation worker in Cobalt.
This companion handles the two VoT worker requests and plays the returned Yandex
audio through Android MediaPlayer. The web player still controls synchronization,
volume, speed and cancellation.

## Android host integration

The Android host is built separately from this repository. For Cobalt 2.0.3,
include `VoTApplicationApp.java` in the Android source set under
`dev/cobalt/app/` and set the application class in AndroidManifest.xml to
`dev.cobalt.app.VoTApplicationApp`. It extends CobaltApplication and calls
the original onCreate. The host needs INTERNET permission and Android API 24+.
Rebuild the APK with a matching player script. Updating the script alone
cannot install the companion.

## Transport

The component listens on 127.0.0.1:39761. It checks Host and the YouTube TV
Origin. These checks constrain browser requests but do not authenticate native
apps on the device. Only the two fixed translation routes are forwarded to
vot-worker.vtrans.eu.cc. Playback accepts HTTPS translation URLs on
vtrans.s3-private.mds.yandex.net under /tts/prod/. Playback stops after
seven seconds without a player update.

When translation starts on Cobalt, the script checks POST /version for
`tt-vot/1`. If unavailable, it uses the usual web transport, which remains
subject to the page's network policy. Other platforms skip the probe.
