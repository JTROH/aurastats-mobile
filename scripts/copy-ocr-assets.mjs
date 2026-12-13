// Copies the on-device OCR engine (Tesseract.js worker, WASM core and English
// data) from node_modules into public/tesseract/, so the app ships them and the
// scan never has to download them from a CDN. Runs before `dev` and `build`.
// public/tesseract/ is generated: it is in .gitignore.
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'tesseract');

const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));
const tess = pkgDir('tesseract.js');
const core = pkgDir('tesseract.js-core');
const eng = pkgDir('@tesseract.js-data/eng');

// OEM 1 (LSTM only) is what onDeviceOcr.ts asks for, so only the LSTM cores
// and the 4.0.0_best_int data are needed. Both cores ship: the worker picks
// the SIMD one when the device supports it.
const files = [
  [join(tess, 'dist', 'worker.min.js'), 'worker.min.js'],
  [join(tess, 'dist', 'worker.min.js.LICENSE.txt'), 'worker.min.js.LICENSE.txt'],
  [join(core, 'tesseract-core-simd-lstm.wasm.js'), 'core/tesseract-core-simd-lstm.wasm.js'],
  [join(core, 'tesseract-core-lstm.wasm.js'), 'core/tesseract-core-lstm.wasm.js'],
];

// The language data ships unpacked. The Android build unpacks any .gz asset
// and drops the .gz from its name, so a .gz file would be missing there.
// onDeviceOcr.ts sets gzip: false to match.
const langFrom = join(eng, '4.0.0_best_int', 'eng.traineddata.gz');
const langTo = 'lang/eng.traineddata';

rmSync(out, { recursive: true, force: true });
for (const [from, to] of files) {
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(from, dest);
}
mkdirSync(join(out, 'lang'), { recursive: true });
writeFileSync(join(out, langTo), gunzipSync(readFileSync(langFrom)));
console.log(`OCR engine copied to public/tesseract/ (${files.length + 1} files)`);
