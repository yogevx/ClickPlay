# ClickPlay

A Windows media player you drive with a presentation clicker. Open audio or video files (or whole
folders), and they show as a playlist. Each track **pauses when it ends**, and **one click plays the
next one**. A click while a track plays pauses it; the next click resumes it.

Built with Electron and a hand-made Material 3 Expressive design (springy motion, shape morphing,
the wavy progress bar, connected button groups), in light and dark.

![Playing](docs/playing.png)

## The clicker

| Clicker / key | What it does |
|---|---|
| **Page Down**, **→**, **↓**, **Space** | Ready: play. Playing: pause. Paused: resume. |
| **Page Up**, **←**, **↑** | Back: more than 3 s into a track, go to its start; otherwise cue the previous track. Never starts playback. |
| **F** / **Esc** | Fullscreen video / leave fullscreen |
| **Ctrl+O**, **Ctrl+Shift+O** | Add files / add a folder |

Presentation clickers send Page Down / Page Up (most) or the arrow keys (some). Both work. The strip
at the bottom of the player shows the key your clicker just sent, and a double-fired click (some
clickers send two key presses) counts once.

Only a click starts playback. In the list, a click cues a track (or, while one plays, makes it
**up next**), and a double-click plays it now.

### Settings

- **Pause after every track** (on): turn off for continuous play.
- **Fade when pausing**: off, quick (0.3 s, default) or smooth (1.2 s).
- **Clicker works in the background** (off): when another window is in front, ClickPlay still
  answers the two keys your clicker last sent here. Other apps don't get those keys while it does.
- **Theme**: system, light or dark.

The playlist and the cued track are kept between launches. The screen doesn't sleep while a
playlist is loaded.

## Formats

Audio: MP3, M4A/AAC, WAV, FLAC, OGG, Opus. Video: MP4, M4V, MOV and MKV (H.264/H.265/VP9/AV1),
WebM. A file that can't play is marked "Can't play" and the next track is cued instead. AVI and WMV
aren't supported.

## Develop and test on the Mac

```bash
npm install
npm start                 # run the app (it runs on macOS too)
npm run media             # make test audio/video in test/media (needs ffmpeg)
npm test                  # logic unit tests + end-to-end test with real media and clicker keys
```

Electron uses the same Chromium media engine on macOS and Windows, so what the tests check on the
Mac is what runs on Windows. The end-to-end test (`test/e2e.mjs`) launches the real app, presses
Page Down / arrows / Space, and checks play, pause, resume, auto-pause at the end of a track, Back,
video, a broken file, up next, fullscreen, the dark theme and restoring the playlist. Screenshots go
to `test/output/`.

## Build for Windows

- **GitHub Actions** (`.github/workflows/windows.yml`): runs the same tests on a real Windows
  machine, then builds `ClickPlay-Setup-<version>.exe` (installer) and
  `ClickPlay-<version>-portable.exe` (no install). Run it from the Actions tab or with
  `gh workflow run windows.yml`; download with `gh run download`. Pushing a `v*` tag also publishes
  a release with both files.
- **On the Mac**: `npm run dist:win:zip` makes `dist/ClickPlay-<version>-win-x64.zip`. Unzip it on
  the PC and run `ClickPlay.exe`. (The installer can't be built on an Apple Silicon Mac: the NSIS
  tool electron-builder uses there is Intel-only.)

The app isn't code-signed, so Windows SmartScreen shows "Windows protected your PC" the first
time: click **More info**, then **Run anyway**.

![Video](docs/video.png)
![Dark](docs/playing-dark.png)
