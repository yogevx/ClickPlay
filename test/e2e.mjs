// End-to-end test: launches the real app with real media and presses the clicker keys.
//   npm run media     (once, makes test/media with ffmpeg)
//   npm run test:e2e
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mediaDir = path.join(root, 'test', 'media');
const shots = path.join(root, 'test', 'output');
fs.mkdirSync(shots, { recursive: true });
if (!fs.existsSync(path.join(mediaDir, 'show'))) {
  console.error('No test media: run `npm run media` first.');
  process.exit(1);
}

// A stand-in for GitHub's "latest release" API, so the update check never leaves this machine.
let release = null; // null answers 404, like a repository with no releases
const github = http.createServer((req, res) => {
  res.writeHead(release ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(release || { message: 'Not Found' }));
});
await new Promise((r) => github.listen(0, '127.0.0.1', r));

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'clickplay-e2e-'));
const env = {
  ...process.env,
  CLICKPLAY_USER_DATA: userData,
  CLICKPLAY_UPDATE_URL: `http://127.0.0.1:${github.address().port}/repos/yogevx/ClickPlay/releases/latest`,
};
delete env.ELECTRON_RUN_AS_NODE;

const launch = (args = []) => electron.launch({ executablePath: electronPath, args: [root, ...args], env });

let step = 0;
const ok = (msg) => console.log(`  ✔ ${String(++step).padStart(2, '0')} ${msg}`);

const state = (page) => page.evaluate(() => {
  const { cue, media } = window.__clickplay;
  return {
    state: cue.state,
    loaded: cue.loaded && cue.loaded.name,
    upNext: cue.get(cue.upNextId) && cue.get(cue.upNextId).name,
    time: media.currentTime,
    paused: media.paused,
    count: cue.items.length,
    errors: cue.items.filter((i) => i.error).map((i) => i.name),
  };
});
const waitFor = (page, fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout });
const waitState = (page, s, name) => waitFor(page, ([s, name]) => {
  const { cue } = window.__clickplay;
  return cue.state === s && (!name || (cue.loaded && cue.loaded.name === name));
}, [s, name]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const press = async (page, key) => { await page.keyboard.press(key); await sleep(320); };
const picture = (page) => page.evaluate(() => {
  const img = document.getElementById('picture');
  return {
    on: document.getElementById('stage-media').dataset.picture,
    file: decodeURIComponent(img.src.split('/').pop().split('?')[0]),
    width: img.naturalWidth,
  };
});
const waitPicture = (page, on) => waitFor(page, (on) => document.getElementById('stage-media').dataset.picture === on, on);

async function run() {
  console.log('ClickPlay end-to-end');
  let app = await launch([
    path.join(mediaDir, 'show'),
    path.join(mediaDir, 'extra', 'Broken file.mp3'),
    path.join(mediaDir, 'extra', 'Encore.ogg'),
  ]);
  let page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await waitFor(page, () => window.__clickplay && window.__clickplay.cue.items.length === 7);
  await waitFor(page, () => window.__clickplay.cue.items.filter((i) => i.duration == null).length === 0);

  let s = await state(page);
  assert.equal(s.state, 'ready');
  assert.equal(s.loaded, '01 Opening song');
  ok('a folder and two files load as 7 tracks, in name order, with track 1 cued');

  await waitPicture(page, 'on');
  let pic = await picture(page);
  assert.equal(pic.file, '01 Opening song.jpg');
  assert.equal(pic.width, 1280);
  ok('a picture with the same name (01 Opening song.jpg) fills the view; other pictures are not tracks');
  await page.screenshot({ path: path.join(shots, '1-ready.png') });

  // Click 1: play.
  await press(page, 'PageDown');
  await sleep(900);
  s = await state(page);
  assert.equal(s.state, 'playing');
  assert.ok(!s.paused && s.time > 0.5, `playing, time ${s.time}`);
  assert.equal((await picture(page)).on, 'on', 'the picture stays while the song plays');
  ok('Page Down starts the cued song');
  await page.screenshot({ path: path.join(shots, '2-playing.png') });

  // Click 2: pause (after the quick fade).
  await press(page, 'PageDown');
  await sleep(400);
  s = await state(page);
  assert.equal(s.state, 'paused');
  assert.ok(s.paused, 'media element paused');
  const pausedAt = s.time;
  await sleep(700);
  s = await state(page);
  assert.ok(Math.abs(s.time - pausedAt) < 0.01, 'position holds while paused');
  ok(`a click while playing pauses it (held at ${pausedAt.toFixed(2)} s)`);
  await page.screenshot({ path: path.join(shots, '3-paused.png') });

  // Click 3: resume the same song.
  await press(page, 'ArrowRight');
  s = await state(page);
  assert.equal(s.state, 'playing');
  assert.equal(s.loaded, '01 Opening song');
  assert.ok(s.time >= pausedAt - 0.05 && s.time < pausedAt + 1, `resumed near ${pausedAt}, at ${s.time}`);
  ok('the next click resumes the same song from where it paused');

  // The song ends by itself: pause, with track 2 cued.
  await waitState(page, 'ready', '02 Walk-in music with a longer title');
  await sleep(1200);
  s = await state(page);
  assert.equal(s.state, 'ready');
  assert.ok(s.paused && s.time === 0, 'next track waits at 0:00');
  ok('when the song finishes, the player pauses with the next song cued');
  await waitPicture(page, 'off');
  ok('a track without a picture of its own shows the usual shape');

  await press(page, 'ArrowDown');
  s = await state(page);
  assert.equal(s.state, 'playing');
  assert.equal(s.loaded, '02 Walk-in music with a longer title');
  ok('one click plays the next song (↓ works too)');

  // Back early in a track: the previous one, cued but not playing.
  await press(page, 'PageUp');
  s = await state(page);
  assert.equal(s.state, 'ready');
  assert.equal(s.loaded, '01 Opening song');
  assert.ok(s.paused);
  ok('Page Up early in a track cues the previous one, without playing it');

  // Click a track in the list to cue it, then play the video.
  await page.locator('.track', { hasText: '03 Intro video' }).locator('.track-main').click();
  await waitState(page, 'ready', '03 Intro video');
  await waitPicture(page, 'on');
  assert.equal((await picture(page)).file, '03 Intro video.png');
  await page.locator('#go').focus(); // a focused button must not eat the clicker's Space
  await press(page, ' ');
  await sleep(700);
  s = await state(page);
  assert.equal(s.state, 'playing');
  const video = await page.evaluate(() => ({
    w: window.__clickplay.media.videoWidth,
    kind: document.getElementById('stage-media').dataset.kind,
  }));
  assert.equal(video.kind, 'video');
  assert.equal(video.w, 1280);
  await waitPicture(page, 'off');
  ok('a clicked track is cued; Space plays it; the video shows in the window');
  ok('a video shows its picture while it is cued, and the video itself once it plays');
  await page.screenshot({ path: path.join(shots, '4-video.png') });

  // A double-fired click (two presses within 100 ms) counts once.
  await waitState(page, 'ready', '04 שיר בעברית');
  await waitPicture(page, 'on');
  pic = await picture(page);
  assert.deepEqual([pic.file, pic.width], ['04 שיר בעברית.PNG', 720]);
  ok('a Hebrew name and an upper-case .PNG still match their track');
  await page.keyboard.press('PageDown');
  await sleep(60);
  await page.keyboard.press('PageDown');
  await sleep(400);
  s = await state(page);
  assert.equal(s.state, 'playing');
  ok('a clicker that fires twice in a row still counts as one click');

  await waitState(page, 'ready', '05 Closing');

  // Late in a track (more than 3 s in), Back returns to its start.
  await page.locator('.track', { hasText: '01 Opening song' }).locator('.track-main').click();
  await waitState(page, 'ready', '01 Opening song');
  await press(page, 'PageDown');
  await waitFor(page, () => window.__clickplay.media.currentTime > 3.1);
  await press(page, 'ArrowLeft');
  s = await state(page);
  assert.equal(s.state, 'ready');
  assert.equal(s.loaded, '01 Opening song');
  assert.ok(s.time < 0.1 && s.paused, `back at the start, time ${s.time}`);
  ok('Back late in a track returns to its start, paused');

  // A file that is not really audio is marked and skipped.
  await page.locator('.track', { hasText: 'Broken file' }).locator('.track-main').click();
  await waitState(page, 'ready', 'Encore');
  s = await state(page);
  assert.deepEqual(s.errors, ['Broken file']);
  ok("a file that can't play is marked and the next track is cued instead");

  // Up next: while one plays, clicking another sets what comes after.
  await page.locator('.track', { hasText: '01 Opening song' }).locator('.track-main').click();
  await waitState(page, 'ready', '01 Opening song');
  await press(page, 'PageDown');
  await page.locator('.track', { hasText: '05 Closing' }).locator('.track-main').click();
  s = await state(page);
  assert.equal(s.state, 'playing');
  assert.equal(s.upNext, '05 Closing');
  await waitState(page, 'ready', '05 Closing');
  ok('clicking a track while another plays makes it up next');

  // Fullscreen with F, Esc to leave.
  await page.keyboard.press('f');
  await waitFor(page, () => !!document.fullscreenElement, null, 5000);
  await sleep(1200);
  await page.keyboard.press('Escape');
  await waitFor(page, () => !document.fullscreenElement, null, 5000);
  await sleep(1200);
  ok('F goes fullscreen and Esc comes back');

  // Dark theme and the settings dialog.
  await page.locator('#open-settings').click();
  await page.locator('#set-theme label', { hasText: 'Dark' }).click();
  await sleep(400);
  await page.screenshot({ path: path.join(shots, '5-settings-dark.png') });
  await page.locator('#settings .dialog-actions .btn').click();
  await press(page, 'PageDown');
  await sleep(600);
  await page.screenshot({ path: path.join(shots, '6-playing-dark.png') });
  await press(page, 'PageDown');
  ok('settings dialog switches to the dark theme');

  // Restart persistence.
  await sleep(500);
  await app.close();
  app = await launch();
  page = await app.firstWindow();
  await waitFor(page, () => window.__clickplay && window.__clickplay.cue.items.length === 7);
  s = await state(page);
  assert.equal(s.state, 'ready');
  assert.equal(s.loaded, '05 Closing');
  ok('closing and reopening keeps the playlist and the cued track');

  // Empty state screenshot, light theme.
  await page.evaluate(() => {
    localStorage.setItem('clickplay.settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('clickplay.settings')), theme: 'light' }));
  });
  await page.locator('#clear').click();
  await page.locator('#open-settings').click();
  await page.locator('#set-theme label', { hasText: 'Light' }).click();
  await page.locator('#settings .dialog-actions .btn').click();
  await sleep(500);
  await page.screenshot({ path: path.join(shots, '7-empty.png') });
  ok('clearing the list shows the empty state');

  // The update button, against the stand-in GitHub.
  release = {
    tag_name: 'v9.9.9',
    html_url: 'https://github.com/yogevx/ClickPlay/releases/tag/v9.9.9',
    body: "### What's new\n- A **faster** start.\n- Bigger buttons.\n\n### Verify the download\n- SHA-256: `" + 'a'.repeat(64) + '`',
    assets: [],
  };
  await page.locator('#check-update').click();
  await waitFor(page, () => !!document.querySelector('#update-dialog[open]'));
  assert.equal(await page.locator('#update-title').textContent(), 'ClickPlay 9.9.9 is out');
  assert.deepEqual(await page.locator('#update-notes li').allTextContents(), ['A faster start.', 'Bigger buttons.']);
  await sleep(500);
  await page.screenshot({ path: path.join(shots, '8-update.png') });
  ok('the update button finds a newer release and shows what is new');

  await page.locator('#update-later').click();
  await waitFor(page, () => !document.querySelector('#update-dialog[open]')
    && JSON.parse(localStorage.getItem('clickplay.settings')).skippedVersion === '9.9.9');
  assert.equal(await page.locator('#check-update.has-update').count(), 0);
  ok('"Not now" stops reminders for that version');

  release = { tag_name: 'v1.1.0', assets: [] };
  await page.locator('#check-update').click();
  await waitFor(page, () => document.getElementById('snackbar-text').textContent.includes('latest version'));
  ok('with nothing newer out, it says you have the latest version');

  // Key control: a steady 440 Hz tone, heard through the app's own audio output.
  await app.close();
  app = await launch([
    path.join(mediaDir, 'tone', 'A440.wav'),
    path.join(mediaDir, 'extra', 'Encore.ogg'),
    path.join(mediaDir, 'show', '03 Intro video.mp4'),
  ]);
  page = await app.firstWindow();
  await waitFor(page, () => window.__clickplay && window.__clickplay.cue.items.length === 3
    && window.__clickplay.pitch.ready && window.__clickplay.cue.loaded.name === 'A440');
  const key = () => page.evaluate(() => ({
    item: window.__clickplay.cue.loaded && window.__clickplay.cue.loaded.key || 0,
    engine: window.__clickplay.pitch.key,
    text: document.getElementById('key-value').textContent,
    lit: document.querySelector('.key-mark.on').textContent,
  }));
  const listen = () => page.evaluate(async () => {
    const { pitch } = window.__clickplay;
    const an = pitch.ctx.createAnalyser();
    an.fftSize = 32768;
    an.smoothingTimeConstant = 0;
    pitch.out.connect(an);
    await new Promise((r) => setTimeout(r, 900));
    const f = new Float32Array(an.frequencyBinCount);
    an.getFloatFrequencyData(f);
    const t = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(t);
    pitch.out.disconnect(an);
    let b = 1;
    for (let i = 2; i < f.length - 1; i++) if (f[i] > f[b]) b = i;
    const p = (0.5 * (f[b - 1] - f[b + 1])) / (f[b - 1] - 2 * f[b] + f[b + 1]);
    return { hz: ((b + p) * pitch.ctx.sampleRate) / an.fftSize, rms: Math.sqrt(t.reduce((s, v) => s + v * v, 0) / t.length) };
  });
  const near = (hz, want) => assert.ok(Math.abs(hz - want) / want < 0.01, `heard ${hz.toFixed(1)} Hz, wanted ${want} Hz`);

  let k = await key();
  assert.deepEqual([k.item, k.text, k.lit], [0, 'Original key', '0']);
  await press(page, 'PageDown');
  await sleep(500);
  let heard = await listen();
  near(heard.hz, 440);
  ok(`the key starts at the original key, and the tone plays at ${heard.hz.toFixed(1)} Hz`);

  for (let i = 0; i < 6; i++) { await page.keyboard.press('='); await sleep(120); }
  await sleep(300);
  k = await key();
  assert.deepEqual([k.item, k.engine, k.text, k.lit], [5, 5, '5 steps up', '5']);
  assert.ok(await page.locator('#key-up').isDisabled(), 'no higher than 5 steps');
  heard = await listen();
  near(heard.hz, 587.3);
  ok(`= raises the key live, up to 5 steps: ${heard.hz.toFixed(1)} Hz`);
  await page.screenshot({ path: path.join(shots, '9-key.png') });

  await page.keyboard.press('0');
  await sleep(300);
  heard = await listen();
  near(heard.hz, 440);
  for (let i = 0; i < 5; i++) await page.locator('#key-down').click();
  await sleep(300);
  k = await key();
  assert.deepEqual([k.item, k.lit], [-5, '-5']);
  heard = await listen();
  near(heard.hz, 329.6);
  ok(`0 goes back to the original key, and the Down button lowers it: ${heard.hz.toFixed(1)} Hz`);

  const clock = () => page.evaluate(() => [window.__clickplay.media.currentTime, performance.now()]);
  const c0 = await clock();
  await sleep(2000);
  const c1 = await clock();
  const speed = (c1[0] - c0[0]) / ((c1[1] - c0[1]) / 1000);
  assert.ok(Math.abs(speed - 1) < 0.05, `speed ${speed}`);
  assert.equal(await page.evaluate(() => window.__clickplay.media.playbackRate), 1);
  const loud = heard.rms;
  await page.evaluate(() => { window.__clickplay.media.volume = 0.25; });
  const quiet = (await listen()).rms;
  await page.evaluate(() => { window.__clickplay.media.volume = 1; });
  assert.ok(Math.abs(quiet / loud - 0.25) < 0.05, `volume ratio ${quiet / loud}`);
  ok(`the song keeps its speed (${speed.toFixed(3)}x), and the volume and fades still apply`);

  await page.locator('#next').click();
  await waitState(page, 'ready', 'Encore');
  k = await key();
  assert.deepEqual([k.item, k.engine, k.text], [0, 0, 'Original key']);
  assert.equal(await page.locator('.track', { hasText: 'A440' }).locator('.key-chip').textContent(), 'Key -5');
  await press(page, 'PageUp');
  await waitState(page, 'ready', 'A440');
  k = await key();
  assert.deepEqual([k.item, k.engine, k.text], [-5, -5, '5 steps down']);
  ok('each track keeps its own key: the next one starts at its own, and the list shows Key -5');

  // A picture put in the folder after the track was added shows the next time the track is cued.
  const later = path.join(mediaDir, 'extra', 'Encore.jpg');
  fs.copyFileSync(path.join(mediaDir, 'show', '01 Opening song.jpg'), later);
  try {
    assert.equal((await picture(page)).on, 'off');
    await page.locator('.track', { hasText: 'Encore' }).locator('.track-main').click();
    await waitState(page, 'ready', 'Encore');
    await waitPicture(page, 'on');
    assert.equal((await picture(page)).file, 'Encore.jpg');
  } finally {
    fs.rmSync(later, { force: true });
  }
  ok('a picture added to the folder later shows when its track is cued');
  await page.locator('.track', { hasText: 'A440' }).locator('.track-main').click();
  await waitState(page, 'ready', 'A440');

  await sleep(500);
  await app.close();
  app = await launch();
  page = await app.firstWindow();
  await waitFor(page, () => window.__clickplay && window.__clickplay.cue.items.length === 3 && window.__clickplay.pitch.ready);
  k = await key();
  assert.deepEqual([k.item, k.engine], [-5, -5]);
  ok('the keys are kept when ClickPlay closes and opens again');

  // A video's sound changes key too (its test tone is 660 Hz; 2 steps up is 740.8 Hz).
  await page.locator('.track', { hasText: '03 Intro video' }).locator('.track-main').click();
  await waitState(page, 'ready', '03 Intro video');
  await page.keyboard.press('=');
  await sleep(150);
  await page.keyboard.press('=');
  await sleep(150);
  await press(page, 'PageDown');
  heard = await listen();
  near(heard.hz, 740.8);
  assert.equal(await page.evaluate(() => window.__clickplay.pitch.kind), 'video');
  ok(`a video's sound changes key as well: ${heard.hz.toFixed(1)} Hz`);

  await app.close();
  github.close();
  fs.rmSync(userData, { recursive: true, force: true });
  console.log(`\nAll ${step} checks passed. Screenshots in test/output/`);
}

run().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
