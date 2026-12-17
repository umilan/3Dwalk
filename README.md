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
- **Edit and save:** delete layers (Delete / Backspace, ⌘Z brings them back; kept with the session), hide them, give objects a new texture (Actions → **Replace texture…**, any image), then **Save as…** (⌘S, or the download icon next to the file name). The Save dialog opens first, with a name ending in “-edited” so the original is not replaced by a slip (browsers without a Save dialog — Safari, Firefox — download the file instead); then the file is built and written in pieces with a % progress and a **Cancel** button (cancelling leaves the chosen file untouched). With several models open it saves the model of the selection. The file is written in the format it came in where the browser can write it: glb, glTF, OBJ, STL, PLY and USDZ (USDA/USDC are saved as USDZ; FBX, DAE, 3DS, IFC, point-cloud formats and the rest as GLB). Saved: the visible layers, replaced textures, and plain looks (solid, unlit, clay, UV, vertex colours; other looks keep the file's material); the file keeps its own units and axes. OBJ and STL keep geometry only. Measurements are not saved into the file. A replaced texture is not kept after a reload (save the file to keep it). Moved, turned and scaled layers (see Move, rotate, scale) are saved into the file and kept with the session.
- **Move, rotate, scale (gizmo):** select one or more layers (or a whole model by its file row) in the 3D view with Select, and one small gizmo (always the same size on screen: 100 px from its centre to an arrow tip, **Settings → Tools → Gizmo size**, 50–240 px) sits at the centre of the selection, opened towards you: drag an **arrow** to move along an axis, the **triangle** outside an arc to move in that plane (two axes), the **dot** in the middle to move in the screen's plane, a grey **cube** to scale along its axis, the small **square** inside an arc to scale along that arc's two axes (hold **Alt** with either to scale all three in proportion), an **arc** to rotate. Hold **Shift** while dragging to snap: moves in steps of 1 cm, turns of 1° and scales of 1 %, each × **Settings → Tools → Shift step** (default ×10: 10 cm, 10°, 0.1×; moves along the gizmo's axes). Esc while dragging cancels. In the right panel the **Transform** section switches the axes between **Global** (the scene's, Y up) and **Local** (the layer's own) — **W** switches too — for the gizmo and the fields — and shows or hides the gizmo. **Pivot** sets where the gizmo sits — and so what turning and scaling go around and what Position shows: the centre of the selection's box (default), its bottom centre (on the floor: set Y to 0 to stand it on the ground), top centre, a side (left / right / front / back), the layer's own origin (its 0, 0, 0) or the scene's origin (**Shift+W** steps to the next one); box points follow the Global / Local axes. Its fields are **Position** (Global: the pivot in metres; Local: the layer's origin in its parent, in metres), **Rotation** (degrees) and **Scale** (×1 = as in the file), each X / Y / Z: type a value, or drag the axis letter like in Figma (1 cm / 1° / 1 % a pixel; Shift × the Shift step, default 10). The **reset** button at the end of each row puts the position, rotation or scale back as it is in the file (one ⌘Z; dimmed when nothing changed). Turning and scaling keep the pivot in place. With several layers selected the fields show their common pivot (rotate and scale them with the gizmo). Every drag or edit is one ⌘Z; also works in the flat side views. Hidden while a tool is on and while walking. **In mesh edit** the gizmo takes the selected points instead: select points (marquee / lasso / brush), then move, turn or scale them with the same handles, Shift snapping, Alt proportional scaling and Pivot (the box of the points, or the mesh's or the scene's origin; Local = the mesh's axes); the Transform section shows the points' Position (type a value to move them there). Normals around the moved points are recomputed; each drag is one ⌘Z.
- **Paint (B, spray can in the bar):** spray colour straight onto the model's texture — in the 3D view and while walking or flying (the tool stays on when you switch). Drag on the model to spray (holding still keeps spraying, like an airbrush); while walking with the mouse captured, hold the button to spray at the crosshair. The brush is sized on screen, so it feels the same near and far. The paint box has the colour, the last colours used, **Pick** (or Alt+click) to take a colour from the model, Size, Strength and Softness, Undo (⌘Z undoes a stroke) and Done. Objects without a texture get one in their own colour (only that object; others that shared its material stay as they were). Compressed textures (KTX2) can't be painted. Paint is saved into the file with ⌘S (glb / glTF / USDZ) but is not kept after a reload. The brush paints in 3D: it is a sphere at the surface, and each triangle inside it is painted in the texture wherever its piece of the atlas lies — so scans with scattered texture atlases (Scaniverse, Polycam, photogrammetry) get paint only where you brush, and strokes run across texture seams and neighbouring meshes. The back of thin walls is left alone.
  - **Clone** (switch Spray | Clone in the paint box): a clone stamp for patching, like in Photoshop — Alt+click (or **Set source**) the spot to copy from, then paint where it should go. The source (a crosshair) keeps the same offset and follows the brush; the offset stays for later strokes until you pick a new source. Copying happens in 3D, so it works across texture seams, between atlas pieces and on scans whose texture is scattered; the source is read as it was before the stroke, so a stroke never copies itself.
- **Mesh edit:** for one mesh (a last layer in the tree) — double-click it in the layers (double-tap on a phone or tablet), double-click it in the 3D view once it is selected, press Enter with it selected, or use **Edit mesh** in the Actions. On phones the panels close so the mesh is in view. The bottom bar becomes **× Esc** and the tools for that mesh — Select, Paint, Simplify — and its wireframe shows in blue over the texture (it fades where the triangles are only a few pixels on screen). Like an isolation that hides nothing: every other object stays in place but shows grey and see-through (and its layers are dimmed), so you keep your bearings. Paint and Simplify work on that mesh only; the selection stays on it. Esc, × or switching to walk / fly finishes.
  - Entering mesh edit keeps your view (zoom, position, angle) and shows the mesh with a see-through normals material (colours by facing direction, what lies behind shows through) and a white wireframe, so its shape reads clearly; Paint shows the real texture, and saving always writes the real material. After each use of a tool (a stroke, a selection, a dimension) the bar goes back to Select (Settings → Tools → *Back to Select after each use*). ⌘/Ctrl+drag orbits while a tool is on.
  - **Select points** (Shift+V, M marquee, L lasso, P brush, or the marquee icon in the mesh-edit bar): pick vertices of the mesh with **Marquee** (drag a rectangle), **Lasso** (draw around them; the drawn path shows, with a dashed line closing it back to the start) or **Brush** (paint over them; [ and ] size it). Selected points show as yellow dots (shades of the selection-box yellow), with the edges between them in yellow and the triangles they fully cover tinted yellow. In mesh edit the selection box is hidden. Shift adds, Alt removes — the pointer shows a + or − badge while you hold them, and pressing or letting go during a drag switches it (back to how the drag started when you let go) — a click takes the nearest point, ⌘A selects all, **Invert** / **None**, Esc clears. Only points you can see are taken (a ray from the eye must reach them); switch **Visible | Through walls** (or press **X**) to take the hidden ones too — points behind walls or on the far side of the surface, with marquee, lasso and brush alike. ⌘/Ctrl+drag orbits, Space/right-drag pans. Points are handled by position, so the copies a scan makes on texture seams go together.
    - **Delete** (or the Delete / Backspace key) removes the points and every triangle that uses them.
    - **Weld** merges selected points that lie closer together than the slider says (from half an edge up to the size of the selection) into their middle; at the right end ("1 point") everything becomes a single point. Triangles that collapse are removed and normals around them are smoothed. Moving the slider right after Weld redoes it at the new strength (still one undo step).
    - **Flatten** removes bumps, blobs and "polyps" from a surface (a scan's ground or wall): lasso around the bump with some ground around it, optionally **Auto-mark** (keeps only the points that stick out of the surface around the selection more than its roughness — plus what lies under an overhang — grown by two rings), then **Flatten**. The points around the selection give the surface to continue (a plane fitted robustly, so posts or walls in the ring don't tilt it); the selected points are laid out on it like a stretched membrane with the ring as its fixed edge, so slopes carry on, and a bump's sides — even an overhang — unfold onto the ground without triangles overlapping. Points you couldn't see when selecting (the back of the bump) are taken along when the selection surrounds them. Separate layers under the top surface (the inside of a scanned object, a doubled layer) are removed first; parts not joined to the surroundings (a loose blob) go. **Blend** (rings) eases that many rings outside the selection into the patch; **Thin** merges the crowded points of the patch (a bump has more surface than its footprint) to the spacing around it; **Texture** gives the patch a texture of its own: its own texture coordinates laid flat on the surface, so no triangle stretches across the scan's scattered atlas, in a new material slot (saved with the model, and Paint can paint on it). Into it goes the ground from beside the patch, from the best-matching sides. Smeared scan texels (slivers, steep faces, the mesh's edge) are skipped. Then it is healed like Photoshop's healing brush: the clone keeps its detail, while its colours are blended to meet the real ground at the border and where two sources meet. If flattening opens holes in the surface (removed layers, folded triangles), they are outlined in red and the box asks **Fill holes** / **Leave**. Fill closes each hole with new triangles as dense as the mesh around it (cut into triangles, refined to the edge length around it, raised into a smooth surface that meets the rim), textured like the patch. Bays open to the mesh's own border are not counted as holes. One ⌘Z undoes the fill. One ⌘Z undoes it all. Afterwards the tool goes back to Select; the box stays with the patch selected until you click away in the view (a drag still turns the view), which closes it.
    - ⌘Z undoes any of these, and the selection comes back; ⌘S saves the edited mesh (unused vertices are dropped).
- **Simplify (Shift+B, the triangle in the bar):** a brush that thins out a dense mesh where you brush, e.g. a flat patch of a scan that has far more triangles than its surroundings. Edges inside the brush are collapsed (a vertex merges into a neighbour, so nothing moves and textures stay in place) until they reach the spacing of the mesh around the brush — never denser than the object's typical edge — or a spacing you take with **Pick spacing** (or Alt+click) from an area with the density you want; **Coarser** multiplies it. **Keep shape** is how far the surface may move (default 1 cm): flat areas simplify fully, curved ones keep their detail. Scans (Scaniverse, Polycam, photogrammetry) split every vertex on a texture seam into copies, so their mesh is a patchwork of pieces: the brush welds the copies by position, so it thins across seams too — each copy moves into the copy of its target in its own piece, so seams stay closed and textures stay in place. Open edges of the surface stay, and nothing outside the brush changes, so the edit blends in. Undo (⌘Z) per stroke; ⌘S saves the lighter mesh (unused vertices are dropped). Works while walking or flying too. If a stroke removes nothing, the toast tells you the spacing it aimed for. **Merge layers** (with **Depth**, default 5 cm) also removes a surface hidden right behind the one you brush — in any object — so doubled scan layers or two sheets lying on each other become one: in the brush circle, a triangle is removed only when another surface facing the same way covers all of it within Depth, measured along the triangle's own normal on the side towards you. So a surface next to an object (ground beside a car, a wall's two sides) is never cut, and the edge of a layer doesn't leave gaps. The surface you see stays (and is thinned as usual).
- **Lidar scan → Heal** (Selection panel, for a selected mesh or a group of them, e.g. a Scaniverse / Polycam export): such scans are often "shattered" — every triangle has corners of its own (a 690k-vertex mesh for 230k triangles) and the texture is a scattered atlas of thousands of scraps, so painting spills into other places and tools see loose pieces. **Heal** welds the mesh into one continuous surface (doubled and degenerate triangles go; the scan's own normals are kept, averaged per point), cuts it into a few large, flat charts (grown over neighbours that face the same way, so nothing folds), packs them into one square atlas and bakes the old texture into it on the GPU (each old scrap pulled in by a fraction of a texel so its dark rim stays out; the charts' colours bleed outwards so filtering never shows a seam). **Texture**: Auto picks the smallest size that keeps the scan's detail (up to 8192, 4096 on phones), or choose 2048 / 4096 / 8192. Progress shows in the panel with **Cancel**; one ⌘Z undoes it, ⌘S saves the healed mesh and texture. Paint, Clone, Simplify and Flatten then work across what used to be seams. On the sample scans: 1,007,861 points → 283,176, texture in 10,684 pieces, about a second for the geometry plus the bake.
- **Long-press to fit (touch):** in the 3D view, press and hold an object for about half a second to fit it to the view (same as A). An object that is not selected yet is selected first.
- **Mobile (portrait):** the bar sits at the bottom (select · measure | edit · walk · fly) between the two panel buttons. A panel opens as a **bottom sheet** under the view, which gets shorter (only one at a time; drag its grab bar to resize, pull it down to close). **Measure** opens as a sheet with its controls (first / second point, distance, real length + Rescale, Undo, Done). **Walking** shows a semi-transparent sheet over the view with the joystick, Jump (flying: ▲▼) and a full-width row of Shift (run) · Fly · No-clip · Gyro; drag elsewhere to look. **Landscape:** both panels open on the right, beside the view (the view gets narrower; swipe a panel to the right to put it away); the bar stands upright on the right edge of the view between the properties button (top) and the layers button (bottom); the view controls move to the top left. Walking in landscape: the **move** stick sits at the far left edge, bottom; a column on the right (the view makes room for it) holds No-clip · Gyro / Shift · Fly, Jump (flying: ▲▼) and a **look** stick that turns the view (the further you push, the faster; speed follows *Drag look speed*). Dragging on the view still looks around too. Can be installed to the home screen (PWA manifest).
- **Looks for selected layers** (Material section: a switch Solid · Texture · Shader · …, with each kind's options below it, and an Actions section with Fit, Isolate, Show all **Reset material** (back to the file's material for the whole selection, even several layers, and everything inside it), **Pick material…** (click it, then click any object in the view: the selection takes that object's material, or its look if it has one; saved with the session) and **Select same material** (every object that looks the same: the same texture image, ignoring its tiling, offset and rotation, else the same fill colour and kind of shading, or the same style; separate copies of one material match too); everything inside follows, saved with the session): original textures, solid colour, flat colour, clay, matcap, fresnel / rim light, toon, x-ray, wireframe, wireframe + fill, normals, face orientation (front blue / back red), UV checker, vertex colours. Looks with a colour show a colour picker right in the panel (Background and Fog colour use the same picker, opened by clicking their colour tile) (saturation/brightness area, hue slider, hex field, eyedropper where the browser has one; double-click the swatch to reset). Planned, not built yet: feature edges, hidden-line, curvature, triangle density, wall thickness, baked AO, section plane.
- **Cancel loading:** the loading card has a **Cancel** button through every step (reading, parsing, preparing, collision). With no model open, the progress and a full-size Cancel sit inside the welcome card, in place of its buttons. Cancelling drops the new file and keeps the model you had. USD / USDZ files are unzipped and parsed in a background worker, so the page stays responsive and Cancel stops at once; with other formats a big parse keeps the page busy and the cancel takes effect as soon as that step pauses.
- **Remembers your last session:** the last loaded model(s), including dropped local files (kept in the browser's IndexedDB), their units / scale / up axis / hidden parts, and your viewpoint come back when you reopen the page. After you close a model, the start screen offers **Reopen …** to load it again as you left it. Can be switched off in Settings.
- **Settings** are saved in the browser: speeds, eye height, sensitivity (mouse; on phones: one-finger drag look speed and joystick sensitivity, under Settings → Phones and in the Walk tab), invert Y, lighting presets, grid, ground plane, fog (start, end, colour), ambient occlusion (radius, strength, quality, preview), smooth or instant stopping, point size…

Files are read locally in the browser; nothing is uploaded.

The current version is in `src/version.js` and at the bottom of the Help tab.

## Controls

| Key | Action |
|---|---|
| W A S D | move |
| arrow keys | look around (turn left/right, look up/down) |
| mouse | look (click to capture, Esc to release; dragging also works) |
| Space | jump · fly up. Walking: hold it 3 s to fly while you keep holding it (let go: walk again) |
| F | toggle fly mode (Space only jumps, or goes up while flying) |
| E / Space, Q / C | fly up / down |
| C (hold, walking) | crouch: lower eye (Walk tab → Crouch eye height, 0.8 m) and a shorter body to get into tight spaces, at half speed; you stand up again only where there is room |
| Shift | run · while flying: faster and through walls |
| mouse wheel, + / − | change speed |
| N | no-clip |
| Shift+1 · Shift+2 · Shift+3 | select / 3D view (orbit / pan / zoom, starts from where you are) · walk (WASD) · fly |
| Esc (while walking/flying) | first releases the mouse so you can use the walk bar; Esc again (or the × button) goes back to Select, camera stays where it is |
| double-click the sky (while walking/flying) | back to Select |
| walking / flying | the right panel shows a **Walk** tab: walk ↔ fly switch, no-clip, speed and run, eye height, jump height, person scale, collisions, virtual ground, look sensitivity, invert look and all walking shortcuts |
| [ / ] (Paint, Simplify) | brush smaller / larger (about 15% a press) |
| hold Alt (Paint, Simplify) | picker: the next click takes a colour, the clone source or the spacing (eyedropper pointer, the pick button lights up) |
| hold Space + drag (3D view) | pan, like Figma's hand tool — also while a tool is on (Paint, Simplify, Measure), so you can move around without leaving it (right-drag also pans) |
| O | orbit overview |
| panel icons (bottom corners of the view, next to each panel) | show / hide the layers panel (left) and the properties panel (right) |
| ˄ on top of the view controls (top right) | collapse home · zoom · fit · walk figure into one button — collapsed by default; click it to open them again (remembered) |
| figure icon (top right) | drag onto the model to walk from that spot (or click it, then click the model) |
| home / + / − / fit (top right) | reset view to everything visible · smooth zoom in / out (field of view while walking) · fit the selection, or everything (A) |
| bottom bar | tools: select, measure — then modes: edit (the 3D view), walk, fly — then ⋯ menu for the panels |
| walk bar (while walking/flying) | × (Esc) · walk / fly · select (V: click an object to select it and leave walk mode) / measure (M) |
| R | back to start point |
| T | left panel: open button + file name on top, then Layers (object tree) |
| P | right panel: Design tab (selection, model units/scale/up axis, scene: background colour, ground grid, ground plane (colour, opacity, size, double-sided, lit), perspective · lighting · effects: fog, ambient occlusion) · Settings (display: back faces, point size, animations, FPS · panels · layers · phones · loading) · Help |
| ⌘+\\ (Ctrl+\\) or \\ | hide / show both panels |
| drag a panel's inner edge | resize it (double-click the edge to reset) |
| double-click a slider or value field | reset it to its default (also the scale field, background colour and checkboxes) |
| selecting a layer (Layers panel, Enter, Tab…) while walking | goes back to Select mode — clicks in walk mode never select |
| point at the model | a blue box outlines what a click would select (the group; with ⌘/Ctrl held the single object). While walking or flying it outlines the single object under the crosshair (what a click there selects) |
| rotated objects | the selection and hover outline follow the object's own axes when it is turned, whether by its transform or with the rotation baked into its vertices (found from its flat faces). The Design tab then shows its Local size and the World box |
| select several layers | each gets its own box (selection yellow) and a dashed white box wraps them all |
| click on background · Esc | deselect (also a click on the empty area of the Layers list) |
| A | select mode only (Select tool or 3D view): fit the selected object (or everything visible) in view and orbit around its centre. In mesh edit: fit the selected points (none: the whole mesh), also while a selection tool is on. While walking or flying A moves left |
| trackpad pinch | while walking or flying: person scale, so you become a giant or an ant (eye height, body, step, jump and speed scale together) |
| X (mesh edit) | select points: only the visible ones · through walls |
| M · L · P (mesh edit) | select points: marquee · lasso · brush (with points selected the box stays; the keys pick more) |
| ⌘/Ctrl+drag with a tool on | orbits the view (Paint, Simplify, Select points) |
| M | measure tool: after the first point a dashed preview line follows the mouse (or the crosshair) with its length; hold Shift to snap it to the X / Y / Z axes and 15° steps (the line turns red / green / blue on an axis). Backspace removes the last point or line |
| Delete · Backspace | delete the selection (layers or measurements; with nothing selected Backspace goes up a level in isolation) |
| ⌘Z · ⌘⇧Z (Ctrl+Y) | undo · redo (deleted layers, moves / turns / scales, paint strokes, simplify strokes, point edits, flatten) |
| gizmo (Select, something selected) | drag an arrow / triangle / the centre dot to move, a cube to scale along its axis, a square to scale along two axes (Alt: all axes in proportion), an arc to rotate; Shift snaps (10 cm / 10° / 0.1× with the default Shift step), Esc cancels; W switches Global / Local, Shift+W the pivot; Transform in the right panel: Global / Local axes, X Y Z fields (drag the letter to change) |
| ⌘S | Save as… — the edited model as a file |
| G · ⌘+' (Ctrl+') | ground grid on/off |
| ⌘+Shift+H (Ctrl+Shift+H) | hide / show the selected object |
| Enter · Shift+Enter | select the first layer inside the selection · select its parent (like Figma) |
| Tab · Shift+Tab | select the next · previous layer on the same level |
| Alt+L · Alt+Shift+L | collapse the selected folder (otherwise all layers) · expand all layers |
| Shift+A | isolate the selection (again: show everything) — the ground grid moves under it and is the ground you walk on (centred, at its bottom, and turned with it when the object is rotated; § views then line up with that grid), Layers shows only that branch, with a “..” row on top to go up one level (or Backspace) and × to leave |
| double-click a layer row | group: open / close it · object: fit it in view |
| I | pick material: click an object in the view and the selection gets its material (I again or Esc cancels) |
| § · Shift+§ | 3D view: step through the views front · top · left · right · back · and back to your own angled view (the one you had before the first press; turning the view by hand makes a new one). A toast names the view. Front, top and side views are orthographic (no perspective; zoom and pan keep it, rotating turns perspective back on). Let go of the view within 1° of one of them and it snaps to it, orthographic, with a toast (Settings → Display → Snap to front / top / side views within; 0 = off); drag to turn away. They line up with the ground grid, which turns with the whole model when its walls are not along the world axes (Model section → **Align grid to model**, on by default) |
| Cmd/Ctrl+F · magnifier in the Layers header | open the layer search and type; the number of matches shows under the field (Esc or × closes it and clears the search). The header also holds the filter and a **…** menu: Expand all, Collapse all, and **Show all layers** (makes every hidden layer visible again and leaves isolation; shows how many are hidden) |
| Cmd/Ctrl+A | select all layers on the level of the selection (nothing selected: the top level) |
| Shift+click · ⌘/Ctrl+click | in Layers: select a range · add / remove one layer |
| click · double-click · ⌘/Ctrl+click (in the view) | select the group (folder) level · one level deeper · the deepest object; Shift adds / removes (like Figma) |
| H | help |

## Hosting

### GitHub Pages
The workflow in `.github/workflows/pages.yml` publishes the site on every push to `main`. One-time setup: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
Alternatively choose *Deploy from a branch → main / (root)*; that works too, since there is no build step.

### Your own server / FTP
Upload everything except `.git`/`.github` (`index.html`, `manifest.webmanifest`, `css/`, `src/`, `vendor/`, `icons/`). Any static web server works. It must be served over http(s), not opened as a `file://`.

Optional `.htaccess` for Apache:

```apache
AddType application/wasm .wasm
AddType application/manifest+json .webmanifest
# allow other sites (e.g. the github.io copy) to load models from this server via ?model=
<FilesMatch "\.(glb|gltf|bin|usdz|obj|mtl|fbx|stl|ply|las|laz|xyz|zip|jpg|png|ktx2)$">
  Header set Access-Control-Allow-Origin "*"
</FilesMatch>
```

### Linking to models
- `index.html?model=models/house.glb` — relative to the app
- `index.html?model=https://example.com/scan.laz` — other servers need CORS (see above)
- `index.html?model=a.glb|b.glb` — several models
- `index.html?demo` — built-in demo house

OBJ files load their `.mtl` and textures from next to the URL. glTF does the same for `.bin` files and textures.

## Development

Plain ES modules; just serve the folder:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

| File | Purpose |
|---|---|
| `src/main.js` | app wiring, UI panels, camera & movement loop |
| `src/loaders.js` | file gathering (drop, folders, zip), format dispatch |
| `src/pointclouds.js` | LAS/LAZ/XYZ parsers, point helpers |
| `src/scale.js` | unit detection & up-axis guess |
| `src/physics.js` | BVH collider, capsule character controller, spawn finder |
| `src/input.js` | keyboard, mouse, touch joystick, gyroscope |
| `src/models.js` | loaded models: placement, scale, materials, animation |
| `src/tree.js` | object tree panel |
| `src/measure.js` | measure / rescale tool |
| `src/demo.js` | procedural demo house |

Vendored library versions are listed in `vendor/README.md`, along with small local fixes to the USD loader (objects inside components were placed ~1 m off).
