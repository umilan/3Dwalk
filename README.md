# 3Dwalk

Walk through 3D models and point clouds in the browser — desktop and phone. Drop a file on the page and explore it in first person: WASD, jumping, stairs, fly mode, collisions.

**No build step and no CDN.** Everything (including three.js) is in this repo, so the folder can be uploaded to any static host as-is.

## Features

- **Formats:** glTF/GLB (Draco, Meshopt, KTX2), USDZ/USDA/USDC, OBJ+MTL, FBX, Collada (DAE), 3MF, STL, 3DS, VRML, AMF, VTK, KMZ
- **Point clouds:** PLY, PCD, XYZ/TXT/CSV/PTS, LAS, LAZ. Large clouds are thinned (limit in Settings). Gaussian-splat PLY files are shown as coloured points.
- **Loading:** drag & drop files, several files at once, whole folders or ZIP archives (e.g. OBJ + MTL + textures). Also the open button, or `?model=URL`.
- **Walking:** capsule collision against the real geometry (BVH), gravity, jumping, stairs and ramps. For point clouds the ground is estimated from the points. Optional virtual ground plane under the model.
- **Fly mode and no-clip, orbit overview, respawn.**
- **Drop-in figure:** drag the little figure from the top-right controls onto the model (like Street View in Google Maps) to start walking there.
- **Size detection:** units are read from file metadata (glTF, FBX `UnitScaleFactor`, USD `metersPerUnit`, Collada `<unit>`, 3MF `unit`, LAS GeoTIFF/WKT units). Without metadata the app guesses from:
  - floor-to-ceiling heights (≈ 2.6 m),
  - named objects (door, chair, table, car, person, wall…),
  - the most plausible overall size.

  **Real-size check:** even when the file states a unit, the same clues are used to check it. Exporters often get it wrong by exactly ×10, ×100 or ×1000, e.g. a "metres" USDZ that is really in centimetres, which makes a house look 16 cm big. When the clues clearly disagree, the size is corrected by that factor and a warning says why. Reset scale returns to this corrected size.

  It shows what it detected and why, with a confidence label.
- **Manual scale:** unit dropdown, extra scale factor, up-axis switch. The **measure tool** places as many dimension lines as you like (every two clicks make one; works while walking too, at the crosshair) and can rescale the model from the real length of the last line. Lines stay in the scene as layers, under the object the first point was on: select them (in Layers or by clicking the length label), hide them, or delete them with Delete / Backspace. They are saved with the model and come back with your last session. The **filter** button (funnel) in the Layers header opens a multi-select list: **All layers** (default; every kind ticked), then every kind of layer with its count: **Meshes**, instanced meshes, skinned meshes, point clouds, lines, **Measurements**, cameras, lights, bones and empties (kinds the model has none of are dimmed). Folders are not a kind: they show while they hold something listed. Untick a kind to hide it; the list then shows only the ticked kinds, inside the folders that hold them, and a yellow dot on the funnel shows the filter is on (its tooltip says how many layers it lists). Unticking the last one goes back to All.
- **Figma-style layout:** layers (object tree) on the left, properties on the right (Design: selected object and models · Settings · Help), tools in a bar at the bottom. On phones the panels slide over the view and the tool bar sits at the top.
- **Object tree:** the model's hierarchy with show/hide, search, isolate, fly-to, and picking objects in the view. Hidden parts also stop colliding.
- **Edit and save:** delete layers (Delete / Backspace, ⌘Z brings them back; kept with the session), hide them, give objects a new texture (Actions → **Replace texture…**, any image), then **Save as…** (⌘S, or the download icon next to the file name). The file is written in the format it came in where the browser can write it: glb, glTF, OBJ, STL, PLY and USDZ (USDA/USDC are saved as USDZ; FBX, DAE, 3DS, IFC, point-cloud formats and the rest as GLB). Saved: the visible layers, replaced textures, and plain looks (solid, unlit, clay, UV, vertex colours; other looks keep the file's material); the file keeps its own units and axes. OBJ and STL keep geometry only. Measurements are not saved into the file. A replaced texture is not kept after a reload (save the file to keep it). Planned: moving and resizing objects.
