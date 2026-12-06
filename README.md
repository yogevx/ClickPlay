<div align="center">

<img src="docs/icon.svg" width="112" alt="ClickPlay icon" />

# ClickPlay

**A media player for Windows that you run from a presentation clicker.**

Each track pauses when it ends, and one click plays the next. A click while a track plays pauses it,
and the next click carries on from the same spot.

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-5F43D8)](LICENSE)
[![Windows 10 and 11](https://img.shields.io/badge/Windows-10%20and%2011-5F43D8)](#requirements)
[![Latest release](https://img.shields.io/github/v/release/yogevx/ClickPlay?color=5F43D8&label=release)](../../releases/latest)
[![Any clicker](https://img.shields.io/badge/clicker-any%20that%20sends%20Page%20Down-5F43D8)](#the-clicker)
[![No account](https://img.shields.io/badge/account-not%20needed-9A4058)](#privacy)

<img src="docs/demo.gif" width="800" alt="ClickPlay: a click plays a song, a click pauses it, the song ends and waits, one click plays the next, then a video and the dark theme" />

</div>

## Why ClickPlay

Music and video cues at a show, a ceremony, a class or a talk usually mean someone at a laptop
watching for the end of every track. Ordinary players either run straight into the next song or
need a mouse. ClickPlay is built for the person holding the clicker:

- **One button runs the show.** A click plays the cued track, pauses it, or resumes it. Nothing
  else is needed.
- **Every track waits for you.** When a track ends, ClickPlay stops with the next one cued at
  0:00, so the next click starts it instantly. Turn this off in Settings for continuous play.
- **Any clicker.** Presentation clickers send Page Down / Page Up or the arrow keys, and both work.
  The player shows the key your clicker just sent, and a clicker that sends two presses per click
  still counts as one.
- **Audio and video in one list.** Add files or whole folders, or drop them on the window. Videos
  play in the window, or fullscreen with **F**.
- **Made for the moment.** The screen doesn't sleep while a playlist is loaded, the playlist is
  kept between launches, and nothing ever pops up by itself during a show.
- **Open source.** GPL-3.0, no ads, no analytics, no accounts.

## Screenshots

<div align="center">
<img src="docs/screens/playing-light.png" width="400" alt="A song playing, with the wavy progress bar and the next track marked Up next" />&nbsp;
<img src="docs/screens/video-light.png" width="400" alt="A video playing in the window" />
<br/><br/>
<img src="docs/screens/playing-dark.png" width="400" alt="Dark theme" />&nbsp;
<img src="docs/screens/settings-dark.png" width="400" alt="Settings" />
</div>

## How it works

ClickPlay keeps one track cued at a time and moves on only when you click. A track that ends
pauses the show rather than starting the next one.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Ready: add files or a folder
    Ready --> Playing: click
    Playing --> Paused: click
    Paused --> Playing: click
    Playing --> Ready: the track ends,<br/>the next one is cued
    Playing --> End: the last track ends
    End --> Ready: Back, or pick a track
```

1. Adding files cues the first track at 0:00. The status chip says **Ready · click to play**.
2. A click starts it. A click while it plays pauses it, with a short fade so it doesn't cut off
   harshly, and the next click resumes it from the same spot.
3. When a track ends, ClickPlay loads the next one, marks the finished one with a check, and waits.
   The next click starts it at once.
4. **Back** (Page Up or ←) goes to the start of the track when you are more than 3 seconds in, and
   to the previous track otherwise. It never starts playback, so a wrong press is silent.
5. Clicking a track in the list cues it, or makes it **Up next** while another one plays.
   Double-clicking plays it now.

### The clicker

| Clicker / key | What it does |
|---|---|
| **Page Down**, **→**, **↓**, **Space** | Ready: play. Playing: pause. Paused: resume. |
| **Page Up**, **←**, **↑** | Back: the start of this track, or the previous one. |
| **F**, **Esc** | Fullscreen video, and back |
| **Ctrl+O**, **Ctrl+Shift+O** | Add files, add a folder |

ClickPlay answers the clicker while its window is in front. With **Clicker works in the
background** on, it also answers when another window is in front, for the two keys your clicker
last sent.

## Requirements

| | |
|---|---|
| System | Windows 10 or 11, 64-bit. ClickPlay also runs on macOS from source. |
| Clicker | Any presentation clicker or keyboard that sends Page Down / Page Up or the arrow keys. |
| Files | Audio and video on the PC or a USB drive. See [Formats](#formats). |

## Install

1. Download the latest `ClickPlay-Setup-*.exe` from [Releases](../../releases/latest) and run it.
   To run ClickPlay without installing, download `ClickPlay-*-portable.exe` instead.
2. ClickPlay isn't code-signed, so Windows may say **Windows protected your PC** the first time.
   Click **More info**, then **Run anyway**.
3. Click **Add folder**, pick the folder with your show's music and videos, and click.

To update, click the update button in the top bar. When a new version is out, ClickPlay shows
what changed and installs it: it closes, the installer opens, and your playlist and settings stay.
The portable version saves the new `.exe` in your Downloads folder.

Each release lists the SHA-256 of both files, and ClickPlay checks it before it installs an
update.

## Formats

| | Formats |
|---|---|
| Audio | MP3, M4A / AAC, WAV, FLAC, OGG, Opus, WebM audio |
| Video | MP4, M4V, MOV, MKV and WebM with H.264, H.265, VP9 or AV1 |
| Not supported | AVI, WMV |

A file that can't play is marked **Can't play** and the next track is cued instead, so the show
goes on.

## Privacy

- Your playlist and settings stay on the PC. ClickPlay reads your media files where they are and
  never copies or uploads them.
- The only network use is asking GitHub once a day whether a new version is out, and downloading
  it when you click **Download and install**. Turn the daily check off in Settings.
- No accounts, no ads, no analytics, no crash reporting.

## Status

Version 1.1 is the first public release. Every build is tested end to end on Windows and macOS:
the tests launch the real app, play real audio and video, and press the clicker's keys. If your
clicker doesn't work with ClickPlay, please open an issue with its model and the key ClickPlay
shows at the bottom of the player.

## Building

Requires Node.js 22 or newer.

```bash
npm install
npm start            # run ClickPlay (Windows or macOS)
npm run media        # test audio and video in test/media (needs ffmpeg)
npm test             # unit tests and the end-to-end test
```

The Windows installer and portable `.exe` are built by GitHub Actions
([`windows.yml`](.github/workflows/windows.yml)), which runs the tests on Windows first. Push a
`v*` tag with its notes in `release-notes/<tag>.md` to publish a release. On a Mac,
`npm run dist:win:zip` builds a zip of the Windows app.

## Built with

- [Electron](https://www.electronjs.org/) (MIT), whose Chromium media engine plays the same files
  on Windows and macOS
- [electron-builder](https://www.electron.build/) (MIT) for the installer and the portable `.exe`
- [Roboto Flex](https://fonts.google.com/specimen/Roboto+Flex) (OFL-1.1) and Material Symbols
  (Apache-2.0)
- [Playwright](https://playwright.dev/) (Apache-2.0) for the end-to-end test
- Material 3 Expressive, built by hand in CSS

## License

ClickPlay is free software under the [GNU General Public License v3.0](LICENSE).
