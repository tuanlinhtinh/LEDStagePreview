// Copies the Draco and Basis (KTX2) decoders next to the app so compressed GLB files load without a CDN.
// Both are fetched only when a model actually uses them.
import { cpSync, mkdirSync } from 'node:fs';
const libs = 'node_modules/three/examples/jsm/libs/';
const copy = (from, to, files) => { mkdirSync(to, { recursive: true }); for (const f of files) cpSync(from + f, to + f); };
copy(libs + 'draco/gltf/', 'assets/draco/', ['draco_decoder.wasm', 'draco_wasm_wrapper.js']);
copy(libs + 'basis/', 'assets/basis/', ['basis_transcoder.js', 'basis_transcoder.wasm']);
console.log('Decoders copied to assets/draco/ and assets/basis/');
