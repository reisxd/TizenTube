# Timed watch sessions

Open TizenTube settings and enable **Timed watch sessions**. Use Up and Down to
pick a duration in ten-minute steps, then press OK. The finish time includes
browsing, pauses and time spent in the background. The setting survives a
restart. A fresh app page asks for a new duration. Leaving the finish screen
also prepares a fresh picker for TVs that suspend and resume YouTube. Back on the picker exits
YouTube. To disable the feature, open settings during a session.

New shelves omit recognized videos that exceed the remaining time, including
live or unlabelled videos whose length cannot be established. Already loaded
video tiles dim when their runtime exceeds the time left or they are marked live.
While a tile is loading, a quality badge alone leaves it selectable. The timer
rechecks it as badges appear. Channels and other navigation
tiles remain available. Playback also checks remaining media time at the
current playback rate, including after a seek. At the deadline playback pauses
and a full-screen invitation replaces the player. OK or Back exits YouTube.

## Development and verification

The toggle uses the normal config store and settings menu. English strings live
in the i18next resources and provide the fallback for other languages.
The existing response parser passes shelf and continuation data through
watchSessionCards.js. watchSession.js owns the in-memory deadline, remote
events, rendered tile state and media checks. New YouTube tile formats may need
an adapter in both the model and DOM paths.

From the repository root run:

    node --test mods/tests/watchSessionCards.test.js
    npm --prefix mods install
    npm --prefix mods run build

On a TV, enable the setting, choose ten minutes and confirm the finish clock.
Compare a short upload, a longer upload, a live stream and a channel link on
Home and Search. Check a freshly fetched shelf and one already on screen.
Try OK on a dimmed tile and try a long video through autoplay. Pause and
resume across the deadline. Check the finish screen, exit with OK, and relaunch
to confirm the picker returns. Disable the setting and verify ordinary browsing.
