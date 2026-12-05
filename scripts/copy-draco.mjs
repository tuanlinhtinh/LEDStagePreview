// Copies the Draco decoder next to the app so compressed GLB files load without a CDN.
import { cpSync, mkdirSync } from 'node:fs';
const src = 'node_modules/three/examples/jsm/libs/draco/gltf/';
mkdirSync('assets/draco', { recursive: true });
for (const f of ['draco_decoder.wasm', 'draco_wasm_wrapper.js']) cpSync(src + f, 'assets/draco/' + f);
console.log('Draco decoder copied to assets/draco/');
