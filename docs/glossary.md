# Glossary — the words the code and the docs use

| Word | Means | In code |
|---|---|---|
| **Model** / entry | one opened file (or the scene of added shapes) | `app.models.entries[i]`: `{ wrapper, orient, inner, name, mpu, userScale, upAxis … }` |
| wrapper · orient · inner | the three groups around a model: placement and unit scale · up-axis turn · the file's own objects | `entry.wrapper` › `entry.orient` › `entry.inner` |
| **Layer** | any object in the Layers panel (group, mesh, points, a dimension line) | a `THREE.Object3D` under `entry.inner` |
| Path | a layer's address for the session: child indices from `entry.inner`, `'2/0/5'` | `session.js`, `measure.serialize`, `annotate.serialize` |
| **Selection** | the selected layers; the primary one is `selected` | `app.tree.selection`, `app.tree.selected` |
| **Tool** | what a click in the view does: Select (`null`), `measure`, `annotate`, `paint`, `simplify`, `osel` (select area), `vsel` (select points), `meshop` (a Modeling tool) | `app.tool`, `app.setTool(t)` |
| Mode | how the camera moves: orbit (the 3D view), walk, fly | `app.mode` |
| **Mesh edit** | editing one mesh's points, edges and faces | `app.meshEdit`, `body.mesh-edit` |
| Modeling tool / mesh op | a mesh-edit tool: extrude, inset, bevel, draw, sculpt, weld | `settings.meshOp`, `MESH_OPS` in `meshops.js` |
| **Vertex** | one entry of the position attribute (a corner of a triangle; copies at hard edges and seams) | index into `geom.attributes.position` |
| **Point** (welded point) | all vertices at the same place — what the user sees and selects | `gid` (vertex → point), `gp` (point positions), `gOff`/`gItems` (point → vertices) in `vs.data()` |
| Edge · Face | between two points · a quad, a larger polygon or a triangle | `vs.elements(d)` |
| **Quad** · ngon | a 4-corner face kept as one (two triangles) · a face of 5+ corners (n − 2 triangles) | `geom.userData.quads`, `geom.userData.ngons`, `quadInfo(geom).p` |
| Diagonal | an inner edge of a quad / ngon — never shown or picked | `quadInfo(geom).diag` |
| Geometry state | a mesh's attributes, index, groups and polygons for undo | `geomState` / `setGeomState` |
| **Look** | a whole-layer display style (clay, x-ray, matcap …) or the file's own material | `userData.look`, `looks.js` |
| Adjust | per-layer material overrides (colour, opacity, roughness, texture tiling, projection …) | `userData.matAdj`, `adjusted()` |
| Linked material | a material used by several objects — editing it changes them all | `app.matTargets(sel)` |
| Projection | how a texture is laid on the shape: planar, box, spherical, cylindrical, unwrap (the file's UVs) | `matAdj.proj`, `texproj.js` |
| Parametric shape | a shape from Add with its parameters (size, segments, bevel …), rebuilt when they change | `userData.primParams`, `primitives.js`, `primpanel.js` |
| Plate | an image opened as a flat upright rectangle | `userData.imagePlate`, `loaders.js` |
| Dimension line | a measurement: two points and their length, a layer under the object it starts on | `userData.measure`, `measure.js` |
| Tool | a way of working in the view, in the bottom bar; it stays on until Esc (principle 8) | `app.tool`, `MESH_OPS` |
| Action | one step done to the selection, in the right panel; greyed out without a selection | panel buttons |
| Symmetry plane | the plane (or point) a mirror works across, shown as a sheet in the axis' colour | `symmetry.js` |
| Mirror twin | the point at the mirrored place across mesh edit's symmetry plane | `meshsym.js` `twins()` |
| Live mirror | a mirrored copy that follows its original (shares its shape) | `userData.symLink`, `objsym.js` |
| Note | an annotation: a numbered pin with up to 500 characters of text | `annotate.js` |
| Gizmo | the move / turn / scale handles on the selection | `gizmo.js` |
| Pivot | where the gizmo sits and what it turns and scales around | `settings.gizmoPivot` |
| Global · Local | the gizmo's axes: the scene's or the object's (in mesh edit: the face's normal) | `settings.gizmoSpace` |
| Collider | every visible mesh merged into one BVH for walking and "behind walls" tests | `app.collider` |
| Behind walls | how markers hidden by geometry show: Show / Faint / Hide | `behind.js`, `settings.behind*` |
| Isolate | showing the selection on its own, as if it were the whole file | `app.tree.isolated` |
| Session | the open files (IndexedDB) and everything done to them (localStorage) | `session.js` |
| Toast | the short message after an action | `app.toast(text, kind, ms)` |
| Axes as shown | the UI says X, Y (depth), Z (up); the scene is Y up | `NM` / `AXN` in `gizmo.js` |
