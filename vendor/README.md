# Vendored libraries

Copied unchanged from npm so the app needs no CDN and no build step.

| Library | Version | License | Files |
|---|---|---|---|
| [three.js](https://threejs.org) | 0.187.0 | MIT (`three/LICENSE`) | `three.module.js`, `three.core.js`, and the addons the app uses (loaders, decoders, OrbitControls, RoomEnvironment, EffectComposer + GTAOPass + OutputPass for ambient occlusion) |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | 0.10.1 | MIT (`three-mesh-bvh/LICENSE`) | `build/index.module.js` |
| [three-bvh-csg](https://github.com/gkjohnson/three-bvh-csg) | 0.0.19 | MIT (`three-bvh-csg/LICENSE`) | `build/index.module.js` (Boolean and Cut: union, subtract, intersect) |
| [laz-perf](https://github.com/hobuinc/laz-perf) | 0.0.7 | Apache-2.0 | `lib/web/laz-perf.js` + `.wasm` (LAZ decompression) |

To upgrade, `npm i three@x three-mesh-bvh@y laz-perf@z` somewhere else and copy the same files over.

## Exporters

`three/addons/exporters/` — GLTF, OBJ, STL, PLY and USDZ exporters copied unchanged from three 0.187.0 (`examples/jsm/exporters`), used by Save as…. One local patch in `USDZExporter.js` (marked `3Dwalk patch`): geometry files built beforehand in pieces (`options.geometryFiles`, a Map geometry → bytes) are used as they are, and `buildHeader` is exported — big meshes no longer overflow a single string.

## Local patches

`three-bvh-csg/index.module.js` (marked `FreeDee patch`): `buildGeometry` skips a material group that has no
triangles left (it threw "Cannot destructure property 'count'" when cutting a mesh with several materials).

`three/addons/loaders/usd/USDComposer.js` (marked `3Dwalk patch`), fixing objects placed in the wrong spot:

- The referencing prim and the referenced root prim are one composed prim: the referencing prim's transform ops
  **replace** the root's own (both were applied, so layers whose file repeats the transform were raised/moved twice).
- Meshes below the referenced root (component instances, e.g. doors) **combine** their own offset with it
  (a lone referenced mesh used to lose its offset inside the component, often ~1 m).
- Only a lone mesh child is merged that way (siblings of the mesh were dropped).
- Transform ops with a suffix (`xformOp:translate:offset`, `xformOp:rotateXYZ:rot`…) and every rotation order
  (`rotateYXZ`, `rotateZXY`…) are applied (they were skipped).
- `!resetXformStack!` is honoured: the loader marks the prim and `src/loaders.js` gives it a transform relative to the stage.

`three/addons/loaders/usd/USDAParser.js`: plain `references`, `append references` and `prepend`/`append payload`
are read (only `prepend references` was, so those components were missing).

Re-apply these when updating three.js.
- `addons/loaders/USDLoader.js`: added `composeParsed(parsed, path, onLoad, onError)` (3Dwalk patch) — builds the scene from data the USDA/USDC parsers produced in a worker (`src/usd-worker.js`), so big USDZ files do not freeze the page.
