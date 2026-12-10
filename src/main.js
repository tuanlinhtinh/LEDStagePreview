/*
 * LED Stage Preview — browser previz for LED stage visuals.
 * Three.js (WebGL2): GLB stages with two LED feeds (Main and Live), truss, moving-head beams, lasers,
 * a raymarched volumetric fog pass, an instanced low-poly crowd, bloom, and .LED scene files.
 * Build: npm install && npm run build  (outputs assets/app.js)
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';

const V3 = THREE.Vector3;
// Area lights (the LED spill and custom panels) shine far brighter than their emitters look on screen, so they can
// light the stage. Their mirror reflection must not inherit that: scale only the specular part so a glossy floor
// reflects an LED wall at about the brightness the wall itself shows. Live reflections supply the actual image.
{
  const line = 'reflectedLight.directSpecular += lightColor * fresnel * LTC_Evaluate( normal, viewDir, position, mInv, rectCoords );';
  const chunk = THREE.ShaderChunk.lights_physical_pars_fragment;
  if (chunk.includes(line)) THREE.ShaderChunk.lights_physical_pars_fragment = chunk.replace(line, line.replace(');', ') * 0.075;'));
  else console.warn('LED Stage Preview: area-light specular patch not applied');
}
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const hash = (a, b) => { const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return x - Math.floor(x); };
const rng = seed => { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
const boot = t => { const e = $('#bootMsg'); if (e) e.textContent = t; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const fmtTime = s => { s = Math.max(0, s || 0); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const mb = n => `${(n / 1048576).toFixed(n > 1048576 * 100 ? 0 : 1)} MB`;
const safeName = s => (String(s).replace(/\.[a-z0-9]+$/i, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60)) || 'scene';
const extOf = s => (String(s).match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
const MIME = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' };

/* ================= settings ================= */
const KEY = 'ledstage.v2';
const DEFAULTS = {
  stage: { preset: 'gunmetal', color: '#3a3d44', metal: 0.85, rough: 0.38, reflect: 0.8 },
  led: { bright: 1.15, liveBright: 1.1, spill: 1, fade: 0.6, grid: true, pitch: 320, flipX: false, flipY: false },
  truss: { on: true, style: 'goal', width: 22, height: 11, depth: 8, z: 0, finish: 'silver' },
  rig: { dimmer: 1, speed: 1 },
  glass: { tint: '#dfe9f2', clarity: 0.92, frost: 0.04, reflect: 1.2 },
  groups: null,
  fog: { on: true, density: 0.24, height: 4, noise: 0.65, wind: 0.4, color: '#3a4266', quality: 'med' },
  crowd: { on: true, zoned: false, count: 2600, depth: 24, energy: 0.75, jump: 0.3, bpm: 124, tone: 0.35, sticks: true, smode: 'wave', scolor: '#ff8fa3', sbright: 1.6 },
  view: { bloom: 0.5, exposure: 1, autoRotate: false, quality: 'auto', liveEnv: true }
};
const S = structuredClone(DEFAULTS);
const mergeInto = (t, s) => {
  for (const k in t) {
    if (!s || !(k in s)) continue;
    if (t[k] === null || Array.isArray(t[k]) || Array.isArray(s[k])) { t[k] = Array.isArray(s[k]) ? structuredClone(s[k]) : null; continue; }
    if (t[k] && typeof t[k] === 'object') mergeInto(t[k], s[k]); else if (typeof s[k] === typeof t[k]) t[k] = s[k];
  }
};
let legacyRig = null;   // settings saved before fixture arrays existed (single beams / lasers blocks)
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
  mergeInto(S, saved);
  if (saved && !Array.isArray(saved.groups) && (saved.beams || saved.lasers)) legacyRig = saved;
} catch (e) { /* storage unavailable */ }
let saveTimer = 0;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* ignore */ } }, 400); };
const getK = p => p.split('.').reduce((o, k) => o?.[k], S);
const setK = (p, v) => { const ks = p.split('.'), last = ks.pop(); ks.reduce((o, k) => o[k], S)[last] = v; };

/* ================= renderer ================= */
const view = $('#view');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', stencil: false });
} catch (e) {
  window.__bootErr('WebGL2 is not available here. Try a recent Chrome, Edge, Firefox or Safari with hardware acceleration on.');
  throw e;
}
renderer.setClearColor(0x040306, 1);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
view.appendChild(renderer.domElement);
const maxAniso = renderer.capabilities.getMaxAnisotropy();
const DPR = Math.min(window.devicePixelRatio || 1, 2);
let renderScale = DPR > 1.4 ? 0.75 : 1;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030205);
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 600);
camera.position.set(0, 4.5, 27);
const controls = new OrbitControls(camera, renderer.domElement);
Object.assign(controls, { enableDamping: true, dampingFactor: 0.08, screenSpacePanning: true, minDistance: 1.2, maxDistance: 200, maxPolarAngle: Math.PI * 0.497, autoRotateSpeed: 0.5 });
controls.target.set(0, 4.4, -4.5);

const U = { time: { value: 0 }, noise: { value: null }, wind: { value: new V3() }, haze: { value: 1 }, noiseAmt: { value: 0.6 } };

function makeNoise3D(N) {
  const data = new Uint8Array(N * N * N), r = rng(1337);
  const octs = [[4, 0.55], [8, 0.3], [16, 0.15]].map(([P, a]) => { const L = new Float32Array(P * P * P); for (let i = 0; i < L.length; i++) L[i] = r(); return { P, a, L }; });
  const sm = t => t * t * (3 - 2 * t);
  let i = 0;
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0;
    for (const { P, a, L } of octs) {
      const fx = x / N * P, fy = y / N * P, fz = z / N * P;
      const x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
      const tx = sm(fx - x0), ty = sm(fy - y0), tz = sm(fz - z0);
      const x1 = (x0 + 1) % P, y1 = (y0 + 1) % P, z1 = (z0 + 1) % P;
      const g = (a1, b1, c1) => L[a1 + P * (b1 + P * c1)];
      const c00 = lerp(g(x0, y0, z0), g(x1, y0, z0), tx), c10 = lerp(g(x0, y1, z0), g(x1, y1, z0), tx);
      const c01 = lerp(g(x0, y0, z1), g(x1, y0, z1), tx), c11 = lerp(g(x0, y1, z1), g(x1, y1, z1), tx);
      v += lerp(lerp(c00, c10, ty), lerp(c01, c11, ty), tz) * a;
    }
    data[i++] = clamp(((v - 0.5) * 2.3 + 0.5) * 255, 0, 255);
  }
  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RedFormat; tex.type = THREE.UnsignedByteType;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1; tex.needsUpdate = true;
  return tex;
}

/* ================= shaders ================= */
const FS_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const HSV = `vec3 hsv(vec3 c){ vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0); return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }`;

const LED_FRAG = `
uniform sampler2D uMapA, uMapB; uniform float uMix, uBright, uGrid; uniform vec2 uRes, uFlip;
varying vec2 vUv;
void main(){
  vec2 uv = vUv;
  uv.x = mix(uv.x, 1.0 - uv.x, uFlip.x); uv.y = mix(uv.y, 1.0 - uv.y, uFlip.y);
  vec3 c = mix(texture2D(uMapA, uv).rgb, texture2D(uMapB, uv).rgb, uMix);
  vec2 p = uv * uRes; vec2 w = fwidth(p);
  float fade = clamp(1.0 - max(w.x, w.y) * 1.4, 0.0, 1.0) * uGrid;
  float d = length(fract(p) - 0.5);
  float dotm = 1.0 - smoothstep(0.26, 0.47, d);
  c *= mix(1.0, dotm * 1.85 + 0.04, fade);
  gl_FragColor = vec4(c * uBright, 1.0);
}`;

const DEMO_FRAG = `
uniform float uT; uniform int uMode; varying vec2 vUv;
${HSV}
float h1(float n){ return fract(sin(n * 91.345) * 47453.5453); }
void main(){
  vec2 uv = vUv;               // row 0 of the target is the top of the picture (glTF UV convention)
  float yb = 1.0 - uv.y;       // height from the bottom
  vec2 p = (uv - 0.5) * vec2(16.0 / 9.0, 1.0);
  float t = uT; vec3 col = vec3(0.0);
  if (uMode == 0) {
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      float c = 0.2 + fi * 0.13 + 0.07 * sin(uv.x * (3.0 + fi) + t * (0.6 + fi * 0.15)) + 0.04 * sin(uv.x * 11.0 - t * 1.3 + fi);
      float d = abs(yb - c);
      float band = exp(-d * d * (260.0 - fi * 30.0)) + 0.32 * exp(-d * d * 22.0);
      col += hsv(vec3(fract(0.55 + fi * 0.09 + uv.x * 0.25 + t * 0.03), 0.75, 1.0)) * band * (0.95 - fi * 0.1);
    }
    col += vec3(0.03, 0.01, 0.07) * (0.6 + yb);
  } else if (uMode == 1) {
    float n = 40.0; float id = floor(uv.x * n); float fx = fract(uv.x * n);
    float e = 0.5 + 0.5 * sin(t * 2.2 + id * 0.45) * sin(t * 1.1 - id * 0.17);
    float kick = pow(0.5 + 0.5 * sin(t * 6.2832 * 2.066), 8.0);
    float h = clamp(0.12 + 0.6 * e * e + 0.26 * kick * (1.0 - abs(id / n - 0.5) * 1.6) + 0.05 * h1(id + floor(t * 12.0)), 0.0, 0.95);
    float inBar = step(0.12, fx) * step(fx, 0.88);
    float bar = step(yb, h) * inBar * step(0.3, fract(yb * 36.0));
    col = hsv(vec3(fract(0.62 - yb * 0.55 + t * 0.02), 0.85, 1.0)) * bar;
    col += vec3(1.0) * step(abs(yb - h - 0.025), 0.006) * inBar;
    col += vec3(0.03, 0.01, 0.06);
  } else if (uMode == 2) {
    float r = length(p); float a = atan(p.y, p.x);
    float z = 0.35 / max(r, 0.02) + t * 1.2;
    float ring = smoothstep(0.38, 0.5, abs(fract(z) - 0.5));
    float spokes = pow(0.5 + 0.5 * cos(a * 6.0 + t * 0.8 + z * 0.6), 6.0);
    col = hsv(vec3(fract(z * 0.08 + t * 0.04), 0.8, 1.0)) * (ring * 1.2 + spokes * 0.35) * smoothstep(0.02, 0.3, r);
    col += hsv(vec3(fract(t * 0.05 + 0.5), 0.6, 1.0)) * exp(-r * r * 40.0) * 0.6;
  } else {
    // Live cam: a performer silhouette in a follow spot with stage bokeh behind
    vec2 P = vec2(p.x, -p.y);
    col = mix(vec3(0.015, 0.01, 0.03), vec3(0.10, 0.035, 0.08), smoothstep(0.6, -0.5, P.y));
    vec2 sp = P - vec2(0.0, 0.02);
    col += vec3(1.0, 0.58, 0.38) * exp(-dot(sp, sp) * 6.0) * 0.6;
    for (int i = 0; i < 14; i++) {
      float fi = float(i);
      vec2 c = vec2(fract(h1(fi * 3.1) + t * 0.01 * (0.5 + h1(fi))) * 1.9 - 0.95, 0.12 + 0.36 * h1(fi * 7.7));
      float r = 0.03 + 0.06 * h1(fi * 5.3);
      float disk = smoothstep(r, r * 0.8, length(P - c));
      col += hsv(vec3(fract(0.5 + h1(fi * 2.1) * 0.4 + t * 0.01), 0.6, 1.0)) * disk * (0.12 + 0.2 * h1(fi * 9.1)) * (0.75 + 0.25 * sin(t * 1.7 + fi));
    }
    vec2 o = P - vec2(sin(t * 1.3) * 0.025, 0.0);
    float head = length(o - vec2(0.0, 0.2)) - 0.058;
    vec2 bq = abs(o - vec2(0.0, -0.22)) - vec2(0.08, 0.3);
    float body = length(max(bq, 0.0)) + min(max(bq.x, bq.y), 0.0) - 0.05;
    vec2 a0 = vec2(0.09, 0.07), a1 = vec2(0.21, 0.24 + 0.06 * sin(t * 2.1));
    vec2 pa = o - a0, ba = a1 - a0;
    float arm = length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - 0.028;
    float sil = min(min(head, body), arm);
    col = mix(col, vec3(0.0), smoothstep(0.004, -0.002, sil));
    col += vec3(1.0, 0.75, 0.55) * smoothstep(0.012, 0.0, abs(sil)) * 0.9;
  }
  gl_FragColor = vec4(pow(max(col, 0.0), vec3(2.2)), 1.0);
}`;

const AVG_FRAG = `
uniform sampler2D uA, uB; uniform float uMix;
void main(){
  vec3 s = vec3(0.0);
  for (int y = 0; y < 6; y++) for (int x = 0; x < 8; x++) {
    vec2 q = (vec2(float(x), float(y)) + 0.5) / vec2(8.0, 6.0);
    s += mix(textureLod(uA, q, 4.0).rgb, textureLod(uB, q, 4.0).rgb, uMix);
  }
  gl_FragColor = vec4(sqrt(clamp(s / 48.0, 0.0, 1.0)), 1.0);
}`;

const BEAM_VERT = `
uniform float uLen;
attribute vec3 aColor; attribute float aInt;
varying vec3 vW; varying vec3 vN; varying vec3 vC; varying float vA; varying float vI;
void main(){
  mat4 m = modelMatrix * instanceMatrix;
  vec4 w = m * vec4(position, 1.0);
  vW = w.xyz; vA = clamp(-position.y / uLen, 0.0, 1.0);
  vN = normalize(mat3(m) * normalize(vec3(position.x, 0.0, position.z) + 1e-5));
  vC = aColor; vI = aInt;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const BEAM_FRAG = `
precision highp sampler3D;
uniform sampler3D uNoise; uniform float uTime, uHaze, uNoiseAmt; uniform vec3 uWind;
varying vec3 vW; varying vec3 vN; varying vec3 vC; varying float vA; varying float vI;
void main(){
  vec3 V = normalize(cameraPosition - vW);
  float f = abs(dot(normalize(vN), V));
  float along = pow(1.0 - vA, 1.7) * (1.0 + 2.2 * exp(-vA * 12.0));
  float n = texture(uNoise, vW * 0.06 + uWind * uTime).r;
  float n2 = texture(uNoise, vW * 0.17 - uWind * uTime * 1.7).r;
  float dust = mix(1.0, (n * 0.7 + n2 * 0.5) * 1.55, uNoiseAmt);
  float k = f * f * along * dust * vI * uHaze * 0.32;
  k *= smoothstep(0.6, 4.0, length(cameraPosition - vW));   // inside or right next to a beam: fade the nearby cone wall
  if (k < 0.0004) discard;
  gl_FragColor = vec4(vC * k, 1.0);
}`;

const GLOW_VERT = `
attribute vec3 aPos; attribute vec3 aDir; attribute vec3 aColor; attribute float aInt;
uniform float uSize;
varying vec2 vUv; varying vec3 vC; varying float vI;
void main(){
  vec3 p = aPos + aDir * 0.06;
  float f = max(dot(aDir, normalize(cameraPosition - p)), 0.0);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float near = smoothstep(0.5, 3.0, length(mv.xyz));
  mv.xyz += normalize(-mv.xyz) * 0.3;
  mv.xy += position.xy * uSize * (0.45 + 1.8 * pow(f, 5.0));
  vUv = position.xy; vC = aColor; vI = aInt * (0.35 + 1.9 * pow(f, 8.0)) * near;
  gl_Position = projectionMatrix * mv;
}`;
const GLOW_FRAG = `
varying vec2 vUv; varying vec3 vC; varying float vI;
void main(){
  float d = length(vUv);
  float g = (exp(-d * d * 10.0) * 1.6 + exp(-d * d * 2.5) * 0.25) * smoothstep(1.0, 0.7, d);
  if (g * vI < 0.002) discard;
  gl_FragColor = vec4(vC * g * vI, 1.0);
}`;

const SPOT_VERT = `
attribute vec3 aPos; attribute vec2 aAxis; attribute vec2 aSize; attribute vec3 aColor; attribute float aInt;
varying vec2 vUv; varying vec3 vC; varying float vI;
void main(){
  vec3 ax = vec3(aAxis.x, 0.0, aAxis.y), bx = vec3(-aAxis.y, 0.0, aAxis.x);
  vec3 p = aPos + ax * position.x * aSize.x + bx * position.y * aSize.y;
  vUv = position.xy; vC = aColor; vI = aInt;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const SPOT_FRAG = `
varying vec2 vUv; varying vec3 vC; varying float vI;
void main(){
  float d = length(vUv);
  float g = (smoothstep(1.0, 0.55, d) * 0.6 + exp(-d * d * 4.0) * 0.4) * step(d, 1.0);
  if (g * vI < 0.001) discard;
  gl_FragColor = vec4(vC * g * vI, 1.0);
}`;

const LASER_VERT = `
attribute vec3 aStart; attribute vec3 aDir; attribute float aLen; attribute vec3 aColor; attribute float aInt;
uniform float uWidth, uPix;
varying float vX; varying float vA; varying vec3 vC; varying float vE; varying vec3 vW;
void main(){
  vec3 p = aStart + aDir * (position.y * aLen);
  vec3 toC = cameraPosition - p; float dist = max(length(toC), 1e-3);
  vec3 side = cross(aDir, toC / dist); float sl = length(side);
  side = sl > 1e-4 ? side / sl : vec3(1.0, 0.0, 0.0);
  float w = max(uWidth, dist * uPix * 1.7);
  vec3 wp = p + side * position.x * w * 7.0;
  vX = position.x * 7.0; vA = position.y; vC = aColor; vW = wp;
  vE = aInt * max(uWidth / w, 0.3);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const LASER_FRAG = `
precision highp sampler3D;
uniform sampler3D uNoise; uniform float uTime, uHaze, uNoiseAmt; uniform vec3 uWind;
varying float vX; varying float vA; varying vec3 vC; varying float vE; varying vec3 vW;
void main(){
  float core = exp(-vX * vX * 6.0);
  float glow = exp(-abs(vX) * 1.3) * 0.16;
  float n = texture(uNoise, vW * 0.07 + uWind * uTime).r;
  float dust = mix(1.0, n * 1.8, uNoiseAmt * 0.8);
  float fade = (1.0 - vA * 0.55) * smoothstep(0.0, 0.004, vA);
  float k = (core * 2.4 + glow) * vE * uHaze * dust * fade;
  k *= smoothstep(0.25, 2.0, length(cameraPosition - vW));  // a laser passing right by the camera
  if (k < 0.002) discard;
  gl_FragColor = vec4(vC * k, 1.0);
}`;

/* Crowd parts: 0 torso+neck, 1 head, 2 left upper arm, 3 right upper arm, 4 light stick (right hand),
   5 left forearm+hand, 6 right forearm+hand, 7 legs+feet. Arms bend at shoulder and elbow on the GPU. */
const CROWD_VERT = `
attribute float aPart; attribute vec4 aOff; attribute vec4 aRnd;
uniform float uTime, uEnergy, uJump, uBpm, uSticks, uSMode;
uniform vec3 uSColor, uLed;
varying vec3 vN; varying vec3 vW; varying float vPart; varying vec3 vStick; varying float vShade;
${HSV}
mat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rotZ(float a){ float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
mat3 rotY(float a){ float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
bool isPart(float k){ return abs(aPart - k) < 0.5; }
void main(){
  float ph = aRnd.x * 6.2831853;
  float beat = uTime * uBpm / 60.0 * 6.2831853 + ph * 0.3;
  float en = uEnergy * (0.55 + 0.45 * aRnd.z);
  vec3 p = position; vec3 n = normal;
  if (aPart > 1.5 && aPart < 6.5) {
    float side = (isPart(3.0) || isPart(4.0) || isPart(6.0)) ? 1.0 : -1.0;
    vec3 sh = vec3(side * 0.2, 1.42, 0.0), el = vec3(side * 0.215, 1.135, 0.0);
    float raise, roll, bend;
    if (side > 0.0) {
      raise = mix(0.18, 2.75, smoothstep(0.05, 0.55, en)) + sin(beat) * 0.14 * en;
      roll = sin(beat * 0.5 + ph) * 0.5 * en;
      bend = mix(0.12, 0.45, 0.5 + 0.5 * sin(beat + ph));
    } else {
      float up = step(0.45, aRnd.w);
      float pump = 0.5 + 0.5 * sin(beat + 1.3);
      raise = mix(0.1, mix(0.45, 2.25, up), smoothstep(0.1, 0.7, en)) + pump * 0.35 * en * up;
      roll = 0.0;
      bend = mix(0.25, mix(0.5, 1.15 - 0.85 * pump, up), smoothstep(0.1, 0.7, en));
    }
    if (aPart > 3.5) { mat3 Re = rotX(-bend); p = Re * (p - el) + el; n = Re * n; }
    mat3 R = rotZ(roll) * rotX(-raise);
    p = R * (p - sh) + sh; n = R * n;
    if (isPart(4.0) && uSticks < 0.5) p = sh;
  }
  float hop = max(0.0, sin(beat)) * uJump * en * 0.35;
  p.x += sin(beat * 0.5 + ph) * 0.025 * en * clamp(p.y - 0.9, 0.0, 1.0);
  p *= aRnd.y; p.y += hop;
  mat3 Ry = rotY(aOff.w);
  vec3 w = Ry * p + aOff.xyz;
  vN = Ry * n; vW = w; vPart = aPart; vShade = 0.72 + 0.56 * fract(aRnd.w * 7.31);
  vec3 sc = uSColor;
  if (uSMode > 0.5 && uSMode < 1.5) { float wv = 0.5 + 0.5 * sin(aOff.z * 0.5 - uTime * 4.0 + aOff.x * 0.05); sc = uSColor * (0.25 + 0.75 * wv * wv); }
  else if (uSMode > 1.5 && uSMode < 2.5) sc = hsv(vec3(fract(aOff.x * 0.02 + aOff.z * 0.012 - uTime * 0.12), 0.85, 1.0));
  else if (uSMode > 2.5 && uSMode < 3.5) sc = uLed / max(max(uLed.r, max(uLed.g, uLed.b)), 1e-3);
  else if (uSMode > 3.5) sc = hsv(vec3(aRnd.w, 0.8, 1.0));
  vStick = sc;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;
const CROWD_FRAG = `
#define MAX_AL 8
uniform vec3 uLedLight, uAmb, uStageDir; uniform float uSBright, uTone;
uniform vec3 uAPos[MAX_AL], uADir[MAX_AL], uACol[MAX_AL]; uniform int uACount;
varying vec3 vN; varying vec3 vW; varying float vPart; varying vec3 vStick; varying float vShade;
void main(){
  if (vPart > 3.5 && vPart < 4.5) { gl_FragColor = vec4(vStick * uSBright, 1.0); return; }
  vec3 N = normalize(vN); vec3 V = normalize(cameraPosition - vW);
  float d = dot(N, uStageDir);
  float wrap = max((d + 0.35) / 1.35, 0.0);
  float rim = pow(1.0 - abs(dot(N, V)), 3.0);
  vec3 albedo = vec3(uTone) * vShade * (vPart > 6.5 ? 0.8 : 1.0);
  vec3 col = albedo * (uAmb * (0.25 + 0.3 * (N.y * 0.5 + 0.5)) + uLedLight * wrap);
  col += (uLedLight * 0.14 + uAmb * 0.04) * rim * (0.4 + max(d, 0.0));
  // custom area lights: soft wrapped diffuse from each panel, falling off with distance
  for (int i = 0; i < MAX_AL; i++) {
    if (i >= uACount) break;
    vec3 L = uAPos[i] - vW; float d2 = max(dot(L, L), 1e-3); vec3 l = L * inversesqrt(d2);
    float emit = max(dot(-l, uADir[i]), 0.0), recv = max((dot(N, l) + 0.3) / 1.3, 0.0);
    col += uACol[i] * emit * (albedo * recv + rim * 0.12) / (d2 + 1.5);
  }
  col += vStick * uSBright * 0.02 * albedo * smoothstep(1.0, 1.9, vW.y);
  gl_FragColor = vec4(col, 1.0);
}`;

const FOG_FRAG = `
precision highp sampler3D;
uniform sampler2D tDepth; uniform sampler3D uNoise;
uniform mat4 uInvProj, uCamWorld; uniform vec3 uCamPos;
uniform float uTime, uDensity, uHeight, uMaxDist, uNoiseAmt, uNoiseScale, uLedPower;
uniform vec3 uWind, uFogColor, uLedColor, uLedPos; uniform int uSteps;
varying vec2 vUv;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main(){
  float d = texture2D(tDepth, vUv).x;
  vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); vp /= vp.w;
  vec3 wp = (uCamWorld * vp).xyz;
  vec3 rd = wp - uCamPos; float dist = length(rd); rd /= max(dist, 1e-4);
  if (d >= 0.99999) dist = uMaxDist;
  dist = min(dist, uMaxDist);
  float top = uHeight * 4.0, t0 = 0.0, t1 = dist;
  if (abs(rd.y) > 1e-4) {
    float ta = -uCamPos.y / rd.y, tb = (top - uCamPos.y) / rd.y;
    t0 = max(t0, min(ta, tb)); t1 = min(t1, max(ta, tb));
  } else if (uCamPos.y > top || uCamPos.y < 0.0) t1 = -1.0;
  if (t1 <= t0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float st = (t1 - t0) / float(uSteps);
  float j = ign(gl_FragCoord.xy);
  float T = 1.0; vec3 L = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    if (i >= uSteps) break;
    vec3 p = uCamPos + rd * (t0 + (float(i) + j) * st);
    float dens = uDensity * exp(-max(p.y, 0.0) / uHeight);
    float n = texture(uNoise, p * uNoiseScale + uWind * uTime).r * 0.65 + texture(uNoise, p * uNoiseScale * 2.7 - uWind * uTime * 1.3).r * 0.35;
    dens *= max(0.0, mix(1.0, (n - 0.2) * 2.1, uNoiseAmt));
    vec3 lp = p - uLedPos;
    vec3 light = uFogColor + uLedColor * uLedPower / (1.0 + dot(lp, lp) * 0.018);
    float a = dens * st;
    L += T * light * a;
    T *= exp(-a);
    if (T < 0.02) break;
  }
  gl_FragColor = vec4(L, T);
}`;
const COMP_FRAG = `
#include <packing>
uniform sampler2D tScene, tFog, tDepth; uniform vec2 uHalf; uniform float uNear, uFar, uOn;
varying vec2 vUv;
float lin(float d){ return -perspectiveDepthToViewZ(d, uNear, uFar); }
void main(){
  vec4 sc = texture2D(tScene, vUv);
  if (any(isnan(sc)) || any(isinf(sc))) sc = vec4(0.0, 0.0, 0.0, 1.0);
  // Highlights above 3 roll off smoothly toward 9 (hue kept), so a few extreme pixels (a mirror-like sparkle, a flash
  // up close) can't feed bloom enough energy to wash out the whole frame.
  float lum = dot(sc.rgb, vec3(0.2126, 0.7152, 0.0722));
  if (lum > 3.0) sc.rgb *= (3.0 + (lum - 3.0) / (1.0 + (lum - 3.0) / 6.0)) / lum;
  sc.rgb = min(sc.rgb, vec3(16.0));
  if (uOn < 0.5) { gl_FragColor = sc; return; }
  float zc = lin(texture2D(tDepth, vUv).x);
  vec2 p = vUv * uHalf - 0.5; vec2 i0 = floor(p); vec2 f = p - i0;
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
    vec2 q = (i0 + vec2(float(x), float(y)) + 0.5) / uHalf;
    float zq = lin(texture2D(tDepth, q).x);
    float wb = (x == 0 ? 1.0 - f.x : f.x) * (y == 0 ? 1.0 - f.y : f.y);
    float w = wb / (1e-3 + abs(zc - zq) / max(zc, 1e-3) * 40.0) + 1e-6;
    acc += texture2D(tFog, q) * w; ws += w;
  }
  vec4 fog = acc / ws;
  if (any(isnan(fog))) fog = vec4(0.0, 0.0, 0.0, 1.0);
  gl_FragColor = vec4(sc.rgb * fog.a + fog.rgb, sc.a);
}`;

/* Light meshes: an unlit emissive material whose pattern runs per object (flicker, chase by order)
   or across space along one axis (sweep, wave), so a single long mesh can chase too. */
const LIGHT_VERT = `
varying vec3 vW; varying vec3 vN;
void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`;
const LIGHT_FRAG = `
uniform float uT, uBeat, uInt, uBase, uCount, uIdx, uPreset, uCMode, uAxis, uMin, uMax;
uniform vec3 uColA, uColB, uLed;
varying vec3 vW; varying vec3 vN;
${HSV}
float h1(float n){ return fract(sin(n * 91.345) * 47453.5453); }
void main(){
  float ap = uAxis < 0.5 ? vW.x : (uAxis < 1.5 ? vW.y : vW.z);
  float sp = clamp((ap - uMin) / max(uMax - uMin, 1e-3), 0.0, 1.0);
  float o = uCount > 1.0 ? uIdx / (uCount - 1.0) : 0.0;
  int P = int(uPreset + 0.5);
  float k = 1.0;
  if (P == 1) k = h1(uIdx * 17.3 + floor(uT * 9.0)) > 0.42 ? 0.75 + 0.25 * h1(uIdx * 3.1 + floor(uT * 31.0)) : 0.06;
  else if (P == 2) { float d = abs(o - fract(uT * 0.6)); d = min(d, 1.0 - d); k = exp(-d * d * (uCount > 2.0 ? 60.0 : 8.0)); }
  else if (P == 3) { float d = sp - fract(uT * 0.5); d -= floor(d + 0.5); k = exp(-d * d * 90.0); }
  else if (P == 4) { k = 0.5 + 0.5 * sin(uT * 3.0 - sp * 12.0); k *= k; }
  else if (P == 5) k = 0.15 + 0.85 * (0.5 + 0.5 * sin(uT * 2.2 + o * 1.5));
  else if (P == 6) k = fract(uT * 5.0) < 0.15 ? 1.4 : 0.0;
  else if (P == 7) k = exp(-fract(uBeat) * 5.0);
  int C = int(uCMode + 0.5);
  vec3 c = uColA;
  if (C == 1) c = mod(uIdx, 2.0) < 0.5 ? uColA : uColB;
  else if (C == 2) c = hsv(vec3(fract(o * 0.8 + sp * 0.6 + uT * 0.08), 0.9, 1.0));
  else if (C == 3) { float m = mod(floor(uT * 0.5) + uIdx, 3.0); c = m < 0.5 ? vec3(1.0, 0.12, 0.15) : (m < 1.5 ? vec3(0.12, 1.0, 0.3) : vec3(0.15, 0.35, 1.0)); }
  else if (C == 4) c = uLed / max(max(uLed.r, max(uLed.g, uLed.b)), 1e-3);
  float facing = 0.7 + 0.3 * abs(dot(normalize(vN), normalize(cameraPosition - vW)));
  gl_FragColor = vec4(c * (uBase * 0.06 + k * uInt * facing), 1.0);
}`;

/* Pyro: stateless GPU particles. Each particle cycles with its own lifetime; it is drawn only when its
   emitter was firing at the moment it would have been born, so bursts keep living after the cue ends.
   KIND 0 flame, 1 smoke (CO2 jet), 2 sparks (fountain), 3 confetti. */
const PYRO_VERT = `
attribute vec3 aOrigin; attribute vec3 aUp; attribute vec4 aSeed; attribute float aEm;
uniform float uTime, uPhase, uPreset, uInterval, uBurst, uBeat, uCount, uCueT, uCueChase, uHeight, uInt, uCMode;
uniform vec3 uColA, uColB, uLight, uAmb;
varying vec2 vUv; varying vec3 vC; varying float vA; varying vec3 vW;
${HSV}
float hh(float n){ return fract(sin(n * 91.345) * 47453.5453); }
float fire(float e, float t){
  float tt = t - uPhase, on = 0.0;
  int P = int(uPreset + 0.5);
  if (P == 0) on = step(mod(tt, uInterval), uBurst);
  else if (P == 1) on = step(mod(tt - (uCount > 1.0 ? e / (uCount - 1.0) * uInterval * 0.5 : 0.0), uInterval), uBurst);
  else if (P == 2) on = step(mod(tt, uBeat), min(uBurst, uBeat * 0.5));
  else if (P == 3) on = step(0.5, hh(e * 13.1 + floor(tt / uInterval) * 7.7)) * step(mod(tt, uInterval), uBurst);
  else if (P == 4) on = 1.0;
  float ct = t - uCueT - uCueChase * e * 0.15;
  return max(on, step(0.0, ct) * step(ct, uBurst));
}
vec3 tint(vec3 nat, float e, float s){
  int C = int(uCMode + 0.5);
  if (C == 0) return nat;
  float l = dot(nat, vec3(0.3, 0.55, 0.15));
  vec3 c = C == 1 ? uColA : (C == 2 ? (mod(e, 2.0) < 0.5 ? uColA : uColB) : hsv(vec3(fract(s + uTime * 0.05), 0.85, 1.0)));
  return c * l * 1.25;
}
mat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 rotY(float a){ float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
void main(){
  vec3 up = normalize(aUp);
  vec3 ax = normalize(cross(up, abs(up.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 az = cross(up, ax);
  float ang = aSeed.y * 6.2831853;
  vec3 lr = ax * cos(ang) + az * sin(ang);
  vUv = position.xy; vC = vec3(0.0); vA = 0.0; vW = aOrigin;
  float L, age, f, on;
  vec4 mv;
#if KIND == 0
  L = 0.9 * (0.75 + 0.5 * aSeed.w); age = mod(uTime + aSeed.x * L, L); f = age / L; on = fire(aEm, uTime - age);
  float H = uHeight * (0.85 + 0.3 * aSeed.z);
  vec3 p = aOrigin + up * H * (1.0 - (1.0 - f) * (1.0 - f)) + lr * aSeed.z * (0.05 + f * 0.65) + vec3(0.0, f * f * 0.6, 0.0);
  p += vec3(sin(uTime * 9.0 + aSeed.x * 40.0), 0.0, cos(uTime * 8.0 + aSeed.y * 40.0)) * 0.07 * f;
  float size = (0.2 + f * 0.85) * (0.6 + uHeight * 0.08);
  vec3 nat = f < 0.14 ? mix(vec3(1.0, 0.85, 0.5) * 2.2, vec3(1.0, 0.4, 0.07) * 1.5, f / 0.14) : mix(vec3(1.0, 0.4, 0.07) * 1.5, vec3(0.45, 0.06, 0.02) * 0.8, smoothstep(0.14, 0.75, f));
  vC = tint(nat, aEm, aSeed.x); vA = on * (1.0 - smoothstep(0.5, 1.0, f)) * uInt * 0.38;
  mv = viewMatrix * vec4(p, 1.0); mv.xy += position.xy * size;
#elif KIND == 1
  L = 2.8 * (0.8 + 0.4 * aSeed.w); age = mod(uTime + aSeed.x * L, L); f = age / L; on = fire(aEm, uTime - age);
  vec3 p = aOrigin + up * uHeight * (1.0 - exp(-age * 2.6)) + lr * (0.08 + sqrt(f) * 1.5) * (0.4 + aSeed.z) + vec3(0.25, 0.3, 0.15) * age;
  float size = (0.3 + sqrt(f) * 2.0) * (0.7 + uHeight * 0.05);
  vC = tint(vec3(0.92, 0.94, 0.98), aEm, aSeed.x) * (uAmb * 0.8 + uLight * 0.7 + 0.1);
  vA = on * smoothstep(0.0, 0.06, f) * pow(1.0 - f, 1.6) * 0.42 * uInt;
  vW = p;
  mv = viewMatrix * vec4(p, 1.0); mv.xy += position.xy * size;
#elif KIND == 2
  L = 1.6 * (0.7 + 0.6 * aSeed.w); age = mod(uTime + aSeed.x * L, L); f = age / L; on = fire(aEm, uTime - age);
  vec3 vel0 = up * sqrt(2.0 * 9.81 * max(uHeight, 0.2)) * (0.72 + 0.28 * aSeed.z) + lr * (0.3 + 1.4 * aSeed.x);
  vec3 grav = vec3(0.0, -9.81, 0.0);
  vec3 p = aOrigin + vel0 * age + 0.5 * grav * age * age;
  vec3 vel = vel0 + grav * age;
  on *= step(0.0, p.y);
  float flick = 0.55 + 0.45 * hh(floor(age * 40.0) + aSeed.x * 100.0);
  vC = tint(mix(vec3(1.0, 0.9, 0.65) * 4.0, vec3(1.0, 0.45, 0.1) * 2.0, f), aEm, aSeed.x);
  vA = on * pow(1.0 - f, 1.3) * flick * uInt;
  mv = viewMatrix * vec4(p, 1.0);
  vec3 vv = mat3(viewMatrix) * vel;
  vec2 dir = length(vv.xy) > 1e-4 ? normalize(vv.xy) : vec2(0.0, 1.0);
  float len = clamp(length(vv.xy) * 0.03, 0.03, 0.5);
  mv.xy += dir * position.y * len + vec2(-dir.y, dir.x) * position.x * 0.022;
#else
  L = 9.0 * (0.85 + 0.3 * aSeed.w); age = mod(uTime + aSeed.x * L, L); f = age / L; on = fire(aEm, uTime - age);
  float kd = 1.3, v0m = uHeight * kd * 1.15 * (0.8 + 0.4 * aSeed.z);
  vec3 v0 = normalize(up + lr * 0.55 * aSeed.x) * v0m;
  vec3 vt = vec3(sin(aSeed.y * 40.0) * 0.35, -0.8 - 0.3 * aSeed.w, 0.45 + cos(aSeed.z * 30.0) * 0.25);
  vec3 p = aOrigin + (v0 - vt) / kd * (1.0 - exp(-kd * age)) + vt * age;
  p += vec3(sin(age * 3.1 + aSeed.x * 20.0), 0.0, cos(age * 2.4 + aSeed.y * 20.0)) * 0.22 * smoothstep(0.6, 2.0, age);
  float landed = step(p.y, 0.015);
  p.y = max(p.y, 0.015);
  mat3 R = rotY(aSeed.x * 6.28 + age * (2.0 + 3.0 * aSeed.y)) * rotX(aSeed.z * 3.0 + age * (3.0 + 4.0 * aSeed.w));
  vec3 a1 = R * vec3(1.0, 0.0, 0.0), a2 = R * vec3(0.0, 1.0, 0.0);
  if (landed > 0.5) { float yw = aSeed.x * 6.28; a1 = vec3(cos(yw), 0.0, sin(yw)); a2 = vec3(-sin(yw), 0.0, cos(yw)); }
  vec3 wp = p + a1 * position.x * 0.05 + a2 * position.y * 0.03;
  vec3 n = normalize(cross(a1, a2));
  float idx = floor(aSeed.w * 6.0);
  vec3 nat = idx < 1.0 ? vec3(1.0, 0.25, 0.4) : (idx < 2.0 ? vec3(1.0, 0.8, 0.15) : (idx < 3.0 ? vec3(0.2, 0.75, 1.0) : (idx < 4.0 ? vec3(0.4, 1.0, 0.45) : (idx < 5.0 ? vec3(0.85, 0.4, 1.0) : vec3(0.95)))));
  vec3 base = int(uCMode + 0.5) == 0 ? nat : tint(vec3(1.0), floor(aSeed.z * 2.0), aSeed.w);
  float sh = 0.35 + 0.65 * abs(dot(n, normalize(vec3(0.3, 1.0, 0.5))));
  float gl = pow(abs(dot(n, normalize(cameraPosition - wp))), 24.0);
  vC = base * ((uAmb * 0.6 + uLight * 0.9 + 0.18) * sh + gl * 1.5);
  vA = on;
  mv = viewMatrix * vec4(wp, 1.0);
#endif
  if (on < 0.5) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
#if KIND != 3
  vA *= smoothstep(0.4, 2.5, length(cameraPosition - vW));   // camera inside the flame or spray
#endif
  gl_Position = projectionMatrix * mv;
}`;
const PYRO_FRAG = `
precision highp sampler3D;
uniform sampler3D uNoise; uniform float uTime; uniform vec3 uWind;
varying vec2 vUv; varying vec3 vC; varying float vA; varying vec3 vW;
void main(){
#if KIND == 3
  if (vA < 0.5) discard;
  gl_FragColor = vec4(vC, 1.0);
#elif KIND == 2
  float g = exp(-vUv.x * vUv.x * 3.0) * (1.0 - abs(vUv.y));
  if (g * vA < 0.003) discard;
  gl_FragColor = vec4(vC * g * vA, 1.0);
#elif KIND == 0
  float g = pow(max(1.0 - length(vUv), 0.0), 1.6);
  if (g * vA < 0.003) discard;
  gl_FragColor = vec4(vC * g * vA, 1.0);
#else
  float n = texture(uNoise, vW * 0.35 + uWind * uTime * 2.0 + vec3(vUv * 0.3, 0.0)).r;
  float a = smoothstep(1.0, 0.1, length(vUv)) * (0.45 + 0.9 * n) * vA;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vC, a);
#endif
}`;

/* ================= volumetric fog pass ================= */
class FogPass extends Pass {
  constructor() {
    super();
    this.needsSwap = true;
    this.fogOn = true;
    this.rt = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    this.march = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: {
        tDepth: { value: null }, uNoise: U.noise, uTime: U.time, uWind: U.wind,
        uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new V3() },
        uDensity: { value: 0.03 }, uHeight: { value: 4 }, uMaxDist: { value: 150 }, uNoiseAmt: { value: 0.6 }, uNoiseScale: { value: 0.045 },
        uFogColor: { value: new THREE.Color() }, uLedColor: { value: new THREE.Color() }, uLedPos: { value: new V3(0, 5, -6) }, uLedPower: { value: 1 }, uSteps: { value: 26 }
      },
      vertexShader: FS_VERT, fragmentShader: FOG_FRAG, depthTest: false, depthWrite: false
    }));
    this.comp = new FullScreenQuad(new THREE.ShaderMaterial({
      uniforms: { tScene: { value: null }, tFog: { value: null }, tDepth: { value: null }, uHalf: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.1 }, uFar: { value: 600 }, uOn: { value: 1 } },
      vertexShader: FS_VERT, fragmentShader: COMP_FRAG, depthTest: false, depthWrite: false
    }));
  }
  setSize(w, h) { const hw = Math.max(1, Math.round(w / 2)), hh = Math.max(1, Math.round(h / 2)); this.rt.setSize(hw, hh); this.comp.material.uniforms.uHalf.value.set(hw, hh); }
  render(r, writeBuffer, readBuffer) {
    if (this.fogOn) {
      const m = this.march.material.uniforms;
      m.tDepth.value = readBuffer.depthTexture;
      m.uInvProj.value.copy(camera.projectionMatrixInverse);
      m.uCamWorld.value.copy(camera.matrixWorld);
      m.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
      r.setRenderTarget(this.rt); this.march.render(r);
    }
    const c = this.comp.material.uniforms;
    c.uOn.value = this.fogOn ? 1 : 0;
    c.tScene.value = readBuffer.texture; c.tFog.value = this.rt.texture; c.tDepth.value = readBuffer.depthTexture;
    c.uNear.value = camera.near; c.uFar.value = camera.far;
    r.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.comp.render(r);
  }
}

/* ================= post stack ================= */
const makeRT = () => { const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }); rt.depthTexture = new THREE.DepthTexture(4, 4); return rt; };
const composer = new EffectComposer(renderer, makeRT());
composer.renderTarget2.dispose();
composer.renderTarget2 = makeRT();
composer.writeBuffer = composer.renderTarget1; composer.readBuffer = composer.renderTarget2;
const fogPass = new FogPass();
const bloomPass = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.35, 0.8);
// Stock UnrealBloom passes the whole value of every pixel above the threshold into a very wide blur, so any large area
// just past white (an LED wall showing white, a chrome deck reflecting it) turns into a veil over the entire frame.
// Only the energy above the threshold blooms here, with a soft knee: highlights keep their halos, big bright areas don't.
const BLOOM_GAIN = 1.3;
bloomPass.materialHighPassFilter.fragmentShader = `
uniform sampler2D tDiffuse; uniform float luminosityThreshold;
varying vec2 vUv;
void main(){
  vec3 c = texture2D(tDiffuse, vUv).rgb;
  float b = max(c.r, max(c.g, c.b));
  float t = luminosityThreshold, knee = t * 0.5;
  float s = clamp(b - t + knee, 0.0, 2.0 * knee); s = s * s / (4.0 * knee + 1e-4);
  gl_FragColor = vec4(c * (max(s, b - t) / max(b, 1e-4)), 1.0);
}`;
bloomPass.materialHighPassFilter.needsUpdate = true;
// Adaptive bloom, like a camera's auto exposure for glare: the smallest bloom level already holds the frame's blurred
// bright energy, so the final mix samples it and turns bloom down as more of the frame is bright. All on the GPU in
// the same frame: no readback, no lag, so a sudden flash never gets a frame of full-screen glare.
{
  const cm = bloomPass.compositeMaterial;
  Object.assign(cm.uniforms, { uAdaptE0: { value: 0.04 }, uAdaptK: { value: 7 } });
  cm.fragmentShader = cm.fragmentShader
    .replace('uniform float bloomStrength;', 'uniform float bloomStrength, uAdaptE0, uAdaptK;')
    .replace('void main() {\n\t\t\t\t\tgl_FragColor = bloomStrength * (', `float bloomEnergy() {
  float e = 0.0;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 6; x++) {
    vec3 c = texture2D(blurTexture5, (vec2(float(x), float(y)) + 0.5) / vec2(6.0, 4.0)).rgb;
    e += max(c.r, max(c.g, c.b));
  }
  return e / 24.0;
}
void main() {
  float adapt = 1.0 / (1.0 + max(bloomEnergy() - uAdaptE0, 0.0) * uAdaptK);
  gl_FragColor = adapt * bloomStrength * (`);
  if (!cm.fragmentShader.includes('bloomEnergy()')) console.warn('LED Stage Preview: adaptive bloom patch not applied');
  cm.needsUpdate = true;
}
composer.addPass(new RenderPass(scene, camera));
composer.addPass(fogPass);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

/* ================= environment, lights, base materials ================= */
let staticEnv = null;
function buildEnv() {
  const pm = new THREE.PMREMGenerator(renderer), env = new THREE.Scene();
  const mb2 = (c, k = 1, side = THREE.DoubleSide) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side });
  const add = (geo, mat, pos, rot) => { const m = new THREE.Mesh(geo, mat); m.position.set(...pos); if (rot) m.rotation.set(...rot); env.add(m); };
  add(new THREE.BoxGeometry(80, 40, 80), mb2(0x030305, 1, THREE.BackSide), [0, 15, 0]);
  for (let i = -3; i <= 3; i++) add(new THREE.PlaneGeometry(1.2, 30), mb2(0xffffff, 2.2), [i * 9, 34, 0], [Math.PI / 2, 0, 0]);
  add(new THREE.PlaneGeometry(36, 14), mb2(0x7f88ff, 1.4), [0, 9, -39]);
  add(new THREE.PlaneGeometry(20, 3), mb2(0xffb27a, 1.6), [-39, 6, 0], [0, Math.PI / 2, 0]);
  add(new THREE.PlaneGeometry(20, 3), mb2(0x7ad8ff, 1.6), [39, 6, 0], [0, -Math.PI / 2, 0]);
  staticEnv = pm.fromScene(env, 0.03).texture; scene.environment = staticEnv;
  env.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  pm.dispose();
}
RectAreaLightUniformsLib.init();
const hemi = new THREE.HemisphereLight(0x2b3048, 0x060507, 0.6); scene.add(hemi);
const key = new THREE.DirectionalLight(0xc9d2ff, 0.35); key.position.set(6, 16, 24); scene.add(key);

const stageMat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide });
const trussMat = new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 0.95, roughness: 0.3 });
const fixtureMat = new THREE.MeshStandardMaterial({ color: 0x17181b, metalness: 0.6, roughness: 0.42 });
const flashMat = new THREE.MeshBasicMaterial({ color: 0xff8fa3 });
const floorTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); const id = g.createImageData(256, 256); const r = rng(9);
  for (let i = 0; i < id.data.length; i += 4) { const v = 200 + r() * 55; id.data[i] = id.data[i + 1] = id.data[i + 2] = v; id.data[i + 3] = 255; }
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(90, 90); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; return t;
})();
const floor = new THREE.Mesh(new THREE.CircleGeometry(240, 64), new THREE.MeshStandardMaterial({ color: 0x141218, roughness: 0.72, metalness: 0, map: floorTex, roughnessMap: floorTex }));
floor.rotation.x = -Math.PI / 2; scene.add(floor);

/* ---- glass, live reflections, pyro lights ---- */
// Glass refracts what is behind it (three.js transmission) and reflects the stage. With live reflections on,
// a small cube camera re-captures the stage (LED screens, beams, light meshes) a few times a second and that
// capture becomes the environment for metal, glass and the floor.
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0xdfe9f2, metalness: 0, roughness: 0.04, transmission: 0.92, thickness: 0.08, ior: 1.5, side: THREE.DoubleSide, envMapIntensity: 1.2 });
const envRaw = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: false });
const envRT = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: false });
const envCam = new THREE.CubeCamera(0.3, 400, envRaw);
// The raw capture is copied through a limiter before it becomes the environment. Without it, one hot texel (a
// specular sparkle, a glow right next to the capture point, an out-of-range value) is blurred into every reflection
// and every glossy or metal surface lights up at once.
const envClampScene = new THREE.Scene();
envClampScene.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.ShaderMaterial({
  uniforms: { tCube: { value: envRaw.texture } }, side: THREE.BackSide, depthTest: false, depthWrite: false,
  vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform samplerCube tCube; varying vec3 vDir;
void main(){
  vec3 c = textureCube(tCube, normalize(vDir)).rgb;
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  if (l > 2.0) c *= (2.0 + (l - 2.0) / (1.0 + (l - 2.0) / 3.0)) / l;
  gl_FragColor = vec4(min(c, vec3(8.0)), 1.0);
}`
})));
const envClampCam = new THREE.CubeCamera(0.1, 10, envRT);
let envTick = 0;
function setEnvMode() {
  const env = S.view.liveEnv ? envRT.texture : staticEnv;
  scene.environment = env; glassMat.envMap = env; glassMat.needsUpdate = true;
}
function captureEnv() {
  envCam.position.set(0, Math.max(F.deckH + 2.5, 3), F.front + 4);
  const hidden = [];
  const hide = o => { if (o && o.visible) { o.visible = false; hidden.push(o); } };
  hide(crowdMesh);
  for (const r of meshRecs) if ([].concat(r.mesh.material).some(m => m?.transmission > 0)) hide(r.mesh);
  for (const rt of RT.values()) hide(rt.pmesh);
  envCam.update(renderer, scene);
  for (const o of hidden) o.visible = true;
  envClampCam.update(renderer, envClampScene);
  envRT.texture.needsPMREMUpdate = true;
}
const pyroLights = [0, 1, 2, 3].map(() => { const l = new THREE.PointLight(0xff7a2a, 0, 32, 2); scene.add(l); return l; });
const pyroGlow = new THREE.Color();

/* ================= LED channels: Main and Live ================= */
const ledShared = { uBright: { value: 1 }, uGrid: { value: 1 }, uRes: { value: new THREE.Vector2(320, 180) }, uFlip: { value: new THREE.Vector2() } };
function makeChannel(key, label) {
  const u = { uMapA: { value: null }, uMapB: { value: null }, uMix: { value: 0 }, uBright: { value: 1 }, uGrid: ledShared.uGrid, uRes: ledShared.uRes, uFlip: ledShared.uFlip };
  const mat = new THREE.ShaderMaterial({ uniforms: u, vertexShader: FS_VERT, fragmentShader: LED_FRAG, side: THREE.DoubleSide });
  const avg = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { uA: u.uMapA, uB: u.uMapB, uMix: u.uMix }, vertexShader: FS_VERT, fragmentShader: AVG_FRAG }));
  const light = new THREE.RectAreaLight(0xffffff, 0, 10, 5); scene.add(light);
  return { key, label, u, mat, avg, light, items: [], a: null, b: null, fade: 1, muted: true, hasMesh: false, box: null, color: new THREE.Color(0.2, 0.15, 0.35), target: new THREE.Color() };
}
const CH = { main: makeChannel('main', 'Main'), live: makeChannel('live', 'Live') };
let curCh = CH.main;
const mainColor = CH.main.color;
const demoU = { uT: { value: 0 }, uMode: { value: 0 } };
const demoQuad = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: demoU, vertexShader: FS_VERT, fragmentShader: DEMO_FRAG }));
const avgRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
const avgPx = new Uint8Array(4);

/* ================= stage ================= */
const stageRoot = new THREE.Group(); scene.add(stageRoot);
let modelPivot = null, modelRoot = null, meshRecs = [], selIdx = -1, userScale = 1;
const F = { kind: 'demo', name: 'Demo stage', w: 20, front: 0, back: -9, h: 8.8, deckH: 1.2, receivers: [], exclude: [], hasLed: false, ledMain: { c: new V3(0, 5, -7), s: new V3(16, 7, 1) }, ledTop: 9, glbBlob: null };
const ROLE_LABEL = { keep: 'Material', main: 'LED Main', live: 'LED Live', stage: 'Stage finish', glass: 'Glass', light: 'Light' };

function remapUV(geo, [u0, u1], [vTop, vBot]) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, lerp(u0, u1, uv.getX(i)), vTop + (1 - uv.getY(i)) * (vBot - vTop));
  return geo;
}
function curvedPlane(w, h, R, segs, ur, vr) {
  const g = new THREE.PlaneGeometry(w, h, segs, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const a = p.getX(i) / R; p.setX(i, R * Math.sin(a)); p.setZ(i, R * (1 - Math.cos(a))); }
  g.computeVertexNormals();
  return ur ? remapUV(g, ur, vr) : g;
}
const roleMat = role => role === 'main' ? CH.main.mat : role === 'live' ? CH.live.mat : role === 'stage' ? stageMat : role === 'glass' ? glassMat : null;
function registerMesh(mesh, name, role, mr = null) { const rec = { mesh, name, role, orig: mesh.material, mr }; meshRecs.push(rec); if (mr) for (const x of [].concat(mr)) x.recs.push(rec); applyRole(rec); return rec; }
// 'keep' shows the mesh's own (converted) material; the other roles swap in a shared material.
const ownMat = rec => rec.mr ? (Array.isArray(rec.mr) ? rec.mr.map(x => x.mat) : rec.mr.mat) : rec.orig;
function applyRole(rec) { rec.mesh.material = rec.role === 'light' ? (rec.lmat || stageMat) : roleMat(rec.role) || ownMat(rec); }
const homeRole = rec => rec.prevRole && rec.prevRole !== 'light' ? rec.prevRole : rec.mr ? 'keep' : 'stage';
function unLight(rec) { rec.role = homeRole(rec); rec.lgid = null; rec.lmat = null; applyRole(rec); }
function clearStage() {
  if (modelPivot) {
    stageRoot.remove(modelPivot);
    const keep = new Set([stageMat, glassMat, CH.main.mat, CH.live.mat, flashMat]);
    modelPivot.traverse(o => { if (o.isMesh) o.geometry?.dispose(); });
    for (const r of meshRecs) for (const m of [].concat(r.orig)) if (m && !keep.has(m)) { for (const k in m) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); }
    for (const mr of matRecs) mr.mat?.dispose();
  }
  modelPivot = modelRoot = null; meshRecs = []; matRecs = []; selMat = -1; selIdx = -1; hidePick();
}

function buildDemoStage() {
  clearStage();
  const g = new THREE.Group(); g.name = 'Demo stage';
  const recs = [];
  const add = (geo, name, role, pos, rot) => { const m = new THREE.Mesh(geo, stageMat); m.name = name; m.position.set(...pos); if (rot) m.rotation.set(...rot); g.add(m); recs.push([m, name, role]); return m; };
  const dH = 1.2;
  add(new THREE.BoxGeometry(20, dH, 9), 'Stage deck', 'stage', [0, dH / 2, -4.5]);
  add(new THREE.BoxGeometry(3.2, dH, 7), 'Thrust', 'stage', [0, dH / 2, 3.5]);
  add(new THREE.BoxGeometry(5, 0.5, 2.6), 'Drum riser', 'stage', [0, dH + 0.25, -5.4]);
  const wW = 16, wH = 7, wY = dH + 0.6 + wH / 2, wZ = -8.2;
  add(curvedPlane(wW, wH, 26, 48, [0, 1], [0.11, 0.89]), 'LED main wall', 'main', [0, wY, wZ]);
  add(curvedPlane(wW + 0.5, wH + 0.5, 26, 48), 'Wall frame', 'stage', [0, wY, wZ - 0.12]);
  add(new THREE.BoxGeometry(wW * 0.92, 0.6, 1.2), 'Wall base', 'stage', [0, dH + 0.3, wZ + 0.3]);
  for (const s of [-1, 1]) {
    const ry = -s * 0.38, nrm = new V3(Math.sin(ry), 0, Math.cos(ry)), pos = new V3(s * 14, 7.6, -3.4), nm = s < 0 ? 'left' : 'right';
    add(remapUV(new THREE.PlaneGeometry(6.4, 3.6), [0, 1], [0, 1]), `LED live ${nm}`, 'live', pos.toArray(), [0, ry, 0]);
    add(new THREE.BoxGeometry(6.7, 3.9, 0.24), `Live frame ${nm}`, 'stage', pos.clone().addScaledVector(nrm, -0.14).toArray(), [0, ry, 0]);
    add(new THREE.BoxGeometry(0.5, 5.6, 0.5), `Live pillar ${nm}`, 'stage', new V3(s * 14, 2.8, -3.4).addScaledVector(nrm, -0.4).toArray(), [0, ry, 0]);
  }
  add(remapUV(new THREE.PlaneGeometry(20, 0.8), [0, 1], [0.455, 0.545]), 'LED fascia', 'main', [0, dH / 2, 0.006]);
  add(remapUV(new THREE.PlaneGeometry(3.2, 0.8), [0.42, 0.58], [0.455, 0.545]), 'LED thrust fascia', 'main', [0, dH / 2, 7.006]);
  stageRoot.add(g); modelPivot = g; modelRoot = g;
  for (const [m, n, r] of recs) registerMesh(m, n, r);
  Object.assign(F, { kind: 'demo', name: 'Demo stage', w: 20, front: 0, back: -9, h: wY + wH / 2, deckH: dH, glbBlob: null,
    receivers: [{ y: dH, x0: -10, x1: 10, z0: -9, z1: 0 }, { y: dH, x0: -1.6, x1: 1.6, z0: 0, z1: 7 }, { y: dH + 0.5, x0: -2.5, x1: 2.5, z0: -6.7, z1: -4.1 }],
    exclude: [{ x0: -2.2, x1: 2.2, z0: -1, z1: 7.7 }] });
  afterStageChange();
}

const isLedName = s => /(?:LED|Led|Screens?|SCREENS?|Display|DISPLAY|Video|VIDEO|Monitor|MONITOR|LCD|IMAG)(?![a-z])/.test(s) || /(^|[^a-z])(led|screens?|display|video|monitor|lcd|imag)(?![a-z])/i.test(s);
const isLiveName = s => /(^|[^a-z])(live|imag|cam|camera|side)(?![a-z])/i.test(s) || /(Live|LIVE|IMAG|Cam|CAM|Side|SIDE)(?![a-z])/.test(s);
const gltfLoader = new GLTFLoader();
try { const d = new DRACOLoader(); d.setDecoderPath(new URL('assets/draco/', document.baseURI).href); gltfLoader.setDRACOLoader(d); } catch (e) { /* Draco optional */ }
// GPU-compressed KTX2/Basis textures stay compressed in video memory (transcoder loads only when a file uses them).
try { gltfLoader.setKTX2Loader(new KTX2Loader().setTranscoderPath(new URL('assets/basis/', document.baseURI).href).detectSupport(renderer)); } catch (e) { /* KTX2 optional */ }
gltfLoader.setMeshoptDecoder(MeshoptDecoder);

async function parseModel(data) {
  const gltf = await new Promise((res, rej) => gltfLoader.parse(data, '', res, rej));
  // Sharp textures at grazing angles (floors, decks, risers).
  const seen = new Set();
  gltf.scene.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material || [])) for (const k of TEX_KEYS) { const t = m[k]; if (t?.isTexture && !seen.has(t)) { seen.add(t); t.anisotropy = maxAniso; } } });
  // Compile every shader the model needs in parallel (KHR_parallel_shader_compile) before it appears, so the first frames don't stall.
  await Promise.race([renderer.compileAsync(gltf.scene, camera, scene).catch(() => {}), wait(10000)]);
  return gltf;
}
async function loadModel(file) {
  busy('Loading model', file.name);
  try {
    const isText = file.name.toLowerCase().endsWith('.gltf');
    const data = isText ? await file.text() : await file.arrayBuffer();
    busy('Loading model', `Decoding meshes and textures in ${file.name}`);
    const gltf = await parseModel(data);
    busyDone();
    useModel(gltf.scene, file.name.replace(/\.(glb|gltf)$/i, ''), isText ? null : file);
  } catch (err) {
    busyDone(); console.error(err);
    const msg = String(err?.message || err);
    toast(/draco/i.test(msg) ? `${file.name} uses Draco compression and the decoder couldn't start here. Export it without compression.` : /ktx2|basis/i.test(msg) ? `${file.name} uses KTX2 textures and the decoder couldn't start here. Export it with PNG or JPEG textures.` : /meshopt/i.test(msg) ? `${file.name} uses meshopt compression that couldn't be decoded. Export it without compression.` : /external|uri|fetch/i.test(msg) ? `${file.name} points to separate files. Export a single .glb instead.` : `Couldn't load ${file.name}: ${msg.slice(0, 120)}`, 7000);
  }
}
async function loadModelBlob(blob, name, restore) {
  const gltf = await parseModel(await blob.arrayBuffer());
  useModel(gltf.scene, name, blob, restore);
}
function useModel(root, name, srcBlob, restore = null) {
  clearStage();
  const pivot = new THREE.Group(); pivot.name = name; pivot.add(root); stageRoot.add(pivot);
  modelPivot = pivot; modelRoot = root; F.glbBlob = srcBlob;
  userScale = restore?.userScale || 1; $('#mScale').value = userScale; $('#mScaleOut').textContent = userScale.toFixed(2) + '×';
  let autoCm = false;
  if (restore) { root.scale.setScalar(restore.rootScale || 1); pivot.rotation.y = restore.rotY || 0; }
  else {
    const size = new THREE.Box3().setFromObject(root).getSize(new V3());
    if (Math.max(size.x, size.y, size.z) > 300) { root.scale.multiplyScalar(0.01); autoCm = true; }
  }
  let n = 0; const counts = { main: 0, live: 0, noUv: 0 }, bySrc = new Map();
  const recFor = m => { let mr = bySrc.get(m); if (!mr) { mr = newMatRec(m); bySrc.set(m, mr); matRecs.push(mr); } return mr; };
  root.traverse(o => {
    if (!o.isMesh) return;
    n++;
    const mats = [].concat(o.material || []);
    const mrs = mats.map(recFor);
    const nm = o.name || mats[0]?.name || `Mesh ${n}`;
    const label = `${o.name} ${o.parent?.name || ''} ${mats.map(m => m.name).join(' ')}`;
    const hasUv = !!o.geometry.attributes.uv;
    // Meshes keep their own material; only untextured default materials ("Material", plain grey) get the Stage finish.
    let role = mrs.length && mrs.every(x => x.plain) ? 'stage' : 'keep';
    if (isLedName(label) || /(^|[^a-z])live(?![a-z])/i.test(label) || /(Live|LIVE)(?![a-z])/.test(label)) {
      if (!hasUv) counts.noUv++;
      else { role = isLiveName(label) ? 'live' : 'main'; counts[role]++; }
    }
    registerMesh(o, nm, role, Array.isArray(o.material) ? mrs : mrs[0] || null);
  });
  Object.assign(F, { kind: 'glb', name, receivers: [], exclude: [] });
  normalizeModel();
  if (!restore) { S.truss.width = Math.round(F.w + 2); S.truss.height = Math.max(Math.round(F.h + 2.5), 7); S.truss.z = 0; }
  afterStageChange();
  if (restore) return;
  goCam('front');
  setTab('stage');
  if (!counts.main && !counts.live) toast(`Loaded ${name}. No LED meshes found by name: click a screen in the view and set it to LED Main or LED Live.`, 7000);
  else toast(`Loaded ${name}: ${counts.main} LED Main, ${counts.live} LED Live, ${matRecs.length} material${matRecs.length === 1 ? '' : 's'} with their textures${counts.noUv ? `, ${counts.noUv} LED-named without UVs kept as objects` : ''}${autoCm ? ', scaled from centimetres' : ''}.`, 6000);
}
function normalizeModel() {
  const p = modelPivot; p.position.set(0, 0, 0); p.scale.setScalar(userScale); p.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(p), c = b.getCenter(new V3());
  p.position.set(-c.x, -b.min.y, -b.max.z); p.updateMatrixWorld(true);
  b.setFromObject(p);
  F.w = Math.max(2, b.max.x - b.min.x); F.front = 0; F.back = Math.min(-1, b.min.z); F.h = Math.max(1, b.max.y);
  F.deckH = 0;
  const hit = new THREE.Raycaster(new V3(0, F.h + 2, Math.max(F.back * 0.25, -2)), new V3(0, -1, 0)).intersectObject(p, true).find(h => h.point.y < F.h * 0.6);
  if (hit) F.deckH = hit.point.y;
}
function computeLed() {
  for (const ch of Object.values(CH)) {
    let best = null, bestA = 0;
    for (const r of meshRecs) if (r.role === ch.key) {
      const b = new THREE.Box3().setFromObject(r.mesh), s = b.getSize(new V3()), a = Math.max(s.x, s.z) * s.y;
      if (a >= bestA) { bestA = a; best = b; }
    }
    ch.hasMesh = !!best; ch.box = best;
    if (best) {
      const c = best.getCenter(new V3()), s = best.getSize(new V3());
      ch.light.width = Math.max(s.x, s.z, 1); ch.light.height = Math.max(s.y, 1);
      ch.light.position.set(c.x, c.y, best.max.z + 0.25); ch.light.lookAt(c.x, c.y, c.z + 20);
    }
  }
  const prim = CH.main.hasMesh ? CH.main : CH.live.hasMesh ? CH.live : null;
  F.hasLed = !!prim; F.fogCh = prim;
  if (prim) {
    const c = prim.box.getCenter(new V3()), s = prim.box.getSize(new V3());
    F.ledMain = { c, s }; F.ledTop = prim.box.max.y;
    fogPass.march.material.uniforms.uLedPos.value.set(c.x, c.y, prim.box.max.z + 1.5);
  }
}
function afterStageChange() { computeLed(); buildTruss(); buildBlockMap(); ensureGroups(); refreshAnchors(); rebuildAllGroups(); buildCrowd(); renderObjects(); renderMats(); syncMatEditor(); updateModelInfo(); syncAll(); renderDock(); }

/* ================= imported materials ================= */
// Every material in an imported GLB keeps its textures. A look rebuilds it as a physically based
// MeshPhysicalMaterial (clearcoat, sheen, transmission) on top of the same texture objects, so nothing is decoded
// or uploaded twice. Meshes that share a material share one converted material, and materials with the same
// features share one compiled shader program. "Original" is the exported material as it is.
const LOOKS = {
  original: { label: 'Original' },
  glossy: { label: 'Glossy', rough: 0.2, metal: 0, coat: 1 },
  satin: { label: 'Satin', rough: 0.45, metal: 0 },
  matte: { label: 'Matte', rough: 0.95, metal: 0, spec: 0.3 },
  metal: { label: 'Metal', rough: 0.32, metal: 1 },
  chrome: { label: 'Chrome', rough: 0.04, metal: 1 },
  glass: { label: 'Glass', rough: 0.04, metal: 0 },
  velvet: { label: 'Velvet', rough: 0.85, metal: 0 },
  color: { label: 'Color', rough: 0.4, metal: 0, coat: 0.3 },
  glow: { label: 'Glow', rough: 0.6, metal: 0 }
};
let matRecs = [], selMat = -1;
const TEX_KEYS = ['map', 'normalMap', 'bumpMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'lightMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'specularIntensityMap', 'specularColorMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap'];
const texCount = m => new Set(TEX_KEYS.map(k => m[k]).filter(t => t?.isTexture)).size;
const hexOf = c => '#' + c.getHexString();
const r2 = v => Math.round(v * 100) / 100;
const WHITE = new THREE.Color(1, 1, 1);
// Untextured default materials ("Material", "Material.001", unnamed grey…) carry no design intent.
function isPlainMat(m) {
  if (texCount(m) || m.transmission > 0 || (m.emissive && m.emissive.getHex() !== 0)) return false;
  const c = m.color; if (!c) return true;
  if (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) > 0.04) return false;
  return /^(|material|mat|default|default[ _-]?material|none|lambert\d*|blinn\d*|phong\d*|standard[ _-]?surface\d*|initialshadinggroup|white|gr[ae]y)([ ._-]*\d+)?$/i.test((m.name || '').trim());
}
function matDefaults(mr) {
  const s = mr.src;
  return { look: 'original', color: s.color ? hexOf(s.color) : '#ffffff', tex: true, rough: r2(s.roughness ?? 0.6), bump: 1, glow: 2, clarity: 0.9, reflect: r2(s.envMapIntensity ?? 1) };
}
function newMatRec(src) {
  const mr = { src, name: src.name || `Material ${matRecs.length + 1}`, recs: [], mat: null, thumb: null, avg: null,
    hasMap: !!src.map, hasBump: !!(src.normalMap || src.bumpMap), unlit: !src.isMeshStandardMaterial, plain: isPlainMat(src), tex: texCount(src) };
  mr.st = matDefaults(mr); buildLook(mr);
  return mr;
}
function buildLook(mr) {
  const s = mr.src, st = mr.st, L = LOOKS[st.look] || LOOKS.original, old = mr.mat;
  let m;
  if (st.look === 'original') { m = s.clone(); if (!st.tex) m.map = null; }
  else {
    m = new THREE.MeshPhysicalMaterial();
    for (const k of ['normalMap', 'bumpMap', 'aoMap', 'alphaMap', 'lightMap']) if (s[k]) m[k] = s[k];
    for (const k of ['aoMapIntensity', 'lightMapIntensity', 'bumpScale', 'normalMapType', 'opacity', 'transparent', 'alphaTest', 'alphaHash', 'side', 'vertexColors', 'flatShading', 'depthWrite', 'blending']) if (s[k] !== undefined) m[k] = s[k];
    if (s.normalScale) m.normalScale.copy(s.normalScale);
    m.map = st.tex ? s.map || null : null;
    if (s.emissive && st.look !== 'glow') { m.emissive.copy(s.emissive); m.emissiveIntensity = s.emissiveIntensity ?? 1; m.emissiveMap = s.emissiveMap || null; }
    m.metalness = L.metal;
    if (L.coat) { m.clearcoat = L.coat; m.clearcoatRoughness = 0.04; }
    if (L.spec != null) m.specularIntensity = L.spec;
    if (st.look === 'glass') { m.thickness = 0.1; m.ior = 1.5; m.transparent = false; m.depthWrite = true; }
    if (st.look === 'velvet') { m.sheen = 1; m.sheenRoughness = 0.4; }
    if (st.look === 'glow') m.emissiveMap = (st.tex ? s.emissiveMap || s.map : s.emissiveMap) || null;
  }
  m.name = s.name; mr.mat = m; applyLookParams(mr);
  for (const r of mr.recs) if (r.role === 'keep') applyRole(r);
  if (old) old.dispose();
}
// Slider-level changes: uniforms only, no shader recompile.
function applyLookParams(mr) {
  const m = mr.mat, s = mr.src, st = mr.st;
  if (m.color) m.color.set(st.color);
  if ('roughness' in m) m.roughness = st.rough;
  if ('envMapIntensity' in m) m.envMapIntensity = st.reflect;
  if (m.normalScale && s.normalScale) m.normalScale.copy(s.normalScale).multiplyScalar(st.bump);
  if (m.bumpMap) m.bumpScale = (s.bumpScale ?? 1) * st.bump;
  if (st.look === 'glass') m.transmission = st.clarity;
  if (st.look === 'velvet') m.sheenColor.set(st.color).lerp(WHITE, 0.45);
  if (st.look === 'glow') { m.emissive.set(st.color); m.emissiveIntensity = st.glow; }
}
function setLook(mr, look) {
  const st = mr.st, prev = st.look, d = matDefaults(mr);
  if (!LOOKS[look]) return;
  st.look = look;
  st.rough = look === 'original' ? d.rough : LOOKS[look].rough;
  if (look === 'color') { st.tex = false; if (mr.hasMap) { matThumb(mr); st.color = mr.avg; } }
  else if (prev === 'color') { st.tex = true; st.color = d.color; }
  buildLook(mr);
}
function resetMat(mr) { mr.st = matDefaults(mr); buildLook(mr); }
// Editing a material shows it: meshes on the shared Stage finish switch back to their own material.
function showOwn(mrs) {
  let n = 0;
  for (const mr of [].concat(mrs)) for (const r of mr.recs) if (r.role === 'stage') { r.role = 'keep'; applyRole(r); n++; }
  if (n) renderObjects();
  return n;
}
const drawable = img => !!img && ((typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) || img instanceof HTMLImageElement || img instanceof HTMLCanvasElement || (typeof OffscreenCanvas !== 'undefined' && img instanceof OffscreenCanvas));
// A small swatch of the base texture tinted by the material color; also gives the average color for the Color look.
function matThumb(mr) {
  if (mr.thumb) return mr.thumb;
  const N = 44, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d', { willReadFrequently: true }), s = mr.src, col = s.color ? hexOf(s.color) : '#ffffff', img = s.map?.image;
  let drew = false;
  g.fillStyle = '#1a181d'; g.fillRect(0, 0, N, N);
  if (drawable(img)) try { g.drawImage(img, 0, 0, N, N); drew = true; } catch (e) { /* not drawable */ }
  g.globalCompositeOperation = drew ? 'multiply' : 'source-over'; g.fillStyle = col; g.fillRect(0, 0, N, N); g.globalCompositeOperation = 'source-over';
  const d = g.getImageData(0, 0, N, N).data; let r = 0, gg = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
  const k = d.length / 4; mr.avg = '#' + [r, gg, b].map(v => Math.round(v / k).toString(16).padStart(2, '0')).join('');
  mr.thumb = c.toDataURL('image/png');
  return mr.thumb;
}
const matSave = () => matRecs.map((mr, i) => ({ i, name: mr.name, ...mr.st }));
function restoreMats(list) {
  const used = new Set();
  for (const e of list || []) {
    let mr = matRecs[e.i];
    if (!mr || mr.name !== e.name || used.has(mr)) mr = matRecs.find(m => m.name === e.name && !used.has(m));
    if (!mr) continue;
    used.add(mr);
    const d = matDefaults(mr);
    for (const k of Object.keys(d)) if (typeof e[k] === typeof d[k]) mr.st[k] = e[k];
    if (!LOOKS[mr.st.look]) mr.st.look = 'original';
    buildLook(mr);
  }
  renderMats(); syncMatEditor();
}

/* ================= truss ================= */
const trussGroup = new THREE.Group(); scene.add(trussGroup);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 10, 1, false);
const BOX = new THREE.BoxGeometry(1, 1, 1);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new V3(), _v = new V3(), _v2 = new V3();
const UPY = new V3(0, 1, 0), DOWN = new V3(0, -1, 0), ONE = new V3(1, 1, 1);
const trussZ = () => F.front - 1 + S.truss.z;
const towerXs = () => { const W = S.truss.width / 2; return [-W, -W * 0.45, W * 0.45, W]; };
function trussSegs() {
  const T = S.truss, W = T.width / 2, H = T.height, z = trussZ(), zb = z - T.depth, s = [];
  const V = (x, y, zz) => new V3(x, y, zz);
  const tower = (x, zz) => s.push([V(x, 0.23, zz), V(x, H, zz)]);
  if (T.style === 'goal') { tower(-W, z); tower(W, z); s.push([V(-W, H, z), V(W, H, z)]); }
  else if (T.style === 'double') { tower(-W, z); tower(W, z); tower(-W, zb); tower(W, zb); s.push([V(-W, H, z), V(W, H, z)], [V(-W, H, zb), V(W, H, zb)]); }
  else if (T.style === 'grid') { tower(-W, z); tower(W, z); tower(-W, zb); tower(W, zb); s.push([V(-W, H, z), V(W, H, z)], [V(-W, H, zb), V(W, H, zb)], [V(-W, H, z), V(-W, H, zb)], [V(W, H, z), V(W, H, zb)], [V(0, H, z), V(0, H, zb)]); }
  else for (const x of towerXs()) tower(x, z);
  return s;
}
function boxTruss(a, b, items) {
  const d = _v.subVectors(b, a), L = d.length(); d.normalize();
  const u = new V3().crossVectors(d, Math.abs(d.y) > 0.9 ? new V3(1, 0, 0) : UPY).normalize();
  const w = new V3().crossVectors(d, u).normalize();
  const h = 0.19, offs = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => u.clone().multiplyScalar(i * h).addScaledVector(w, j * h));
  const a0 = a.clone().addScaledVector(d, 0.21), b0 = b.clone().addScaledVector(d, -0.21), L0 = L - 0.42;
  if (L0 <= 0.05) return;
  for (const o of offs) items.push([a0.clone().add(o), b0.clone().add(o), 0.026]);
  const n = Math.max(1, Math.round(L0 / 0.5));
  for (let k = 0; k < n; k++) {
    const p0 = a0.clone().lerp(b0, k / n), p1 = a0.clone().lerp(b0, (k + 1) / n);
    for (let f = 0; f < 4; f++) {
      const oa = offs[f], ob = offs[(f + 1) % 4];
      if ((k + f) % 2 === 0) items.push([p0.clone().add(oa), p1.clone().add(ob), 0.012]); else items.push([p0.clone().add(ob), p1.clone().add(oa), 0.012]);
      if (k === 0) items.push([p0.clone().add(oa), p0.clone().add(ob), 0.012]);
      if (k === n - 1) items.push([p1.clone().add(oa), p1.clone().add(ob), 0.012]);
    }
  }
}
function disposeGroup(g) { for (const c of [...g.children]) { g.remove(c); if (c.isInstancedMesh) c.dispose(); } }
function buildTruss() {
  disposeGroup(trussGroup);
  const fin = S.truss.finish === 'black' ? [0x1b1c1f, 0.6, 0.45] : [0xc9ccd1, 0.95, 0.3];
  trussMat.color.set(fin[0]); trussMat.metalness = fin[1]; trussMat.roughness = fin[2];
  if (!S.truss.on) return;
  const items = [], nodes = [];
  for (const [a, b] of trussSegs()) { boxTruss(a, b, items); for (const p of [a, b]) if (!nodes.some(q => q.distanceToSquared(p) < 1e-3)) nodes.push(p); }
  const cyl = new THREE.InstancedMesh(CYL, trussMat, items.length);
  items.forEach(([p, q, r], i) => {
    const dir = _v2.subVectors(q, p), len = dir.length();
    _q.setFromUnitVectors(UPY, dir.divideScalar(len));
    _m.compose(_v.addVectors(p, q).multiplyScalar(0.5), _q, _s.set(r, len, r)); cyl.setMatrixAt(i, _m);
  });
  const blocks = new THREE.InstancedMesh(BOX, trussMat, nodes.length);
  nodes.forEach((p, i) => { _m.compose(p, _q.identity(), _s.set(0.44, 0.44, 0.44)); blocks.setMatrixAt(i, _m); });
  const feet = nodes.filter(p => p.y < 1);
  const plates = new THREE.InstancedMesh(BOX, trussMat, Math.max(feet.length, 1));
  plates.count = feet.length;
  feet.forEach((p, i) => { _m.compose(_v.set(p.x, 0.02, p.z), _q.identity(), _s.set(1.1, 0.04, 1.1)); plates.setMatrixAt(i, _m); });
  trussGroup.add(cyl, blocks, plates);
}

/* ================= additive helpers: glows and floor spots ================= */
function instAttr(g, name, n, size) { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; }
function quadGeo(n, x0, x1, y0, y1) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = n; return g;
}
const addMat = (uniforms, vertexShader, fragmentShader, extra = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, ...extra });
function makeGlow(n, size) {
  const g = quadGeo(n, -1, 1, -1, 1);
  const P = instAttr(g, 'aPos', n, 3), D = instAttr(g, 'aDir', n, 3), C = instAttr(g, 'aColor', n, 3), I = instAttr(g, 'aInt', n, 1);
  const mesh = new THREE.Mesh(g, addMat({ uSize: { value: size } }, GLOW_VERT, GLOW_FRAG)); mesh.frustumCulled = false; mesh.renderOrder = 3;
  return { mesh, set(i, p, d, c, k) { P.setXYZ(i, p.x, p.y, p.z); D.setXYZ(i, d.x, d.y, d.z); C.setXYZ(i, c.r, c.g, c.b); I.setX(i, k); }, flush() { P.needsUpdate = D.needsUpdate = C.needsUpdate = I.needsUpdate = true; }, dispose() { g.dispose(); mesh.material.dispose(); } };
}
function makeSpots(n) {
  const g = quadGeo(n, -1, 1, -1, 1);
  const P = instAttr(g, 'aPos', n, 3), A = instAttr(g, 'aAxis', n, 2), Z = instAttr(g, 'aSize', n, 2), C = instAttr(g, 'aColor', n, 3), I = instAttr(g, 'aInt', n, 1);
  const mesh = new THREE.Mesh(g, addMat({}, SPOT_VERT, SPOT_FRAG, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })); mesh.frustumCulled = false; mesh.renderOrder = 1;
  return { mesh, set(i, p, ax, ay, sx, sy, c, k) { P.setXYZ(i, p.x, p.y, p.z); A.setXY(i, ax, ay); Z.setXY(i, sx, sy); C.setXYZ(i, c.r, c.g, c.b); I.setX(i, k); }, flush() { P.needsUpdate = A.needsUpdate = Z.needsUpdate = C.needsUpdate = I.needsUpdate = true; }, dispose() { g.dispose(); mesh.material.dispose(); } };
}
const vivid = (src, out) => { const m = Math.max(src.r, src.g, src.b); return m < 1e-4 ? out.setRGB(1, 1, 1) : out.setRGB(src.r / m, src.g / m, src.b / m); };

/* ================= fixtures: beam, laser and pyro arrays, and light meshes ================= */
// Each fixture group is plain data in S.groups (saved to localStorage and .LED files); runtime meshes live in RT.
// Beam, laser and pyro arrays are laid out in the group's local space (line along X, forward +Z, beams hang
// along -Y, pyro fires along +Y), then placed by the group's position and rotation. An anchor ("Attach to")
// keeps a group riding on the truss, stage edge, towers or LED as those change; later moves act as an offset.
// Light-mesh groups have no transform: they turn chosen stage objects into emissive lights.
const fxRoot = new THREE.Group(); scene.add(fxRoot);
const overlay = new THREE.Scene();
const beamU = { uLen: { value: 38 }, uNoise: U.noise, uTime: U.time, uWind: U.wind, uHaze: U.haze, uNoiseAmt: U.noiseAmt };
const beamMat = addMat(beamU, BEAM_VERT, BEAM_FRAG, { side: THREE.DoubleSide });
const laserU = { uWidth: { value: 0.022 }, uPix: { value: 0.001 }, uNoise: U.noise, uTime: U.time, uWind: U.wind, uHaze: U.haze, uNoiseAmt: U.noiseAmt };
const laserMat = addMat(laserU, LASER_VERT, LASER_FRAG, { side: THREE.DoubleSide });
const HEAD_GEO = (() => { const g = new THREE.CylinderGeometry(0.14, 0.18, 0.42, 16); g.translate(0, 0.21, 0); return g; })();
const BASE_GEO = new THREE.BoxGeometry(0.46, 0.16, 0.36);
const HOUSING_GEO = new THREE.BoxGeometry(0.42, 0.22, 0.36);
const below = (g, h) => { g.translate(0, -h / 2, 0); return g; };
const PYRO_GEO = {
  flame: below(new THREE.BoxGeometry(0.42, 0.32, 0.42), 0.32),
  smoke: below(new THREE.CylinderGeometry(0.07, 0.15, 0.5, 12), 0.5),
  sparks: below(new THREE.BoxGeometry(0.38, 0.24, 0.38), 0.24),
  confetti: below(new THREE.CylinderGeometry(0.1, 0.12, 0.65, 14), 0.65)
};
const PYRO_PER = { flame: 150, smoke: 80, sparks: 300, confetti: 240 };
const PYRO_KINDS = ['flame', 'smoke', 'sparks', 'confetti'];
const PYRO_PRESETS = ['together', 'chase', 'bpm', 'random', 'continuous', 'manual'];
const LIGHT_PRESETS = ['static', 'flicker', 'chase', 'sweep', 'wave', 'pulse', 'strobe', 'bpm'];
const CMODES = ['solid', 'duo', 'rainbow', 'rgb', 'led'];
const PYRO_CMODES = ['natural', 'solid', 'duo', 'rainbow'];
const AREA_PRESETS = ['static', 'pulse', 'chase', 'flicker', 'strobe', 'bpm'];
const TYPES = ['beam', 'laser', 'pyro', 'light', 'area', 'crowd'];
const TYPE_NAME = { beam: 'Beams', laser: 'Lasers', pyro: 'Pyro', light: 'Light', area: 'Area light', crowd: 'Crowd' };
const MAX_AREA = 12;            // area lights that actually cast light (each one costs every lit pixel)
const MAX_PEOPLE = 15000;       // across every crowd area; density scales down past this
const KIND_NAME = { flame: 'Flame', smoke: 'Smoke', sparks: 'Sparks', confetti: 'Confetti' };
const KIND_COLOR = { flame: '#ff7a2a', smoke: '#c9ced6', sparks: '#ffc35a', confetti: '#ff5fa2' };
const pickMat = new THREE.MeshBasicMaterial();
const PANEL_GEO = new THREE.PlaneGeometry(1, 1);
const panelMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const zoneLineMat = new THREE.LineBasicMaterial({ color: 0x8fd3ff, transparent: true, opacity: 0.95, depthTest: false, toneMapped: false });
const QY180 = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), Math.PI);   // RectAreaLight shines down its -Z; panels face +Z
const AREA_NITS = 30, AREA_CROWD = 25;
const BEAM_LEN = 38;
const RT = new Map();
let selGid = null, lastDeleted = null, lightPick = null;
const BUILD_KEYS = new Set(['layout', 'count', 'rows', 'angle', 'beams', 'stands', 'on', 'kind', 'panel']);
const LAYOUT_KEYS = new Set(['pos', 'rot', 'size', 'bend', 'rowGap', 'pw', 'ph', 'shape', 'depth', 'density', 'hole', 'face']);
const HEX = /^#[0-9a-f]{6}$/i;
const LAYOUTS = ['line', 'arc', 'circle', 'grid', 'column'];
const ANCHORS = ['free', 'truss-front', 'truss-back', 'floor', 'edge', 'led-top', 'tower-left', 'tower-right', 'audience', 'house'];
const deg = THREE.MathUtils.degToRad;
const fr = x => x - Math.floor(x);
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const setPath = (o, p, v) => { const ks = p.split('.'), last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };
const selGroup = () => (S.groups || []).find(g => g.id === selGid) || null;
const fixtureCount = g => g.type === 'light' ? g.members.length : g.type === 'crowd' ? 0 : g.layout === 'grid' ? g.count * g.rows : g.count;

function newGroup(type, o = {}) {
  const n = (S.groups || []).filter(g => g.type === type).length + 1, pyro = type === 'pyro', light = type === 'light', area = type === 'area', crowd = type === 'crowd';
  return Object.assign({
    id: 'g' + Math.random().toString(36).slice(2, 9), type, name: `${TYPE_NAME[type]} ${n}`, on: true,
    layout: 'line', count: type === 'beam' ? 12 : pyro ? 6 : area ? 1 : 4, rows: 2, rowGap: 2, size: crowd ? 24 : area ? 6 : 18, bend: 40,
    pos: [0, crowd ? 0 : 8, 0], rot: [0, 0, 0], anchor: 'free', anchorAt: null,
    preset: type === 'beam' ? 'sweep' : type === 'laser' ? 'fan' : pyro ? 'together' : area ? 'static' : 'chase',
    cmode: pyro ? 'natural' : 'solid',
    color: type === 'beam' ? '#a9c8ff' : type === 'laser' ? '#2bff88' : pyro ? '#ff6a2a' : area ? '#fff0dc' : crowd ? '#9aa6c4' : '#ffd29a', color2: pyro ? '#2a8bff' : '#ff5fa2',
    speed: 1, intensity: light ? 3 : 1, phase: 0, angle: 4, beams: 10, spread: 50, mirror: false, stands: false,
    kind: 'flame', height: 5, burst: 1, interval: 4, beats: 4,
    members: [], axis: 'x', base: 0.35,
    pw: 3, ph: 1.5, panel: true,                                         // area light panel size (m), visible panel
    shape: 'rect', depth: 18, density: 2.2, hole: 0, face: 'stage'       // crowd area
  }, o);
}
function sanitizeGroup(o) {
  const type = TYPES.includes(o?.type) ? o.type : 'beam', g = newGroup(type, { name: '' });
  for (const k in g) {
    if (!o || !(k in o)) continue;
    if (k === 'anchorAt' || k === 'pos' || k === 'rot') g[k] = Array.isArray(o[k]) && o[k].length === 3 && o[k].every(Number.isFinite) ? o[k].slice() : g[k];
    else if (k === 'members') g.members = Array.isArray(o.members) ? o.members.filter(m => m && Number.isFinite(m.i) && typeof m.name === 'string').slice(0, 400).map(m => ({ i: m.i, name: m.name.slice(0, 160) })) : [];
    else if (typeof o[k] === typeof g[k]) g[k] = o[k];
  }
  if (!HEX.test(g.color)) g.color = newGroup(type).color;
  if (!HEX.test(g.color2)) g.color2 = '#ff5fa2';
  if (!LAYOUTS.includes(g.layout)) g.layout = 'line';
  if (!ANCHORS.includes(g.anchor) || type === 'light') g.anchor = 'free';
  if (!PYRO_KINDS.includes(g.kind)) g.kind = 'flame';
  if (!['x', 'y', 'z'].includes(g.axis)) g.axis = 'x';
  if (!['rect', 'circle'].includes(g.shape)) g.shape = 'rect';
  if (!['stage', 'center', 'forward'].includes(g.face)) g.face = 'stage';
  g.density = clamp(+g.density || 2.2, 0.1, 5); g.depth = clamp(+g.depth || 18, 0.5, 300); g.hole = clamp(+g.hole || 0, 0, 0.9);
  g.pw = clamp(+g.pw || 3, 0.1, 30); g.ph = clamp(+g.ph || 1.5, 0.1, 30);
  if (type === 'crowd') { g.size = clamp(g.size, 0.5, 300); g.rot = [0, g.rot[1], 0]; if (!['free', 'house'].includes(g.anchor)) g.anchor = 'free'; }
  else if (g.anchor === 'house') g.anchor = 'free';
  const presets = type === 'pyro' ? PYRO_PRESETS : type === 'light' ? LIGHT_PRESETS : type === 'area' ? AREA_PRESETS : null;
  if (presets && !presets.includes(g.preset)) g.preset = presets[0];
  if (type === 'pyro' ? !PYRO_CMODES.includes(g.cmode) : !CMODES.includes(g.cmode)) g.cmode = type === 'pyro' ? 'natural' : 'solid';
  g.count = clamp(Math.round(g.count) || 1, 1, type === 'beam' ? 48 : type === 'pyro' ? 24 : type === 'area' ? 8 : 16);
  g.rows = clamp(Math.round(g.rows) || 1, 1, 8); g.beams = clamp(Math.round(g.beams) || 1, 1, 32);
  g.height = clamp(+g.height || 5, 0.5, 20); g.burst = clamp(+g.burst || 1, 0.1, 10); g.interval = clamp(+g.interval || 4, 0.3, 30);
  if (![1, 2, 4, 8, 16].includes(g.beats)) g.beats = 4;
  g.name = String(g.name || TYPE_NAME[type]).slice(0, 40);
  return g;
}
// Area panels emit along their local +Z, so they are aimed with these rotations at each attach point.
const AREA_ROT = { 'truss-front': [-65, 180, 0], 'truss-back': [60, 0, 0], floor: [37, 180, 0], edge: [-5, 180, 0], 'led-top': [25, 0, 0], 'tower-left': [-15, 90, 0], 'tower-right': [-15, -90, 0], audience: [-27, 180, 0] };
const HOUSE_GAP = 2.2;          // barrier gap between the stage front and the first row
function anchorInfo(anchor, type, g = null) {
  if (type === 'crowd') return anchor === 'house' ? { pos: [0, 0, F.front + HOUSE_GAP + (g?.depth ?? 18) / 2], rot: [0, 0, 0], size: Math.round(F.w + 8) } : null;
  const a = anchorBase(anchor, type);
  if (a && type === 'area') { a.rot = AREA_ROT[anchor].slice(); if (anchor === 'floor') a.pos[1] += (g?.ph ?? 1.5) / 2; if (!a.layout) a.size = Math.min(a.size, 12); }
  return a;
}
function anchorBase(anchor, type) {
  const T = S.truss, W = T.width / 2, H = T.height, z = trussZ(), beam = type === 'beam', pyro = type === 'pyro';
  switch (anchor) {
    case 'truss-front': return { pos: [0, H - 0.62, z], rot: pyro ? [0, 0, 180] : [beam ? 0 : 4, 0, 0], size: T.width - 1.8 };
    case 'truss-back': return { pos: [0, H - 0.62, z - T.depth], rot: pyro ? [0, 0, 180] : [beam ? 0 : 4, 0, 0], size: T.width - 1.8 };
    case 'floor': return { pos: [0, F.deckH + (beam ? 0.14 : pyro ? 0.02 : 0.25), F.front - (pyro ? 0.5 : 0.8)], rot: beam ? [0, 0, 180] : pyro ? [0, 0, 0] : [-4, 0, 0], size: Math.max(F.w - 2.4, 2) };
    case 'edge': return { pos: [0, F.deckH + 1.5, F.front - 0.45], rot: beam ? [0, 0, 180] : pyro ? [0, 0, 0] : [-3, 0, 0], size: F.w * 0.78 };
    case 'led-top': { const c = F.hasLed ? F.ledMain.c : new V3(0, F.h, F.back + 1), top = F.hasLed ? F.ledTop : F.h; return { pos: [c.x, top + 0.35, c.z], rot: [beam || pyro ? 0 : 3, 0, 0], size: (F.hasLed ? F.ledMain.s.x : F.w) * 0.85 }; }
    case 'tower-left': case 'tower-right': { const s = anchor === 'tower-left' ? -1 : 1; return { pos: [s * W, (1.6 + H - 0.6) / 2, z + 0.45], rot: pyro ? [0, 0, 0] : [0, 0, 180], size: Math.max(H - 2.2, 1), layout: 'column' }; }
    case 'audience': { const cb = F.crowdBox; return { pos: [0, Math.max(H, 8), cb ? +((cb.z0 + cb.z1) / 2).toFixed(2) : F.front + 14], rot: pyro ? [0, 0, 180] : [0, 0, 0], size: T.width }; }
  }
  return null;
}
function placeGroup(g, anchor) {
  const a = g.type === 'light' ? null : anchorInfo(anchor, g.type, g);
  if (!a) { g.anchor = 'free'; g.anchorAt = null; return; }
  g.anchor = anchor; g.pos = a.pos.map(v => +v.toFixed(3)); g.rot = a.rot.slice(); g.size = +a.size.toFixed(2);
  if (a.layout) g.layout = a.layout; else if (g.layout === 'column') g.layout = 'line';
  if (anchor === 'edge' && g.type === 'laser') g.stands = true;
  g.anchorAt = g.pos.slice();
}
function refreshAnchors() {
  for (const g of S.groups || []) {
    if (g.anchor === 'free' || g.type === 'light') continue;
    const a = anchorInfo(g.anchor, g.type, g); if (!a) continue;
    if (g.anchorAt) for (let i = 0; i < 3; i++) g.pos[i] = +(g.pos[i] + a.pos[i] - g.anchorAt[i]).toFixed(3);
    else g.pos = a.pos.slice();
    g.anchorAt = a.pos.map(v => +v.toFixed(3));
  }
}
function defaultGroups() {
  const b = newGroup('beam', { name: 'Front truss beams' }); placeGroup(b, 'truss-front');
  const l = newGroup('laser', { name: 'Stage edge lasers' }); placeGroup(l, 'edge');
  return [b, l];
}
function migrateGroups(src) {
  const out = [], b = src?.beams, l = src?.lasers;
  if (b && typeof b === 'object') {
    const g = sanitizeGroup({ type: 'beam', name: 'Beams', on: b.on !== false, preset: b.preset, cmode: b.cmode, color: b.color, color2: b.color2, count: b.count, speed: b.speed, intensity: b.intensity, angle: b.angle });
    placeGroup(g, b.mount === 'floor' ? 'floor' : 'truss-front'); out.push(g);
  }
  if (l && typeof l === 'object') {
    const g = sanitizeGroup({ type: 'laser', name: 'Lasers', on: l.on !== false, preset: l.preset, cmode: l.cmode, color: l.color, count: l.emitters, beams: l.beams, spread: l.spread, speed: l.speed, intensity: l.intensity });
    placeGroup(g, l.mount === 'truss' ? 'truss-front' : l.mount === 'top' ? 'led-top' : 'edge'); out.push(g);
  }
  return out.length ? out : defaultGroups();
}
function ensureGroups() {
  if (Array.isArray(S.groups)) S.groups = S.groups.map(sanitizeGroup);
  else { S.groups = legacyRig ? migrateGroups(legacyRig) : defaultGroups(); legacyRig = null; }
  // Scenes from before crowd areas had one crowd sized by People and Area depth: turn it into a crowd area.
  if (!S.crowd.zoned) { S.crowd.zoned = true; if (!S.groups.some(g => g.type === 'crowd')) S.groups.push(defaultCrowdZone()); }
}
function defaultCrowdZone() {
  const c = S.crowd, depth = clamp(Math.round(c.depth || 18), 4, 80);
  const g = newGroup('crowd', { name: 'Floor crowd', depth });
  placeGroup(g, 'house');
  g.size = Math.round(F.w + 6 + 0.45 * depth);
  g.density = +clamp((c.count || 2600) / (g.size * depth), 0.3, 4).toFixed(1);
  return g;
}
function layoutPoints(g) {
  const pts = [], n = fixtureCount(g), size = Math.max(g.size, 0), half = Math.max(size / 2, 0.001);
  for (let i = 0; i < n; i++) {
    const p = new V3(), q = new THREE.Quaternion(), t = n === 1 ? 0.5 : i / (n - 1);
    let side = 0;
    if (g.layout === 'grid') {
      const c = i % g.count, r = Math.floor(i / g.count), tc = g.count === 1 ? 0.5 : c / (g.count - 1);
      p.set(lerp(-half, half, tc), 0, (r - (g.rows - 1) / 2) * g.rowGap); side = p.x / half;
    } else if (g.layout === 'circle') {
      const a = i / n * Math.PI * 2; p.set(Math.sin(a) * half, 0, Math.cos(a) * half); q.setFromAxisAngle(UPY, a); side = Math.sin(a);
    } else if (g.layout === 'column') {
      p.set(0, lerp(-half, half, t), 0);
    } else if (g.layout === 'arc' && Math.abs(g.bend) > 0.5) {
      const b = deg(g.bend), R = size / (2 * Math.sin(b / 2)), a = lerp(-b / 2, b / 2, t);
      p.set(R * Math.sin(a), 0, R * (1 - Math.cos(a))); q.setFromAxisAngle(UPY, -a); side = p.x / half;
    } else { p.set(lerp(-half, half, t), 0, 0); side = p.x / half; }
    pts.push({ p, q, side: clamp(side, -1, 1), u: n > 1 ? i / (n - 1) : 0.5 });
  }
  return pts;
}
function groundAt(x, z) {
  let y = 0;
  for (const r of F.receivers) if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) y = Math.max(y, r.y);
  if (F.kind === 'glb' && F.deckH > 0 && Math.abs(x) < F.w / 2 && z <= F.front && z >= F.back) y = Math.max(y, F.deckH);
  return y;
}
function destroyGroup(id) {
  const rt = RT.get(id); if (!rt) return;
  fxRoot.remove(rt.root);
  rt.root.traverse(o => { if (o.isInstancedMesh) o.dispose(); });
  rt.cone?.geometry.dispose(); rt.lmesh?.geometry.dispose(); rt.glow?.dispose(); rt.spots?.dispose();
  if (rt.pmesh) { rt.pmesh.geometry.dispose(); rt.pmesh.material.dispose(); }
  if (rt.outline) { overlay.remove(rt.outline); rt.outline.geometry.dispose(); }
  if (rt.g.type === 'crowd') crowdDirty = true;
  if (rt.lmats) {
    for (const r of meshRecs) if (r.lgid === id && r.lmat) { r.lmat = null; r.mesh.material = stageMat; }
    for (const m of rt.lmats) m.dispose();
  }
  RT.delete(id);
}
function buildGroup(g) {
  const clk = RT.get(g.id)?.clk || 0;
  destroyGroup(g.id);
  const root = new THREE.Group(), rt = { g, root, M: new THREE.Matrix4(), Q: new THREE.Quaternion(), fx: [], clk };
  if (g.type === 'light') {
    rt.lu = { uT: { value: 0 }, uBeat: { value: 0 }, uInt: { value: 0 }, uBase: { value: 0.35 }, uCount: { value: 1 }, uPreset: { value: 0 }, uCMode: { value: 0 }, uAxis: { value: 0 }, uMin: { value: 0 }, uMax: { value: 1 }, uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() }, uLed: { value: mainColor } };
    const used = new Set(); rt.recs = [];
    g.members = g.members.filter(m => {
      let rec = meshRecs[m.i];
      if (!rec || rec.name !== m.name || used.has(rec)) rec = meshRecs.find(r => r.name === m.name && !used.has(r));
      if (!rec) return false;
      used.add(rec); m.i = meshRecs.indexOf(rec); rt.recs.push(rec); return true;
    });
    rt.lu.uCount.value = rt.recs.length;
    rt.lmats = rt.recs.map((rec, k) => {
      const mat = new THREE.ShaderMaterial({ uniforms: { ...rt.lu, uIdx: { value: k } }, vertexShader: LIGHT_VERT, fragmentShader: LIGHT_FRAG, side: THREE.DoubleSide });
      if (rec.role === 'light' && rec.lgid && rec.lgid !== g.id) { const og = (S.groups || []).find(x => x.id === rec.lgid); if (og) og.members = og.members.filter(m => meshRecs[m.i] !== rec); }
      if (rec.role !== 'light') rec.prevRole = rec.role;
      rec.role = 'light'; rec.lgid = g.id; rec.lmat = mat; applyRole(rec);
      return mat;
    });
    fxRoot.add(root); RT.set(g.id, rt); relayoutGroup(g);
    return;
  }
  const n = fixtureCount(g);
  rt.pick = new THREE.Mesh(BOX, pickMat); rt.pick.visible = false; rt.pick.matrixAutoUpdate = false; rt.pick.userData.gid = g.id; root.add(rt.pick);
  if (g.type === 'crowd') {
    // People for every crowd area are drawn by one shared instanced mesh (buildCrowd); the area keeps its pick box and outline.
    rt.outline = new THREE.LineSegments(new THREE.BufferGeometry(), zoneLineMat);
    rt.outline.matrixAutoUpdate = false; rt.outline.visible = false; rt.outline.frustumCulled = false; overlay.add(rt.outline);
    rt.people = 0; rt.blocked = 0;
    fxRoot.add(root); RT.set(g.id, rt); relayoutGroup(g);
    return;
  }
  if (g.on) {
    if (g.type === 'beam') {
      const L = BEAM_LEN, tanH = Math.tan(g.angle * Math.PI / 360), rTop = 0.11;
      const geo = new THREE.CylinderGeometry(rTop, rTop + tanH * L, L, 40, 1, true); geo.translate(0, -L / 2, 0);
      rt.aC = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
      rt.aI = new THREE.InstancedBufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aColor', rt.aC); geo.setAttribute('aInt', rt.aI);
      rt.cone = new THREE.InstancedMesh(geo, beamMat, n); rt.cone.frustumCulled = false; rt.cone.renderOrder = 2;
      rt.heads = new THREE.InstancedMesh(HEAD_GEO, fixtureMat, n); rt.heads.frustumCulled = false;
      rt.bases = new THREE.InstancedMesh(BASE_GEO, fixtureMat, n);
      rt.glow = makeGlow(n, 0.42); rt.spots = makeSpots(n);
      Object.assign(rt, { L, tanH, rTop });
      root.add(rt.cone, rt.heads, rt.bases, rt.glow.mesh, rt.spots.mesh);
    } else if (g.type === 'laser') {
      const m = n * g.beams, geo = quadGeo(m, -0.5, 0.5, 0, 1);
      rt.A = { s: instAttr(geo, 'aStart', m, 3), d: instAttr(geo, 'aDir', m, 3), l: instAttr(geo, 'aLen', m, 1), c: instAttr(geo, 'aColor', m, 3), i: instAttr(geo, 'aInt', m, 1) };
      rt.lmesh = new THREE.Mesh(geo, laserMat); rt.lmesh.frustumCulled = false; rt.lmesh.renderOrder = 2;
      rt.housings = new THREE.InstancedMesh(HOUSING_GEO, fixtureMat, n);
      rt.glow = makeGlow(n, 0.2);
      root.add(rt.lmesh, rt.housings, rt.glow.mesh);
    } else if (g.type === 'area') {
      rt.panels = new THREE.InstancedMesh(PANEL_GEO, panelMat, n); rt.panels.frustumCulled = false;
      for (let i = 0; i < n; i++) rt.panels.setColorAt(i, _c.setRGB(1, 1, 1));
      rt.backs = new THREE.InstancedMesh(BOX, fixtureMat, n);
      rt.panels.visible = rt.backs.visible = g.panel;
      let used = 0; for (const o of RT.values()) used += o.alights?.length || 0;
      rt.alights = [];
      for (let i = 0; i < n && used + i < MAX_AREA; i++) { const L = new THREE.RectAreaLight(0xffffff, 0, g.pw, g.ph); root.add(L); rt.alights.push(L); }
      root.add(rt.panels, rt.backs);
    } else {
      const per = PYRO_PER[g.kind], m = n * per, geo = quadGeo(m, -1, 1, -1, 1), r = rng(m * 31 + n);
      const seed = new Float32Array(m * 4), em = new Float32Array(m);
      for (let i = 0; i < m; i++) { seed.set([r(), r(), r(), r()], i * 4); em[i] = Math.floor(i / per); }
      geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4)); geo.setAttribute('aEm', new THREE.InstancedBufferAttribute(em, 1));
      rt.pA = { o: instAttr(geo, 'aOrigin', m, 3), u: instAttr(geo, 'aUp', m, 3) };
      rt.per = per; rt.cueT = -1e4; rt.level = 0;
      rt.pu = { uTime: U.time, uNoise: U.noise, uWind: U.wind, uPhase: { value: 0 }, uPreset: { value: 0 }, uInterval: { value: 4 }, uBurst: { value: 1 }, uBeat: { value: 2 }, uCount: { value: n }, uCueT: { value: -1e4 }, uCueChase: { value: 0 }, uHeight: { value: 5 }, uInt: { value: 1 }, uCMode: { value: 0 }, uColA: { value: new THREE.Color() }, uColB: { value: new THREE.Color() }, uLight: crowdU.uLedLight, uAmb: crowdU.uAmb };
      const additive = g.kind === 'flame' || g.kind === 'sparks', opaque = g.kind === 'confetti';
      const mat = new THREE.ShaderMaterial({ uniforms: rt.pu, defines: { KIND: PYRO_KINDS.indexOf(g.kind) }, vertexShader: PYRO_VERT, fragmentShader: PYRO_FRAG, transparent: !opaque, depthWrite: opaque, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, side: THREE.DoubleSide });
      rt.pmesh = new THREE.Mesh(geo, mat); rt.pmesh.frustumCulled = false; rt.pmesh.renderOrder = additive ? 3 : 2;
      rt.units = new THREE.InstancedMesh(PYRO_GEO[g.kind], fixtureMat, n);
      root.add(rt.pmesh, rt.units);
    }
    if (g.stands) { rt.poles = new THREE.InstancedMesh(CYL, fixtureMat, n); root.add(rt.poles); }
  }
  fxRoot.add(root); RT.set(g.id, rt);
  relayoutGroup(g);
}
const _ge = new THREE.Euler(), _gp = new V3(), _gq = new THREE.Quaternion(), _gm = new THREE.Matrix4();
function relayoutGroup(g) {
  const rt = RT.get(g.id); if (!rt) return;
  rt.g = g;
  if (g.type === 'light') {
    const box = new THREE.Box3(); for (const r of rt.recs) box.expandByObject(r.mesh);
    rt.bbox = box;
    rt.pickM = box.isEmpty() ? null : new THREE.Matrix4().compose(box.getCenter(new V3()), _gq.identity(), box.getSize(new V3()).addScalar(0.15));
    if (g.id === selGid) updateSelBox();
    return;
  }
  if (g.type === 'crowd') { relayoutZone(rt, g); return; }
  rt.Q.setFromEuler(_ge.set(deg(g.rot[0]), deg(g.rot[1]), deg(g.rot[2])));
  rt.M.compose(_gp.fromArray(g.pos), rt.Q, ONE);
  rt.fx = layoutPoints(g).map(f => Object.assign(f, { wp: f.p.clone().applyMatrix4(rt.M), wq: rt.Q.clone().multiply(f.q) }));
  const box = new THREE.Box3(); for (const f of rt.fx) box.expandByPoint(f.p);
  box.expandByScalar(g.type === 'area' ? Math.max(g.pw, g.ph) / 2 + 0.15 : 0.45);
  rt.pickM = new THREE.Matrix4().multiplyMatrices(rt.M, _gm.compose(box.getCenter(new V3()), _gq.identity(), box.getSize(new V3())));
  rt.pick.matrix.copy(rt.pickM); rt.pick.matrixWorldNeedsUpdate = true; rt.pick.updateMatrixWorld();
  rt.center = new V3(); rt.upW = new V3(0, 1, 0).applyQuaternion(rt.Q);
  rt.fx.forEach((f, i) => {
    rt.center.add(f.wp);
    if (rt.bases) { _m.compose(_v.set(0, 0.36, 0).applyQuaternion(f.wq).add(f.wp), f.wq, ONE); rt.bases.setMatrixAt(i, _m); }
    if (rt.housings) { _m.compose(_v.set(0, 0, -0.2).applyQuaternion(f.wq).add(f.wp), f.wq, ONE); rt.housings.setMatrixAt(i, _m); }
    if (rt.units) { _m.compose(f.wp, f.wq, ONE); rt.units.setMatrixAt(i, _m); }
    if (rt.panels) {
      _m.compose(f.wp, f.wq, _s.set(g.pw, g.ph, 1)); rt.panels.setMatrixAt(i, _m);
      _m.compose(_v.set(0, 0, -0.07).applyQuaternion(f.wq).add(f.wp), f.wq, _s.set(g.pw + 0.1, g.ph + 0.1, 0.12)); rt.backs.setMatrixAt(i, _m);
    }
    const L = rt.alights?.[i];
    if (L) { L.position.copy(f.wp).addScaledVector(_v.set(0, 0, 1).applyQuaternion(f.wq), 0.02); L.quaternion.copy(f.wq).multiply(QY180); L.width = g.pw; L.height = g.ph; L.updateMatrixWorld(); }
    f.dir = new V3(0, 0, 1).applyQuaternion(f.wq);
    if (rt.poles) {
      const gy = groundAt(f.wp.x, f.wp.z), h = f.wp.y - gy - 0.12;
      _m.compose(_v.set(f.wp.x, gy + h / 2, f.wp.z), _q.identity(), h > 0.2 ? _s.set(0.035, h, 0.035) : _s.set(0, 0, 0)); rt.poles.setMatrixAt(i, _m);
    }
    if (rt.pA) {
      _v2.set(0, 1, 0).applyQuaternion(f.wq);
      for (let j = 0, k = i * rt.per; j < rt.per; j++, k++) { rt.pA.o.setXYZ(k, f.wp.x, f.wp.y, f.wp.z); rt.pA.u.setXYZ(k, _v2.x, _v2.y, _v2.z); }
    }
  });
  if (rt.fx.length) rt.center.divideScalar(rt.fx.length);
  if (rt.pA) { rt.pA.o.needsUpdate = true; rt.pA.u.needsUpdate = true; }
  for (const k of ['bases', 'housings', 'poles', 'units', 'panels', 'backs']) if (rt[k]) { rt[k].instanceMatrix.needsUpdate = true; rt[k].computeBoundingSphere(); }
  if (g.id === selGid) updateSelBox();
}
function rebuildAllGroups() {
  for (const id of [...RT.keys()]) destroyGroup(id);
  ensureGroups();
  for (const g of S.groups) buildGroup(g);
  for (const r of meshRecs) if (r.role === 'light' && !RT.has(r.lgid)) unLight(r);
  if (selGid && !selGroup()) selectGroup(null); else syncSelection();
  renderGroupList();
}
function relayoutAll() { for (const g of S.groups || []) relayoutGroup(g); syncSelection(); }

const _dir = new V3(), _c = new THREE.Color(), _cA = new THREE.Color(), _cB = new THREE.Color();
const RGB3 = [new THREE.Color('#ff2a3a'), new THREE.Color('#2aff5a'), new THREE.Color('#2a6bff')];
function groupColor(g, i, u, T, out) {
  if (g.cmode === 'duo') return out.copy(i % 2 ? _cB : _cA);
  if (g.cmode === 'rainbow') return out.setHSL(fr(u * 0.8 + T * 0.08), 1, 0.5);
  if (g.cmode === 'rgb') return out.copy(RGB3[((Math.floor(T * 0.5) + i) % 3 + 3) % 3]);
  if (g.cmode === 'led') return vivid(mainColor, out);
  return out.copy(_cA);
}
function updateGroups(t, dt) {
  const R = S.rig, recv = [...F.receivers, { y: 0, x0: -1e9, x1: 1e9, z0: -1e9, z1: 1e9 }];
  pyroGlow.setRGB(0, 0, 0);
  let li = 0; alN = 0;
  for (const rt of RT.values()) {
    const g = rt.g;
    if (g.type === 'crowd') continue;
    rt.clk += dt * g.speed * R.speed;
    const T = rt.clk + g.phase, dim = g.intensity * R.dimmer;
    _cA.set(g.color); _cB.set(g.color2);
    if (g.type === 'light') { updateLightGroup(rt, g, T, g.on ? dim : 0, t); continue; }
    if (!g.on || !rt.fx.length) continue;
    if (g.type === 'beam') updateBeamGroup(rt, g, T, dim, recv);
    else if (g.type === 'laser') updateLaserGroup(rt, g, T, dim);
    else if (g.type === 'area') updateAreaGroup(rt, g, T, dim, t);
    else {
      updatePyroGroup(rt, g, t);
      if (rt.level > 0.002) {
        const fl = g.kind === 'flame', amt = rt.level * dim;
        _c.set(fl ? 0xff7a2a : 0xffc35a);
        if (li < pyroLights.length) { const Lp = pyroLights[li++]; Lp.color.copy(_c); Lp.intensity = Math.min(amt, 1.5) * (fl ? 600 : 160) * Math.min(0.4 + g.height * 0.12, 1.6); Lp.position.copy(rt.center).addScaledVector(rt.upW, g.height * 0.45); }
        pyroGlow.add(_c.multiplyScalar(Math.min(amt, 1.5) * (fl ? 0.5 : 0.18)));
      }
    }
  }
  for (; li < pyroLights.length; li++) pyroLights[li].intensity = 0;
  crowdU.uACount.value = alN;
}
let alN = 0;
const _cP = new THREE.Color();
function areaLevel(g, i, u, T, t) {
  switch (g.preset) {
    case 'pulse': return 0.55 + 0.45 * Math.sin(T * 2.4 + u * 0.8);
    case 'chase': { let d = Math.abs(u - fr(T * 0.6)); d = Math.min(d, 1 - d); return Math.exp(-d * d * 40) + 0.05; }
    case 'flicker': return hash(i + 1, Math.floor(T * 10)) > 0.45 ? 1 : 0.08;
    case 'strobe': return fr(T * 5) < 0.15 ? 1.4 : 0;
    case 'bpm': return Math.exp(-fr((t + g.phase) * S.crowd.bpm / 60) * 5);
  }
  return 1;
}
function updateAreaGroup(rt, g, T, dim, t) {
  rt.fx.forEach((f, i) => {
    const k = areaLevel(g, i, f.u, T, t) * dim;
    groupColor(g, i, f.u, T, _cP);
    const L = rt.alights[i];
    if (L) { L.color.copy(_cP); L.intensity = k * AREA_NITS; }
    rt.panels.setColorAt(i, _c.copy(_cP).multiplyScalar(0.06 + k * 2.4));
    // the crowd has its own shader, so the first few panels are handed to it as soft lights
    if (alN < 8) { crowdU.uAPos.value[alN].copy(f.wp); crowdU.uADir.value[alN].copy(f.dir); crowdU.uACol.value[alN].copy(_cP).multiplyScalar(k * g.pw * g.ph * AREA_CROWD); alN++; }
  });
  rt.panels.instanceColor.needsUpdate = true;
}
function updateLightGroup(rt, g, T, dim, t) {
  const u = rt.lu, ax = Math.max(0, 'xyz'.indexOf(g.axis)), bpm = S.crowd.bpm;
  u.uT.value = T; u.uBeat.value = (t + g.phase) * bpm / 60; u.uInt.value = dim; u.uBase.value = g.base;
  u.uPreset.value = Math.max(0, LIGHT_PRESETS.indexOf(g.preset)); u.uCMode.value = Math.max(0, CMODES.indexOf(g.cmode));
  u.uColA.value.copy(_cA); u.uColB.value.copy(_cB); u.uAxis.value = ax;
  if (rt.bbox && !rt.bbox.isEmpty()) { u.uMin.value = rt.bbox.min.getComponent(ax); u.uMax.value = rt.bbox.max.getComponent(ax); }
}
function pyroFire(g, e, n, t, cueT) {
  const tt = t - g.phase, I = Math.max(g.interval, 0.2), B = g.burst, md = (a, b) => a - b * Math.floor(a / b);
  let on = false;
  switch (g.preset) {
    case 'together': on = md(tt, I) < B; break;
    case 'chase': on = md(tt - (n > 1 ? e / (n - 1) * I * 0.5 : 0), I) < B; break;
    case 'bpm': { const b = 60 / S.crowd.bpm * g.beats; on = md(tt, b) < Math.min(B, b * 0.5); break; }
    case 'random': on = hash(e * 13.1, Math.floor(tt / I) * 7.7) > 0.5 && md(tt, I) < B; break;
    case 'continuous': on = true; break;
  }
  const ct = t - cueT - (g.preset === 'chase' ? e * 0.15 : 0);
  return on || (ct >= 0 && ct <= B) ? 1 : 0;
}
function updatePyroGroup(rt, g, t) {
  const u = rt.pu;
  u.uPhase.value = g.phase; u.uPreset.value = Math.max(0, PYRO_PRESETS.indexOf(g.preset)); u.uInterval.value = Math.max(g.interval, 0.2); u.uBurst.value = g.burst;
  u.uBeat.value = 60 / S.crowd.bpm * g.beats; u.uCount.value = rt.fx.length; u.uCueT.value = rt.cueT; u.uCueChase.value = g.preset === 'chase' ? 1 : 0;
  u.uHeight.value = g.height; u.uInt.value = g.intensity * S.rig.dimmer; u.uCMode.value = Math.max(0, PYRO_CMODES.indexOf(g.cmode));
  u.uColA.value.copy(_cA); u.uColB.value.copy(_cB);
  if (g.kind === 'flame' || g.kind === 'sparks') {
    const n = rt.fx.length; let s = 0;
    for (let e = 0; e < n; e++) s += pyroFire(g, e, n, t - 0.1, rt.cueT);
    rt.level += (s / Math.max(n, 1) - rt.level) * 0.35;
  } else rt.level = 0;
}
function firePyro(g) { const rt = RT.get(g?.id); if (!rt || g.type !== 'pyro' || !g.on) return false; rt.cueT = U.time.value; return true; }
function fireAllPyro() {
  let n = 0; for (const g of S.groups || []) if (firePyro(g)) n++;
  toast(n ? `Fired ${n} pyro array${n > 1 ? 's' : ''}` : 'No pyro arrays yet. Add one in Rig.');
}
function updateBeamGroup(rt, g, T, dim, recv) {
  rt.fx.forEach((f, i) => {
    const u = f.u, side = f.side;
    let pan = side * 0.2, tilt = 0.3, k = 1;
    switch (g.preset) {
      case 'static': pan = side * 0.22; tilt = 0.26; break;
      case 'sweep': pan = Math.sin(T * 1.1) * 0.9; tilt = 0.5; break;
      case 'fan': pan = (side < 0 ? -1 : 1) * 1.35; tilt = Math.abs(side) * (0.15 + 0.6 * (0.5 + 0.5 * Math.sin(T * 1.2))); break;
      case 'circle': pan = T * 1.6 + u * Math.PI; tilt = 0.38; break;
      case 'wave': pan = 0; tilt = 0.12 + 0.55 * (0.5 + 0.5 * Math.sin(T * 2.2 - u * 6)); break;
      case 'cross': pan = (side < 0 ? 1 : -1) * 1.25; tilt = 0.42 + 0.25 * Math.sin(T * 1.4 + i * 0.5); break;
      case 'bally': pan = Math.sin(T * 0.9 + i * 1.7) * 0.8 + Math.sin(T * 0.37 + i) * 0.5; tilt = 0.45 + 0.35 * Math.sin(T * 0.7 + i * 2.3); break;
      case 'audience': pan = 0.55 * Math.sin(T * 0.7 + u * 3); tilt = 1.15 + 0.1 * Math.sin(T + i); break;
      case 'chase': { let d = Math.abs(u - fr(T * 0.6)); d = Math.min(d, 1 - d); k = Math.exp(-d * d * 80) + 0.03; break; }
      case 'flicker': k = hash(i, Math.floor(T * 12)) > 0.5 ? 1 : 0.05; break;
      case 'strobe': k = fr(T * 5) < 0.15 ? 1.4 : 0; break;
    }
    if (g.mirror && (g.layout === 'column' ? g.pos[0] < 0 : side < 0)) pan = -pan;
    const st = Math.sin(tilt), ct = Math.cos(tilt);
    _dir.set(st * Math.sin(pan), -ct, st * Math.cos(pan)).applyQuaternion(f.wq).normalize();
    groupColor(g, i, u, T, _c);
    const I = k * dim;
    _q.setFromUnitVectors(DOWN, _dir); _m.compose(f.wp, _q, ONE);
    rt.cone.setMatrixAt(i, _m); rt.heads.setMatrixAt(i, _m);
    rt.aC.setXYZ(i, _c.r, _c.g, _c.b); rt.aI.setX(i, I);
    rt.glow.set(i, f.wp, _dir, _c, I);
    let tHit = Infinity;
    if (_dir.y < -0.05) for (const r of recv) {
      const tt = (r.y - f.wp.y) / _dir.y; if (tt <= 0.3 || tt >= tHit) continue;
      const x = f.wp.x + _dir.x * tt, z = f.wp.z + _dir.z * tt;
      if (x < r.x0 || x > r.x1 || z < r.z0 || z > r.z1) continue;
      tHit = tt;
    }
    if (tHit < rt.L * 0.95) {
      const rad = rt.rTop + rt.tanH * tHit, major = rad / Math.max(-_dir.y, 0.25), hl = Math.hypot(_dir.x, _dir.z);
      const ax = hl > 1e-3 ? _dir.x / hl : 1, az = hl > 1e-3 ? _dir.z / hl : 0;
      _v.copy(f.wp).addScaledVector(_dir, tHit); _v.y += 0.012;
      rt.spots.set(i, _v, ax, az, major * 1.25, rad * 1.25, _c, I * 0.7 / (1 + tHit * tHit * 0.004) / Math.sqrt(Math.max(rad * major, 0.04)));
    } else rt.spots.set(i, _v.set(0, -100, 0), 1, 0, 0.01, 0.01, _c, 0);
  });
  rt.cone.instanceMatrix.needsUpdate = true; rt.heads.instanceMatrix.needsUpdate = true;
  rt.aC.needsUpdate = true; rt.aI.needsUpdate = true; rt.glow.flush(); rt.spots.flush();
}
function updateLaserGroup(rt, g, T, dim) {
  const K = g.beams, spread = deg(g.spread), A = rt.A;
  let idx = 0;
  rt.fx.forEach((f, ei) => {
    let kSum = 0;
    const flip = g.mirror && (g.layout === 'column' ? g.pos[0] < 0 : f.side < 0);
    for (let j = 0; j < K; j++, idx++) {
      const u = K === 1 ? 0.5 : j / (K - 1), s = u * 2 - 1;
      let yaw = 0, el = 0, k = 1;
      switch (g.preset) {
        case 'fan': yaw = s * spread / 2 * (0.55 + 0.45 * Math.sin(T * 0.9 + ei * 0.4)); el = 0.05 * Math.sin(T * 0.6); break;
        case 'scan': yaw = Math.sin(T * 1.8 + ei * 0.9) * spread / 2 + s * 0.014; break;
        case 'tunnel': { const a = j / K * Math.PI * 2 + T * 1.4, c = spread * 0.22; yaw = Math.sin(a) * c; el = 0.04 + Math.cos(a) * c; break; }
        case 'wave': yaw = s * spread / 2; el = 0.13 * Math.sin(T * 3 - u * 7 + ei); break;
        case 'cross': yaw = (f.side < 0 ? 1 : f.side > 0 ? -1 : 0) * (0.3 + 0.25 * Math.sin(T * 1.3)) + s * 0.05; break;
        case 'sky': yaw = j / K * Math.PI * 2 + T * 0.6 + ei; el = 1.05 + 0.25 * Math.sin(T + u * 6); break;
        case 'flicker': yaw = s * spread / 2; k = hash(ei * 31 + j, Math.floor(T * 16)) > 0.5 ? 1 : 0; break;
      }
      if (flip) yaw = -yaw;
      const ce = Math.cos(el);
      _dir.set(ce * Math.sin(yaw), Math.sin(el), ce * Math.cos(yaw)).applyQuaternion(f.wq).normalize();
      let len = 75; if (_dir.y < -0.002) len = Math.min(len, Math.max(f.wp.y - 0.01, 0) / -_dir.y);
      groupColor(g, g.cmode === 'rainbow' ? j : ei, g.cmode === 'rainbow' ? u : f.u, T, _c);
      const I = k * dim; kSum += I;
      A.s.setXYZ(idx, f.wp.x, f.wp.y, f.wp.z); A.d.setXYZ(idx, _dir.x, _dir.y, _dir.z); A.l.setX(idx, len); A.c.setXYZ(idx, _c.r, _c.g, _c.b); A.i.setX(idx, I);
    }
    rt.glow.set(ei, f.wp, _v.set(0, 0.2, 1).applyQuaternion(f.wq).normalize(), _c, Math.min(kSum / Math.max(K, 1), 1) * 0.9);
  });
  for (const a of Object.values(A)) a.needsUpdate = true;
  rt.glow.flush();
}

/* ---- light-mesh membership ---- */
function afterRoleChange() { computeLed(); refreshAnchors(); relayoutAll(); renderObjects(); updateModelInfo(); renderDock(); }
function lightTargetGroup() {
  const s = selGroup(); if (s?.type === 'light') return s;
  let g = (S.groups || []).find(x => x.type === 'light');
  if (!g) { g = newGroup('light'); S.groups.push(g); }
  return g;
}
function addToLight(rec, g = lightTargetGroup()) {
  if (rec.role === 'light' && rec.lgid === g.id) return g;
  if (rec.role === 'light') removeFromLight(rec, true);
  g.members.push({ i: meshRecs.indexOf(rec), name: rec.name });
  buildGroup(g); renderGroupList(); if (g.id === selGid) syncGroupEditor(); save();
  return g;
}
function removeFromLight(rec, quiet = false) {
  const g = (S.groups || []).find(x => x.id === rec.lgid);
  unLight(rec);
  if (g) { g.members = g.members.filter(m => meshRecs[m.i] !== rec); buildGroup(g); }
  if (!quiet) { renderGroupList(); if (g && g.id === selGid) syncGroupEditor(); save(); }
}
function setLightPick(id) {
  lightPick = id; document.body.classList.toggle('picking', !!id); hidePick();
  if (id) toast('Click objects in the view to add or remove them. Press Esc or Done when finished.', 5000);
  if (selGroup()?.type === 'light') syncGroupEditor();
}

/* ---- selection and the transform gizmo ---- */
const selBox = new THREE.LineSegments(new THREE.EdgesGeometry(BOX), new THREE.LineBasicMaterial({ color: 0xff8fa3, transparent: true, opacity: 0.8, depthTest: false, toneMapped: false }));
selBox.matrixAutoUpdate = false; selBox.visible = false; overlay.add(selBox);
const proxy = new THREE.Object3D(); overlay.add(proxy);
const tc = new TransformControls(camera, renderer.domElement);
tc.setSize(0.85); overlay.add(tc.getHelper());
let scaleBase = null, edSyncQueued = false;
tc.addEventListener('dragging-changed', e => { controls.enabled = !e.value; if (e.value) { tween = null; hidePick(); } });
tc.addEventListener('mouseDown', () => { const g = selGroup(); if (g) scaleBase = { size: g.size, rowGap: g.rowGap, depth: g.depth, pw: g.pw, ph: g.ph }; });
tc.addEventListener('mouseUp', () => { proxy.scale.set(1, 1, 1); scaleBase = null; syncGroupEditor(); save(); });
tc.addEventListener('objectChange', () => {
  const g = selGroup(); if (!g || g.type === 'light') return;
  const sx = Math.abs(proxy.scale.x), sy = Math.abs(proxy.scale.y), sz = Math.abs(proxy.scale.z);
  if (tc.mode === 'scale') {
    if (!scaleBase) return;
    if (g.type === 'crowd') { g.size = +clamp(scaleBase.size * sx, 0.5, 300).toFixed(2); if (g.shape === 'rect') g.depth = +clamp(scaleBase.depth * sz, 0.5, 300).toFixed(2); }
    else if (g.type === 'area') { g.pw = +clamp(scaleBase.pw * sx, 0.1, 30).toFixed(2); g.ph = +clamp(scaleBase.ph * sy, 0.1, 30).toFixed(2); if (g.count > 1) g.size = +clamp(scaleBase.size * sx, 0, 200).toFixed(2); }
    else {
      g.size = +clamp(scaleBase.size * (g.layout === 'column' ? sy : sx), 0, 200).toFixed(2);
      if (g.layout === 'grid') g.rowGap = +clamp(scaleBase.rowGap * sz, 0.1, 50).toFixed(2);
    }
  } else {
    g.pos = proxy.position.toArray().map(v => +v.toFixed(3));
    if (g.type === 'crowd') { const f = _v.set(0, 0, 1).applyQuaternion(proxy.quaternion); g.rot = [0, +(Math.atan2(f.x, f.z) * 180 / Math.PI).toFixed(1), 0]; }
    else g.rot = [proxy.rotation.x, proxy.rotation.y, proxy.rotation.z].map(v => +(v * 180 / Math.PI).toFixed(1));
  }
  relayoutGroup(g);
  if (!edSyncQueued) { edSyncQueued = true; requestAnimationFrame(() => { edSyncQueued = false; syncGroupEditor(); }); }
});
function setGizmoMode(m) {
  const g = selGroup();
  tc.setMode(m); tc.setSpace(m === 'translate' ? 'world' : 'local');
  const col = g?.layout === 'column';
  if (g?.type === 'crowd') { tc.showX = m !== 'rotate'; tc.showY = m !== 'scale'; tc.showZ = m === 'translate' || (m === 'scale' && g.shape === 'rect'); }
  else if (g?.type === 'area' && m === 'scale') { tc.showX = true; tc.showY = true; tc.showZ = false; }
  else { tc.showX = !(m === 'scale' && col); tc.showY = m !== 'scale' || col; tc.showZ = m !== 'scale' || g?.layout === 'grid'; }
  $$('#gMode button').forEach(b => b.classList.toggle('on', b.dataset.v === m));
}
function syncProxy() {
  const g = selGroup(); if (!g || g.type === 'light') return;
  proxy.position.fromArray(g.pos); proxy.rotation.set(deg(g.rot[0]), deg(g.rot[1]), deg(g.rot[2])); proxy.scale.set(1, 1, 1); proxy.updateMatrixWorld();
}
function updateSelBox() {
  const rt = RT.get(selGid);
  for (const o of RT.values()) if (o.outline) o.outline.visible = o === rt;
  if (!rt?.pickM || rt.g.type === 'crowd') { selBox.visible = false; return; }
  selBox.matrix.copy(rt.pickM); selBox.matrixWorldNeedsUpdate = true; selBox.visible = true;
}
function selectGroup(id, focus = false) {
  if (lightPick && lightPick !== id) setLightPick(null);
  selGid = id && (S.groups || []).some(g => g.id === id) ? id : null;
  const g = selGroup();
  if (g && g.type !== 'light') { syncProxy(); tc.attach(proxy); setGizmoMode(tc.mode || 'translate'); } else tc.detach();
  updateSelBox(); renderGroupList(); renderGroupEditor();
  if (g && focus) {
    setTab('rig');
    if (innerWidth <= 860) document.body.classList.add('sheet');
    requestAnimationFrame(() => $('#gEd').scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }
}
function syncSelection() {
  const g = selGroup();
  if (g) { if (g.type !== 'light') syncProxy(); updateSelBox(); syncGroupEditor(); }
  else { tc.detach(); selBox.visible = false; }
}
function addGroup(type) {
  const g = newGroup(type);
  if (type === 'light') {
    S.groups.push(g); buildGroup(g); selectGroup(g.id, true); setLightPick(g.id); save();
    return;
  }
  if (type === 'crowd') {
    if (!S.groups.some(x => x.type === 'crowd' && x.anchor === 'house')) placeGroup(g, 'house');
    else { const cb = F.crowdBox; g.depth = 12; g.size = Math.round(F.w + 8); g.pos = [0, 0, +((cb ? cb.z1 : F.front + HOUSE_GAP) + g.depth / 2 + 1.5).toFixed(2)]; }
    if (!S.crowd.on) { S.crowd.on = true; syncAll(); }
    S.groups.push(g); buildGroup(g); selectGroup(g.id, true); setGizmoMode('translate'); save();
    toast(`Added ${g.name}. Drag it, change its shape, size or density. Nobody stands on the stage, so overlapping it just clears those spots.`, 6000);
    return;
  }
  const order = { beam: ['truss-front', 'floor', 'truss-back', 'tower-left', 'tower-right', 'audience'], laser: ['edge', 'led-top', 'truss-front', 'audience', 'floor'], pyro: ['floor', 'edge', 'truss-front', 'led-top', 'audience'], area: ['truss-front', 'tower-left', 'tower-right', 'truss-back', 'floor', 'audience', 'led-top'] }[type];
  const used = new Set(S.groups.filter(x => x.type === type).map(x => x.anchor));
  const free = order.find(a => !used.has(a));
  if (free) placeGroup(g, free); else { g.pos = [0, type === 'pyro' ? F.deckH : 6, F.front + 4]; g.size = 12; }
  S.groups.push(g); buildGroup(g); selectGroup(g.id, true); setGizmoMode('translate'); save();
  const nA = [...RT.values()].reduce((a, o) => a + (o.alights?.length || 0), 0);
  toast(type === 'area' && fixtureCount(g) > (RT.get(g.id)?.alights?.length || 0) ? `Added ${g.name}. The scene already has ${nA} area lights, the most that can cast light; its panels still glow.` : `Added ${g.name}. Drag the gizmo to place it, or pick where to attach it.`, 5000);
}
function duplicateGroup() {
  const g = selGroup(); if (!g) return;
  const c = sanitizeGroup(structuredClone(g));
  c.id = 'g' + Math.random().toString(36).slice(2, 9); c.name = `${g.name} copy`.slice(0, 40);
  if (c.type === 'light') c.members = [];
  else if (c.type === 'crowd') { c.anchor = 'free'; c.anchorAt = null; c.pos[0] = +(c.pos[0] + c.size + 1).toFixed(2); }
  else c.pos[2] = +(c.pos[2] - 1).toFixed(3);
  if (c.anchorAt) c.anchorAt = c.anchorAt.slice();
  S.groups.splice(S.groups.indexOf(g) + 1, 0, c); buildGroup(c); selectGroup(c.id, true);
  if (c.type === 'light') setLightPick(c.id); else setGizmoMode('translate');
  save(); toast(`Duplicated as ${c.name}`);
}
function deleteGroup() {
  const g = selGroup(); if (!g) return;
  const i = S.groups.indexOf(g); lastDeleted = { g, i };
  if (g.type === 'light') for (const r of meshRecs) if (r.lgid === g.id) unLight(r);
  S.groups.splice(i, 1); destroyGroup(g.id); selectGroup(null); renderObjects(); save();
  toast(`Deleted ${g.name}. Press Ctrl+Z to bring it back.`, 5000);
}
function undoDelete() {
  if (!lastDeleted) return false;
  const { g, i } = lastDeleted; lastDeleted = null;
  S.groups.splice(Math.min(i, S.groups.length), 0, g); buildGroup(g); selectGroup(g.id, true); renderObjects(); save();
  toast(`Restored ${g.name}`); return true;
}

/* ================= crowd: low-poly human ================= */
function loft(rings, segs) {
  // rings: [y, rx, rz, cx = 0, cz = 0] from bottom to top; closed with caps
  const pos = [], idx = [];
  rings.forEach(([y, rx, rz, cx = 0, cz = 0]) => { for (let s = 0; s < segs; s++) { const a = s / segs * Math.PI * 2; pos.push(cx + Math.cos(a) * rx, y, cz + Math.sin(a) * rz); } });
  for (let r = 0; r < rings.length - 1; r++) for (let s = 0; s < segs; s++) { const a = r * segs + s, b = r * segs + (s + 1) % segs; idx.push(a, a + segs, b, b, a + segs, b + segs); }
  const r0 = rings[0], rN = rings[rings.length - 1], cb = pos.length / 3, ct = cb + 1;
  pos.push(r0[3] || 0, r0[0] - r0[2] * 0.25, r0[4] || 0, rN[3] || 0, rN[0] + rN[2] * 0.25, rN[4] || 0);
  const top = (rings.length - 1) * segs;
  for (let s = 0; s < segs; s++) { idx.push(cb, s, (s + 1) % segs); idx.push(ct, top + (s + 1) % segs, top + s); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function personGeometry() {
  const parts = [];
  const add = (g, part) => { if (g.attributes.uv) g.deleteAttribute('uv'); if (g.attributes.uv1) g.deleteAttribute('uv1'); parts.push([g, part]); };
  // torso, hips and neck in one smooth loft
  add(loft([[0.86, 0.15, 0.1], [0.96, 0.18, 0.115], [1.1, 0.145, 0.1], [1.24, 0.166, 0.115], [1.35, 0.19, 0.11], [1.43, 0.175, 0.09], [1.49, 0.075, 0.065], [1.6, 0.05, 0.052]], 10), 0);
  // head: slightly tall egg, faceless like a mannequin
  const head = new THREE.SphereGeometry(1, 10, 8); head.scale(0.092, 0.118, 0.104); head.translate(0, 1.68, 0.012); add(head, 1);
  for (const s of [-1, 1]) {
    const x = s * 0.215;
    add(loft([[1.13, 0.037, 0.04, x], [1.28, 0.045, 0.047, x], [1.42, 0.052, 0.055, x - s * 0.012]], 7), s < 0 ? 2 : 3);
    add(loft([[0.86, 0.027, 0.03, x], [1.0, 0.035, 0.036, x], [1.135, 0.039, 0.041, x]], 7), s < 0 ? 5 : 6);
    const hand = new THREE.SphereGeometry(1, 7, 5); hand.scale(0.032, 0.068, 0.025); hand.translate(x, 0.8, 0.006); add(hand, s < 0 ? 5 : 6);
    const lx = s * 0.098;
    add(loft([[0.07, 0.042, 0.048, lx, 0], [0.12, 0.046, 0.05, lx], [0.33, 0.06, 0.066, lx, -0.012], [0.5, 0.052, 0.056, lx], [0.72, 0.076, 0.082, lx * 0.98], [0.93, 0.094, 0.1, lx * 0.9]], 8), 7);
    const foot = new THREE.BoxGeometry(0.085, 0.07, 0.24); foot.translate(lx, 0.035, 0.055); add(foot, 7);
  }
  const stick = new THREE.CylinderGeometry(0.013, 0.013, 0.24, 6); stick.translate(0.215, 0.66, 0.02); add(stick, 4);
  let nv = 0, ni = 0; for (const [g] of parts) { nv += g.attributes.position.count; ni += g.index.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), prt = new Float32Array(nv), ind = new Uint16Array(ni);
  let ov = 0, oi = 0;
  for (const [g, part] of parts) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, ov * 3); nor.set(g.attributes.normal.array, ov * 3); prt.fill(part, ov, ov + c);
    const src = g.index.array; for (let i = 0; i < src.length; i++) ind[oi + i] = src[i] + ov;
    ov += c; oi += src.length; g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('aPart', new THREE.BufferAttribute(prt, 1));
  g.setIndex(new THREE.BufferAttribute(ind, 1));
  return g;
}
const PERSON = personGeometry();
const crowdU = {
  uTime: U.time, uEnergy: { value: 0.75 }, uJump: { value: 0.3 }, uBpm: { value: 124 }, uSticks: { value: 1 }, uSMode: { value: 1 },
  uSColor: { value: new THREE.Color() }, uSBright: { value: 2 }, uLed: { value: mainColor }, uLedLight: { value: new THREE.Color() }, uTone: { value: 0.35 },
  uStageDir: { value: new V3(0, 0.35, -1).normalize() }, uAmb: { value: new THREE.Color(0.3, 0.32, 0.42) },
  uAPos: { value: Array.from({ length: 8 }, () => new V3()) }, uADir: { value: Array.from({ length: 8 }, () => new V3(0, 0, 1)) },
  uACol: { value: Array.from({ length: 8 }, () => new THREE.Color(0, 0, 0)) }, uACount: { value: 0 }
};
const crowdMat = new THREE.ShaderMaterial({ uniforms: crowdU, vertexShader: CROWD_VERT, fragmentShader: CROWD_FRAG });
let crowdMesh = null, crowdDirty = false;

/* ---- stage footprint: where people can't stand ---- */
// A top-down grid over the stage model holding, per cell, the lowest and highest geometry above it. People standing
// at height y are kept out of any cell where something spans their body (y + 0.3 … y + 2.2 m): decks, risers, walls,
// floor-standing screens. Flown screens, ceilings and a venue floor don't block. Truss tower feet block too.
let BLK = null;
const CLEAR = 0.45;             // metres kept free around anything that blocks
function buildBlockMap() {
  BLK = null;
  const box = new THREE.Box3(); for (const r of meshRecs) box.expandByObject(r.mesh);
  if (box.isEmpty()) return;
  const x0 = box.min.x - 1, z0 = box.min.z - 1, W = box.max.x - box.min.x + 2, D = box.max.z - box.min.z + 2;
  const cs = Math.max(0.15, Math.max(W, D) / 480), nx = Math.ceil(W / cs), nz = Math.ceil(D / cs);
  const lo = new Float32Array(nx * nz).fill(Infinity), hi = new Float32Array(nx * nz).fill(-Infinity);
  const mark = (ix, iz, a, b) => { if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) return; const k = iz * nx + ix; if (a < lo[k]) lo[k] = a; if (b > hi[k]) hi[k] = b; };
  const line = (ax, az, bx, bz, a, b) => { const st = Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(bz - az))) + 1; for (let i = 0; i <= st; i++) mark(Math.floor(ax + (bx - ax) * i / st), Math.floor(az + (bz - az) * i / st), a, b); };
  const P = new V3();
  for (const r of meshRecs) {
    const m = r.mesh, pos = m.geometry.attributes.position; if (!pos) continue;
    m.updateWorldMatrix(true, false);
    const n = pos.count, w = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { P.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); w[i * 3] = (P.x - x0) / cs; w[i * 3 + 1] = P.y; w[i * 3 + 2] = (P.z - z0) / cs; }
    const idx = m.geometry.index?.array, tn = idx ? idx.length / 3 : Math.floor(n / 3);
    for (let t = 0; t < tn; t++) {
      const a = (idx ? idx[t * 3] : t * 3) * 3, b = (idx ? idx[t * 3 + 1] : t * 3 + 1) * 3, c = (idx ? idx[t * 3 + 2] : t * 3 + 2) * 3;
      const ax = w[a], az = w[a + 2], bx = w[b], bz = w[b + 2], cx = w[c], cz = w[c + 2];
      const ylo = Math.min(w[a + 1], w[b + 1], w[c + 1]), yhi = Math.max(w[a + 1], w[b + 1], w[c + 1]);
      line(ax, az, bx, bz, ylo, yhi); line(bx, bz, cx, cz, ylo, yhi); line(cx, cz, ax, az, ylo, yhi);   // walls seen edge-on
      const det = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      if (Math.abs(det) < 0.5) continue;
      const mx0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), mx1 = Math.min(nx - 1, Math.ceil(Math.max(ax, bx, cx)));
      const mz0 = Math.max(0, Math.floor(Math.min(az, bz, cz))), mz1 = Math.min(nz - 1, Math.ceil(Math.max(az, bz, cz)));
      for (let iz = mz0; iz <= mz1; iz++) for (let ix = mx0; ix <= mx1; ix++) {
        const px = ix + 0.5, pz = iz + 0.5;
        const u = ((bx - px) * (cz - pz) - (cx - px) * (bz - pz)) / det, v = ((cx - px) * (az - pz) - (ax - px) * (cz - pz)) / det;
        if (u >= 0 && v >= 0 && u + v <= 1) mark(ix, iz, ylo, yhi);
      }
    }
  }
  BLK = { x0, z0, cs, nx, nz, lo, hi, r: Math.ceil(CLEAR / cs) };
}
let towerFeet = [];
function blockedAt(x, z, y) {
  for (const [tx, tz] of towerFeet) if ((x - tx) ** 2 + (z - tz) ** 2 < 0.75 * 0.75) return true;
  if (!BLK) return false;
  const { x0, z0, cs, nx, nz, lo, hi, r } = BLK, cx = Math.floor((x - x0) / cs), cz = Math.floor((z - z0) / cs);
  if (cx < -r || cz < -r || cx >= nx + r || cz >= nz + r) return false;
  for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    if (dx * dx + dz * dz > r * r + 1) continue;
    const ix = cx + dx, iz = cz + dz; if (ix < 0 || iz < 0 || ix >= nx || iz >= nz) continue;
    const k = iz * nx + ix; if (hi[k] > y + 0.3 && lo[k] < y + 2.2) return true;
  }
  return false;
}

/* ---- crowd areas ---- */
const zoneDims = g => g.shape === 'circle' ? [g.size, g.size] : [g.size, g.depth];
const zoneArea = g => g.shape === 'circle' ? Math.PI * (g.size / 2) ** 2 * (1 - g.hole * g.hole) : g.size * g.depth;
function zoneHas(g, lx, lz) {
  if (g.shape === 'circle') { const r = Math.hypot(lx, lz), R = g.size / 2; return r <= R && r >= R * g.hole; }
  return Math.abs(lx) <= g.size / 2 && Math.abs(lz) <= g.depth / 2;
}
function inZone(g, x, z) {
  const th = deg(g.rot[1]), c = Math.cos(th), s = Math.sin(th), dx = x - g.pos[0], dz = z - g.pos[2];
  return zoneHas(g, dx * c - dz * s, dx * s + dz * c);
}
function relayoutZone(rt, g) {
  rt.Q.setFromAxisAngle(UPY, deg(g.rot[1])); rt.M.compose(_gp.fromArray(g.pos), rt.Q, ONE);
  const [w, d] = zoneDims(g);
  rt.pickM = new THREE.Matrix4().multiplyMatrices(rt.M, _gm.compose(_v.set(0, 0.9, 0), _gq.identity(), _s.set(w, 1.8, d)));
  rt.pick.matrix.copy(rt.pickM); rt.pick.matrixWorldNeedsUpdate = true; rt.pick.updateMatrixWorld();
  rt.center = new V3().fromArray(g.pos); rt.upW = new V3(0, 1, 0); rt.fx = [];
  const pts = [], y = 0.05, seg = (ax, az, bx, bz) => pts.push(ax, y, az, bx, y, bz);
  if (g.shape === 'circle') {
    for (const R of g.hole > 0.01 ? [w / 2, w / 2 * g.hole] : [w / 2]) for (let i = 0, N = 72; i < N; i++) { const a = i / N * Math.PI * 2, b = (i + 1) / N * Math.PI * 2; seg(Math.sin(a) * R, Math.cos(a) * R, Math.sin(b) * R, Math.cos(b) * R); }
  } else {
    const hw = w / 2, hd = d / 2;
    seg(-hw, -hd, hw, -hd); seg(hw, -hd, hw, hd); seg(hw, hd, -hw, hd); seg(-hw, hd, -hw, -hd);
    seg(-hw * 0.12, -hd - 0.4, 0, -hd); seg(hw * 0.12, -hd - 0.4, 0, -hd);   // small notch marks the front edge
  }
  rt.outline.geometry.dispose(); rt.outline.geometry = new THREE.BufferGeometry();
  rt.outline.geometry.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  rt.outline.matrix.copy(rt.M); rt.outline.matrixWorldNeedsUpdate = true;
  crowdDirty = true;
  if (g.id === selGid) updateSelBox();
}
const seedOf = id => { let h = 2166136261; for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
// People sit on a jittered staggered grid in the area's own frame, so the pattern moves with the area. Spots on the
// stage, in a truss tower or inside an earlier area are skipped: moving an area over the stage clears those people.
function zonePoints(g, prev, dens, out) {
  const sp = 1 / Math.sqrt(dens), r = rng(seedOf(g.id)), [w, d] = zoneDims(g), hw = w / 2, hd = d / 2;
  const th = deg(g.rot[1]), c = Math.cos(th), s = Math.sin(th), y = g.pos[1];
  const sx = 0, sz = (F.front + F.back) / 2;
  let cand = 0, blocked = 0, n = 0, row = 0;
  for (let lz = -hd + sp * 0.48; lz < hd; lz += sp * 0.96, row++) {
    for (let lx = -hw + sp * (row % 2 ? 0.78 : 0.26); lx < hw; lx += sp * 1.04) {
      const px = lx + (r() - 0.5) * sp * 0.6, pz = lz + (r() - 0.5) * sp * 0.5, ry = r(), r0 = r(), r1 = r(), r2 = r(), r3 = r();
      if (!zoneHas(g, px, pz)) continue;
      cand++;
      const wx = g.pos[0] + px * c + pz * s, wz = g.pos[2] - px * s + pz * c;
      if (blockedAt(wx, wz, y) || prev.some(p => inZone(p, wx, wz))) { blocked++; continue; }
      const face = g.face === 'center' ? Math.atan2(g.pos[0] - wx, g.pos[2] - wz) : g.face === 'forward' ? Math.atan2(-s, -c) : Math.atan2(sx - wx, sz - wz);
      out.push(wx, y, wz, face + (ry - 0.5) * 0.5, r0, 0.9 + r1 * 0.2, r2, r3);
      n++;
    }
  }
  return { n, cand, blocked };
}
function buildCrowd() {
  crowdDirty = false;
  if (crowdMesh) { scene.remove(crowdMesh); crowdMesh.geometry.dispose(); crowdMesh = null; }
  F.crowdBox = null;
  const zones = (S.groups || []).filter(g => g.type === 'crowd' && g.on);
  for (const rt of RT.values()) if (rt.g.type === 'crowd') { rt.people = 0; rt.blocked = 0; rt.capped = false; }
  if (S.crowd.on && zones.length) {
    towerFeet = S.truss.on ? trussSegs().filter(([a, b]) => a.y < 0.5 && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.z - b.z) < 0.01).map(([a]) => [a.x, a.z]) : [];
    const est = zones.reduce((a, g) => a + zoneArea(g) * g.density, 0), f = Math.min(1, MAX_PEOPLE / Math.max(est, 1));
    const data = [], prev = [];
    for (const g of zones) {
      const st = zonePoints(g, prev, g.density * f, data), rt = RT.get(g.id);
      if (rt) { rt.people = st.n; rt.blocked = st.cand ? st.blocked / st.cand : 0; rt.capped = f < 1; }
      prev.push(g);
    }
    const n = data.length / 8;
    if (n) {
      const g = new THREE.InstancedBufferGeometry();
      g.setIndex(PERSON.index);
      for (const k of ['position', 'normal', 'aPart']) g.setAttribute(k, PERSON.attributes[k]);
      const off = new Float32Array(n * 4), rnd = new Float32Array(n * 4), cb = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity };
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < 4; j++) { off[i * 4 + j] = data[i * 8 + j]; rnd[i * 4 + j] = data[i * 8 + 4 + j]; }
        const x = data[i * 8], z = data[i * 8 + 2];
        if (x < cb.x0) cb.x0 = x; if (x > cb.x1) cb.x1 = x; if (z < cb.z0) cb.z0 = z; if (z > cb.z1) cb.z1 = z;
      }
      g.setAttribute('aOff', new THREE.InstancedBufferAttribute(off, 4)); g.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 4));
      g.instanceCount = n;
      crowdMesh = new THREE.Mesh(g, crowdMat); crowdMesh.frustumCulled = false; scene.add(crowdMesh);
      F.crowdBox = cb;
    }
  }
  refreshCrowdInfo();
}

/* ================= media (per channel) ================= */
let uid = 0;
const texOf = it => { if (it.kind === 'demo') { if (!it.rt) { it.rt = new THREE.WebGLRenderTarget(1280, 720, { colorSpace: THREE.SRGBColorSpace, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false }); it.rt.texture.anisotropy = maxAniso; } return it.rt.texture; } return it.tex; };
function renderDemo(it, t) { texOf(it); demoU.uMode.value = it.mode; demoU.uT.value = t; renderer.setRenderTarget(it.rt); demoQuad.render(renderer); renderer.setRenderTarget(null); }
function thumbFromCanvas(src) {
  const c = document.createElement('canvas'); c.width = 160; c.height = 90; const g = c.getContext('2d');
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
  const s = Math.max(160 / sw, 90 / sh); g.fillStyle = '#000'; g.fillRect(0, 0, 160, 90);
  try { g.drawImage(src, (160 - sw * s) / 2, (90 - sh * s) / 2, sw * s, sh * s); } catch (e) { /* not ready */ }
  return c.toDataURL('image/jpeg', 0.82);
}
function thumbFromDemo(mode) {
  const rt = new THREE.WebGLRenderTarget(160, 90, { colorSpace: THREE.SRGBColorSpace, depthBuffer: false });
  demoU.uMode.value = mode; demoU.uT.value = 4.2; renderer.setRenderTarget(rt); demoQuad.render(renderer); renderer.setRenderTarget(null);
  const px = new Uint8Array(160 * 90 * 4); renderer.readRenderTargetPixels(rt, 0, 0, 160, 90, px); rt.dispose();
  const c = document.createElement('canvas'); c.width = 160; c.height = 90; const g = c.getContext('2d'), id = g.createImageData(160, 90);
  id.data.set(px); g.putImageData(id, 0, 0); return c.toDataURL('image/jpeg', 0.85);
}
function uvCard() {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 1152; const g = c.getContext('2d');
  const cols = 16, rows = 9, cw = c.width / cols, ch = c.height / rows;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    g.fillStyle = `hsl(${(x / cols) * 320} 62% ${(x + y) % 2 ? 20 : 30}%)`; g.fillRect(x * cw, y * ch, cw, ch);
    g.fillStyle = 'rgba(255,255,255,.85)'; g.font = '600 30px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(`${String.fromCharCode(65 + y)}${x + 1}`, x * cw + cw / 2, y * ch + ch / 2);
  }
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 2;
  for (let x = 1; x < cols; x++) { g.beginPath(); g.moveTo(x * cw, 0); g.lineTo(x * cw, c.height); g.stroke(); }
  for (let y = 1; y < rows; y++) { g.beginPath(); g.moveTo(0, y * ch); g.lineTo(c.width, y * ch); g.stroke(); }
  g.strokeStyle = '#fff'; g.lineWidth = 8; g.beginPath(); g.arc(1024, 576, 470, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(1024, 40); g.lineTo(1024, 1112); g.moveTo(40, 576); g.lineTo(2008, 576); g.stroke();
  g.lineWidth = 16; g.strokeRect(8, 8, c.width - 16, c.height - 16);
  g.font = '700 64px Inter, system-ui, sans-serif';
  [['TOP', 1024, 80], ['L', 80, 576], ['R', 1968, 576], ['BOTTOM', 1024, 1072]].forEach(([s, x, y]) => { g.fillStyle = 'rgba(0,0,0,.55)'; const w = g.measureText(s).width + 36; g.fillRect(x - w / 2, y - 44, w, 88); g.fillStyle = '#fff'; g.fillText(s, x, y); });
  return c;
}
function initMedia() {
  const thumbs = {}; for (const m of [0, 1, 2, 3]) thumbs[m] = thumbFromDemo(m);
  const cv = uvCard(), uvTex = new THREE.CanvasTexture(cv);
  uvTex.colorSpace = THREE.SRGBColorSpace; uvTex.flipY = false; uvTex.anisotropy = maxAniso;
  const uvThumb = thumbFromCanvas(cv);
  const demo = (builtin, name, mode) => ({ id: ++uid, builtin, name, kind: 'demo', mode, rt: null, thumb: thumbs[mode] });
  const uv = () => ({ id: ++uid, builtin: 'uv', name: 'UV test card', kind: 'image', tex: uvTex, thumb: uvThumb });
  CH.main.items.push(demo('aurora', 'Aurora', 0), demo('spectrum', 'Spectrum', 1), demo('tunnel', 'Tunnel', 2), uv());
  CH.live.items.push(demo('livecam', 'Live cam', 3), demo('spectrum', 'Spectrum', 1), uv());
}
function finishFade(ch) {
  if (ch.a && ch.a !== ch.b && ch.a.kind === 'video') ch.a.el.pause();
  ch.a = ch.b; if (ch.a) ch.u.uMapA.value = texOf(ch.a);
  ch.u.uMix.value = 0; ch.fade = 1;
}
function activate(ch, it, instant = false) {
  if (!it || it === ch.b) return;
  if (ch.fade < 1) finishFade(ch);
  const prev = ch.b; ch.b = it;
  if (it.kind === 'video') { it.el.muted = ch.muted; it.el.play().catch(() => {}); }
  if (prev?.kind === 'video') prev.el.muted = true;
  ch.u.uMapB.value = texOf(it);
  ch.a = prev;
  if (!prev || instant || S.led.fade <= 0.01) finishFade(ch);
  else { ch.u.uMapA.value = texOf(prev); ch.fade = 0; ch.u.uMix.value = 0; }
  renderDock();
}
function updateMedia(dt, t) {
  for (const ch of Object.values(CH)) {
    if (ch.fade < 1) { ch.fade += dt / Math.max(S.led.fade, 0.01); ch.u.uMix.value = ease(Math.min(ch.fade, 1)); if (ch.fade >= 1) finishFade(ch); }
    if (!ch.hasMesh && ch !== curCh) continue;
    if (ch.a?.kind === 'demo') renderDemo(ch.a, t);
    if (ch.b && ch.b !== ch.a && ch.b.kind === 'demo') renderDemo(ch.b, t);
  }
}
function noScreensHint(ch) { if (!ch.hasMesh) toast(`No meshes are set to LED ${ch.label} yet. Pick one in Stage → Objects or click a screen in the view.`, 5500); }
async function addImage(blob, name, ch, { activate: act = true } = {}) {
  const bmp = await createImageBitmap(blob);
  const tex = new THREE.Texture(bmp); tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false; tex.anisotropy = maxAniso; tex.needsUpdate = true;
  const it = { id: ++uid, name, kind: 'image', tex, thumb: thumbFromCanvas(bmp), blob, mime: blob.type || MIME[extOf(name)] || 'image/png' };
  ch.items.push(it);
  if (act) { activate(ch, it); scrollClips(); toast(`${name} is on air on LED ${ch.label}`); noScreensHint(ch); }
  return it;
}
function addVideo(blob, name, ch, { activate: act = true, time = 0 } = {}) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob), el = document.createElement('video');
    Object.assign(el, { src: url, muted: true, loop: true, playsInline: true, preload: 'auto' });
    const it = { id: ++uid, name, kind: 'video', el, url, tex: null, thumb: '', dur: 0, blob, mime: blob.type || MIME[extOf(name)] || 'video/mp4' };
    el.addEventListener('loadeddata', () => {
      if (it.tex) return;
      const tex = new THREE.VideoTexture(el);
      tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.anisotropy = maxAniso;
      it.tex = tex; it.dur = el.duration || 0; it.thumb = thumbFromCanvas(el);
      if (time) try { el.currentTime = time; } catch (e) { /* ignore */ }
      ch.items.push(it);
      if (act) { activate(ch, it); scrollClips(); toast(`${name} is on air on LED ${ch.label}`); noScreensHint(ch); } else renderDock();
      setTimeout(() => { if (ch.items.includes(it) && it.el.readyState >= 2) { it.thumb = thumbFromCanvas(el); renderDock(); } }, 900);
      resolve(it);
    }, { once: true });
    el.addEventListener('play', updateTransport); el.addEventListener('pause', updateTransport);
    el.addEventListener('error', () => { URL.revokeObjectURL(url); toast(`Can't play ${name}: this browser doesn't support its codec. ProRes, HAP and DXV won't play; export H.264 MP4 or WebM.`, 8000); reject(new Error('codec')); }, { once: true });
    el.load();
  });
}
function disposeItem(it) {
  if (it.kind === 'video') { it.el.pause(); it.el.removeAttribute('src'); it.el.load(); URL.revokeObjectURL(it.url); }
  if (!it.builtin) it.tex?.dispose();
}
function removeItem(ch, it) {
  if (!it || it.builtin) return;
  if (it === ch.b || it === ch.a) { if (ch.fade < 1) finishFade(ch); activate(ch, ch.items.find(m => m.builtin), true); }
  ch.items.splice(ch.items.indexOf(it), 1);
  disposeItem(it); renderDock();
}
function clearUserItems(ch) {
  if (ch.fade < 1) finishFade(ch);
  if (ch.b && !ch.b.builtin) { ch.a = ch.b = null; }
  for (const it of ch.items.filter(m => !m.builtin)) disposeItem(it);
  ch.items = ch.items.filter(m => m.builtin);
}
function sampleAvg() {
  for (const ch of Object.values(CH)) {
    if (!ch.hasMesh) continue;
    renderer.setRenderTarget(avgRT); ch.avg.render(renderer); renderer.setRenderTarget(null);
    renderer.readRenderTargetPixels(avgRT, 0, 0, 1, 1, avgPx);
    ch.target.setRGB((avgPx[0] / 255) ** 2, (avgPx[1] / 255) ** 2, (avgPx[2] / 255) ** 2);
  }
}
async function handleFiles(list, ch = curCh) {
  for (const f of list) {
    const n = f.name.toLowerCase();
    try {
      if (/\.(led|zip)$/.test(n)) await openScene(f, f.name);
      else if (/\.(glb|gltf)$/.test(n)) await loadModel(f);
      else if (f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/.test(n)) await addImage(f, f.name, ch);
      else if (f.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/.test(n)) await addVideo(f, f.name, ch);
      else toast(`Skipped ${f.name}: use .glb, .led, an image, or an MP4 / WebM video.`);
    } catch (e) { if (e?.message !== 'codec') { console.error(e); toast(`Couldn't add ${f.name}`); } }
  }
}

/* ================= .LED scene files (a stored ZIP: scene.json + stage.glb + media/*) ================= */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
async function crc32(blob, onBytes) {
  let c = 0xFFFFFFFF; const r = blob.stream().getReader();
  for (;;) { const { done, value } = await r.read(); if (done) break; for (let i = 0; i < value.length; i++) c = CRC_T[(c ^ value[i]) & 255] ^ (c >>> 8); onBytes?.(value.length); }
  return (c ^ 0xFFFFFFFF) >>> 0;
}
async function writeZip(entries, onProgress) {
  const enc = new TextEncoder(), total = entries.reduce((a, e) => a + e.blob.size, 0) || 1, d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const parts = [], cds = []; let offset = 0, done = 0;
  for (const e of entries) {
    const name = enc.encode(e.name), size = e.blob.size;
    if (offset + size + 30 + name.length > 0xFFFFFFF0) throw new Error('the scene is larger than 4 GB');
    const crc = await crc32(e.blob, n => { done += n; onProgress?.(done / total); });
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true); lh.setUint16(10, time, true); lh.setUint16(12, date, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, e.blob);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true); cd.setUint16(10, 0, true); cd.setUint16(12, time, true); cd.setUint16(14, date, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, size, true); cd.setUint32(24, size, true); cd.setUint16(28, name.length, true); cd.setUint32(42, offset, true);
    cds.push(cd.buffer, name);
    offset += 30 + name.length + size;
  }
  const cdSize = cds.reduce((a, b) => a + b.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...cds, end.buffer], { type: 'application/octet-stream' });
}
async function readZip(blob) {
  const tailLen = Math.min(blob.size, 65557);
  const tail = new DataView(await blob.slice(blob.size - tailLen).arrayBuffer());
  let eocd = -1; for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('this is not a .LED scene file');
  const n = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer()), dec = new TextDecoder(), entries = new Map();
  for (let i = 0, p = 0; i < n; i++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new Error('the scene file is damaged');
    const nl = cd.getUint16(p + 28, true), xl = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
    entries.set(dec.decode(new Uint8Array(cd.buffer, p + 46, nl)), { method: cd.getUint16(p + 10, true), csize: cd.getUint32(p + 20, true), lho: cd.getUint32(p + 42, true) });
    p += 46 + nl + xl + cl;
  }
  return {
    entries,
    async get(name) {
      const e = entries.get(name); if (!e) return null;
      const h = new DataView(await blob.slice(e.lho, e.lho + 30).arrayBuffer());
      const start = e.lho + 30 + h.getUint16(26, true) + h.getUint16(28, true), raw = blob.slice(start, start + e.csize);
      if (e.method === 0) return raw;
      if (e.method === 8 && typeof DecompressionStream !== 'undefined') return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      throw new Error('the scene file uses an unsupported compression');
    }
  };
}
function buildSceneJson(entries) {
  const stage = { kind: F.kind, name: F.name, roles: meshRecs.map((r, i) => ({ i, name: r.name, role: r.role })) };
  if (F.kind === 'glb') {
    if (!F.glbBlob) throw new Error('the model was loaded from a .gltf text file; load it as .glb to save it');
    Object.assign(stage, { file: 'stage.glb', userScale, rotY: modelPivot.rotation.y, rootScale: modelRoot.scale.x, materials: matSave() });
    entries.push({ name: 'stage.glb', blob: F.glbBlob });
  }
  const channels = {};
  for (const ch of Object.values(CH)) {
    channels[ch.key] = {
      muted: ch.muted, onAir: Math.max(0, ch.items.indexOf(ch.b)),
      items: ch.items.map((it, i) => {
        if (it.builtin) return { builtin: it.builtin, name: it.name };
        const file = `media/${ch.key}-${String(i + 1).padStart(2, '0')}-${safeName(it.name)}.${extOf(it.name) || (it.kind === 'video' ? 'mp4' : 'png')}`;
        entries.push({ name: file, blob: it.blob });
        return { name: it.name, kind: it.kind, file, mime: it.mime, time: it.kind === 'video' ? +it.el.currentTime.toFixed(2) : 0 };
      })
    };
  }
  return { format: 'led-scene', version: 2, app: 'LED Stage Preview', saved: new Date().toISOString(), settings: S, camera: { pos: camera.position.toArray(), target: controls.target.toArray() }, stage, channels };
}
async function saveBlob(blob, filename) {
  if (window.claude?.use) {
    const dl = await window.claude.use('downloads').catch(() => null);
    if (dl) {
      try { await dl.save({ filename, data: blob }); return filename; }
      catch (e) {
        if (e?.code === 'declined') return null;
        if (e?.code === 'rejected_extension') { const alt = filename.replace(/\.[a-z0-9]+$/i, '.zip'); await dl.save({ filename: alt, data: blob }); return alt; }
        throw new Error(e?.message || 'saving is unavailable here');
      }
    }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return filename;
}
let busyOn = false;
function busy(title, msg = '', frac = -1) {
  busyOn = true; $('#busy').hidden = false; $('#busyTitle').textContent = title; $('#busyMsg').textContent = msg;
  const b = $('#busyBar'); b.classList.toggle('ind', frac < 0); b.firstElementChild.style.width = `${clamp(frac, 0, 1) * 100}%`;
}
function busyDone() { busyOn = false; $('#busy').hidden = true; }
let saving = false;
async function saveScene() {
  if (saving) return; saving = true;
  const filename = `${safeName(F.name)}.led`;
  let handle = null;
  try {
    if (!window.claude?.use && window.showSaveFilePicker && window.self === window.top) {
      try { handle = await window.showSaveFilePicker({ suggestedName: filename, types: [{ description: 'LED scene', accept: { 'application/octet-stream': ['.led'] } }] }); }
      catch (e) { if (e?.name === 'AbortError') { saving = false; return; } handle = null; }
    }
    const entries = [];
    const json = buildSceneJson(entries);
    entries.unshift({ name: 'scene.json', blob: new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' }) });
    const total = entries.reduce((a, e) => a + e.blob.size, 0);
    busy('Saving scene', `Packing ${entries.length} files, ${mb(total)}`, 0);
    const blob = await writeZip(entries, f => busy('Saving scene', `Packing ${entries.length} files, ${mb(total)}`, f));
    busyDone();
    if (handle) { const w = await handle.createWritable(); await w.write(blob); await w.close(); toast(`Saved ${handle.name} (${mb(blob.size)})`); }
    else { const saved = await saveBlob(blob, filename); if (saved) toast(saved.endsWith('.zip') ? `Saved as ${saved}. This viewer only allows .zip; rename it to .led or open it as it is.` : `Saved ${saved} (${mb(blob.size)})`, 6500); }
  } catch (e) { busyDone(); console.error(e); toast(`Couldn't save the scene: ${e.message}`, 7000); }
  finally { saving = false; }
}
async function openScene(blob, label = 'scene') {
  busy('Opening scene', label);
  try {
    const z = await readZip(blob);
    const keyName = [...z.entries.keys()].find(k => /(^|\/)scene\.json$/i.test(k) && !k.startsWith('__MACOSX'));
    if (!keyName) throw new Error('there is no scene.json inside, so this is not an LED scene file');
    const base = keyName.slice(0, keyName.length - 'scene.json'.length);
    const sc = JSON.parse(await (await z.get(keyName)).text());
    if (sc.format !== 'led-scene') throw new Error('unknown scene format');
    mergeInto(S, structuredClone(DEFAULTS)); mergeInto(S, sc.settings || {});
    legacyRig = !Array.isArray(sc.settings?.groups) ? (sc.settings || {}) : null;
    selectGroup(null); applyAll();
    const st = sc.stage || {};
    if (st.kind === 'glb' && st.file) {
      busy('Opening scene', 'Loading the stage model…');
      const gb = await z.get(base + st.file); if (!gb) throw new Error('stage.glb is missing from the file');
      await loadModelBlob(gb, st.name || 'Stage', st);
      restoreMats(st.materials);
    } else buildDemoStage();
    restoreRoles(st.roles || []);
    await Promise.race([renderer.compileAsync(scene, camera).catch(() => {}), wait(10000)]);
    for (const ch of Object.values(CH)) {
      const cs = sc.channels?.[ch.key]; if (!cs) continue;
      clearUserItems(ch); ch.muted = cs.muted !== false;
      const list = [], items = cs.items || [];
      for (const [i, m] of items.entries()) {
        if (m.builtin) { list.push(ch.items.find(x => x.builtin === m.builtin && !list.includes(x)) || null); continue; }
        busy('Opening scene', `Loading ${ch.label} clip ${i + 1} of ${items.length}: ${m.name}`);
        const raw = await z.get(base + m.file); if (!raw) { list.push(null); continue; }
        const b = new Blob([raw], { type: m.mime || MIME[extOf(m.file)] || '' });
        try { list.push(m.kind === 'video' ? await addVideo(b, m.name, ch, { activate: false, time: m.time }) : await addImage(b, m.name, ch, { activate: false })); } catch (e) { list.push(null); }
      }
      const ordered = list.filter(Boolean);
      ch.items = [...ordered, ...ch.items.filter(x => !ordered.includes(x))];
      activate(ch, list[cs.onAir] || ch.items[0], true);
    }
    if (sc.camera?.pos) { camera.position.fromArray(sc.camera.pos); controls.target.fromArray(sc.camera.target); tween = null; controls.update(); $$('#cams button').forEach(b => b.classList.remove('on')); }
    syncAll(); renderDock(); save(); busyDone();
    toast(`Opened ${label}: ${F.name}, ${CH.main.items.filter(i => !i.builtin).length} Main and ${CH.live.items.filter(i => !i.builtin).length} Live clips`, 5000);
  } catch (e) { busyDone(); console.error(e); toast(`Couldn't open ${label}: ${e.message}`, 7000); }
}
function restoreRoles(roles) {
  const used = new Set();
  for (const r of roles) {
    let rec = meshRecs[r.i];
    if (!rec || rec.name !== r.name || used.has(rec)) rec = meshRecs.find(m => m.name === r.name && !used.has(m));
    if (!rec) continue;
    used.add(rec);
    const role = r.role === 'led' ? 'main' : r.role;
    if ((role === 'main' || role === 'live') && !rec.mesh.geometry.attributes.uv) continue;
    if (role === 'light' || rec.role === 'light') continue;
    if (ROLE_LABEL[role]) { rec.role = role; applyRole(rec); }
  }
  computeLed(); refreshAnchors(); relayoutAll(); renderObjects(); updateModelInfo();
}
async function fetchScene(url) {
  busy('Opening scene', `Downloading ${url}`);
  const res = await fetch(url); if (!res.ok) throw new Error(`the server answered ${res.status}`);
  const total = +res.headers.get('content-length') || 0, reader = res.body.getReader(), chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; busy('Opening scene', `Downloading ${mb(got)}${total ? ` of ${mb(total)}` : ''}`, total ? got / total : -1); }
  return new Blob(chunks);
}

/* ================= UI ================= */
const ICON = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/></svg>',
  vol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>',
  mute: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>'
};
let toastT = 0;
function toast(msg, ms = 3400) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
const fmt = (v, f) => f === 'dens' ? v.toFixed(1) + ' /m²' : f === 'x' ? v.toFixed(2) + '×' : f === 'p' ? Math.round(v * 100) + '%' : f === 'i' ? String(Math.round(v)) : f === 'deg' ? (Math.round(v * 10) / 10) + '°' : f === 'm' ? v.toFixed(1) + ' m' : f === 's' ? v.toFixed(1) + ' s' : v.toFixed(2);
function syncNode(n) {
  const v = getK(n.dataset.k);
  if (n.classList.contains('chips')) { for (const b of n.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === String(v)); }
  else if (n.type === 'checkbox') n.checked = !!v;
  else if (n.type === 'range') { n.value = v; const o = n.parentElement.querySelector('output'); if (o) o.textContent = fmt(+v, n.dataset.f); n.style.setProperty('--p', ((v - n.min) / (n.max - n.min) * 100) + '%'); }
  else if (n.type === 'color') n.value = v;
}
function syncAll() { $$('[data-k]').forEach(syncNode); $$('[data-sec]').forEach(s => s.classList.toggle('off', !getK(s.dataset.sec))); }
const MAT = { gunmetal: ['#3a3d44', 0.85, 0.38], chrome: ['#dfe2e7', 1, 0.07], gloss: ['#0c0d0f', 0.2, 0.1], matte: ['#232326', 0, 0.92], gold: ['#c8a255', 1, 0.28], white: ['#e9e9ec', 0, 0.42] };
function applyStage(key) {
  const st = S.stage;
  if (key === 'preset' && MAT[st.preset]) { [st.color, st.metal, st.rough] = MAT[st.preset]; syncAll(); }
  else if (['color', 'metal', 'rough'].includes(key) && st.preset !== 'custom') { st.preset = 'custom'; syncAll(); }
  stageMat.color.set(st.color); stageMat.metalness = st.metal; stageMat.roughness = st.rough;
  stageMat.envMapIntensity = st.reflect;
}
function applyLed() {
  const L = S.led;
  CH.main.u.uBright.value = L.bright; CH.live.u.uBright.value = L.liveBright;
  ledShared.uGrid.value = L.grid ? 1 : 0; ledShared.uRes.value.set(L.pitch, Math.round(L.pitch * 9 / 16)); ledShared.uFlip.value.set(L.flipX ? 1 : 0, L.flipY ? 1 : 0);
}
function applyFog() {
  const f = S.fog, m = fogPass.march.material.uniforms;
  fogPass.fogOn = f.on;
  m.uDensity.value = f.density * 0.075; m.uHeight.value = f.height; m.uNoiseAmt.value = f.noise;
  m.uSteps.value = { low: 14, med: 26, high: 44 }[f.quality] || 26;
  m.uFogColor.value.set(f.color).multiplyScalar(0.14);
  U.noiseAmt.value = f.on ? f.noise : 0.3;
  U.wind.value.set(0.03, 0.006, 0.018).multiplyScalar(0.25 + f.wind * 1.8);
  U.haze.value = f.on ? clamp(0.55 + f.density * 1.5, 0.4, 1.8) : 0.32;
}
function applyCrowd() {
  const c = S.crowd;
  crowdU.uEnergy.value = c.energy; crowdU.uJump.value = c.jump; crowdU.uBpm.value = c.bpm; crowdU.uSticks.value = c.sticks ? 1 : 0; crowdU.uTone.value = c.tone;
  crowdU.uSMode.value = ['solid', 'wave', 'rainbow', 'led', 'random'].indexOf(c.smode); crowdU.uSColor.value.set(c.scolor); crowdU.uSBright.value = c.sbright;
}
function applyGlass() { const G = S.glass; glassMat.color.set(G.tint); glassMat.transmission = G.clarity; glassMat.roughness = G.frost; glassMat.envMapIntensity = G.reflect; }
function applyView() {
  const v = S.view;
  if (staticEnv && (scene.environment === staticEnv) === v.liveEnv) setEnvMode();
  bloomPass.strength = v.bloom * BLOOM_GAIN; renderer.toneMappingExposure = v.exposure; controls.autoRotate = v.autoRotate;
  const target = v.quality === 'low' ? 0.6 : v.quality === 'high' ? 1 : null;
  if (target !== null && target !== renderScale) { renderScale = target; resize(); }
}
function applyAll() { applyStage(); applyLed(); applyGlass(); applyFog(); applyCrowd(); applyView(); }
function changed(k) {
  const [grp, key] = k.split('.');
  if (grp === 'stage') applyStage(key);
  else if (grp === 'led') applyLed();
  else if (grp === 'truss') { buildTruss(); refreshAnchors(); relayoutAll(); crowdDirty = true; }
  else if (grp === 'fog') applyFog();
  else if (grp === 'crowd') { if (key === 'on') { buildCrowd(); syncSelection(); } applyCrowd(); }
  else if (grp === 'view') applyView();
  else if (grp === 'glass') applyGlass();
  if (key === 'on') syncAll();
  save();
}
function setChannel(key) {
  curCh = CH[key]; document.body.classList.toggle('ch-live', key === 'live');
  renderDock();
}
function bindUI() {
  for (const n of $$('[data-k]')) {
    const k = n.dataset.k;
    if (n.classList.contains('chips')) n.addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (!b) return; setK(k, b.dataset.v); syncNode(n); changed(k); });
    else if (n.type === 'checkbox') n.addEventListener('change', () => { setK(k, n.checked); changed(k); });
    else if (n.type === 'range') n.addEventListener('input', () => { setK(k, +n.value); syncNode(n); changed(k); });
    else if (n.type === 'color') n.addEventListener('input', () => { setK(k, n.value); changed(k); });
  }
  $$('.tabs button').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $$('#cams button').forEach(b => b.addEventListener('click', () => goCam(b.dataset.cam)));
  $$('.chsw .ch').forEach(b => b.addEventListener('click', () => setChannel(b.dataset.ch)));
  $('#btnLoad').onclick = () => $('#glbInput').click();
  $('#glbInput').onchange = e => { if (e.target.files[0]) loadModel(e.target.files[0]); e.target.value = ''; };
  $('#mediaInput').onchange = e => { handleFiles([...e.target.files], curCh); e.target.value = ''; };
  const openPick = () => $('#sceneInput').click();
  $('#btnOpen').onclick = openPick; $('#btnOpen2').onclick = openPick;
  $('#btnSave').onclick = saveScene; $('#btnSave2').onclick = saveScene;
  $('#sceneInput').onchange = e => { const f = e.target.files[0]; if (f) openScene(f, f.name); e.target.value = ''; };
  $('#btnDemo').onclick = () => { Object.assign(S.truss, { width: 22, height: 11, z: 0 }); buildDemoStage(); goCam('front'); save(); };
  $('#mScale').oninput = e => { $('#mScaleOut').textContent = (+e.target.value).toFixed(2) + '×'; };
  $('#mScale').onchange = e => { if (F.kind !== 'glb') return; userScale = +e.target.value; normalizeModel(); afterStageChange(); };
  $('#btnRot').onclick = () => { if (F.kind !== 'glb') return; modelPivot.rotation.y += Math.PI / 2; normalizeModel(); afterStageChange(); goCam('front'); };
  $('#btnCm').onclick = () => { if (F.kind !== 'glb') return; modelRoot.scale.multiplyScalar(0.01); normalizeModel(); afterStageChange(); goCam('front'); toast('Scaled the model from centimetres to metres'); };
  $('#objList').addEventListener('change', e => { const s = e.target.closest('select'); if (!s) return; setRole(+s.dataset.i, s.value); });
  $('#objList').addEventListener('click', e => { if (e.target.closest('select')) return; const row = e.target.closest('.obj'); if (row) { selectRec(+row.dataset.i); flash(meshRecs[+row.dataset.i]); } });
  $('#pickRoles').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (b && selIdx >= 0) setRole(selIdx, b.dataset.v); });
  $('#clips').addEventListener('click', e => {
    const c = e.target.closest('.clip'); if (!c) return;
    const it = curCh.items.find(m => m.id === +c.dataset.id);
    if (e.target.closest('.x')) removeItem(curCh, it); else activate(curCh, it);
  });
  $('#clips').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('clip')) { e.preventDefault(); activate(curCh, curCh.items.find(m => m.id === +e.target.dataset.id)); } });
  $('#btnPlay').onclick = togglePlay;
  $('#btnMute').onclick = () => { const it = curCh.b; if (it?.kind !== 'video') return; curCh.muted = !curCh.muted; it.el.muted = curCh.muted; if (!curCh.muted) it.el.play().catch(() => toast('The browser blocked sound playback')); updateTransport(); };
  $('#scrub').addEventListener('input', e => { const it = curCh.b; e.target.style.setProperty('--p', (e.target.value / 10) + '%'); if (it?.kind === 'video' && it.el.duration) it.el.currentTime = e.target.value / 1000 * it.el.duration; });
  $('#btnHide').onclick = toggleUI; $('#showUI').onclick = toggleUI;
  $('#btnFull').onclick = toggleFull;
  $('#btnHelp').onclick = () => { $('#help').hidden = false; };
  $('#btnPanel').onclick = () => document.body.classList.toggle('sheet');
  $('#btnShot').onclick = snapshot;
  $('#btnCopyShot').onclick = copyShot;
  $('#btnDlShot').onclick = async () => { try { const s = await saveBlob(shotBlob(), `${safeName(F.name)}-snapshot.png`); if (s) toast('Snapshot saved'); } catch (e) { toast('Saving is blocked here. Right-click the image to save it instead.'); } };
  $('#btnReset').onclick = () => { const keepTruss = F.kind === 'glb' ? { ...S.truss } : null; mergeInto(S, structuredClone(DEFAULTS)); if (keepTruss) Object.assign(S.truss, { width: keepTruss.width, height: keepTruss.height }); legacyRig = null; applyAll(); buildTruss(); selectGroup(null); rebuildAllGroups(); buildCrowd(); syncAll(); save(); toast('Settings reset'); };
  bindGroupUI();
  $$('.ovl').forEach(o => o.addEventListener('click', e => { if (o.id === 'busy') return; if (e.target === o || e.target.closest('[data-close]')) o.hidden = true; }));
}
/* ---- fixture list and editor ---- */
const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><path d="M4 20L20 4"/></svg>';
const TYPE_TITLE = { beam: 'Beam array', laser: 'Laser array', pyro: 'Pyro array', light: 'Light mesh', area: 'Area light', crowd: 'Crowd area' };
function groupInfo(g) {
  const n = fixtureCount(g);
  if (g.type === 'crowd') return `${g.shape === 'circle' ? 'Circle' : 'Rect'} · ${(RT.get(g.id)?.people ?? 0).toLocaleString()} people`;
  if (g.type === 'area') return `Area · ${n} panel${n === 1 ? '' : 's'}`;
  if (g.type === 'beam') return `Beams · ${n}`;
  if (g.type === 'laser') return `Lasers · ${n}×${g.beams}`;
  if (g.type === 'pyro') return `${KIND_NAME[g.kind]} · ${n}`;
  return `Light · ${n} object${n === 1 ? '' : 's'}`;
}
function renderGroupList() {
  const list = $('#gList'); if (!list) return;
  const gs = S.groups || [];
  list.innerHTML = gs.length ? gs.map(g => {
    const dot = g.type === 'pyro' && g.cmode === 'natural' ? KIND_COLOR[g.kind] : HEX.test(g.color) ? g.color : '#888';
    return `<div class="grow${g.id === selGid ? ' sel' : ''}${g.on ? '' : ' off'}" data-id="${g.id}" role="button" tabindex="0"><span class="gdot" style="background:${dot}"></span><span class="gnm">${esc(g.name)}</span><small>${groupInfo(g)}</small><button class="ib sm geye" aria-label="${g.on ? 'Turn off' : 'Turn on'} ${esc(g.name)}" title="${g.on ? 'Turn off' : 'Turn on'}">${g.on ? EYE : EYE_OFF}</button></div>`;
  }).join('') : '<div class="empty">Nothing yet. Add beams, lasers, pyro, lights or a crowd.</div>';
}
function crowdInfoText(g) {
  const rt = RT.get(g.id); if (!rt) return '';
  if (!S.crowd.on) return 'The crowd is turned off in Crowd below.';
  if (!g.on) return 'This area is hidden.';
  const pct = Math.round(rt.blocked * 100);
  return `${rt.people.toLocaleString()} people on ${Math.round(zoneArea(g)).toLocaleString()} m².` +
    (pct >= 1 ? ` ${pct}% of the spots are on the stage, a truss tower or an earlier crowd area, so nobody stands there.` : '') +
    (rt.capped ? ` All areas together are capped at ${MAX_PEOPLE.toLocaleString()} people, so density is reduced.` : '');
}
function refreshCrowdInfo() {
  for (const row of $$('#gList .grow')) { const rt = RT.get(row.dataset.id); if (rt?.g.type === 'crowd') row.querySelector('small').textContent = groupInfo(rt.g); }
  const g = selGroup(); if (g?.type === 'crowd') $('#gCrowdInfo').textContent = crowdInfoText(g);
}
function renderGroupEditor() {
  const ed = $('#gEd'), g = selGroup();
  ed.hidden = !g; if (!g) return;
  const W = Math.max(S.truss.width, F.w) / 2 + 30;
  const rng = (k, min, max) => $$(`#gEd input[type=range][data-g="${k}"]`).forEach(n => { n.min = min; n.max = max; });
  rng('pos.0', -W.toFixed(0), W.toFixed(0)); rng('pos.1', -2, Math.max(30, Math.ceil(F.h * 2.5))); rng('pos.2', Math.floor(F.back - 30), Math.ceil(F.front + 80));
  rng('count', 1, g.type === 'beam' ? 48 : g.type === 'pyro' ? 24 : g.type === 'area' ? 8 : 16);
  syncGroupEditor();
}
function syncGroupEditor() {
  const g = selGroup(), ed = $('#gEd'); if (!g || ed.hidden) return;
  ed.className = `sec type-${g.type}`;
  for (const el of $$('#gEd [data-for],#gEd [data-lay],#gEd [data-pp],#gEd [data-lp],#gEd [data-sh]')) {
    const ok = a => !el.dataset[a] || el.dataset[a].split(' ').includes(a === 'for' ? g.type : a === 'lay' ? g.layout : a === 'sh' ? g.shape : g.preset);
    el.hidden = !(ok('for') && ok('lay') && ok('pp') && ok('lp') && ok('sh'));
  }
  $('#gCountLbl').textContent = { beam: 'Fixtures', laser: 'Emitters', pyro: 'Units', area: 'Panels' }[g.type] || 'Count';
  $('#gZoneSizeLbl').textContent = g.shape === 'circle' ? 'Diameter' : 'Width';
  if (g.type === 'crowd') $('#gCrowdInfo').textContent = crowdInfoText(g);
  if (g.type === 'area') {
    const rt = RT.get(g.id), n = fixtureCount(g), lit = rt?.alights?.length ?? 0;
    $('#gAreaInfo').textContent = !g.on ? 'This light is off.' : lit < n ? `${lit} of ${n} panels cast light: the scene holds at most ${MAX_AREA} area lights. The rest still glow.` : 'Lights the stage, its materials and the crowd, and shows in reflections.';
  }
  $('#gSizeLbl').textContent = g.layout === 'circle' ? 'Diameter' : g.layout === 'column' ? 'Height' : 'Length';
  $('#gIntLbl').textContent = g.type === 'light' ? 'Glow' : 'Intensity';
  $('#gEdType').textContent = TYPE_TITLE[g.type];
  if (g.type === 'light') {
    $('#gMembers').innerHTML = g.members.length
      ? g.members.map((m, k) => `<div class="mrow"><span class="mnum">${k + 1}</span><span class="nm" title="${esc(m.name)}">${esc(m.name)}</span><button class="ib sm mx" data-m="${k}" aria-label="Remove ${esc(m.name)}" title="Remove">×</button></div>`).join('')
      : '<div class="empty">No objects yet. Pick them in the view, or set an object to Light in Stage → Objects.</div>';
    const picking = lightPick === g.id;
    $('#gPick').classList.toggle('pri', picking);
    $('#gPick').textContent = picking ? 'Done picking' : 'Pick objects in the view';
  }
  $$('#gEd [data-g]').forEach(syncGNode);
}
function syncGNode(n) {
  const g = selGroup(); if (!g) return;
  const v = getPath(g, n.dataset.g);
  if (n.classList.contains('chips')) { for (const b of n.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === String(v)); }
  else if (n.type === 'checkbox') n.checked = !!v;
  else if (n.type === 'range') { n.value = v; const o = n.parentElement.querySelector('output'); if (o) o.textContent = fmt(+v, n.dataset.f); n.style.setProperty('--p', ((clamp(+v, +n.min, +n.max) - n.min) / (n.max - n.min) * 100) + '%'); }
  else if (n.type === 'number') { if (document.activeElement !== n) n.value = +(+v).toFixed(2); }
  else if (n.type === 'text') { if (document.activeElement !== n) n.value = v; }
  else n.value = v;
}
function groupChanged(g, key) {
  const r = key.split('.')[0];
  if (BUILD_KEYS.has(r)) { buildGroup(g); syncSelection(); if (r === 'layout') setGizmoMode(tc.mode); }
  else if (LAYOUT_KEYS.has(r)) { relayoutGroup(g); if (r === 'pos' || r === 'rot') syncProxy(); }
  if (['name', 'color', 'cmode', 'on', 'count', 'rows', 'beams', 'layout', 'kind', 'shape'].includes(r)) renderGroupList();
  if (r === 'shape') { syncGroupEditor(); setGizmoMode(tc.mode); }
  save();
}
function bindGroupUI() {
  for (const n of $$('#gEd [data-g]')) {
    const k = n.dataset.g;
    const apply = v => {
      const g = selGroup(); if (!g) return;
      if (k === 'anchor') { placeGroup(g, v); buildGroup(g); syncSelection(); setGizmoMode(tc.mode); renderGroupList(); save(); return; }
      if (g.type === 'crowd' && k === 'depth') {
        // a deeper crowd grows away from the stage: keep the front row where it is
        const dd = (v - g.depth) / 2, th = deg(g.rot[1]), dx = dd * Math.sin(th), dz = dd * Math.cos(th);
        g.pos[0] = +(g.pos[0] + dx).toFixed(3); g.pos[2] = +(g.pos[2] + dz).toFixed(3);
        if (g.anchorAt) { g.anchorAt[0] = +(g.anchorAt[0] + dx).toFixed(3); g.anchorAt[2] = +(g.anchorAt[2] + dz).toFixed(3); }
        syncProxy(); $$('#gEd [data-g^="pos."]').forEach(syncGNode);
      }
      setPath(g, k, v); groupChanged(g, k);
      $$(`#gEd [data-g="${k}"]`).forEach(x => { if (x !== n) syncGNode(x); });
      if (n.type === 'range') syncGNode(n);
    };
    if (n.classList.contains('chips')) n.addEventListener('click', e => {
      const b = e.target.closest('button[data-v]'), g = selGroup(); if (!b || !g) return;
      apply(typeof getPath(g, k) === 'number' ? +b.dataset.v : b.dataset.v); syncGroupEditor();
    });
    else if (n.type === 'checkbox') n.addEventListener('change', () => apply(n.checked));
    else if (n.type === 'range') n.addEventListener('input', () => apply(+n.value));
    else if (n.type === 'number') n.addEventListener('input', () => { const v = parseFloat(n.value); if (Number.isFinite(v)) apply(v); });
    else if (n.type === 'text') n.addEventListener('input', () => apply(n.value.slice(0, 40) || 'Fixture'));
    else n.addEventListener(n.tagName === 'SELECT' ? 'change' : 'input', () => apply(n.value));
  }
  $('#gList').addEventListener('click', e => {
    const row = e.target.closest('.grow'); if (!row) return;
    const g = S.groups.find(x => x.id === row.dataset.id); if (!g) return;
    if (e.target.closest('.geye')) { g.on = !g.on; buildGroup(g); renderGroupList(); if (g.id === selGid) syncSelection(); save(); return; }
    selectGroup(g.id === selGid ? null : g.id, g.id !== selGid);
  });
  $('#gList').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('grow')) { e.preventDefault(); selectGroup(e.target.dataset.id, true); } });
  $('#addBeam').onclick = () => addGroup('beam');
  $('#addLaser').onclick = () => addGroup('laser');
  $('#addPyro').onclick = () => addGroup('pyro');
  $('#addLight').onclick = () => addGroup('light');
  $('#addArea').onclick = () => addGroup('area');
  $('#addCrowd').onclick = () => addGroup('crowd');
  $('#fireAll').onclick = fireAllPyro;
  $('#gFire').onclick = () => { const g = selGroup(); if (firePyro(g)) toast(`Fired ${g.name}`); };
  $('#gPick').onclick = () => { const g = selGroup(); if (g) setLightPick(lightPick === g.id ? null : g.id); };
  $('#gMembers').addEventListener('click', e => {
    const b = e.target.closest('.mx'), g = selGroup(); if (!b || !g) return;
    const m = g.members[+b.dataset.m], rec = m && meshRecs[m.i];
    if (rec && rec.lgid === g.id) { removeFromLight(rec); afterRoleChange(); }
  });
  $('#gDup').onclick = duplicateGroup;
  $('#gDel').onclick = deleteGroup;
  $('#gDone').onclick = () => selectGroup(null);
  $('#gMode').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (b) setGizmoMode(b.dataset.v); });
  $('#gFlip').onclick = () => { const g = selGroup(); if (!g) return; g.rot[2] = g.rot[2] > 90 || g.rot[2] < -90 ? 0 : 180; relayoutGroup(g); syncProxy(); syncGroupEditor(); save(); };
  $('#gZero').onclick = () => { const g = selGroup(); if (!g) return; g.rot = g.type === 'area' ? [0, g.rot[1], 0] : [0, 0, g.rot[2] > 90 || g.rot[2] < -90 ? 180 : 0]; relayoutGroup(g); syncProxy(); syncGroupEditor(); save(); };
}
function setTab(name) { $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === name)); $$('.pane').forEach(p => p.classList.toggle('on', p.dataset.pane === name)); }
function setRole(i, role) {
  const rec = meshRecs[i]; if (!rec) return;
  if ((role === 'main' || role === 'live') && !rec.mesh.geometry.attributes.uv) { toast(`${rec.name} has no UVs, so media can't be mapped onto it.`, 5000); renderObjects(); return; }
  if (role === rec.role) return;
  if (rec.role === 'light') removeFromLight(rec);
  if (role === 'light') { const g = addToLight(rec); toast(`${rec.name} now glows as part of ${g.name}. Pick its preset in Rig.`, 5000); }
  else { rec.role = role; applyRole(rec); }
  afterRoleChange(); showPickRoles(); renderMats();
}
function renderObjects() {
  const list = $('#objList');
  if (!meshRecs.length) { list.innerHTML = '<div class="empty">No meshes yet.</div>'; return; }
  list.innerHTML = meshRecs.map((r, i) => `<div class="obj${i === selIdx ? ' sel' : ''}" data-i="${i}"><span class="dot ${r.role}"></span><span class="nm" title="${esc(r.name)}">${esc(r.name)}</span><select data-i="${i}" aria-label="Role for ${esc(r.name)}">${Object.keys(ROLE_LABEL).map(o => `<option value="${o}"${o === r.role ? ' selected' : ''}>${ROLE_LABEL[o]}</option>`).join('')}</select></div>`).join('');
  const cm = meshRecs.filter(r => r.role === 'main').length, cl = meshRecs.filter(r => r.role === 'live').length;
  $('#objCount').textContent = `${cm} Main · ${cl} Live`;
}
/* ---- materials panel ---- */
function renderMats() {
  const list = $('#matList'), find = $('#matFind'), q = find.value.trim().toLowerCase();
  find.hidden = matRecs.length < 9;
  $('#matCount').textContent = matRecs.length ? `${matRecs.length} · ${matRecs.reduce((a, m) => a + (m.st.look !== 'original' ? 1 : 0), 0)} converted` : '';
  if (!matRecs.length) list.innerHTML = `<div class="empty">${F.kind === 'glb' ? 'This model has no materials.' : 'Load a GLB to convert its materials. The demo stage uses the Stage finish below.'}</div>`;
  else list.innerHTML = matRecs.map((mr, i) => q && !mr.name.toLowerCase().includes(q) ? '' :
    `<div class="obj mat${i === selMat ? ' sel' : ''}" data-m="${i}" role="button" tabindex="0" title="${esc(mr.name)} · ${mr.recs.length} mesh${mr.recs.length === 1 ? '' : 'es'} · ${mr.tex ? `${mr.tex} texture${mr.tex === 1 ? '' : 's'}` : 'no textures'}"><span class="mth" style="background-image:url('${matThumb(mr)}')"></span><span class="nm">${esc(mr.name)}</span><span class="lk${mr.st.look !== 'original' ? ' on' : ''}">${LOOKS[mr.st.look].label}</span></div>`).join('') || '<div class="empty">No material matches.</div>';
  const nStage = F.kind === 'glb' ? meshRecs.filter(r => r.role === 'stage' && r.mr).length : 0;
  $('#matNote').innerHTML = !matRecs.length ? '' :
    `Every texture is kept. A look re-shades the material on top of its textures; Original is the file as exported.${nStage ? ` ${nStage} object${nStage === 1 ? ' uses' : 's use'} the shared Stage finish instead of ${nStage === 1 ? 'its' : 'their'} own material. <button class="linkbtn" id="matUseOwn">Show their materials</button>` : ''}`;
}
function syncMatEditor() {
  const mr = matRecs[selMat], ed = $('#matEd');
  ed.hidden = !mr; if (!mr) return;
  const st = mr.st, n = mr.recs.length;
  $('#meThumb').style.backgroundImage = `url('${matThumb(mr)}')`;
  $('#meName').textContent = mr.name;
  $('#meInfo').textContent = `${n} mesh${n === 1 ? '' : 'es'} · ${mr.tex ? `${mr.tex} texture${mr.tex === 1 ? '' : 's'}` : 'no textures'}${mr.unlit ? ' · unlit' : ''}`;
  $$('#meLook button').forEach(b => b.classList.toggle('on', b.dataset.v === st.look));
  const lit = st.look !== 'original' || !mr.unlit;
  const show = { map: mr.hasMap, rough: lit, glass: st.look === 'glass', glow: st.look === 'glow', bump: mr.hasBump && lit, reflect: lit };
  $$('#matEd [data-mshow]').forEach(el => { el.hidden = !show[el.dataset.mshow]; });
  for (const el of $$('#matEd [data-mk]')) {
    const v = st[el.dataset.mk];
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.type === 'color') el.value = v;
    else { el.value = v; const o = el.parentElement.querySelector('output'); if (o) o.textContent = fmt(+v, el.dataset.f); el.style.setProperty('--p', ((v - el.min) / (el.max - el.min) * 100) + '%'); }
  }
}
function selectMat(i, show = false) {
  selMat = matRecs[i] ? i : -1;
  renderMats(); syncMatEditor();
  const mr = matRecs[selMat]; if (!mr) return;
  $(`#matList .mat[data-m="${selMat}"]`)?.scrollIntoView({ block: 'nearest' });
  if (show) for (const r of mr.recs) flash(r);
}
let ownToastT = 0;
function matEdited(mr, relist = true) {
  const n = showOwn(mr);
  if (n && performance.now() - ownToastT > 4000) { ownToastT = performance.now(); toast(`${mr.name} now shows on ${n} object${n === 1 ? '' : 's'} that used the Stage finish.`, 4500); }
  if (relist || n) renderMats();
  save();
}
function bindMatUI() {
  const list = $('#matList');
  list.addEventListener('click', e => { const row = e.target.closest('.mat'); if (row) selectMat(+row.dataset.m, true); });
  list.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('mat')) { e.preventDefault(); selectMat(+e.target.dataset.m, true); } });
  $('#matFind').addEventListener('input', renderMats);
  $('#meClose').onclick = () => selectMat(-1);
  $('#meLook').addEventListener('click', e => {
    const b = e.target.closest('button[data-v]'), mr = matRecs[selMat]; if (!b || !mr) return;
    setLook(mr, b.dataset.v); syncMatEditor(); matEdited(mr);
  });
  for (const el of $$('#matEd [data-mk]')) el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
    const mr = matRecs[selMat]; if (!mr) return;
    const k = el.dataset.mk;
    mr.st[k] = el.type === 'checkbox' ? el.checked : el.type === 'color' ? el.value : +el.value;
    if (k === 'tex') buildLook(mr); else applyLookParams(mr);
    if (el.type === 'range') { const o = el.parentElement.querySelector('output'); if (o) o.textContent = fmt(+el.value, el.dataset.f); el.style.setProperty('--p', ((el.value - el.min) / (el.max - el.min) * 100) + '%'); }
    matEdited(mr, k === 'tex' || k === 'color');
  });
  $('#meReset').onclick = () => { const mr = matRecs[selMat]; if (!mr) return; resetMat(mr); syncMatEditor(); renderMats(); save(); };
  $('#meAll').onclick = () => {
    const from = matRecs[selMat]; if (!from) return;
    const f = from.st;
    for (const mr of matRecs) if (mr !== from) {
      setLook(mr, f.look);
      if (f.look !== 'original') Object.assign(mr.st, { rough: f.rough, clarity: f.clarity, glow: f.glow });
      mr.st.reflect = f.reflect; applyLookParams(mr);
    }
    const n = showOwn(matRecs);
    renderMats(); save();
    toast(`${LOOKS[f.look].label} on all ${matRecs.length} materials${n ? `, ${n} object${n === 1 ? '' : 's'} switched from the Stage finish` : ''}. Textures are kept.`, 5000);
  };
  $('#matNote').addEventListener('click', e => { if (e.target.id === 'matUseOwn') { const n = showOwn(matRecs); renderMats(); save(); toast(`${n} object${n === 1 ? '' : 's'} now show${n === 1 ? 's' : ''} ${n === 1 ? 'its' : 'their'} own material`); } });
  $('#pickMat').onclick = () => {
    const rec = meshRecs[selIdx], mr = rec && [].concat(rec.mr || [])[0]; if (!mr) return;
    hidePick(); setTab('stage'); selectMat(matRecs.indexOf(mr));
    requestAnimationFrame(() => $('#secMats').scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };
}
function updateModelInfo() {
  $('#modelKind').textContent = F.kind === 'glb' ? 'Your model' : 'Demo stage';
  const cm = meshRecs.filter(r => r.role === 'main').length, cl = meshRecs.filter(r => r.role === 'live').length;
  const sz = F.kind === 'glb' ? new THREE.Box3().setFromObject(modelPivot).getSize(new V3()) : new V3(F.w, F.h, -F.back);
  $('#modelInfo').textContent = `${F.name} · ${meshRecs.length} meshes · ${cm} Main · ${cl} Live · ${sz.x.toFixed(1)} × ${sz.y.toFixed(1)} × ${sz.z.toFixed(1)} m`;
  $('#modelCtl').classList.toggle('dis', F.kind !== 'glb');
}
function renderDock() {
  for (const ch of Object.values(CH)) {
    const k = ch.key === 'main' ? 'Main' : 'Live';
    $(`#chTh${k}`).style.backgroundImage = ch.b?.thumb ? `url('${ch.b.thumb}')` : 'none';
    $(`#chNow${k}`).textContent = ch.hasMesh ? (ch.b ? ch.b.name : '—') : 'No screens set';
  }
  $$('.chsw .ch').forEach(b => b.classList.toggle('on', b.dataset.ch === curCh.key));
  $('#addLabel').textContent = `Add to ${curCh.label}`;
  $('#clips').innerHTML = curCh.items.map(it => `<div class="clip${it === curCh.b ? ' air' : ''}" data-id="${it.id}" role="button" tabindex="0" title="${esc(it.name)}">
    <div class="th" style="background-image:url('${it.thumb || ''}')"></div>
    <div class="meta"><b>${esc(it.name)}</b><small>${it.kind === 'video' ? fmtTime(it.dur) : it.kind === 'demo' ? 'Loop' : 'Image'}</small></div>
    ${it === curCh.b ? '<span class="tag">ON AIR</span>' : ''}${it.builtin ? '' : '<button class="x" aria-label="Remove clip">×</button>'}</div>`).join('');
  updateTransport();
}
const scrollClips = () => requestAnimationFrame(() => { const c = $('#clips'); c.scrollTo({ left: c.scrollWidth, behavior: 'smooth' }); });
function updateTransport() {
  const it = curCh.b, isV = it?.kind === 'video';
  $('#trName').textContent = it ? `${curCh.label}: ${it.name}` : '—';
  $('#transport').classList.toggle('novid', !isV);
  $('#btnPlay').innerHTML = isV && !it.el.paused ? ICON.pause : ICON.play;
  $('#btnMute').innerHTML = isV && !curCh.muted ? ICON.vol : ICON.mute;
  if (!isV) { $('#trTime').textContent = it?.kind === 'demo' ? 'Generated loop' : it ? 'Still image' : ''; $('#scrub').value = 0; $('#scrub').style.setProperty('--p', '0%'); }
}
function updateScrub() {
  const it = curCh.b; if (it?.kind !== 'video') return;
  const d = it.el.duration || 0, s = $('#scrub');
  if (document.activeElement !== s) { s.value = d ? it.el.currentTime / d * 1000 : 0; s.style.setProperty('--p', (s.value / 10) + '%'); }
  $('#trTime').textContent = `${fmtTime(it.el.currentTime)} / ${fmtTime(d)}`;
}
function togglePlay() { const it = curCh.b; if (it?.kind !== 'video') return; if (it.el.paused) it.el.play().catch(() => {}); else it.el.pause(); }
function toggleUI() { document.body.classList.toggle('clean'); hidePick(); }
function toggleFull() {
  try {
    if (document.fullscreenElement) document.exitFullscreen();
    else { const p = document.documentElement.requestFullscreen?.(); if (p) p.catch(() => toast('Fullscreen is blocked in this view. Press H to hide the interface instead.')); else toast('Fullscreen is not available here. Press H to hide the interface instead.'); }
  } catch (e) { toast('Fullscreen is blocked in this view. Press H to hide the interface instead.'); }
}
function snapshot() { composer.render(0); $('#shotImg').src = renderer.domElement.toDataURL('image/png'); $('#shot').hidden = false; }
function shotBlob() { const bin = atob($('#shotImg').src.split(',')[1]), arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i); return new Blob([arr], { type: 'image/png' }); }
async function copyShot() {
  try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': shotBlob() })]); toast('Snapshot copied'); }
  catch (e) { toast('Copying images is blocked here. Use Download PNG or right-click the image.'); }
}

/* ================= picking ================= */
const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2();
let downXY = null, downOnGizmo = false;
renderer.domElement.addEventListener('pointerdown', e => { downXY = [e.clientX, e.clientY]; downOnGizmo = !!(tc.object && tc.axis); });
renderer.domElement.addEventListener('pointerup', e => {
  if (!downXY || e.button !== 0) return;
  const moved = Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]); downXY = null;
  if (moved > 5 || downOnGizmo) return;
  const r = renderer.domElement.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const picks = lightPick ? [] : [...RT.values()].filter(rt => rt.g.on && rt.pick && (rt.g.type !== 'crowd' || S.crowd.on)).map(rt => rt.pick);
  const hit = raycaster.intersectObjects([...meshRecs.map(m => m.mesh), ...picks], false)[0];
  if (lightPick) {
    const g = (S.groups || []).find(x => x.id === lightPick), rec = hit && meshRecs.find(m => m.mesh === hit.object);
    if (g && rec) {
      if (rec.role === 'light' && rec.lgid === g.id) { removeFromLight(rec); toast(`Removed ${rec.name} from ${g.name}`); }
      else { addToLight(rec, g); toast(`Added ${rec.name} to ${g.name}`); }
      afterRoleChange();
    }
    return;
  }
  if (!hit) { hidePick(); selectRec(-1); selectGroup(null); return; }
  if (hit.object.userData.gid) { hidePick(); selectRec(-1); selectGroup(hit.object.userData.gid, true); return; }
  selectGroup(null);
  const i = meshRecs.findIndex(m => m.mesh === hit.object);
  selectRec(i); flash(meshRecs[i]); showPick(e.clientX, e.clientY);
});
function selectRec(i) { selIdx = i; renderObjects(); if (i >= 0) $(`#objList .obj[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' }); }
function flash(rec) { if (!rec) return; rec.mesh.material = flashMat; clearTimeout(rec.ft); rec.ft = setTimeout(() => applyRole(rec), 360); }
function showPick(x, y) {
  const p = $('#pick'), rec = meshRecs[selIdx]; if (!rec) return;
  $('#pickName').textContent = rec.name; showPickRoles(); p.hidden = false;
  const w = p.offsetWidth, h = p.offsetHeight;
  p.style.left = clamp(x + 14, 8, innerWidth - w - 8) + 'px'; p.style.top = clamp(y + 14, 8, innerHeight - h - 8) + 'px';
}
function showPickRoles() {
  const rec = meshRecs[selIdx]; if (!rec) return;
  $$('#pickRoles button').forEach(b => b.classList.toggle('on', b.dataset.v === rec.role));
  const mr = [].concat(rec.mr || [])[0], pm = $('#pickMat');
  pm.hidden = !mr;
  if (mr) pm.textContent = `Material: ${mr.name} · ${LOOKS[mr.st.look].label} ›`;
}
function hidePick() { const p = $('#pick'); if (p) p.hidden = true; }

/* ================= camera views ================= */
let tween = null;
function camPreset(name) {
  const cz = (F.front + F.back) / 2, H = Math.max(F.h, 4), V = (x, y, z) => new V3(x, y, z);
  switch (name) {
    case 'front': { const cb = S.crowd.on && F.crowdBox; return [V(0, F.deckH + 4.2, Math.max(F.front + H * 2.2 + 8, cb ? Math.min(cb.z1 + 7, F.front + 70) : 0)), V(0, H * 0.48, cz)]; }
    case 'wide': return [V(-F.w * 0.85 - 8, H * 1.3 + 5, F.front + H * 2.6 + 16), V(0, H * 0.35, cz + 3)];
    case 'side': return [V(F.w * 0.5 + H * 1.6 + 8, H * 0.6 + 2, F.front + 4), V(0, H * 0.45, cz)];
    case 'top': return [V(0.01, H * 3 + 30, F.front + 9), V(0, 0, F.front + 4)];
    case 'crowd': { const cb = F.crowdBox, z0 = cb ? Math.max(cb.z0, F.front + 1) : F.front + 2.2, depth = cb ? cb.z1 - z0 : 24; return [V(2.4, 1.85, z0 + clamp(depth * 0.55, 3, 16)), V(0, H * 0.55, cz)]; }
    case 'stage': return [V(0, F.deckH + 1.7, F.front - 2.5), V(0, 3, F.front + 25)];
  }
  return null;
}
function goCam(name, instant = false) {
  const p = camPreset(name); if (!p) return;
  hidePick();
  if (name !== 'crowd' && name !== 'stage' && camera.aspect < 1.25) p[0].sub(p[1]).multiplyScalar(clamp(1.25 / camera.aspect, 1, 2)).add(p[1]);
  $$('#cams button').forEach(b => b.classList.toggle('on', b.dataset.cam === name));
  if (instant) { camera.position.copy(p[0]); controls.target.copy(p[1]); controls.update(); tween = null; return; }
  tween = { t: 0, p0: camera.position.clone(), t0: controls.target.clone(), p1: p[0], t1: p[1] };
}
controls.addEventListener('start', () => { tween = null; $$('#cams button').forEach(b => b.classList.remove('on')); hidePick(); });

/* ================= drag and drop, keys ================= */
let dragDepth = 0, dropCh = 'main';
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
const zoneAt = e => { const r = $('#dropper .zones').getBoundingClientRect(); const narrow = innerWidth <= 860; return (narrow ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2) ? 'live' : 'main'; };
window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('#dropper').classList.add('on'); });
window.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; dropCh = zoneAt(e); $$('#dropper .zone').forEach(z => z.classList.toggle('hot', z.dataset.ch === dropCh)); });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#dropper').classList.remove('on'); });
window.addEventListener('drop', e => {
  if (!hasFiles(e)) return; e.preventDefault(); dragDepth = 0; $('#dropper').classList.remove('on');
  const ch = CH[zoneAt(e)], files = [...e.dataTransfer.files];
  if (files.some(f => /\.(png|jpe?g|webp|gif|bmp|mp4|webm|mov|m4v|ogv)$/i.test(f.name) || /^(image|video)\//.test(f.type))) setChannel(ch.key);
  handleFiles(files, ch);
});
const CAMS = ['front', 'wide', 'side', 'top', 'crowd', 'stage'];
window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 's' || e.key === 'S')) { e.preventDefault(); saveScene(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); $('#sceneInput').click(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'z' || e.key === 'Z') && !(e.target instanceof Element && e.target.closest('input,textarea'))) { if (undoDelete()) e.preventDefault(); return; }
  if (busyOn || (e.target instanceof Element && e.target.closest('input,select,textarea'))) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (selGid && !tc.dragging) {
    if (e.shiftKey && (k === 'd' || k === 'D')) { duplicateGroup(); return; }
    if (k === 'g' || k === 'G') { setGizmoMode('translate'); return; }
    if (k === 'r' || k === 'R') { setGizmoMode('rotate'); return; }
    if (k === 's' || k === 'S') { setGizmoMode('scale'); return; }
    if (k === 'Delete') { deleteGroup(); return; }
  }
  if (k === 'p' || k === 'P') { fireAllPyro(); return; }
  if (k === 'h' || k === 'H') toggleUI();
  else if (k === 'm' || k === 'M') setChannel('main');
  else if (k === 'l' || k === 'L') setChannel('live');
  else if (k === ' ') { if (e.target instanceof Element && e.target.closest('button,.clip')) return; e.preventDefault(); togglePlay(); }
  else if (/^[1-6]$/.test(k)) goCam(CAMS[+k - 1]);
  else if (k === 'f' || k === 'F') toggleFull();
  else if (k === '?') $('#help').hidden = false;
  else if (k === 'Escape') { if (lightPick) { setLightPick(null); return; } $$('.ovl').forEach(o => { if (o.id !== 'busy') o.hidden = true; }); hidePick(); selectGroup(null); document.body.classList.remove('sheet'); }
});

/* ================= resize and loop ================= */
function resize() {
  const w = Math.max(1, view.clientWidth), h = Math.max(1, view.clientHeight), pr = DPR * renderScale;
  renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
  composer.setPixelRatio(pr); composer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  laserU.uPix.value = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / (h * pr);
}
new ResizeObserver(() => { hidePick(); resize(); }).observe(view);
const tmpC = new THREE.Color();
function updateLedLights() {
  const sp = S.led.spill;
  for (const ch of Object.values(CH)) {
    const k = (ch.key === 'main' ? S.led.bright : S.led.liveBright) * sp * (ch.hasMesh ? 1 : 0);
    ch.light.color.copy(ch.color); ch.light.intensity = 16 * k; ch.k = k;
  }
  const lw = CH.live.hasMesh ? (CH.main.hasMesh ? 0.3 : 1) : 0;
  tmpC.copy(CH.main.color).multiplyScalar(CH.main.k * (1 - lw)).add(_c.copy(CH.live.color).multiplyScalar(CH.live.k * lw));
  crowdU.uLedLight.value.copy(tmpC).multiplyScalar(2.4).add(pyroGlow);
  const fc = F.fogCh || CH.main;
  fogPass.march.material.uniforms.uLedColor.value.copy(fc.color).multiplyScalar((fc.k || 0) * 0.45);
  hemi.color.setRGB(0.07 + tmpC.r * 0.25, 0.075 + tmpC.g * 0.25, 0.11 + tmpC.b * 0.25);
}
const clock = new THREE.Clock();
let lastAvg = -1, lastUi = 0, pAcc = 0, pN = 0, pT = 0, lastChange = 0, firstFrame = true;
function perf(raw, t) {
  if (raw > 0.25) return;
  pAcc += raw; pN++;
  if (t - pT < 1.2) return;
  const fps = pN / pAcc; $('#fps').textContent = `${Math.round(fps)} fps`;
  if (S.view.quality === 'auto') {
    if (fps < 45 && renderScale > 0.5 && t - lastChange > 1.5) { renderScale = Math.max(0.5, renderScale - 0.125); lastChange = t; resize(); }
    else if (fps > 58 && renderScale < 1 && t - lastChange > 5) { renderScale = Math.min(1, renderScale + 0.125); lastChange = t; resize(); }
  }
  pAcc = 0; pN = 0; pT = t;
}
function tick() {
  const raw = clock.getDelta(), dt = Math.min(raw, 0.05), t = clock.elapsedTime;
  U.time.value = t;
  if (tween) {
    tween.t = Math.min(1, tween.t + dt / 1.1); const e = ease(tween.t);
    camera.position.lerpVectors(tween.p0, tween.p1, e); controls.target.lerpVectors(tween.t0, tween.t1, e);
    if (tween.t >= 1) tween = null;
  }
  controls.update(dt);
  updateMedia(dt, t);
  if (t - lastAvg > 0.12) { sampleAvg(); lastAvg = t; }
  for (const ch of Object.values(CH)) ch.color.lerp(ch.target, 1 - Math.exp(-dt * 6));
  updateLedLights();
  updateGroups(t, dt);
  if (crowdDirty) buildCrowd();
  if (S.view.liveEnv && envTick++ % (renderScale <= 0.625 ? 12 : 5) === 0) captureEnv();
  composer.render(dt);
  if ((tc.object || selBox.visible) && !document.body.classList.contains('clean')) { renderer.autoClear = false; renderer.clearDepth(); renderer.render(overlay, camera); renderer.autoClear = true; }
  perf(raw, t);
  if (t - lastUi > 0.25) { updateScrub(); lastUi = t; }
  if (firstFrame) { firstFrame = false; window.__ready = true; setTimeout(() => $('#splash').classList.add('done'), 150); }
}

/* ================= start ================= */
async function init() {
  boot('Building the fog volume…'); await wait(20);
  U.noise.value = makeNoise3D(64);
  buildEnv();
  boot('Building the stage…'); await wait(20);
  initMedia();
  applyAll();
  buildDemoStage();
  setEnvMode(); captureEnv();
  bindUI(); bindMatUI(); syncAll();
  activate(CH.main, CH.main.items[0], true);
  activate(CH.live, CH.live.items[0], true);
  setChannel('main');
  resize();
  goCam('front', true);
  boot('Compiling shaders…'); await wait(20);
  renderer.setAnimationLoop(tick);
  const sceneUrl = new URLSearchParams(location.search).get('scene');
  if (sceneUrl) {
    try { const b = await fetchScene(sceneUrl); await openScene(b, sceneUrl.split('/').pop()); }
    catch (e) { busyDone(); toast(`Couldn't load ${sceneUrl}: ${e.message}`, 8000); }
  }
}
if (new URLSearchParams(location.search).has('debug')) window.__dbg = { S, CH, F, camera, controls, composer, fogPass, bloomPass, goCam, meshRecs: () => meshRecs, THREE, openScene, buildSceneJson, writeZip, readZip, RT, tc, proxy, selectGroup, selGroup, setGizmoMode, addGroup, fireAllPyro, addToLight, setLightPick, glassMat, envRT, captureEnv, buildCrowd, blockedAt, crowdMesh: () => crowdMesh, crowdU, inZone, matRecs: () => matRecs, setLook, selectMat, buildLook, applyLookParams, setRole };
init();
