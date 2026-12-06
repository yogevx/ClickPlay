// Update checks against GitHub Releases, modelled on ShizuTalk's: read the latest release, compare
// versions, turn the release notes into a few short lines, and download an asset with its SHA-256
// checked against the digest GitHub publishes for it. No Electron here, so it is unit-tested in node.
const crypto = require('node:crypto');
const fs = require('node:fs');

const REPO = 'yogevx/ClickPlay';
const LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;
const DAY = 24 * 3600 * 1000;

function parts(v) {
  return String(v).trim().replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
}

/** True when `remote` is a later version than `local` (1.10.0 > 1.9.2, v-prefix and -beta ignored). */
function newer(remote, local) {
  const a = parts(remote);
  const b = parts(local);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

const HEX = /\b[0-9a-fA-F]{32,}\b/;
const FINGERPRINT = /([0-9A-Fa-f]{2}:){8,}[0-9A-Fa-f]{2}/;

function technical(item) {
  const t = item.toLowerCase();
  return HEX.test(item) || FINGERPRINT.test(item) || t.includes('sha-256') || t.includes('sha256') || t.startsWith('verify');
}

function skipped(title) {
  const t = title.toLowerCase();
  return t.startsWith('install') || t.startsWith('verify');
}

function plain(text) {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [text](url) -> text
    .replace(/\*\*|__|`/g, '')
    .trim();
}

/** Release notes as sections of bullet points, without the Install and Verify sections. */
function changelog(body) {
  const out = [];
  let title = '';
  let items = [];
  const close = () => {
    if (items.length && !skipped(title)) out.push({ title, items });
    items = [];
  };
  for (const raw of String(body || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#')) {
      close();
      title = line.replace(/^#+/, '').trim();
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      const item = plain(line.slice(2));
      if (item && !technical(item)) items.push(item);
    }
  }
  close();
  return out;
}

/** The first few lines of what changed, for the update window. */
function notes(body, max = 4) {
  return changelog(body).flatMap((s) => s.items).slice(0, max);
}

function parseRelease(json) {
  if (!json || typeof json.tag_name !== 'string' || json.draft || json.prerelease) return null;
  const assets = (Array.isArray(json.assets) ? json.assets : []).map((a) => ({
    name: String(a.name || ''),
    url: String(a.browser_download_url || ''),
    size: Number(a.size) || 0,
    digest: typeof a.digest === 'string' ? a.digest : null,
  }));
  return {
    version: json.tag_name.replace(/^v/i, ''),
    notes: notes(json.body),
    htmlUrl: String(json.html_url || `https://github.com/${REPO}/releases/latest`),
    assets,
  };
}

/** The file to download: the installer for an installed copy, the portable .exe for a portable one. */
function pickAsset(assets, mode) {
  const test = mode === 'portable' ? /portable.*\.exe$/i : /setup.*\.exe$/i;
  return (assets || []).find((a) => test.test(a.name)) || null;
}

/** The latest release, or null when the repository has none yet. Throws on network/HTTP errors. */
async function fetchLatest(fetchImpl, url = LATEST) {
  const res = await fetchImpl(url, { headers: { Accept: 'application/vnd.github+json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(res.status === 403 ? 'GitHub is busy, try again in an hour' : `HTTP ${res.status}`);
  return parseRelease(await res.json());
}

/** Downloads `url` to `file`, reporting progress (0..1), and checks the SHA-256 when one is given. */
async function download(fetchImpl, url, file, { digest = null, size = 0, onProgress = () => {} } = {}) {
  const res = await fetchImpl(url, { headers: { Accept: 'application/octet-stream' } });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length')) || size || 0;
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(file);
  let got = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      got += value.length;
      if (total) onProgress(Math.min(1, got / total));
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  const sha = hash.digest('hex');
  const expected = digest && digest.startsWith('sha256:') ? digest.slice(7).toLowerCase() : null;
  if (expected && sha !== expected) {
    fs.rmSync(file, { force: true });
    throw new Error('The download is damaged (SHA-256 does not match). Try again.');
  }
  onProgress(1);
  return { file, sha256: sha, bytes: got };
}

module.exports = { REPO, LATEST, DAY, newer, changelog, notes, parseRelease, pickAsset, fetchLatest, download };
