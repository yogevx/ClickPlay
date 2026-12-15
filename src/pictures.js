// A picture with the same name as a track, in the same folder (Song.mp3 and Song.jpg), is shown in
// the player. No Electron here, so the unit tests can run it.
const fs = require('node:fs');
const path = require('node:path');

// In order of preference, for a folder that has Song.jpg and Song.png.
const IMAGE = ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp'];

// Windows and macOS names ignore case, and macOS may store Hebrew or accented names decomposed.
const sameName = (s) => s.normalize('NFC').toLowerCase();

/**
 * The picture next to `mediaPath` with the same name, or null.
 * Resolves to { path, mtimeMs }, so a picture replaced under the same name isn't shown from cache.
 */
async function pictureFor(mediaPath, { readdir = fs.promises.readdir, stat = fs.promises.stat } = {}) {
  if (typeof mediaPath !== 'string' || !mediaPath) return null;
  const dir = path.dirname(mediaPath);
  const base = sameName(path.basename(mediaPath, path.extname(mediaPath)));
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  let best = null;
  let rank = IMAGE.length;
  for (const name of names) {
    if (name.startsWith('.')) continue;
    const ext = path.extname(name);
    const r = IMAGE.indexOf(ext.slice(1).toLowerCase());
    if (r < 0 || r >= rank || sameName(path.basename(name, ext)) !== base) continue;
    best = name;
    rank = r;
  }
  if (!best) return null;
  const file = path.join(dir, best);
  try {
    const st = await stat(file);
    return st.isFile() ? { path: file, mtimeMs: st.mtimeMs } : null;
  } catch {
    return null;
  }
}

module.exports = { IMAGE, pictureFor };
