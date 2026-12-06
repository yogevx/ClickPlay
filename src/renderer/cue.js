/*
 * CueController: the clicker logic, with no DOM or media of its own.
 *
 * One rule drives everything: only GO starts playback.
 *   GO (clicker forward, the big button):  ready -> play, playing -> pause, paused -> resume.
 *   A track that ends pauses the show: the next track is loaded and waits for GO.
 *   BACK (clicker back): more than 3 s into a track -> back to its start; otherwise the previous
 *   track. Either way it ends up ready, never playing.
 *
 * Each track also keeps a key (semitones, -5 to 5, like a karaoke key controller). The media
 * adapter applies it when the track loads; setKey() changes it, live if the track is playing.
 *
 * `media` is an adapter: load(item), play(), pause(), resume(), unload(), and a `time` getter.
 * Loaded as a classic script in the renderer (window.CueController) and required by the unit tests.
 */
(function (root) {
  'use strict';

  const BACK_RESTART_SECONDS = 3;
  const KEY_RANGE = 5; // semitones each way

  class CueController {
    constructor(media, { autoPause = true } = {}) {
      this.media = media;
      this.autoPause = autoPause;
      this.items = [];
      this.state = 'empty'; // empty | ready | playing | paused | end
      this.loadedId = null; // the track in the player: cued (ready) or now playing
      this.nextOverrideId = null; // a track picked in the list while another one plays
      this.listeners = new Set();
    }

    subscribe(fn) {
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    emit(reason, detail) {
      for (const fn of this.listeners) fn(reason, detail);
    }

    // ---- lookups -------------------------------------------------------------------------

    get(id) {
      return this.items.find((it) => it.id === id) || null;
    }

    index(id) {
      return this.items.findIndex((it) => it.id === id);
    }

    get loaded() {
      return this.get(this.loadedId);
    }

    /** The first playable track after `id` (or the first playable track when `id` is null). */
    following(id) {
      const start = id == null ? 0 : this.index(id) + 1;
      if (id != null && start === 0) return null;
      for (let i = start; i < this.items.length; i++) if (!this.items[i].error) return this.items[i];
      return null;
    }

    preceding(id) {
      for (let i = this.index(id) - 1; i >= 0; i--) if (!this.items[i].error) return this.items[i];
      return null;
    }

    /** The track the next GO will start, after the current one if one is playing. */
    get upNextId() {
      if (this.state === 'ready') return this.loadedId;
      if (this.state === 'playing' || this.state === 'paused') {
        if (this.nextOverrideId && this.get(this.nextOverrideId)) return this.nextOverrideId;
        const f = this.following(this.loadedId);
        return f ? f.id : null;
      }
      return null;
    }

    // ---- clicker -------------------------------------------------------------------------

    go() {
      switch (this.state) {
        case 'empty':
          return this.emit('hint', 'empty');
        case 'end':
          return this.emit('hint', 'end');
        case 'ready':
          return this._start();
        case 'playing':
          this.state = 'paused';
          this.media.pause();
          return this.emit('paused');
        case 'paused':
          this.state = 'playing';
          this.media.resume();
          return this.emit('resumed');
      }
    }

    back() {
      const s = this.state;
      if (s === 'empty') return;
      if (s === 'end') {
        const last = this._lastPlayable();
        if (last) this._load(last.id);
        return this.emit('back');
      }
      if ((s === 'playing' || s === 'paused') && this.media.time > BACK_RESTART_SECONDS) {
        this._load(this.loadedId);
        return this.emit('back');
      }
      const prev = this.preceding(this.loadedId);
      this._load(prev ? prev.id : this.loadedId);
      this.emit('back');
    }

    /** On-screen "next": stop and cue the track that would play next. Never starts playback. */
    next() {
      const s = this.state;
      if (s === 'empty' || s === 'end') return;
      const target = s === 'ready' ? (this.following(this.loadedId) || {}).id : this.upNextId;
      if (target) this._load(target);
      else this._toEnd();
      this.emit('next');
    }

    // ---- list ----------------------------------------------------------------------------

    /** A click on a track: while one plays it becomes "up next", otherwise it is cued. */
    cue(id) {
      const item = this.get(id);
      if (!item) return;
      if (this.state === 'playing' || this.state === 'paused') {
        if (id === this.loadedId) return;
        item.error = false;
        this.nextOverrideId = id;
        return this.emit('upnext');
      }
      item.error = false;
      this._load(id);
      this.emit('cued');
    }

    /** A double-click on a track: play it now. */
    playNow(id) {
      const item = this.get(id);
      if (!item) return;
      item.error = false;
      this._load(id);
      this._start();
    }

    add(list) {
      if (!list.length) return;
      this.items.push(...list);
      if (this.state === 'empty' || this.state === 'end') this._load(list[0].id);
      this.emit('added', list.length);
    }

    remove(id) {
      const i = this.index(id);
      if (i < 0) return;
      const wasLoaded = id === this.loadedId;
      if (this.nextOverrideId === id) this.nextOverrideId = null;
      const replacement = wasLoaded ? this.following(id) : null;
      this.items.splice(i, 1);
      if (!this.items.length) this._toEmpty();
      else if (wasLoaded) replacement ? this._load(replacement.id) : this._toEnd();
      this.emit('removed');
    }

    /** Put a removed track back (undo). */
    insertAt(item, index) {
      this.items.splice(Math.max(0, Math.min(this.items.length, index)), 0, item);
      if (this.state === 'empty' || this.state === 'end') this._load(item.id);
      this.emit('added', 1);
    }

    move(id, toIndex) {
      const from = this.index(id);
      if (from < 0) return;
      const [item] = this.items.splice(from, 1);
      const to = Math.max(0, Math.min(this.items.length, toIndex > from ? toIndex - 1 : toIndex));
      this.items.splice(to, 0, item);
      this.emit('moved');
    }

    clear() {
      this.items = [];
      this._toEmpty();
      this.emit('cleared');
    }

    /** Start over: forget what was played and cue the first track. */
    restart() {
      for (const it of this.items) {
        it.played = false;
        if (it.error !== 'missing') it.error = false;
      }
      const first = this.following(null);
      if (first) this._load(first.id);
      else if (this.items.length) this._toEnd();
      else this._toEmpty();
      this.emit('restart');
    }

    setAutoPause(on) {
      this.autoPause = !!on;
    }

    /** Set a track's key in semitones, clamped to -5..5. Emits 'key' with the track. */
    setKey(id, key) {
      const item = this.get(id);
      if (!item) return false;
      const k = Math.max(-KEY_RANGE, Math.min(KEY_RANGE, Math.round(Number(key)) || 0));
      if ((item.key || 0) === k) return false;
      item.key = k;
      this.emit('key', item);
      return true;
    }

    // ---- media events --------------------------------------------------------------------

    ended() {
      if (this.state !== 'playing' && this.state !== 'paused') return;
      const done = this.loaded;
      if (done) done.played = true;
      const nextId = this.upNextId;
      if (!nextId) {
        this._toEnd();
        return this.emit('ended', 'list');
      }
      this._load(nextId);
      if (!this.autoPause) return this._start();
      this.emit('ended', 'track');
    }

    /** Something outside ClickPlay paused the player (headphones unplugged, OS media controls). */
    syncPaused() {
      if (this.state !== 'playing') return;
      this.state = 'paused';
      this.emit('paused');
    }

    /** The loaded track could not be played: mark it and cue the next one (without playing). */
    failed() {
      const item = this.loaded;
      if (!item) return;
      item.error = item.error || 'format';
      const active = this.state === 'playing' || this.state === 'paused';
      const nextId = active ? this.upNextId : (this.following(item.id) || {}).id;
      if (nextId && nextId !== item.id) this._load(nextId);
      else this._toEnd();
      this.emit('failed', item);
    }

    // ---- persistence ---------------------------------------------------------------------

    snapshot() {
      return {
        items: this.items.map(({ id, path, url, name, ext, kind, duration, played, key }) => ({
          id, path, url, name, ext, kind, duration, played: !!played, key: key || 0,
        })),
        loadedId: this.state === 'end' ? null : this.loadedId,
      };
    }

    restore({ items = [], loadedId = null } = {}) {
      this.items = items;
      const cued = this.get(loadedId);
      const target = cued && !cued.error ? cued : this.following(null);
      if (target) this._load(target.id);
      else if (this.items.length) this._toEnd();
      else this._toEmpty();
      this.emit('restored');
    }

    // ---- internals -----------------------------------------------------------------------

    _start() {
      const item = this.loaded;
      if (!item) return;
      this.state = 'playing';
      this.nextOverrideId = null;
      this.media.play();
      this.emit('started', item);
    }

    _load(id) {
      const item = this.get(id);
      if (!item) return;
      this.loadedId = id;
      this.nextOverrideId = null;
      this.state = 'ready';
      this.media.load(item);
    }

    _toEnd() {
      this.media.unload();
      this.loadedId = null;
      this.nextOverrideId = null;
      this.state = 'end';
    }

    _toEmpty() {
      this.media.unload();
      this.loadedId = null;
      this.nextOverrideId = null;
      this.state = 'empty';
    }

    _lastPlayable() {
      for (let i = this.items.length - 1; i >= 0; i--) if (!this.items[i].error) return this.items[i];
      return null;
    }
  }

  CueController.BACK_RESTART_SECONDS = BACK_RESTART_SECONDS;
  CueController.KEY_RANGE = KEY_RANGE;

  if (typeof module !== 'undefined' && module.exports) module.exports = CueController;
  else root.CueController = CueController;
})(typeof window !== 'undefined' ? window : globalThis);
