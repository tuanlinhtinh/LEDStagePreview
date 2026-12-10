# LED Stage Preview

Preview LED content on a 3D stage in the browser. Load a GLB stage, put images or videos on two LED feeds (**Main** and **Live**), convert its materials (keeping every texture) to looks like glossy, matte, chrome or glass, add truss, beam and laser arrays, pyro (flame, smoke, sparks, confetti), area lights, glowing light meshes, volumetric fog and cheering crowd areas, then save everything as one `.LED` file that anyone can open.

Built on Three.js r170 (WebGL2), bundled locally: no CDN is needed at runtime.

## Deploy

The site is static. Upload the **contents of this folder** to any static host:

- Netlify, Vercel or Cloudflare Pages (drag the folder in, or point them at it; no build command needed)
- GitHub Pages
- S3 / R2 / any bucket with static website hosting
- nginx, Apache, IIS

It must be served over `http://` or `https://`. Opening `index.html` straight from disk (`file://`) won't work, because browsers block ES modules there.

Test locally:

```bash
npx serve .            # or: python3 -m http.server 8080
```

Files that must be uploaded:

```
index.html
assets/app.js                     the app (Three.js + code, minified)
assets/draco/draco_wasm_wrapper.js   Draco decoder, for compressed GLB files
assets/draco/draco_decoder.wasm
assets/basis/basis_transcoder.js     Basis decoder, for GLB files with KTX2 textures
assets/basis/basis_transcoder.wasm
```

`src/`, `scripts/` and `package.json` are only needed to rebuild. They are harmless if uploaded.

Most hosts already serve `.wasm` as `application/wasm`. If yours doesn't, add that MIME type, or compressed GLBs (Draco meshes, KTX2 textures) won't load. The decoders are downloaded only when a model uses them.

## Share a scene by link

Upload a `.led` file next to the site and link to it:

```
https://your-site.example/?scene=shows/tour-2026.led
```

The page downloads the scene with a progress bar and opens it. If the `.led` file is on another domain, that server must allow CORS.

## Using it

**Stage.** Drop a `.glb` anywhere, or use *Load GLB*. The model is centred, set on the floor, and faced toward the audience (+Z). Use *Rotate 90°*, *Scale* or *cm → m* if it comes in wrong. The truss, lights, lasers and crowd resize to fit. Draco and meshopt compressed meshes and KTX2 (Basis) textures are supported; KTX2 textures stay compressed on the GPU.

**Roles.** Every mesh has a role: *Material* (its own material from the GLB, see below), *LED Main*, *LED Live*, *Stage finish* (one shared finish for quick blocking), *Glass* or *Light*. Change it in *Stage → Objects*, or click a mesh in the 3D view. A mesh needs UVs to be an LED. When you load a GLB, roles are guessed from mesh and material names:

| Name contains | Role |
| --- | --- |
| `LED`, `screen`, `display`, `video`, `monitor` | LED Main |
| any of the above plus `live`, `IMAG`, `cam` or `side`, or `live` alone | LED Live |
| anything else | Material |

Meshes whose material is an untextured default (`Material`, `Material.001`, unnamed plain grey) start on the Stage finish instead, since they carry no design.

Each channel plays its own clip through each mesh's own UVs, so a single pixel-mapped canvas across several meshes works as expected. UVs follow the glTF convention (0,0 is the top-left of the image). Use the *UV test card* clip to check orientation.

**Materials.** *Stage → Materials* lists every material in the GLB with a swatch of its texture. Every texture is kept: base color, normal, ambient occlusion, emissive and alpha. Pick a material (or click an object in the view, then *Material: … ›*) and choose a look:

| Look | What it does |
| --- | --- |
| Original | The material exactly as exported (all glTF material extensions included) |
| Glossy | Lacquered: clear coat over the texture, sharp reflections |
| Satin | Soft sheen |
| Matte | No visible reflections |
| Metal | Metallic, medium roughness |
| Chrome | Mirror metal |
| Glass | Transparent, refracts and reflects; the texture tints it |
| Velvet | Fabric sheen, for drapes and curtains |
| Color | A solid color in place of the color texture (starts from the texture's average color); bump and AO stay |
| Glow | Self-lit: the color texture lights up, for signs, lightboxes and practicals |

Each material also has *Color* (multiplies the texture, or is the paint for *Color*), *Color texture* on/off, *Roughness*, *Bump* (normal map strength), *Reflections*, plus *Clarity* for glass and *Glow* strength for glow. *Use this look on all* converts every material at once, keeping each one's textures. *Reset* goes back to Original.

Looks are built as WebGL2 physically based materials (clear coat, sheen, transmission) on top of the same texture objects, so nothing is decoded or uploaded twice. Meshes that share a material share one converted material, and every shader the model needs is compiled in parallel before it appears. Looks set their own gloss, so the GLB's roughness and metalness maps are used only by *Original*.

**Media.** Pick *Main* or *Live* in the dock, then *Add* (or drop files: left half of the window for Main, right half for Live). Click a clip to crossfade to it. Video has play / pause, sound and a seek bar per channel. Browsers play H.264 MP4 and VP9 / AV1 WebM. ProRes, HAP and DXV must be converted first.

**Truss.** Goal post, double, grid or towers, with width, height, depth, position and finish.

**Fixtures.** In *Rig → Fixtures*, add as many of these as you need:

- **Beams** and **Lasers:** moving-head and laser arrays.
- **Pyro:** flame projectors, CO2-style smoke jets, spark fountains or confetti cannons.
- **Light mesh:** turns objects of your stage into glowing lights.
- **Area light:** soft rectangular lights (key, fill, wash, blinders), each with a visible glowing panel.
- **Crowd:** an area of cheering people.

Beam, laser, pyro and area-light arrays each have a **layout** (line, arc with bend, circle, grid with rows and row gap, or column), a count and length / diameter / height, and a **transform** (position and rotation by slider, typed value, or the gizmo in the 3D view). They also have stands down to the floor.

- **Beams:** presets static, sweep, fan, circle, wave, cross, ballyhoo, audience, chase, flicker, strobe; beam angle; mirror left and right.
- **Lasers:** presets fan, scan, tunnel, wave, cross, sky, flicker; beams per emitter and spread; mirror left and right.
- **Pyro:** effect (flame, smoke, sparks, confetti), firing (together, chase, on the beat, random, continuous, manual only), height, burst length, interval or *fire every N beats*, and color (natural, solid, two colors, rainbow). **Fire now** cues the selected array; **P** or *Fire all pyro* cues every array. Flames and sparks light up the stage and crowd while they burn. Particles run entirely on the GPU, so bursts are cheap.
- **Area light:** panel width and height, *show the glowing panel*, presets static, pulse, chase, flicker, strobe, on the beat. Panels are real rectangular area lights (WebGL2 linearly transformed cosines), so they light the stage and its materials with soft, correctly shaped highlights and show in reflections; the crowd gets them too. Up to 12 area lights in a scene cast light (each one costs every lit pixel); panels past that still glow. A single panel attached to the front truss aims down at the stage; on a tower it faces center.
- **Light mesh:** pick objects by clicking them in the view (*Pick objects in the view*), or set any object to *Light* in *Stage → Objects*. Presets: static, random flicker, chase (object by object, in list order), sweep and wave (travelling across space along X, Y or Z, so one long mesh can chase too), pulse, strobe, on the beat. Glow and *when off* set how bright it gets and how visible it stays between flashes.

Every fixture also has color mode, colors, speed, intensity and a time offset, which makes chases ripple from one array to the next. The master dimmer, master speed and **tempo (BPM)** act on every fixture; *on the beat* presets, BPM pyro and the crowd all follow the same tempo.

*Attach to* snaps an array to the front or back truss, stage floor, stage edge (on stands), above the Main LED, a truss tower, or over the audience. An attached array follows when the truss or stage changes, and anything you move afterwards is kept as an offset. Choose *Nothing (free)* to detach it. Pyro attached to the truss or over the audience fires downward.

Select a fixture in the list or click it in the view. The gizmo works like Blender's: **G** move, **R** rotate, **S** scale (scale changes the array's length, and its row gap for grids). **Shift+D** duplicates, **Delete** removes (**Ctrl+Z** brings it back), **Esc** deselects. *Flip upside down* turns a hung array into floor up-lights.

**Crowd areas.** *Rig → + Crowd* adds an area of people. Each area has:

- **Shape:** rectangle (width and depth) or circle (diameter, plus an *inner gap* for a ring around an in-the-round stage).
- **Density:** people per m² (0.2 to 5; about 2 to 3 for a full floor, 4 to 5 packed at the barrier).
- **People face:** the stage, the area's center (in the round) or the area's front.
- **Position and rotation**, by slider, typed value or the gizmo. Raise Y for a balcony or tier.
- **Attach to:** *In front of the stage* keeps the front row at the barrier when the stage changes; making it deeper grows it backward.

People are placed on a jittered grid inside the area, then any spot that is on the stage is skipped. The stage is read from the model itself: a top-down map of every mesh marks where something stands at body height (decks, thrusts, risers, walls, floor-standing screens), while flown screens, ceilings and a venue floor don't block. Truss tower feet are kept clear, and where areas overlap the earlier area in the list wins. So dragging an area over the stage simply rearranges the crowd around it, and the editor shows how many people the area holds and how much of it the stage takes. All areas together are capped at 15,000 people.

The *Crowd* section under the fixtures sets how every area looks: cheer, jump, body tone, light sticks and stick colors; its switch shows or hides the whole crowd. Scenes saved before crowd areas existed get one area built from their old People and Area depth.

**Glass.** Use the *Glass* look on a material, or set single meshes to the *Glass* role in *Stage → Objects* (tint, clarity, frost and reflection strength for that role are in *Stage → Glass material*). Glass refracts what is behind it and reflects the stage.

**Live reflections** (*Look*, on by default). A small cube camera re-captures the stage a few times a second, so metal, glass and the floor reflect your LED content, beams and light meshes. Turn it off on slow GPUs.

**Glare control.** Bloom only spreads the light *above* its threshold and turns itself down as more of the frame gets bright (an LED wall showing white, beams aimed into the camera, a chrome deck), the way a camera's exposure would, so the picture never washes out to white. Extreme highlights roll off before bloom, the reflection capture is limited so one hot spot can't light every glossy surface, and beams, lasers, lens glows and pyro fade when the camera is right inside them. *Look → Bloom* still sets the overall amount.

### Keyboard

| Key | Action |
| --- | --- |
| 1–6 | Front, Wide, Side, Top, Crowd, On stage views |
| G / R / S | Move, rotate or scale the selected fixture array or crowd area |
| Shift + D | Duplicate the selected array |
| Delete | Delete the selected array (Ctrl/Cmd + Z restores it) |
| P | Fire every pyro array |
| Esc | Stop picking light objects / deselect / close dialogs |
| M / L | Show Main or Live clips in the dock |
| Space | Play / pause the selected channel's video |
| Ctrl/Cmd + S | Save the scene as `.led` |
| Ctrl/Cmd + O | Open a `.led` scene |
| H | Hide / show the interface |
| F | Fullscreen |
| ? | Guide |

## The .LED file format

A `.led` file is a standard ZIP archive (entries stored uncompressed, UTF-8 names), so any unzip tool can open it:

```
scene.json                       settings, roles, material looks, clip lists, camera
stage.glb                        the stage model, byte-for-byte (absent for the demo stage)
media/main-05-opener.mp4         clips for the Main channel
media/live-04-camera-feed.mp4    clips for the Live channel
```

`scene.json`:

```jsonc
{
  "format": "led-scene", "version": 2, "app": "LED Stage Preview", "saved": "2026-12-04T06:00:00.000Z",
  "settings": {
    "stage": {}, "led": {}, "glass": {}, "truss": {}, "fog": {}, "crowd": { "bpm": 124 }, "view": { "liveEnv": true }, "rig": { "dimmer": 1, "speed": 1 },
    "groups": [
      { "id": "g1a2b3c", "type": "beam", "name": "Front truss beams", "on": true,
        "layout": "line", "count": 12, "rows": 2, "rowGap": 2, "size": 20.2, "bend": 40,
        "pos": [0, 10.38, -1], "rot": [0, 0, 0], "anchor": "truss-front", "anchorAt": [0, 10.38, -1],
        "preset": "sweep", "cmode": "solid", "color": "#a9c8ff", "color2": "#ff5fa2",
        "speed": 1, "intensity": 1, "phase": 0, "angle": 4, "beams": 10, "spread": 50, "mirror": false, "stands": false },
      { "type": "pyro", "kind": "flame", "preset": "bpm", "beats": 4, "height": 5, "burst": 1, "interval": 4, "...": "same layout and transform fields" },
      { "type": "light", "preset": "sweep", "axis": "x", "base": 0.35, "members": [{ "i": 7, "name": "Neon_Outline" }], "...": "colors, speed, intensity, phase" },
      { "type": "area", "preset": "static", "count": 1, "pw": 3, "ph": 1.5, "panel": true, "anchor": "truss-front", "rot": [-65, 180, 0], "...": "layout, transform, colors, intensity" },
      { "type": "crowd", "name": "Floor crowd", "shape": "rect", "size": 37, "depth": 24, "hole": 0, "density": 2.9, "face": "stage", "pos": [0, 0, 14.2], "rot": [0, 0, 0], "anchor": "house" }
    ]
  },
  "camera": { "pos": [0, 5.4, 31], "target": [0, 4.2, -4.5] },
  "stage": {
    "kind": "glb", "name": "my_stage", "file": "stage.glb",
    "userScale": 1, "rotY": 0, "rootScale": 1,
    "roles": [{ "i": 0, "name": "Deck", "role": "keep" }, { "i": 1, "name": "LED_Wall", "role": "main" }],
    "materials": [{ "i": 0, "name": "Wood_Floor", "look": "glossy", "color": "#ffffff", "tex": true, "rough": 0.2, "bump": 1, "glow": 2, "clarity": 0.9, "reflect": 1 }]
  },
  "channels": {
    "main": { "muted": true, "onAir": 4, "items": [{ "builtin": "aurora", "name": "Aurora" }, { "name": "opener.mp4", "kind": "video", "file": "media/main-05-opener.mp4", "mime": "video/mp4", "time": 12.4 }] },
    "live": { "muted": true, "onAir": 0, "items": [{ "builtin": "livecam", "name": "Live cam" }] }
  }
}
```

Positions are in metres and rotations in degrees (XYZ order). Area-light panels shine along their local +Z; crowd areas use only the Y rotation, and their `size` is the width (rectangle) or diameter (circle). Mesh roles are `keep` (own material), `main`, `live`, `stage`, `glass` or `light`. Materials are matched by their order in the GLB and their name; looks are `original`, `glossy`, `satin`, `matte`, `metal`, `chrome`, `glass`, `velvet`, `color` or `glow`. Light-mesh membership is stored on the light group by mesh index and name. The audience faces the stage from +Z. Version 1 files, saved before fixture arrays existed, still open: their single beam and laser setups become two arrays.

Opening a scene reads only the parts it needs (the file is sliced, not loaded whole), so even large scenes open quickly. ZIPs that were re-compressed with deflate also open in browsers that support `DecompressionStream`. The limit is 4 GB per scene file.

When the app runs inside the Claude artifact viewer, that viewer only allows `.zip` downloads, so scenes save there as `.zip`. The content is identical: rename it to `.led`, or open the `.zip` directly.

## Build from source

```bash
npm install
npm run build    # writes assets/app.js and copies the Draco and Basis decoders
npm run dev      # rebuilds on change, with a source map
```

All app code is in `src/main.js`. Page markup and styles are in `index.html`.

## Browser support

Recent Chrome, Edge, Firefox and Safari with WebGL2 and hardware acceleration. On weaker GPUs, set *Look → Resolution* to *Fast* and *Fog → Quality* to *Low*, or lower crowd density.
