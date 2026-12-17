# Power Hour

**60 songs. 60 minutes. A drink every time the song changes, played from your own Plex playlists.**

Power Hour is a web app for the classic drinking game and its bigger sibling, the Century Club. Sign in with Plex, pick a music playlist, and it runs the party: a new song every minute, a sound to drink to between songs, and a big clock everyone can see from across the room.

It's a spiritual successor to the old Mac app iPowerHour, which did the same with an iTunes playlist.

**Play it:** [patmcd.xyz/powerhour](https://patmcd.xyz/powerhour/)

![The game screen: song 17 of 60, a countdown ring, the song playing now and the one up next, over a MilkDrop visualizer](docs/game.jpg)

## Features

- **Sign in with Plex.** Uses Plex's own sign-in page. Finds all your servers, including ones shared with you, and picks the best way to reach each one.
- **Your playlists.** Every music playlist on the server, smart playlists included, with cover art and a filter.
- **Power Hour, Century Club or your own.** 60 songs, 100 songs, or any number you like.
- **Any song length.** 30, 45, 60 (the default) or 90 seconds, or anything from 5 to 600.
- **Where each song starts.** From the beginning, after skipping the intro (you choose how many seconds), or at a random point in the song.
- **A sound to drink to.** Air horn, boxing bell, whistle, clinking glasses, countdown beeps, a beer can opening, a cheering crowd, a gong, a voice saying "Drink!", a sound file of your own, or nothing. The built-in sounds are real recordings in the public domain (CC0). It can also announce the song number.
- **Spoiler-free mode.** Hides the "Up next" song.
- **MilkDrop visualizer.** [Butterchurn](https://github.com/jberg/butterchurn), a WebGL remake of Winamp's MilkDrop, with 100 classic looks. It can change look with every song. Turn it on or off whenever you like.
- **Settings during the game.** The gear button changes the sound, volumes, announcements, where songs start, spoiler-free mode and the visualizer without stopping the clock.
- **Party-proof playback.**
  - The next song loads while the current one plays, so changes are instant.
  - Songs fade in and out, so there are no pops.
  - Music dips under announcements.
  - A song that won't play is replaced straight away.
  - The screen stays awake, and the song shows on your phone's lock screen.
- **Shuffle, repeat, skip short songs.** If the playlist is shorter than the game, songs can repeat, or the game gets shorter.
- **21+ check** on the first visit, by date of birth. The date isn't stored. The browser only remembers that you're 21 or older.

| Pick a playlist and the house rules | Change settings mid-game |
| --- | --- |
| ![The setup screen: a grid of playlists and the house rules panel](docs/playlists.png) | ![The settings panel open over a running game](docs/settings.jpg) |

### Keyboard shortcuts

| Key | Does |
| --- | --- |
| Space | Pause or resume |
| S | Swap song: play a different song for the rest of this minute |
| G | Settings |
| V | Visualizer on or off |
| N | Next visualizer look |
| F | Full screen |

## Requirements

- **A Plex Media Server with music** and a Plex account.
- **Secure connections.** In Plex, set *Settings → Network → Secure connections* to **Preferred** (the default) or Required. A page served over https can only reach a server over https.
- **Remote Access**, if you want to play away from home. At home, the page talks to the server on your network. Chrome may ask to let the site "access devices on your local network": say yes.
- **A recent browser:** Chrome, Edge, Safari or Firefox. The visualizer needs WebGL 2.

## How it works

Power Hour is a static site: three files and some vendored libraries, with no build step and no backend. Everything happens in the browser.

1. **Sign-in** uses Plex's PIN flow. The page asks plex.tv for a PIN and sends you to `app.plex.tv/auth` to approve it. When you come back, it collects the token. The token is kept in the browser's `localStorage` and is sent only to plex.tv and your own server.
2. **Servers** come from `clients.plex.tv/api/v2/resources`. For each server, the page tries its https connections (local first, then remote, then relay) and remembers the first one that answers.
3. **Playlists and songs** come from the server's `/playlists` API.
4. **Playback** uses two `<audio>` elements that take turns: one plays while the other loads the next song.
   - Songs the browser can play (MP3, AAC, FLAC, Opus…) stream straight from the server.
   - Songs it can't play, such as Apple Lossless in Chrome, WMA or AIFF, are converted by Plex on the fly. Servers differ in which request they answer, so the page tries progressive MP3 at `/audio/:/transcode/universal/start.mp3`, then HLS at `start.m3u8` (played with [hls.js](https://github.com/video-dev/hls.js)), then an older address. It finds the one that works when you pick a playlist and remembers it for the server.
5. **Sound** goes through the Web Audio API when the server allows it (it sends CORS headers on its audio). That gives fades without pops, a smooth dip under announcements, a music volume control, and a feed for the visualizer. If the server doesn't allow it, the page fades the `<audio>` volume instead and the visualizer is unavailable.
6. **Timing** runs on the clock, not on the music. Each minute is measured from the last one, so the game doesn't drift over an hour even if a song is slow to load.

Settings, the chosen server and playlist, and your own sound file stay in the browser (`localStorage` and IndexedDB).

## Run it yourself

Serve the folder with any static web server. For example:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000/. `localhost` counts as a secure origin, so Plex sign-in works there.

To host it, put the files on any static host: GitHub Pages, Cloudflare Pages, Netlify, or a folder on your own site. It works at the root of a domain or in a subfolder. Plex sends you back to whatever address you signed in from, so there's nothing to configure.

## Project layout

```
index.html   the screens: 21+ check, sign-in, setup, game, results
app.css      styles
app.js       Plex sign-in and API, game clock, playback, sounds, visualizer
sounds/      the built-in sounds (CC0), with CREDITS.md
vendor/      third-party libraries, unmodified, with their licences
docs/        screenshots for this README
```

## Credits

- [Butterchurn](https://github.com/jberg/butterchurn) and [butterchurn-presets](https://www.npmjs.com/package/butterchurn-presets) by Jordan Berg, MIT. The presets are MilkDrop presets by their original authors. Thanks to Ryan Geiss for MilkDrop.
- [hls.js](https://github.com/video-dev/hls.js), Apache-2.0.
- The sounds are CC0 recordings from [Freesound](https://freesound.org) by zar.265, friendlyjoe, SpliceSound, esperri, pooky1, Dredile, NobodyYouKnowOf and nkuitse. See [sounds/CREDITS.md](sounds/CREDITS.md).
- [Archivo](https://fonts.google.com/specimen/Archivo) by Omnibus-Type, SIL Open Font License, loaded from Google Fonts.
- The screenshots use a made-up Plex library: the playlists, songs, bands and cover art are fake.

Power Hour isn't affiliated with or endorsed by Plex. Plex is a trademark of Plex, Inc.

## Licence

Power Hour is released under the [MIT Licence](LICENSE). The libraries in `vendor/` keep their own licences: MIT for Butterchurn and its presets, Apache-2.0 for hls.js. The sounds in `sounds/` are CC0.

## Drink responsibly

Nobody has to drink beer to play. Water, soda or a sip of something works fine. Know your limits, look after your friends, and never drive after drinking.
