// Copies SoundTouchJS's AudioWorklet processor into the app: node scripts/vendor-soundtouch.mjs
// The renderer has no bundler, so the self-contained processor file is kept in src/renderer/vendor
// and committed. Run this after updating @soundtouchjs/audio-worklet.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'package.json'));
const pkgDir = path.dirname(require.resolve('@soundtouchjs/audio-worklet/package.json'));
const { version, license } = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
const src = fs.readFileSync(path.join(pkgDir, '.dist', 'soundtouch-processor.js'), 'utf8')
  .replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n');

const out = path.join(root, 'src', 'renderer', 'vendor');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'soundtouch-processor.js'),
  `// SoundTouchJS AudioWorklet processor ${version} (${license}), from @soundtouchjs/audio-worklet.\n`
  + '// Source: https://github.com/cutterbl/SoundTouchJS . Copied by scripts/vendor-soundtouch.mjs.\n'
  + src);
fs.copyFileSync(path.join(pkgDir, 'LICENSE'), path.join(out, 'SOUNDTOUCHJS-LICENSE.txt'));
console.log(`Copied soundtouch-processor.js ${version} to src/renderer/vendor`);
