// Unit tests for the clicker logic: node --test test/cue.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const CueController = require('../src/renderer/cue.js');

function fakeMedia() {
  const m = {
    log: [],
    time: 0,
    src: null,
    playing: false,
    load(item) { m.src = item.id; m.time = 0; m.playing = false; m.log.push(`load:${item.id}`); },
    play() { m.playing = true; m.log.push('play'); },
    pause() { m.playing = false; m.log.push('pause'); },
    resume() { m.playing = true; m.log.push('resume'); },
    unload() { m.src = null; m.playing = false; m.log.push('unload'); },
  };
  return m;
}

const tracks = (...ids) => ids.map((id) => ({ id, name: id, kind: 'audio' }));

function setup(ids = ['a', 'b', 'c'], opts) {
  const media = fakeMedia();
  const c = new CueController(media, opts);
  c.add(tracks(...ids));
  return { c, media };
}

test('adding tracks cues the first one, ready to play', () => {
  const { c, media } = setup();
  assert.equal(c.state, 'ready');
  assert.equal(c.loadedId, 'a');
  assert.equal(media.playing, false);
});

test('click plays, click pauses, click resumes the same song', () => {
  const { c, media } = setup();
  c.go();
  assert.equal(c.state, 'playing');
  assert.ok(media.playing);
  c.go();
  assert.equal(c.state, 'paused');
  assert.equal(media.playing, false);
  c.go();
  assert.equal(c.state, 'playing');
  assert.equal(c.loadedId, 'a');
  assert.deepEqual(media.log, ['load:a', 'play', 'pause', 'resume']);
});

test('a song that ends pauses, and the next click plays the next song', () => {
  const { c, media } = setup();
  c.go();
  c.ended();
  assert.equal(c.state, 'ready');
  assert.equal(c.loadedId, 'b');
  assert.equal(media.playing, false);
  assert.equal(c.get('a').played, true);
  c.go();
  assert.equal(c.state, 'playing');
  assert.equal(c.loadedId, 'b');
});

test('with auto-pause off, the next song starts by itself', () => {
  const { c } = setup(['a', 'b'], { autoPause: false });
  c.go();
  c.ended();
  assert.equal(c.state, 'playing');
  assert.equal(c.loadedId, 'b');
});

test('the last song ending reaches the end, where a click does nothing', () => {
  const { c } = setup(['a']);
  const hints = [];
  c.subscribe((r, d) => r === 'hint' && hints.push(d));
  c.go();
  c.ended();
  assert.equal(c.state, 'end');
  c.go();
  assert.equal(c.state, 'end');
  assert.deepEqual(hints, ['end']);
});

test('a song that ends during the pause fade still moves on', () => {
  const { c } = setup();
  c.go();
  c.go(); // paused, fade still running
  c.ended();
  assert.equal(c.state, 'ready');
  assert.equal(c.loadedId, 'b');
});

test('back early in a song cues the previous one; late in a song restarts it', () => {
  const { c, media } = setup();
  c.go();
  c.ended();
  c.go(); // playing b
  media.time = 10;
  c.back();
  assert.equal(c.state, 'ready');
  assert.equal(c.loadedId, 'b');
  c.back(); // at 0 s, ready -> previous
  assert.equal(c.loadedId, 'a');
  assert.equal(c.state, 'ready');
  c.back(); // first track stays
  assert.equal(c.loadedId, 'a');
});

test('back never starts playback, and from the end it cues the last track', () => {
  const { c, media } = setup(['a', 'b']);
  c.go(); c.ended(); c.go(); c.ended();
  assert.equal(c.state, 'end');
  c.back();
  assert.equal(c.state, 'ready');
  assert.equal(c.loadedId, 'b');
  assert.equal(media.playing, false);
});

test('clicking a track while one plays makes it up next', () => {
  const { c } = setup(['a', 'b', 'c', 'd']);
  c.go();
  c.cue('d');
  assert.equal(c.state, 'playing');
  assert.equal(c.loadedId, 'a');
  assert.equal(c.upNextId, 'd');
  c.ended();
  assert.equal(c.loadedId, 'd');
  assert.equal(c.state, 'ready');
});

test('clicking a track while ready cues it', () => {
  const { c } = setup();
  c.cue('c');
  assert.equal(c.loadedId, 'c');
  assert.equal(c.state, 'ready');
});

test('double-click plays a track now', () => {
  const { c } = setup();
  c.go();
  c.playNow('c');
  assert.equal(c.loadedId, 'c');
  assert.equal(c.state, 'playing');
});

test('next cues the up-next track without playing it', () => {
  const { c, media } = setup();
  c.go();
  c.next();
  assert.equal(c.state, 'ready');
  assert.equal(c.loadedId, 'b');
  assert.equal(media.playing, false);
  c.next(); c.next();
  assert.equal(c.state, 'end');
});

test('a track that cannot play is skipped to the next one, without playing it', () => {
  const { c } = setup();
  c.go();
  c.failed();
  assert.equal(c.get('a').error, 'format');
  assert.equal(c.loadedId, 'b');
  assert.equal(c.state, 'ready');
  // b is cued; a failing c later is skipped over by following()
  c.get('c').error = 'format';
  c.go(); c.ended();
  assert.equal(c.state, 'end');
});

test('removing the loaded track cues the one after it', () => {
  const { c } = setup();
  c.go();
  c.remove('a');
  assert.equal(c.loadedId, 'b');
  assert.equal(c.state, 'ready');
  c.remove('b'); c.remove('c');
  assert.equal(c.state, 'empty');
});

test('moving tracks reorders what comes next', () => {
  const { c } = setup(['a', 'b', 'c']);
  c.move('c', 1); // a c b
  assert.deepEqual(c.items.map((i) => i.id), ['a', 'c', 'b']);
  c.move('a', 3); // c b a
  assert.deepEqual(c.items.map((i) => i.id), ['c', 'b', 'a']);
  c.cue('c');
  c.go(); c.ended();
  assert.equal(c.loadedId, 'b');
});

test('adding tracks at the end of the list cues the first new one', () => {
  const { c } = setup(['a']);
  c.go(); c.ended();
  assert.equal(c.state, 'end');
  c.add(tracks('x', 'y'));
  assert.equal(c.state, 'ready');
  assert.equal(c.loadedId, 'x');
});

test('start over clears played marks and cues track 1', () => {
  const { c } = setup();
  c.go(); c.ended(); c.go(); c.ended();
  c.restart();
  assert.equal(c.loadedId, 'a');
  assert.ok(c.items.every((i) => !i.played));
});

test('snapshot and restore keep the list and the cued track', () => {
  const { c } = setup();
  c.cue('b');
  const snap = JSON.parse(JSON.stringify(c.snapshot()));
  const c2 = new CueController(fakeMedia());
  c2.restore(snap);
  assert.equal(c2.state, 'ready');
  assert.equal(c2.loadedId, 'b');
  assert.equal(c2.items.length, 3);
});

test('each track keeps its own key, clamped to 5 steps each way', () => {
  const { c } = setup();
  const keys = [];
  c.subscribe((reason, item) => { if (reason === 'key') keys.push(`${item.id}:${item.key}`); });
  assert.equal(c.setKey('a', 2), true);
  assert.equal(c.setKey('a', 2), false, 'no change, no event');
  c.setKey('b', -9);
  c.setKey('c', 7.6);
  assert.deepEqual(keys, ['a:2', 'b:-5', 'c:5']);
  assert.equal(c.setKey('missing', 1), false);
  c.go();
  c.setKey('a', -3); // live, while it plays
  assert.equal(c.state, 'playing');
  assert.equal(c.get('a').key, -3);
});

test('a track loads with its key, and snapshot and restore keep it', () => {
  const { c, media } = setup();
  const seen = [];
  media.load = ((load) => (item) => { seen.push(item.key || 0); load(item); })(media.load);
  c.setKey('b', 4);
  c.next();
  assert.equal(c.loadedId, 'b');
  assert.deepEqual(seen, [4]);
  const snap = JSON.parse(JSON.stringify(c.snapshot()));
  assert.deepEqual(snap.items.map((i) => i.key), [0, 4, 0]);
  const c2 = new CueController(fakeMedia());
  c2.restore(snap);
  assert.equal(c2.get('b').key, 4);
  assert.equal(CueController.KEY_RANGE, 5);
});
