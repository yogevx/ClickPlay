// ClickPlay renderer: wires the CueController to the <video> element, the clicker keys and the UI.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const api = window.clickplay || null; // null when the page is opened in a plain browser
  const root = document.documentElement;
  const el = $('media');
  const stageMedia = $('stage-media');

  root.dataset.platform = (api && api.platform) || new URLSearchParams(location.search).get('platform') || '';

  // ---- icons ------------------------------------------------------------------------------

  for (const node of document.querySelectorAll('[data-icon]')) {
    const text = node.textContent.trim();
    node.innerHTML = icon(node.dataset.icon);
    if (text) {
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = text;
      node.append(label);
    }
  }
  document.querySelector('.brand-mark').innerHTML = icon('play');

  // ---- settings ---------------------------------------------------------------------------

  const DEFAULTS = {
    autoPause: true,
    fadeMs: 300,
    backgroundClicker: false,
    theme: 'system',
    volume: 1,
    muted: false,
    clickerKeys: { go: 'PageDown', back: 'PageUp' },
    autoUpdateCheck: true,
    lastUpdateCheck: 0,
    skippedVersion: null,
    latestSeen: null, // { version, notes } from the last check that found an update
  };

  function readJSON(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }

  const settings = { ...DEFAULTS, ...(readJSON('clickplay.settings') || {}) };
  settings.clickerKeys = { ...DEFAULTS.clickerKeys, ...settings.clickerKeys };

  function saveSettings() {
    localStorage.setItem('clickplay.settings', JSON.stringify(settings));
    root.dataset.theme = settings.theme === 'system' ? '' : settings.theme;
    if (api) api.setSettings(settings);
  }

  // ---- key change: like a karaoke key controller, 5 semitones each way --------------------
  // The <video> element plays into Web Audio. At the original key its sound goes straight out
  // ("dry"); at any other key it goes through SoundTouch in an AudioWorklet ("wet"), which moves
  // the pitch and keeps the speed, so videos stay in sync. Switching between the two crossfades.
  // If Web Audio can't start, the element keeps playing on its own and the key control is off.

  const pitch = {
    ready: false,
    failed: false,
    key: 0,
    kind: 'audio',
    ctx: null,
    node: null, // SoundTouch
    dry: null,
    wet: null,
    out: null, // everything heard passes here (the tests listen to it)

    async init() {
      try {
        const ctx = new AudioContext();
        await ctx.audioWorklet.addModule('vendor/soundtouch-processor.js');
        const node = new AudioWorkletNode(ctx, 'soundtouch-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          // Surround soundtracks are mixed down to stereo first, so dialogue in the centre stays.
          channelCount: 2,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers',
          processorOptions: { sampleBufferType: 'circular' },
        });
        const dry = ctx.createGain();
        const wet = ctx.createGain();
        const out = ctx.createGain();
        wet.gain.value = 0;
        const source = ctx.createMediaElementSource(el);
        source.connect(dry).connect(out);
        source.connect(node).connect(wet).connect(out);
        out.connect(ctx.destination);
        Object.assign(this, { ctx, node, dry, wet, out, ready: true });
        this.tune(this.kind);
        this.set(this.key, true);
      } catch (err) {
        this.failed = true;
        console.warn('Key change is not available:', err);
      }
      scheduleRender();
    },

    set(key, instant = false) {
      this.key = key;
      if (!this.ready) return;
      const t = this.ctx.currentTime;
      this.node.parameters.get('pitchSemitones').setValueAtTime(key, t);
      const shifted = key !== 0;
      for (const [g, v] of [[this.wet, shifted ? 1 : 0], [this.dry, shifted ? 0 : 1]]) {
        g.gain.cancelScheduledValues(t);
        if (instant) g.gain.setValueAtTime(v, t);
        else g.gain.setTargetAtTime(v, t, 0.015); // about 50 ms
      }
    },

    // SoundTouch delays the sound by about 120 ms with its default windows. Videos use its
    // shorter "speech" windows instead (about 50 ms), so lips stay in sync with the picture;
    // songs keep the defaults, which sound smoother.
    tune(kind) {
      this.kind = kind;
      if (!this.ready) return;
      this.node.port.postMessage({
        type: 'set-stretch-parameters',
        params: kind === 'video' ? { sequenceMs: 40, seekWindowMs: 15 } : { sequenceMs: 0, seekWindowMs: 0 },
      });
    },

    wake() {
      if (this.ready && this.ctx.state === 'suspended') this.ctx.resume();
    },
  };

  // ---- media adapter: one <video> plays audio and video, with fades on pause/resume --------

  const media = {
    master: settings.muted ? 0 : settings.volume,
    gain: 1,
    token: 0,
    timer: null,
    settle: null,

    apply() {
      el.volume = Math.max(0, Math.min(1, this.master * this.gain));
    },
    stopRamp() {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      if (this.settle) this.settle(false);
      this.settle = null;
    },
    ramp(to, ms) {
      this.stopRamp();
      if (!ms || this.gain === to) {
        this.gain = to;
        this.apply();
        return Promise.resolve(true);
      }
      const from = this.gain;
      const duration = ms * Math.abs(to - from);
      const t0 = performance.now();
      return new Promise((resolve) => {
        this.settle = resolve;
        this.timer = setInterval(() => {
          const k = Math.min(1, (performance.now() - t0) / duration);
          this.gain = from + (to - from) * k;
          this.apply();
          if (k >= 1) {
            clearInterval(this.timer);
            this.timer = null;
            this.settle = null;
            resolve(true);
          }
        }, 15);
      });
    },
    load(item) {
      this.token++;
      this.stopRamp();
      el.pause();
      this.gain = 1;
      this.apply();
      pitch.tune(item.kind);
      pitch.set(item.key || 0, true);
      lookUpPicture(item);
      if (el.dataset.id === item.id && el.getAttribute('src')) {
        el.currentTime = 0;
      } else {
        el.dataset.id = item.id;
        el.src = item.url;
        el.load();
      }
    },
    play() {
      this.token++;
      this.stopRamp();
      this.gain = 1;
      this.apply();
      pitch.wake();
      safePlay();
    },
    pause() {
      const t = ++this.token;
      this.ramp(0, settings.fadeMs).then((done) => {
        if (done && t === this.token) el.pause();
      });
    },
    resume() {
      this.token++;
      if (el.paused) {
        this.gain = settings.fadeMs ? 0 : 1;
        this.apply();
        pitch.wake();
        safePlay();
      }
      this.ramp(1, settings.fadeMs);
    },
    unload() {
      this.token++;
      this.stopRamp();
      el.pause();
      el.removeAttribute('src');
      delete el.dataset.id;
      el.load();
    },
    get time() {
      return el.currentTime || 0;
    },
  };

  function safePlay() {
    const p = el.play();
    if (p) p.catch((err) => {
      if (err && err.name === 'NotSupportedError') onMediaError();
    });
  }

  const cue = new CueController(media, { autoPause: settings.autoPause });
  window.__clickplay = { cue, media: el, pitch }; // for the end-to-end tests

  function onMediaError() {
    if (el.dataset.id && el.dataset.id === cue.loadedId) cue.failed();
  }

  el.addEventListener('error', onMediaError);
  el.addEventListener('ended', () => cue.ended());
  el.addEventListener('pause', () => {
    // Our own pauses happen after cue.state is already 'paused'; anything else came from outside.
    if (!el.ended && cue.state === 'playing' && el.getAttribute('src')) cue.syncPaused();
  });
  el.addEventListener('loadedmetadata', () => {
    const it = cue.loaded;
    if (it && el.dataset.id === it.id && isFinite(el.duration) && !it.duration) {
      it.duration = el.duration;
      scheduleRender();
    }
    updateProgress();
  });
  for (const ev of ['timeupdate', 'seeked', 'durationchange', 'emptied']) el.addEventListener(ev, updateProgress);

  // ---- rendering --------------------------------------------------------------------------

  const fmt = (s) => {
    if (!isFinite(s) || s < 0) s = 0;
    s = Math.floor(s);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
  };

  const STATUS = {
    empty: 'Add tracks to start',
    ready: 'Ready · click to play',
    playing: 'Playing',
    paused: 'Paused · click to resume',
    end: 'End of the list',
  };

  // Art shapes from the M3 Expressive set, as radial curves with the same point count so they morph.
  const SHAPES = {
    empty: [6, 0],
    end: [6, 0],
    ready: [9, 0.04],
    playing: [12, 0.045],
    paused: [4, 0.085],
  };
  function shapePath([k, a]) {
    const n = 180;
    const R = 96;
    let d = '';
    for (let i = 0; i < n; i++) {
      const th = (i / n) * Math.PI * 2;
      const r = R * (1 - a) + R * a * Math.cos(k * th);
      d += `${i ? 'L' : 'M'}${(100 + r * Math.sin(th)).toFixed(2)} ${(100 - r * Math.cos(th)).toFixed(2)}`;
    }
    return `path("${d}Z")`;
  }
  const SHAPE_PATHS = Object.fromEntries(Object.entries(SHAPES).map(([s, v]) => [s, shapePath(v)]));

  // ---- picture: Song.jpg next to Song.mp3 fills the view, like a video --------------------
  // Looked up each time a track is cued, so a picture added to the folder later still shows.
  // A video shows its picture while it is cued, until it plays.

  const picture = $('picture');
  let pictureShown = null; // the URL the <img> shows now
  let pictureWanted = null;

  function lookUpPicture(item) {
    if (!api || !api.pictureFor) return;
    api.pictureFor(item.path).then((url) => {
      if ((item.image || null) === url) return;
      item.image = url;
      scheduleRender();
    }, () => {});
  }

  // The next picture is decoded before it replaces the one on screen, so moving from one
  // picture to the next never flashes the shape in between.
  function wantPicture(url) {
    if (url === pictureWanted) return;
    pictureWanted = url;
    if (!url || url === pictureShown) return;
    const next = new Image();
    next.src = url;
    next.decode().then(() => {
      if (pictureWanted !== url) return;
      picture.src = url;
      pictureShown = url;
      scheduleRender();
    }, () => {
      for (const it of cue.items) if (it.image === url) it.image = null; // not a picture after all
      if (pictureWanted === url) pictureWanted = null;
      scheduleRender();
    });
  }

  function renderPicture(item, s) {
    const wanted = item && item.image && (item.kind !== 'video' || s === 'ready') ? item.image : null;
    wantPicture(wanted);
    const wasOn = stageMedia.dataset.picture === 'on';
    const on = !!wanted && (pictureShown === wanted || (wasOn && !!pictureShown));
    stageMedia.dataset.picture = on ? 'on' : 'off';
  }

  let lastLoadedId = null;
  let renderQueued = false;
  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    queueMicrotask(() => {
      renderQueued = false;
      render();
    });
  }

  function render() {
    const s = cue.state;
    const item = cue.loaded;
    const n = cue.items.length;
    const upNext = cue.get(cue.upNextId);

    stageMedia.dataset.kind = item ? item.kind : 'none';
    stageMedia.dataset.state = s;
    renderPicture(item, s);
    $('art-path').style.d = SHAPE_PATHS[s];
    $('art-icon').innerHTML = icon(item && item.kind === 'video' ? 'movie' : 'note');

    $('status').dataset.state = s;
    $('status-text').textContent = STATUS[s];

    $('now-title').textContent = item ? item.name : s === 'end' ? 'That was the last track' : 'Nothing cued';
    const sub = $('now-sub');
    sub.textContent = '';
    if (item) {
      const pos = `Track ${cue.index(item.id) + 1} of ${n} · ${item.ext.toUpperCase()}`;
      if (s === 'playing' || s === 'paused') {
        sub.append(`${pos} · `);
        if (upNext) {
          sub.append('Up next: ');
          const b = document.createElement('b');
          b.dir = 'auto';
          b.textContent = upNext.name;
          sub.append(b);
        } else sub.append('Last track');
      } else sub.append(pos);
    } else if (s === 'end') {
      sub.textContent = 'Press Back to cue the last track again, or pick one from the list.';
    } else {
      sub.textContent = 'Add files or a folder, or drop them on the window.';
    }

    const go = $('go');
    go.innerHTML = icon(s === 'playing' ? 'pause' : 'play');
    go.classList.toggle('is-playing', s === 'playing');
    go.classList.toggle('is-paused', s === 'paused');
    go.setAttribute('aria-label', s === 'playing' ? 'Pause' : s === 'paused' ? 'Resume' : 'Play');
    go.disabled = s === 'empty' || s === 'end';
    $('prev').disabled = s === 'empty';
    $('next').disabled = s === 'empty' || s === 'end';

    $('progress').classList.toggle('waving', s === 'playing');
    $('seek').disabled = !item;

    renderList(upNext);
    renderKey();

    if (api) api.keepAwake(n > 0);
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = item ? new MediaMetadata({ title: item.name, artist: 'ClickPlay' }) : null;
      navigator.mediaSession.playbackState = s === 'playing' ? 'playing' : s === 'paused' ? 'paused' : 'none';
    }

    if (cue.loadedId !== lastLoadedId) {
      lastLoadedId = cue.loadedId;
      const li = cue.loadedId && document.querySelector(`.track[data-id="${CSS.escape(cue.loadedId)}"]`);
      if (li) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    updateProgress();
    if (s === 'playing') startClock();
  }

  function renderList(upNext) {
    const list = $('tracks');
    const s = cue.state;
    const n = cue.items.length;
    $('pl-count').textContent = n
      ? `${n} ${n === 1 ? 'track' : 'tracks'} · ${fmt(cue.items.reduce((t, i) => t + (i.duration || 0), 0))}`
      : '';
    document.querySelector('.playlist').classList.toggle('is-empty', n === 0);

    const frag = document.createDocumentFragment();
    cue.items.forEach((it, i) => {
      const loaded = it.id === cue.loadedId;
      const li = document.createElement('li');
      li.className = 'track';
      li.dataset.id = it.id;
      li.dataset.kind = it.kind;
      li.draggable = true;
      if (loaded) {
        li.classList.add('is-loaded');
        li.dataset.state = s;
        li.setAttribute('aria-current', 'true');
      }
      if (it.played) li.classList.add('played');

      const main = document.createElement('button');
      main.type = 'button';
      main.className = 'track-main';
      main.title = 'Click: cue it (or make it up next). Double-click: play now.';

      const num = document.createElement('span');
      num.className = 'track-num';
      num.textContent = String(i + 1).padStart(2, '0');

      const avatar = document.createElement('span');
      avatar.className = 'track-avatar';
      avatar.innerHTML = icon(loaded && s === 'playing' ? 'pause' : loaded && s === 'paused' ? 'play'
        : it.kind === 'video' ? 'movie' : 'note');

      const text = document.createElement('span');
      text.className = 'track-text';
      const name = document.createElement('span');
      name.className = 'track-name';
      name.dir = 'auto';
      name.textContent = it.name;
      const meta = document.createElement('span');
      meta.className = 'track-meta';
      meta.textContent = it.ext.toUpperCase() + (it.duration ? ` · ${fmt(it.duration)}` : it.duration == null ? ' · …' : '');
      text.append(name, meta);

      main.append(num, avatar, text);

      if (it.key) {
        const chip = document.createElement('span');
        chip.className = 'key-chip';
        chip.textContent = keyShort(it.key);
        chip.title = keyText(it.key);
        main.append(chip);
      }

      const badge = badgeFor(it, loaded, upNext);
      if (badge) main.append(badge);

      const tools = document.createElement('span');
      tools.className = 'track-tools';
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'icon-btn remove';
      remove.innerHTML = icon('close');
      remove.setAttribute('aria-label', `Remove ${it.name}`);
      remove.title = 'Remove from the list';
      const handle = document.createElement('span');
      handle.className = 'icon-btn drag-handle';
      handle.innerHTML = icon('drag');
      handle.title = 'Drag to reorder';
      tools.append(handle, remove);

      li.append(main, tools);
      frag.append(li);
    });
    list.replaceChildren(frag);
  }

  function badgeFor(it, loaded, upNext) {
    const b = document.createElement('span');
    b.className = 'badge';
    const s = cue.state;
    if (it.error) {
      b.classList.add('err');
      b.innerHTML = icon('error');
      b.append(it.error === 'missing' ? 'Missing' : "Can't play");
    } else if (loaded) {
      b.classList.add('now');
      b.append(s === 'playing' ? 'Playing' : s === 'paused' ? 'Paused' : 'Ready');
    } else if (upNext && upNext.id === it.id) {
      b.classList.add('next');
      b.append('Up next');
    } else if (it.played) {
      b.classList.add('done');
      b.innerHTML = icon('check');
      b.title = 'Played';
    } else return null;
    return b;
  }

  // ---- wavy progress ----------------------------------------------------------------------

  const WAVELENGTH = 40;
  const AMPLITUDE = 3;
  const progress = $('progress');
  const wave = $('wave');
  let waveWidth = 0;

  function buildWave() {
    const w = wave.clientWidth;
    if (!w || w === waveWidth) return;
    waveWidth = w;
    const mid = 12;
    const half = WAVELENGTH / 2;
    let wavy = `M0 ${mid}`;
    let flat = `M0 ${mid}`;
    let up = true;
    for (let x = 0; x < w + WAVELENGTH; x += half) {
      wavy += ` Q${x + half / 2} ${up ? mid - AMPLITUDE * 2 : mid + AMPLITUDE * 2} ${x + half} ${mid}`;
      flat += ` Q${x + half / 2} ${mid} ${x + half} ${mid}`;
      up = !up;
    }
    progress.style.setProperty('--wavy', `path("${wavy}")`);
    progress.style.setProperty('--flat', `path("${flat}")`);
    progress.style.setProperty('--wavelength', `${WAVELENGTH}px`);
    updateProgress();
  }
  new ResizeObserver(buildWave).observe(wave);

  let seeking = false;
  function updateProgress() {
    const d = el.duration;
    const valid = isFinite(d) && d > 0 && !!cue.loaded;
    const t = valid ? el.currentTime : 0;
    const p = valid ? Math.min(1, t / d) : 0;
    const w = waveWidth || wave.clientWidth;
    const gap = p > 0 ? 8 : 0;
    const x = p * w;
    $('wave-clip-rect').setAttribute('width', Math.max(0, x));
    $('wave-clip-rect').setAttribute('x', -3);
    const track = $('wave-track');
    const x1 = Math.min(w, x + gap + (p > 0 ? 2 : 2));
    const x2 = w - 8;
    track.setAttribute('x1', x1);
    track.setAttribute('x2', Math.max(x1, x2));
    track.style.opacity = x2 > x1 ? 1 : 0;
    $('wave-stop').setAttribute('cx', w - 2.5);
    $('elapsed').textContent = fmt(t);
    $('remaining').textContent = valid ? `-${fmt(d - t)}` : '0:00';
    if (!seeking) $('seek').value = Math.round(p * 1000);
  }

  let clockRunning = false;
  function startClock() {
    if (clockRunning) return;
    clockRunning = true;
    const tick = () => {
      updateProgress();
      if (cue.state === 'playing' || !el.paused) requestAnimationFrame(tick);
      else clockRunning = false;
    };
    requestAnimationFrame(tick);
  }

  const seek = $('seek');
  seek.addEventListener('pointerdown', () => { seeking = true; });
  seek.addEventListener('pointerup', () => { seeking = false; });
  seek.addEventListener('input', () => {
    if (isFinite(el.duration)) el.currentTime = (seek.value / 1000) * el.duration;
  });

  // ---- volume -----------------------------------------------------------------------------

  const volume = $('volume');
  function renderVolume() {
    const v = settings.muted ? 0 : settings.volume;
    volume.value = v;
    volume.style.setProperty('--fill', `${v * 100}%`);
    $('mute').innerHTML = icon(v === 0 ? 'volumeOff' : 'volume');
    $('mute').setAttribute('aria-label', settings.muted ? 'Unmute' : 'Mute');
    media.master = v;
    media.apply();
  }
  volume.addEventListener('input', () => {
    settings.volume = Number(volume.value);
    settings.muted = false;
    renderVolume();
  });
  volume.addEventListener('change', saveSettings);
  $('mute').addEventListener('click', () => {
    if (settings.volume === 0) settings.volume = 1;
    settings.muted = !settings.muted;
    renderVolume();
    saveSettings();
  });

  // ---- key control: Down / Reset / Up and a row of 11 marks (-5 to 5), like a key controller ----

  const KEY_RANGE = CueController.KEY_RANGE;
  const KEY_SHORTCUTS = { '-': -1, _: -1, '=': 1, '+': 1 };
  const keyInput = $('key');
  const keyShort = (k) => (k ? `Key ${k > 0 ? '+' : ''}${k}` : 'Original key'); // list chip, toasts
  const keyText = (k) => (k ? `${Math.abs(k)} ${Math.abs(k) === 1 ? 'step' : 'steps'} ${k > 0 ? 'up' : 'down'}` : 'Original key');
  const currentKey = () => (cue.loaded && cue.loaded.key) || 0;

  const keyMarks = [];
  for (let k = -KEY_RANGE; k <= KEY_RANGE; k++) {
    const mark = document.createElement('span');
    mark.className = 'key-mark';
    mark.dataset.k = k;
    mark.append(document.createElement('i'), String(k));
    keyMarks.push(mark);
  }
  $('key-marks').replaceChildren(...keyMarks);

  function renderKey() {
    const k = currentKey();
    const on = !!cue.loaded && pitch.ready;
    const bar = $('keybar');
    bar.dataset.key = k;
    bar.classList.toggle('off', !on);
    $('key-value').textContent = pitch.failed ? 'Not available on this PC' : keyText(k);
    keyInput.value = k;
    keyInput.disabled = !on;
    keyInput.setAttribute('aria-valuetext', keyText(k));
    for (const mark of keyMarks) {
      const v = Number(mark.dataset.k);
      mark.classList.toggle('on', v === k);
      // The marks between the original key and the current one light up softly, like a centred slider.
      mark.classList.toggle('fill', v !== k && (k > 0 ? v >= 0 && v < k : v <= 0 && v > k));
    }
    $('key-down').disabled = !on || k <= -KEY_RANGE;
    $('key-up').disabled = !on || k >= KEY_RANGE;
    $('key-reset').disabled = !on || k === 0;
  }

  /** Set the loaded track's key. `key` is the keyboard key that asked, for the clicker chip. */
  function changeKey(next, key) {
    if (!cue.loaded || !pitch.ready) {
      if (key) flashClicker(key, pitch.failed ? 'Key change is not available' : 'Nothing cued');
      return;
    }
    cue.setKey(cue.loaded.id, next);
    if (key) flashClicker(key, keyShort(currentKey()));
  }

  $('key-down').addEventListener('click', () => changeKey(currentKey() - 1));
  $('key-up').addEventListener('click', () => changeKey(currentKey() + 1));
  $('key-reset').addEventListener('click', () => changeKey(0));
  keyInput.addEventListener('input', () => changeKey(Number(keyInput.value)));

  // ---- feedback: stage toast (shows in fullscreen), snackbar, clicker chip ------------------

  let stageToastTimer;
  function stageToast(text) {
    if (!document.fullscreenElement) return;
    const t = $('stage-toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(stageToastTimer);
    stageToastTimer = setTimeout(() => t.classList.remove('show'), 1600);
  }

  let snackTimer;
  function snackbar(text, actionLabel, onAction, ms = 4000) {
    const bar = $('snackbar');
    const btn = $('snackbar-action');
    $('snackbar-text').textContent = text;
    btn.hidden = !actionLabel;
    btn.textContent = actionLabel || '';
    btn.onclick = () => {
      bar.classList.remove('show');
      if (onAction) onAction();
    };
    bar.classList.add('show');
    clearTimeout(snackTimer);
    snackTimer = setTimeout(() => bar.classList.remove('show'), actionLabel ? Math.max(ms, 6000) : ms);
  }

  const KEY_LABEL = {
    PageDown: 'Page Down', PageUp: 'Page Up', ArrowRight: '→', ArrowLeft: '←',
    ArrowDown: '↓', ArrowUp: '↑', ' ': 'Space', Enter: 'Enter',
  };

  function kbd(text) {
    const k = document.createElement('kbd');
    k.textContent = text;
    return k;
  }

  function renderClickerHint() {
    const t = $('clicker-text');
    const { go, back } = settings.clickerKeys;
    t.replaceChildren('Clicker: ', kbd(KEY_LABEL[go] || go), ' play / pause · ', kbd(KEY_LABEL[back] || back), ' back');
  }

  let clickerTimer;
  function flashClicker(key, verb) {
    const box = $('clicker');
    $('clicker-text').replaceChildren(kbd(KEY_LABEL[key] || key), ` ${verb}`);
    box.classList.add('hit');
    clearTimeout(clickerTimer);
    clickerTimer = setTimeout(() => {
      box.classList.remove('hit');
      renderClickerHint();
    }, 1400);
  }

  // ---- the clicker ------------------------------------------------------------------------

  const GO_KEYS = new Set(['PageDown', 'ArrowRight', 'ArrowDown', ' ']);
  const BACK_KEYS = new Set(['PageUp', 'ArrowLeft', 'ArrowUp']);
  let lastClick = -Infinity; // so a click right after launch is never taken for a double-fire

  function clicker(action, key) {
    const now = performance.now();
    if (now - lastClick < 250) return; // some clickers double-fire
    lastClick = now;

    if (key && settings.clickerKeys[action] !== key && key !== ' ') {
      settings.clickerKeys[action] = key;
      saveSettings();
    }

    const before = cue.state;
    if (action === 'go') {
      cue.go();
      const go = $('go');
      go.classList.remove('pulse');
      void go.offsetWidth;
      go.classList.add('pulse');
    } else {
      cue.back();
    }
    const after = cue.state;
    const verb = action === 'back' ? 'Back'
      : after === 'playing' ? (before === 'paused' ? 'Resume' : 'Play')
      : after === 'paused' ? 'Pause'
      : before === 'empty' ? 'Nothing to play yet' : 'End of the list';
    if (key) flashClicker(key, verb);
  }

  window.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const k = e.key;
    if (e.ctrlKey || e.metaKey) {
      if (k.toLowerCase() === 'o') {
        e.preventDefault();
        e.shiftKey ? addFolder() : addFiles();
      }
      return;
    }
    if (e.altKey) return;
    let action = GO_KEYS.has(k) ? 'go' : BACK_KEYS.has(k) ? 'back' : null;
    if (k === 'Enter' && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement)) action = 'go';
    if (!action) {
      if (k in KEY_SHORTCUTS || k === '0') {
        e.preventDefault();
        if (!e.repeat) changeKey(k === '0' ? 0 : currentKey() + KEY_SHORTCUTS[k], k);
      } else if (k === 'f' || k === 'F') {
        e.preventDefault();
        toggleFullscreen();
      } else if (k === 'Escape' && document.fullscreenElement) {
        e.preventDefault();
        document.exitFullscreen();
      }
      return;
    }
    // The clicker wins over whatever has focus (a slider would eat the arrow keys).
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    clicker(action, k);
  }, true);

  if (api) api.onClicker((action, key) => clicker(action, key));

  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => { if (cue.state !== 'playing') cue.go(); });
    ms.setActionHandler('pause', () => { if (cue.state === 'playing') cue.go(); });
    ms.setActionHandler('nexttrack', () => cue.next());
    ms.setActionHandler('previoustrack', () => cue.back());
  }

  // ---- buttons ----------------------------------------------------------------------------

  $('go').addEventListener('click', () => clicker('go'));
  $('prev').addEventListener('click', () => clicker('back'));
  $('next').addEventListener('click', () => cue.next());

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (cue.loaded) stageMedia.requestFullscreen().catch(() => {});
  }
  $('fullscreen').addEventListener('click', toggleFullscreen);
  stageMedia.addEventListener('dblclick', toggleFullscreen);
  document.addEventListener('fullscreenchange', () => {
    const fs = !!document.fullscreenElement;
    const b = $('fullscreen');
    b.innerHTML = icon(fs ? 'fullscreenExit' : 'fullscreen');
    b.setAttribute('aria-label', fs ? 'Leave fullscreen (Esc)' : 'Fullscreen (F)');
    b.title = b.getAttribute('aria-label');
  });

  $('restart').addEventListener('click', () => {
    if (!cue.items.length) return;
    if (cue.state === 'playing' || cue.state === 'paused') {
      snackbar('Stop playback and start over from track 1?', 'Start over', () => cue.restart());
    } else {
      cue.restart();
      snackbar('Back to track 1.');
    }
  });

  $('clear').addEventListener('click', () => {
    if (!cue.items.length) return;
    const snap = cue.snapshot();
    cue.clear();
    snackbar('Playlist cleared.', 'Undo', () => cue.restore(snap));
  });

  // ---- adding tracks ----------------------------------------------------------------------

  const newId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));

  function addItems(list, { quiet = false } = {}) {
    if (!list || !list.length) {
      if (!quiet) snackbar('No audio or video files found there.');
      return;
    }
    cue.add(list.map((it) => ({ ...it, id: newId(), duration: null, played: false, error: false })));
    if (!quiet) snackbar(`Added ${list.length} ${list.length === 1 ? 'track' : 'tracks'}.`);
    probeDurations();
  }

  async function addFiles() {
    if (api) addItems(await api.pickFiles(), { quiet: false });
  }
  async function addFolder() {
    if (api) addItems(await api.pickFolder());
  }
  for (const id of ['add-files', 'empty-files']) $(id).addEventListener('click', addFiles);
  for (const id of ['add-folder', 'empty-folder']) $(id).addEventListener('click', addFolder);

  // Durations for the list, read one file at a time.
  const probe = new Audio();
  probe.preload = 'metadata';
  probe.muted = true;
  let probing = false;
  function readDuration(it) {
    return new Promise((resolve) => {
      const done = (v) => {
        clearTimeout(timer);
        probe.removeEventListener('loadedmetadata', onMeta);
        probe.removeEventListener('error', onErr);
        resolve(v);
      };
      const onMeta = () => done(isFinite(probe.duration) ? probe.duration : 0);
      const onErr = () => done(0);
      const timer = setTimeout(() => done(0), 8000);
      probe.addEventListener('loadedmetadata', onMeta);
      probe.addEventListener('error', onErr);
      probe.src = it.url;
    });
  }
  async function probeDurations() {
    if (probing) return;
    probing = true;
    let todo;
    while ((todo = cue.items.find((i) => i.duration == null && i.error !== 'missing'))) {
      todo.duration = await readDuration(todo);
      scheduleRender();
    }
    probe.removeAttribute('src');
    probing = false;
    persist();
  }

  // ---- list interaction: cue, play now, remove, reorder -----------------------------------

  const tracks = $('tracks');
  const idOf = (node) => node && node.closest('.track') && node.closest('.track').dataset.id;

  tracks.addEventListener('click', (e) => {
    const id = idOf(e.target);
    if (!id) return;
    if (e.target.closest('.remove')) {
      const index = cue.index(id);
      const item = cue.get(id);
      cue.remove(id);
      snackbar(`Removed "${item.name}".`, 'Undo', () => cue.insertAt(item, index));
      return;
    }
    if (e.target.closest('.track-main')) cue.cue(id);
  });
  tracks.addEventListener('dblclick', (e) => {
    const id = idOf(e.target);
    if (id && e.target.closest('.track-main')) cue.playNow(id);
  });

  const DRAG_TYPE = 'application/x-clickplay-track';
  let dragId = null;
  tracks.addEventListener('dragstart', (e) => {
    const li = e.target.closest && e.target.closest('.track');
    if (!li) return;
    dragId = li.dataset.id;
    e.dataTransfer.setData(DRAG_TYPE, dragId);
    e.dataTransfer.effectAllowed = 'move';
    li.classList.add('dragging');
  });
  const clearDropMarks = () => {
    for (const n of tracks.querySelectorAll('.drop-before, .drop-after')) n.classList.remove('drop-before', 'drop-after');
  };
  tracks.addEventListener('dragover', (e) => {
    if (!dragId) return;
    const li = e.target.closest('.track');
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDropMarks();
    if (!li || li.dataset.id === dragId) return;
    const r = li.getBoundingClientRect();
    li.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
  });
  tracks.addEventListener('drop', (e) => {
    if (!dragId) return;
    e.preventDefault();
    e.stopPropagation();
    const li = e.target.closest('.track');
    if (li && li.dataset.id !== dragId) {
      const r = li.getBoundingClientRect();
      const after = e.clientY >= r.top + r.height / 2;
      cue.move(dragId, cue.index(li.dataset.id) + (after ? 1 : 0));
    }
    clearDropMarks();
  });
  tracks.addEventListener('dragend', () => {
    dragId = null;
    clearDropMarks();
    for (const n of tracks.querySelectorAll('.dragging')) n.classList.remove('dragging');
  });

  // Files and folders dropped from Explorer / Finder.
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    $('drop-overlay').classList.add('show');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    if (--dragDepth <= 0) {
      dragDepth = 0;
      $('drop-overlay').classList.remove('show');
    }
  });
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (hasFiles(e)) e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('drop-overlay').classList.remove('show');
    if (!hasFiles(e) || !api) return;
    const paths = [...e.dataTransfer.files].map((f) => api.pathForFile(f)).filter(Boolean);
    addItems(await api.expandPaths(paths));
  });

  // ---- settings dialog --------------------------------------------------------------------

  const dlg = $('settings');
  function syncSettingsForm() {
    $('set-autopause').checked = settings.autoPause;
    $('set-background').checked = settings.backgroundClicker;
    $('set-autoupdate').checked = settings.autoUpdateCheck;
    for (const r of document.querySelectorAll('input[name="fade"]')) r.checked = Number(r.value) === settings.fadeMs;
    for (const r of document.querySelectorAll('input[name="theme"]')) r.checked = r.value === settings.theme;
    const { go, back } = settings.clickerKeys;
    $('bg-sub').textContent = `When another window is in front, ClickPlay still answers your clicker `
      + `(${KEY_LABEL[go] || go} and ${KEY_LABEL[back] || back}, the keys it last sent here). `
      + `Other apps don't get those two keys while it does.`;
  }
  $('open-settings').addEventListener('click', () => {
    syncSettingsForm();
    dlg.showModal();
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) dlg.close(); // a click on the backdrop
  });
  dlg.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'set-autopause') {
      settings.autoPause = t.checked;
      cue.setAutoPause(t.checked);
    } else if (t.id === 'set-background') {
      settings.backgroundClicker = t.checked;
    } else if (t.id === 'set-autoupdate') {
      settings.autoUpdateCheck = t.checked;
    } else if (t.name === 'fade') {
      settings.fadeMs = Number(t.value);
    } else if (t.name === 'theme') {
      settings.theme = t.value;
    }
    saveSettings();
  });

  // ---- updates (like ShizuTalk: GitHub's latest release, at most once a day on its own) ----

  const DAY = 24 * 3600 * 1000;
  const updateBtn = $('check-update');
  const udlg = $('update-dialog');
  let appInfo = { version: '', mode: 'page' };
  let pending = null; // the release on offer: { version, notes }
  let installing = false;

  function newer(remote, local) {
    const parts = (v) => String(v).replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
    const a = parts(remote);
    const b = parts(local);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
    }
    return false;
  }

  function markUpdate(release) {
    pending = release;
    updateBtn.classList.toggle('has-update', !!release);
    const label = release ? `ClickPlay ${release.version} is available` : 'Check for updates';
    updateBtn.title = label;
    updateBtn.setAttribute('aria-label', label);
  }

  async function checkForUpdates({ manual }) {
    if (!api || updateBtn.classList.contains('checking')) return;
    if (manual) updateBtn.classList.add('checking');
    const r = await api.checkUpdate();
    updateBtn.classList.remove('checking');
    if (!r.ok) {
      if (manual) snackbar(`Couldn't check for updates: ${r.error}`);
      return;
    }
    settings.lastUpdateCheck = Date.now();
    settings.latestSeen = r.available ? r.release : null;
    saveSettings();
    if (r.available && (manual || r.release.version !== settings.skippedVersion)) {
      markUpdate(r.release);
      if (manual) openUpdateDialog();
      else snackbar(`ClickPlay ${r.release.version} is available.`, "What's new", openUpdateDialog);
    } else {
      markUpdate(null);
      if (manual) snackbar(`You have the latest version (${r.current}).`);
    }
  }

  const GO_LABEL = { installer: 'Download and install', portable: 'Download', page: 'Open the download page' };
  const HINT = {
    installer: 'ClickPlay closes and the installer opens. Your playlist and settings are kept.',
    portable: 'The new ClickPlay is saved in your Downloads folder. Open it instead of this one.',
    page: 'Opens the release page on GitHub.',
  };

  function setUpdateBusy(busy) {
    installing = busy;
    $('update-go').disabled = busy;
    $('update-later').disabled = busy;
  }

  function openUpdateDialog() {
    if (!pending) return;
    $('update-title').textContent = `ClickPlay ${pending.version} is out`;
    $('update-sub').textContent = `You have ${appInfo.version}.`;
    const list = $('update-notes');
    list.replaceChildren(...(pending.notes || []).map((n) => {
      const li = document.createElement('li');
      li.dir = 'auto';
      li.textContent = n;
      return li;
    }));
    $('update-notes-title').hidden = !list.children.length;
    $('update-go').textContent = GO_LABEL[appInfo.mode] || GO_LABEL.page;
    const hint = $('update-hint');
    hint.classList.remove('error');
    hint.textContent = HINT[appInfo.mode] || HINT.page;
    $('update-progress').hidden = true;
    setUpdateBusy(false);
    if (!udlg.open) udlg.showModal();
  }

  $('update-go').addEventListener('click', async () => {
    setUpdateBusy(true);
    if (appInfo.mode !== 'page') {
      $('update-progress').hidden = false;
      $('update-bar').style.width = '0%';
      $('update-progress-text').textContent = 'Downloading';
    }
    const r = await api.installUpdate();
    if (!r.ok) {
      setUpdateBusy(false);
      $('update-progress').hidden = true;
      const hint = $('update-hint');
      hint.textContent = r.error;
      hint.classList.add('error');
      return;
    }
    if (r.action === 'installing') {
      $('update-progress-text').textContent = 'Opening the installer';
      return; // the app closes
    }
    setUpdateBusy(false);
    udlg.close('done');
    if (r.action === 'saved') snackbar('Saved in Downloads. Close ClickPlay and open the new one.');
  });

  if (api) api.onUpdateProgress((f) => {
    $('update-bar').style.width = `${Math.round(f * 100)}%`;
    $('update-progress-text').textContent = `Downloading ${Math.round(f * 100)}%`;
  });

  udlg.addEventListener('cancel', (e) => { if (installing) e.preventDefault(); });
  udlg.addEventListener('close', () => {
    // "Not now" stops the reminders for this version; a manual check still offers it.
    if (udlg.returnValue === 'later' && pending) {
      settings.skippedVersion = pending.version;
      saveSettings();
      markUpdate(null);
    }
    udlg.returnValue = '';
  });

  updateBtn.addEventListener('click', () => {
    if (pending) openUpdateDialog();
    else checkForUpdates({ manual: true });
  });
  $('settings-check-update').addEventListener('click', () => {
    dlg.close();
    checkForUpdates({ manual: true });
  });

  async function startUpdates() {
    if (!api) return;
    appInfo = await api.appInfo();
    $('app-version').textContent = appInfo.version;
    const seen = settings.latestSeen;
    if (seen && newer(seen.version, appInfo.version) && seen.version !== settings.skippedVersion) markUpdate(seen);
    if (settings.autoUpdateCheck && Date.now() - (settings.lastUpdateCheck || 0) > DAY) {
      setTimeout(() => checkForUpdates({ manual: false }), 3000);
    }
  }

  // ---- persistence ------------------------------------------------------------------------

  let persistTimer;
  function persist() {
    clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      localStorage.setItem('clickplay.session', JSON.stringify(cue.snapshot()));
    }, 300);
  }

  cue.subscribe((reason, detail) => {
    scheduleRender();
    persist();
    if (reason === 'hint') {
      snackbar(detail === 'empty' ? 'Add some tracks first.' : 'End of the list. Press Back or pick a track.');
    } else if (reason === 'failed') {
      snackbar(`Can't play "${detail.name}". Cued the next track instead.`);
    } else if (reason === 'started') stageToast('Playing');
    else if (reason === 'paused') stageToast('Paused');
    else if (reason === 'resumed') stageToast('Playing');
    else if (reason === 'key') {
      if (detail.id === cue.loadedId) pitch.set(detail.key || 0);
      stageToast(keyShort(detail.key || 0));
    }
    else if (reason === 'ended') stageToast(detail === 'list' ? 'End of the list' : `Up next: ${cue.loaded ? cue.loaded.name : ''}`);
    else if (reason === 'upnext') {
      const it = cue.get(cue.upNextId);
      if (it) snackbar(`Up next: "${it.name}".`);
    }
  });

  // ---- start ------------------------------------------------------------------------------

  async function init() {
    saveSettings();
    renderVolume();
    renderClickerHint();
    pitch.init();

    const saved = readJSON('clickplay.session');
    if (saved && Array.isArray(saved.items) && saved.items.length && api) {
      const exists = await api.pathsExist(saved.items.map((i) => i.path));
      saved.items.forEach((it, i) => { it.error = exists[i] ? false : 'missing'; });
    }
    cue.restore(saved || {});
    buildWave();

    if (api) {
      addItems(await api.initialPaths(), { quiet: true });
      api.onOpenPaths(async (paths) => addItems(await api.expandPaths(paths)));
    }
    probeDurations();
    startUpdates();
  }

  init();
})();
