// Unit tests for finding a track's picture: node --test test/pictures.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pictureFor } = require('../src/pictures.js');

function folder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clickplay-pictures-'));
  for (const f of files) {
    if (f.endsWith('/')) fs.mkdirSync(path.join(dir, f));
    else fs.writeFileSync(path.join(dir, f), 'x');
  }
  return dir;
}
const found = async (dir, track) => {
  const p = await pictureFor(path.join(dir, track));
  return p && path.basename(p.path);
};

test('a picture with the same name as the track is found', async () => {
  const dir = folder(['Song.mp3', 'Song.jpg', 'Other.png', 'Intro.mp4', 'Intro.png']);
  assert.equal(await found(dir, 'Song.mp3'), 'Song.jpg');
  assert.equal(await found(dir, 'Intro.mp4'), 'Intro.png');
  const p = await pictureFor(path.join(dir, 'Song.mp3'));
  assert.ok(p.mtimeMs > 0);
});

test('no picture with the same name means none, even with other pictures around', async () => {
  const dir = folder(['Song.mp3', 'cover.jpg', 'Song 2.jpg', 'Song.mp3.jpg', 'Song.txt']);
  assert.equal(await found(dir, 'Song.mp3'), null);
});

test('case and Unicode form do not matter', async () => {
  const decomposed = 'Café'.normalize('NFD');
  const dir = folder(['song.MP3', 'SONG.JPG', 'שיר.flac', 'שיר.PNG', `${decomposed}.wav`, 'Café.webp']);
  assert.equal(await found(dir, 'song.MP3'), 'SONG.JPG');
  assert.equal(await found(dir, 'שיר.flac'), 'שיר.PNG');
  assert.equal(await found(dir, `${decomposed}.wav`), 'Café.webp');
});

test('with several pictures, JPG comes first, then PNG; hidden files and folders are skipped', async () => {
  const dir = folder(['A.mp3', 'A.gif', 'A.png', 'A.jpeg', 'B.mp3', 'B.bmp', 'B.webp', 'C.mp3', '.C.jpg', 'C.jpg/']);
  assert.equal(await found(dir, 'A.mp3'), 'A.jpeg');
  assert.equal(await found(dir, 'B.mp3'), 'B.webp');
  assert.equal(await found(dir, 'C.mp3'), null);
});

test('a missing folder or a bad path is no picture, not an error', async () => {
  assert.equal(await pictureFor(path.join(os.tmpdir(), 'no-such-folder-clickplay', 'Song.mp3')), null);
  assert.equal(await pictureFor(''), null);
  assert.equal(await pictureFor(null), null);
});
