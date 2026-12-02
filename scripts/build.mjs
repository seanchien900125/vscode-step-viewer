import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('dist', { recursive: true });

const notices = await Promise.all([
  readFile('node_modules/three/LICENSE', 'utf8'),
  readFile('node_modules/occt-import-js/dist/license.occt-import-js.txt', 'utf8'),
  readFile('node_modules/occt-import-js/dist/license.occt.txt', 'utf8')
]);

await Promise.all([
  build({
    entryPoints: { viewer: 'src/viewer.mjs', 'step-worker': 'src/step-worker.mjs' },
    outdir: 'dist',
    bundle: true,
    platform: 'browser',
    format: 'iife',
    // The OCCT loader's Node-only branch is never called inside the web worker.
    external: ['path'],
    target: 'chrome120',
    minify: true
  }),
  copyFile('src/viewer.css', 'dist/viewer.css'),
  copyFile('node_modules/occt-import-js/dist/occt-import-js.wasm', 'dist/occt-import-js.wasm'),
  writeFile('dist/THIRD-PARTY-NOTICES.txt',
    `Three.js\nhttps://github.com/mrdoob/three.js/tree/r180\n\n${notices[0]}` +
    `\n\nocct-import-js\nhttps://github.com/kovacsv/occt-import-js/tree/0.0.23\n\n${notices[1]}` +
    `\n\nOpen CASCADE Technology\n${notices[2]}`)
]);
