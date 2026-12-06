// Unit tests for the update check: node --test test/updates.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const u = require('../src/updates.js');

const BODY = `### What's new
- An **update button** that checks GitHub for the latest release.
- Release notes in the [update window](https://example.com).

### Fixed
- Names in Hebrew line up with the rest of the list.
- Another fix.
- A fifth line that is cut off.

### Install
1. Download \`ClickPlay-Setup-1.1.0.exe\` below.
- This install line is skipped.

### Verify the download
- Installer SHA-256: \`986f64e9de22d4a6c806ff2a5d3d9e3e68ed4ecccaec6b386bff066dfe6d0af1\`
`;

test('newer compares versions numerically and ignores v and -suffixes', () => {
  assert.equal(u.newer('1.10.0', '1.9.2'), true);
  assert.equal(u.newer('v1.1.0', '1.1.0'), false);
  assert.equal(u.newer('1.1', '1.0.9'), true);
  assert.equal(u.newer('1.0.0', '1.1.0'), false);
  assert.equal(u.newer('2.0.0-beta', '1.9.9'), true);
});

test('release notes become short plain lines, without Install and Verify', () => {
  const sections = u.changelog(BODY);
  assert.deepEqual(sections.map((s) => s.title), ["What's new", 'Fixed']);
  assert.deepEqual(u.notes(BODY), [
    'An update button that checks GitHub for the latest release.',
    'Release notes in the update window.',
    'Names in Hebrew line up with the rest of the list.',
    'Another fix.',
  ]);
  assert.deepEqual(u.notes('Full Changelog: v1.0.0...v1.1.0'), []);
});

const ASSETS = [
  { name: 'ClickPlay-1.1.0-portable.exe', browser_download_url: 'https://github.com/x/portable.exe', size: 10, digest: 'sha256:aa' },
  { name: 'ClickPlay-Setup-1.1.0.exe', browser_download_url: 'https://github.com/x/setup.exe', size: 12, digest: 'sha256:bb' },
];

test('a release is parsed and the right file is picked for each kind of install', () => {
  const r = u.parseRelease({ tag_name: 'v1.1.0', body: BODY, html_url: 'https://github.com/yogevx/ClickPlay/releases/tag/v1.1.0', assets: ASSETS });
  assert.equal(r.version, '1.1.0');
  assert.equal(r.notes.length, 4);
  assert.equal(u.pickAsset(r.assets, 'installer').name, 'ClickPlay-Setup-1.1.0.exe');
  assert.equal(u.pickAsset(r.assets, 'portable').name, 'ClickPlay-1.1.0-portable.exe');
  assert.equal(u.pickAsset([], 'installer'), null);
  assert.equal(u.parseRelease({ tag_name: 'v2.0.0', draft: true }), null);
});

const fakeFetch = (status, json) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => json });

test('fetchLatest: no releases yet is null, errors throw', async () => {
  assert.equal(await u.fetchLatest(fakeFetch(404)), null);
  assert.equal((await u.fetchLatest(fakeFetch(200, { tag_name: 'v3.0.0', assets: [] }))).version, '3.0.0');
  await assert.rejects(u.fetchLatest(fakeFetch(500)), /HTTP 500/);
  await assert.rejects(u.fetchLatest(fakeFetch(403)), /busy/);
});

test('download writes the file, reports progress and checks the SHA-256', async () => {
  const payload = crypto.randomBytes(300 * 1024);
  const sha = crypto.createHash('sha256').update(payload).digest('hex');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-length': payload.length });
    res.end(payload);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/setup.exe`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clickplay-dl-'));
  try {
    const progress = [];
    const ok = await u.download(fetch, url, path.join(dir, 'a.exe'), { digest: `sha256:${sha}`, onProgress: (f) => progress.push(f) });
    assert.equal(ok.sha256, sha);
    assert.equal(fs.readFileSync(path.join(dir, 'a.exe')).length, payload.length);
    assert.equal(progress.at(-1), 1);
    assert.ok(progress.length > 1);

    const bad = path.join(dir, 'b.exe');
    await assert.rejects(u.download(fetch, url, bad, { digest: `sha256:${'0'.repeat(64)}` }), /damaged/);
    assert.equal(fs.existsSync(bad), false, 'a damaged download is deleted');
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
