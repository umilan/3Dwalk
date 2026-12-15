# Vendored libraries

Copied unchanged from npm so the app needs no CDN and no build step.

| Library | Version | License | Files |
|---|---|---|---|
| [three.js](https://threejs.org) | 0.187.0 | MIT (`three/LICENSE`) | `three.module.js`, `three.core.js`, and the addons the app uses (loaders, decoders, OrbitControls, RoomEnvironment, EffectComposer + GTAOPass + OutputPass for ambient occlusion) |
| [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) | 0.10.1 | MIT (`three-mesh-bvh/LICENSE`) | `build/index.module.js` |
| [laz-perf](https://github.com/hobuinc/laz-perf) | 0.0.7 | Apache-2.0 | `lib/web/laz-perf.js` + `.wasm` (LAZ decompression) |

To upgrade, `npm i three@x three-mesh-bvh@y laz-perf@z` somewhere else and copy the same files over.

## Local patches

`three/addons/loaders/usd/USDComposer.js` (marked `3Dwalk patch`), fixing objects placed in the wrong spot:

- A prim that references a single mesh (component instances, e.g. doors) **combines** its transform with the
  mesh's own instead of overwriting it (the mesh lost its offset inside the component, often ~1 m).
- Only a lone mesh child is merged that way (siblings of the mesh were dropped).
- Transform ops with a suffix (`xformOp:translate:offset`, `xformOp:rotateXYZ:rot`…) and every rotation order
  (`rotateYXZ`, `rotateZXY`…) are applied (they were skipped).
- `!resetXformStack!` is honoured: the loader marks the prim and `src/loaders.js` gives it a transform relative to the stage.

Re-apply these when updating three.js.
