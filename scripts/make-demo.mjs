// Records docs/demo.gif and the README screenshots from the real app: node scripts/make-demo.mjs
// Needs test media (npm run media) and ffmpeg.
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const media = path.join(root, 'test', 'media');
const docs = path.join(root, 'docs');
const screens = path.join(docs, 'screens');
fs.mkdirSync(screens, { recursive: true });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clickplay-demo-'));
const env = { ...process.env, CLICKPLAY_USER_DATA: path.join(tmp, 'data'), CLICKPLAY_UPDATE_URL: 'http://127.0.0.1:9/none' };
delete env.ELECTRON_RUN_AS_NODE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1280;
const H = 800;

const app = await electron.launch({
  executablePath: electronPath,
  args: [root, path.join(media, 'show'), path.join(media, 'extra', 'Encore.ogg')],
  env,
});
const page = await app.firstWindow();
await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [W, H]);
await page.waitForFunction(() => window.__clickplay && window.__clickplay.cue.items.length === 6
  && window.__clickplay.cue.items.every((i) => i.duration != null));

// Playwright's video recording stalls with Electron, so take screenshots back to back instead.
const frames = path.join(tmp, 'frames');
fs.mkdirSync(frames);
let recording = false;
let frameCount = 0;
let started = 0;
async function record() {
  recording = true;
  started = Date.now();
  while (recording) {
    await page.screenshot({ path: path.join(frames, `f${String(frameCount).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
    frameCount++;
  }
}
const waitReady = (name) => page.waitForFunction((n) => {
  const { cue } = window.__clickplay;
  return cue.state === 'ready' && cue.loaded && cue.loaded.name === n;
}, name, { timeout: 20000 });

const recorder = record();
await sleep(1500);
await page.keyboard.press('PageDown'); // play
await sleep(1600);
await page.screenshot({ path: path.join(screens, 'playing-light.png') });
await page.keyboard.press('PageDown'); // pause
await sleep(1600);
await page.keyboard.press('PageDown'); // resume
await waitReady('02 Walk-in music with a longer title'); // the song ends and pauses
await sleep(1800);
await page.keyboard.press('ArrowRight'); // next song
await sleep(700);
await page.keyboard.press('='); // the key, 2 steps up, live
await sleep(500);
await page.keyboard.press('=');
await waitReady('03 Intro video');
await sleep(1200);
await page.keyboard.press('PageDown'); // the video
await sleep(1500);
await page.screenshot({ path: path.join(screens, 'video-light.png') });
await waitReady('04 שיר בעברית');
await sleep(1000);

await page.locator('#open-settings').click();
await page.locator('#set-theme label', { hasText: 'Dark' }).click();
await sleep(900);
await page.screenshot({ path: path.join(screens, 'settings-dark.png') });
await page.locator('#settings .dialog-actions .btn').click();
await sleep(500);
await page.keyboard.press('-'); // this one 2 steps down
await sleep(400);
await page.keyboard.press('-');
await sleep(400);
await page.keyboard.press('PageDown');
await page.evaluate(() => document.activeElement && document.activeElement.blur()); // no focus ring on the gear
await sleep(1400);
await page.screenshot({ path: path.join(screens, 'playing-dark.png') });
await sleep(800);

recording = false;
await recorder;
const fps = (frameCount / ((Date.now() - started) / 1000)).toFixed(3);
await app.close();

// frames -> GIF, 800 px wide, with a palette made for this clip.
const gif = path.join(docs, 'demo.gif');
const input = ['-framerate', fps, '-i', path.join(frames, 'f%05d.jpg')];
const filters = 'fps=12,scale=800:-1:flags=lanczos';
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...input, '-vf', `${filters},palettegen=stats_mode=diff`, path.join(tmp, 'palette.png')]);
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...input, '-i', path.join(tmp, 'palette.png'),
  '-lavfi', `${filters} [x]; [x][1:v] paletteuse=dither=sierra2_4a`, gif]);
console.log(`${frameCount} frames at ${fps} fps`);
fs.copyFileSync(path.join(root, 'build', 'icon.svg'), path.join(docs, 'icon.svg'));
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`demo.gif ${(fs.statSync(gif).size / 1e6).toFixed(1)} MB, screenshots in docs/screens`);
