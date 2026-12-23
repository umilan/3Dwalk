# FreeDee user guide

FreeDee opens 3D models and point clouds in the browser and lets you walk through them in first person. You can also edit them: move, turn and scale parts, change materials, measure, paint, simplify and repair scans, and save the result. Files stay on your device; nothing is uploaded.

The in-app **Help** tab (press **H**) has the same information in short form, and the version number at its bottom.

## Contents

1. [Opening models](#1-opening-models)
2. [The screen](#2-the-screen)
3. [Moving around](#3-moving-around)
4. [Layers and selection](#4-layers-and-selection)
5. [Move, rotate and scale (the gizmo)](#5-move-rotate-and-scale-the-gizmo)
6. [Materials](#6-materials)
7. [Measuring and real size](#7-measuring-and-real-size)
8. [Mesh edit](#8-mesh-edit)
9. [Brushes: Paint, Clone, Simplify](#9-brushes-paint-clone-simplify)
10. [Lidar scans: Heal and Align](#10-lidar-scans-heal-and-align)
11. [Undo and history](#11-undo-and-history)
12. [Saving and sessions](#12-saving-and-sessions)
13. [Settings](#13-settings)
14. [Phones and tablets](#14-phones-and-tablets)
15. [Keyboard shortcuts](#15-keyboard-shortcuts)

---

## 1. Opening models

**Ways to open**
- Drag files, several files, whole folders or ZIP archives onto the page.
- Use **Open files…** on the start screen or the open button at the top of the left panel.
- Try **the demo house** from the start screen, or open `index.html?demo`.
- Link to a file: `index.html?model=models/house.glb`, or several with `?model=a.glb|b.glb`. Files on other servers need CORS.

**Formats**
- Meshes: glTF / GLB (Draco, Meshopt, KTX2), USDZ / USDA / USDC, OBJ + MTL, FBX, Collada (DAE), 3MF, STL, 3DS, VRML, AMF, VTK, KMZ.
- Point clouds: PLY, PCD, XYZ / TXT / CSV / PTS, LAS, LAZ. Large clouds are thinned (limit in Settings). Gaussian-splat PLY files show as coloured points.
- An OBJ needs its `.mtl` and textures dropped with it (or zipped together).

**Projects.** A project is one scene: what you opened, added and changed, with its view. Dropping files, **Open files…** and **New project** (☰) each start a new project; the one that was open is put aside in the browser (with the Autosave on) and listed under **Recent projects** — in the ☰ menu and on the start screen — and opens again as you left it. To add files to the open scene instead, use ☰ → **Import into this scene…** (dropped images alone are always added). Several files at once each become a group (layer) of the scene, and **Save as…** always saves the whole scene in one file.

**Loading progress.** A card shows each step with a **Cancel** button. Cancelling keeps the model you had. USD files are parsed in a background worker, so Cancel is instant for them.

**Units and size.** The app reads the unit from the file (glTF, FBX, USD, Collada, 3MF, LAS). It then checks it against clues (ceiling heights, named objects such as doors and chairs, overall size). Exporters are often off by ×10, ×100 or ×1000; when the clues clearly disagree, the size is corrected and a warning says why. The Model section shows what was detected, why, and how sure it is.

## 2. The screen

The layout follows Figma:

- **Left panel (T):** the header (☰ menu, FreeDee, undo, redo, save, open), and **Layers** (the object tree) with the open models' summary on top.
- **Right panel (P):** tabs **Design** (the selection, the models, the scene), **Settings** and **Help**. While walking a **Walk** tab appears.
- **Bottom bar:** four buttons, each with a menu (rest the pointer on it; tap on phones): **Select** (Select, Lasso, Polyline lasso, Marquee, Brush; then **All** (⌘A: every layer on the level of the selection; with nothing selected, every object), **None** and **Invert** (⌘I: the other layers on the same level instead; in mesh edit they're in the Select button's menu too and act on points)), **Add** (3D shapes, then a 2D plane), **Measure** (Distance) and **Tools** (Paint, Simplify). While a tool from a menu is on, its button shows that tool's icon (Lasso, Polyline lasso, Marquee, Brush on Select; Paint or Simplify on Tools) and goes back to its own icon when the tool ends; Add shows the shape just added for a moment. Polyline lasso: on the first corner a ring and the tip “Click to close the loop and select” show; a double-click anywhere also finishes it. Tab / Shift+Tab in a field of the right panel goes to the next / previous field (also right after typing a value, which is applied); Tab picks the next layer only when the keyboard is not in the panel (click the view or Layers).
- **The ground grid** is drawn in white at 25 % (black on a white background), so it shows on every background.
- **View controls** (top right): zoom in, zoom out, fit, and the walk figure — drag the figure onto the model to walk there, or click it to walk from where you are.
- **⌘\\** (or **\\**) hides and shows both panels. Drag a panel's inner edge to resize it; double-click the edge to reset.

Double-click any slider, number field, colour or checkbox to reset it to its default.

## 3. Moving around

**Modes**

| Mode | Keys | What it does |
|---|---|---|
| Select / 3D view | Shift+1 | Orbit (drag), pan (Space+drag or right-drag), zoom (wheel). Select and edit objects. |
| Walk | F · Shift+2 | First person with gravity, collisions, jumping, stairs and ramps. |
| Fly | hold Space while walking | Flies while you hold it; let go to walk (and fall) again. Shift goes faster and through walls. |

**Walking**
- **W A S D** move, the mouse looks (click to capture it, Esc to release), arrow keys also look.
- **Space** jumps. Hold it (over 0.4 s) to fly up while you hold it; let go to walk again.
- **C** crouches (lower eye, shorter body, half speed). Hold **C 1 s standing still** to drop through the floor onto the next floor below.
- **Shift** runs. The mouse wheel or **+ / −** change speed. **N** is no-clip.
- **R** goes back to the start point, **O** shows an overview.
- Trackpad pinch changes your size, from ant to giant.
- **Esc** first releases the mouse; Esc again (or ×) goes back to Select with the camera where it is. Double-clicking the sky does the same.

**Starting somewhere.** Drag the little figure (top right) onto the model to start walking there, like Street View. Or click it and then click the model.

**Settings → Walk** (right panel, ⌘,) holds walk / fly, no-clip, speed and run, eye and jump height, person scale, collisions, the virtual ground, look sensitivity and invert look.

**Views.** In the 3D view, **§** steps through front · top · left · right · back and back to your own angle (Shift+§ goes backwards). Front, top and side views are orthographic. Letting go of the view within 1° of one of them snaps to it (Settings → Display; 0 turns it off). The views line up with the ground grid, which turns with the model when its walls are not along the world axes (Model section → *Align grid to model*).

**A** fits the selection (or everything) in view and orbits around it.

## 4. Layers and selection

**The Layers panel** shows the model's hierarchy.
- The eye shows or hides a layer. Hidden parts stop colliding.
- **⌘F** (or the magnifier) searches; the filter picks kinds of objects; the **…** menu has Expand all, Collapse all and **Show all layers**.
- **Shift+A** isolates the selection: only that branch shows, on its own like a freshly opened file — standing on the grid at 0, 0, without the turn and scale it has in the scene (the view comes back when you leave; Settings → Display → Isolate on its own turns this off, then the grid moves under it instead), and a “..” row goes up a level. Shift+A again (or ×) shows everything.
- Double-click a group row to open or close it, an object row to fit it in view.
- **Drag rows** to reorder layers: a blue line shows where they go; drop onto the middle of a group's row (it turns blue) to put them into it. Dragging a selected row moves the whole selection. Layers keep their place in the view, stay inside their own model, and Esc cancels the drag. One ⌘Z; kept with the session.
- **⌘G** groups the selection into a new group; **⇧⌘G** ungroups (also Actions → Group / Ungroup). It works at every level: layers inside a model, or whole models (their file rows) and groups of models, which go into a **group of models** at the top of Layers. Clicking in the view then selects that group (double-click to go into it), and the gizmo moves it. Models and groups of models can be dragged to reorder them or into a group of models too.
- **⇧⌘G on a model's row** (its file) removes that row: the model's layers stand at the top of Layers on their own, e.g. a scan's point cloud. It is still a model (Model section, saving, units); ⌘Z brings the row back; kept with the session.
- **Rename** a layer, a model or a group: double-click its name, or press **⌘R** (Enter keeps it, Esc cancels; one ⌘Z; kept with the session). Double-clicking elsewhere on a row still opens the group or fits the object.

**Selecting in the view (like Figma)**
- Click selects the group, double-click goes one level deeper, ⌘-click takes the deepest object. Shift adds or removes.
- Pointing at an object outlines it in blue along its real edges; the selection is outlined in yellow. Both are moving stripes of a lighter and a darker shade, with a slowly pulsing white veil over the hovered object (all of this is set in Settings → Display).
- Points, lines and empties get a box instead of an outline. Several selected layers each get a box, with a dashed box around them all.

**Selecting in Layers**
- Shift+click selects a range, ⌘-click adds or removes one layer, ⌘A selects all on the same level.
- **Enter** selects the first layer inside, **Shift+Enter** the parent. **Tab / Shift+Tab** step through layers on the same level.
- **Alt+L** collapses, **Alt+Shift+L** expands all.

**The Materials tab** (beside Layers) lists every material in the project, one row each: swatch, name, kind and the number of objects using it. Rows group what looks the same. Click a row to select all layers with that material; Shift / ⌘+click adds or removes it. When you switch to the tab, the materials of the current selection show as selected. Pointing at a row outlines its objects. **Sort** at the top orders the list by **Name**, **Type** (colour, texture, look…) or **Used** (how many objects use it); click the current one again to reverse the order (remembered). **Double-click a name to rename the material**: Enter or clicking away keeps it, Esc cancels, an empty name goes back to the file's name. The new name shows everywhere (the Material field, its menu), is saved with the session, is written as the material's name by Save as… and is one ⌘Z.

**Select area** (the menu of the **Select** button — rest the pointer on it: Select, Marquee, Lasso, Brush; on phones and tablets tap the Select button; or **M** marquee · **L** lasso · **P** brush): select objects in the 3D view by dragging a rectangle, drawing a loop or painting over them (objects light up as the brush passes). **Visible** takes what you can see in the area, **Through walls** (X) every object with a part in it. **Groups** selects the level a click would pick; **Objects** the deepest layers (like ⌘+click). A drag replaces the selection, Shift adds, Alt removes; a click selects the object under it. While it is on, M / L / P switch the shape and [ ] change the brush size; ⌘/Ctrl+drag orbits. Each selection is one ⌘Z. The same key again (or Esc) goes back to Select.

**Polyline lasso** (**Shift+L**, or the Select menu): click corners around objects; click the first corner, double-click or press Enter to select what is inside (Shift adds, Alt removes). Backspace takes the last corner back, Esc drops it.

**Opening a model next to others**: it stands on the ground where the view points — when the view points at the sky or very far, on the ground under the camera — and it gets selected. Its place is kept with the session.

**Add shapes**: Add (the cube in the bottom bar): a menu of 3D shapes — Cube, Sphere, Cylinder, Cone, Pyramid, Torus, Capsule, Plane (↑ / ↓ and Enter, Esc closes). The shape is 1 m, upright, at the scene's origin: its own origin (its bottom centre) is on 0, 0, 0, so it stands on the grid there, and Transform → Pivot switches to Layer origin, so the gizmo sits on that origin; it goes into the selected group, next to the selected object, or into the model (with nothing open, into a new Scene); its own grey material; selected afterwards; kept with the session; one ⌘Z. Transform → Shape (a shape made with Add; it is part of Transform, in place of its Size row): its sizes — the real size, with the object's scale, so they match what Size showed (in the app's unit; 12cm, 0.5m work too), segments per axis (Cube, Plane) or around / along it, Bevel (radius of rounded edges, and its segments) for Cube and Cylinder, Top diameter for Cone, Sides for Pyramid, Type for Sphere (UV, Quad: a rounded cube without poles, Ico) and Faces: Quads or Triangles (quads show without diagonals in the Wireframe looks and stay quads in OBJ export); ↑ / ↓ change a field (Shift ×10, the field keeps the keyboard), drag its letter left / right, Reset shape (the icon at the right of the Shape heading) goes back to the default; each change rebuilds the mesh, is one ⌘Z and is kept with the session (a mesh edit is replaced by it). Plane (2D): Shape Rectangle (width, depth, segments X / Z) or Disc (diameter, sides, rings), Facing Floor (lying) or Wall (standing on its bottom edge). A selected parametric shape shows its wireframe in blue — also when it is one of several selected objects, or inside a selected group. In mesh edit the gizmo always sits at the centre of the selected points; in Local its Y axis stands on their face (along the normal), on an edge X runs along it. A shape made of quads stays quads after you edit it (move points, faces or edges); only the quads whose triangles you delete or weld become triangles. Mesh edit has a Points · Edges · Faces switch in the bottom bar (keys 1 · 2 · 3): at first a click takes whatever is under the pointer, but the first pick (a point, an edge or a face) keeps that type — hover and clicks then take only that, and a marquee, lasso or brush keeps only the whole edges or faces inside it. Switch the type there; clicking the lit one again goes back to any. Deselecting everything (a click beside the mesh, Esc, None) goes back to any too. The selection is lit as whole faces only (no half quad along a diagonal when three of its corners are picked), and the Selection panel shows the mesh's faces · edges · points, what is selected of them, and the selection's size and area. **Extrude** (E, or the button in the points box) pulls the selected whole faces out with walls along their open sides — or, with only edges, a wall along each edge; the pointer sets the distance (Shift: in steps), a click or Enter ends it, Esc takes it back, ⌘Z undoes. Each point goes along its own normal — separate faces each go out of their own side (a corner of several faces moves the same distance from each). The gizmo follows the same rule in Local: its Y arrow moves every point out along its own normal, and the selection's separate pieces each move across, turn and scale around their own centre and axes (Global moves the selection as one). Moved points keep hard edges hard. **Inset** (I, or the button next to Extrude) makes the selected faces smaller inside their border, with a ring of new faces around them: neighbouring selected faces inset together as one region, every border point ends the same distance from its sides. Moving the pointer towards the faces' middle insets deeper; click or Enter ends, Esc takes it back. Then E extrudes the inner faces (a panel, a window, a button). The mesh-edit bar now has two menus like the bar outside it: **Select** (rest the pointer on it) holds Select, Marquee, Lasso, Polyline lasso and Brush, and **Modeling** (the toolbox) holds Extrude, Inset, Bevel and Weld as tools — with one on, a click still selects, and dragging on the selection runs it: Extrude pulls along the normals, Inset towards the middle, Weld merges the selected points more the further right you drag (release ends, Esc cancels); the gizmo hides while a Modeling tool is on. The button shows the tool that is on. Extrude starts with Local axes (each face along its own normal); press W while extruding to pull everything one way (Global) and back. **Bevel** (⌘B / Ctrl+B, the button in the points box, or the Bevel tool in Modeling) cuts the selected edges off into slanted faces: the faces beside an edge give up a strip, their corners slide along their other sides, and where beveled edges end or meet (a cube corner) the gap is closed with a face. Moving the pointer away from the edges makes the bevel wider (Shift: in steps; it stops before points would pass each other); a click or Enter ends it, Esc takes it back, ⌘Z undoes. The new faces are selected (Faces). One segment (a chamfer); edges need a face on both sides. With the Extrude tool on, a blue arrow sits in the middle of the selected faces, pointing along their normal: drag it to extrude by an exact distance along that arrow (hold Shift to snap in steps); you can still drag the faces themselves. Inset and Bevel get a dot instead: with the tool on, rest the pointer on a face and a white-ringed blue dot sits on its side nearest the pointer (Inset) or on the nearest edge between two faces (Bevel); drag the dot into the face (Inset) or off the edge (Bevel) and the cut follows it exactly (Shift: in steps). The tools can be picked with nothing selected: the dot (and Extrude's arrow, on the face under the pointer) shows on hover, and dragging it selects that face or edge first; a handle on the selection works on the whole selection. In mesh edit the right panel shows only what applies to editing: Editing mesh (the mesh, its faces · edges · points, the selection's size and area, and last what is selected — the only place the count shows while the panel is open), the Transform of the selected points (Transform always comes first, above the tools' sections — also outside mesh edit, where a running tool's settings sit right under the selection's Transform), then Select tool (Select / Lasso / Polyline / Marquee / Brush as icons, then the Through walls switch; the bottom bar in mesh edit holds Select and the Selection menu, then the tools — Draw, Extrude, Inset, Bevel, Weld, Sculpt, Simplify —, then Symmetry on its own (on/off — on, a Symmetry section shows its axis and Offset), then Points / Edges / Faces (while an action's section shows in the panel — Weld, or Grow / Shrink / Loop / Bridge / Flatten — its button in the bar is lit too; X is Weld); how the edited mesh's surfaces show is in Settings → Display → Mesh edit: surfaces (Normals — colour by direction, see-through; Clay — solid grey; X-ray — see-through grey; Own material); Weld (the flame), Extrude, Inset and Bevel are in the bottom bar, Delete is ⌫, Fit is A and Esc finishes editing; the Through walls switch (every on/off option in the app is a switch like it; off: only what you can see; in the object Select box X toggles it; in mesh edit X is Weld), what is selected), then — right after a Grow, Shrink, Loop, Bridge or Flatten from the Selection menu, or a Weld — its own section (**Selection – Grow** and so on) with its settings, which adjust it live, and **Apply (Esc)** to keep it and close the section (anything else you do closes it too); then **Symmetry** while it is on (its axis and offset); with the right panel closed the tools float over the view. Paint is not offered in mesh edit (finish editing to paint); Simplify stays. The Modeling tools are their own buttons in the mesh-edit bar (no menu): Extrude (E), Inset (I), Bevel (B) and Weld — a key or a click turns the tool on (its arrow or dots show), the same again goes back to Select; ⌘B still bevels the selected edges at once. In the panel's Tools, the selection switch starts with Select (the pointer): it is lit while plain clicking selects, and Lasso, Polyline, Marquee or Brush light up while that one is on (Brush adds its Size slider); with a Modeling tool on, none is lit. Bevel works on points too: in Points (or with no whole edge selected) each selected point gets its corner cut off by a new face across its sides; with the Bevel tool on, a dot shows on the point under the pointer — drag it into the corner. While a Modeling tool is on, the panel's Tools show that tool instead of the selection tools: its name and key, an X at the right of the section's header that closes it (back to Select, in place of the fold arrow), what it does, the selection, and its settings — Extrude: Along normals / One direction (W) and Distance; Inset: Distance; Bevel: Width; Weld: the Weld slider. Type an amount (12cm, 0.5m, a bare number in the app's unit) and press Enter or Apply to apply it to the selection at once; a drag fills in the amount it ended at. When a drag of a Modeling tool ends (its arrow or dot, or a drag on the selection), the tool goes back to Select and the result stays selected; a cancelled drag (Esc) keeps the tool on, and Apply in the panel keeps it on too. Mesh edit's see-through normals look has facing contrast: faces turned to the camera show nearly solid and a little brighter, faces seen edge-on fade, back faces are fainter and darker; the wireframe follows the same rule — lines on faces turned to you are brighter, lines behind are faint. Settings → Display → Facing contrast (right under Mesh edit: surfaces) (0 % is the old even look, 70 % by default; past 100 % the lines and faces turned away from you fade out, gone at 200 %). Holding Shift while dragging Extrude, Inset or Bevel snaps the amount to whole centimetres (1 cm steps). In mesh edit, double-click the background (beside the mesh) to finish editing, like Esc. The left panel's header: ☰ (a menu with Open files…, Save as…, Settings, Help & shortcuts and the two panels), the app's name FreeDee, then Undo, Redo (dim when there is nothing to undo / redo), Save as… (download) and Open files… (upload); the open model's name and its triangles / points now sit in a quiet line at the top of Layers. **Draw** (D, the pen in the mesh-edit bar) has two modes in the panel: **Free** — click points on a plane facing you (through the point of the mesh under the first click, else the mesh's middle); click the first point again to close them into a new face, or double-click / Enter to keep an open line (edges only — E then pulls it into a wall); Shift turns each side to 15° steps, Backspace takes the last point back, Esc drops it. **On mesh** — drag across the mesh: every face the stroke crosses is cut by a straight line from where the stroke enters it to where it leaves it, through as many faces as you drag over (also over corners and round edges); the cut's points are selected (Edges). The stroke's ends run on to the side of the face they are in (also where it comes onto the mesh from outside), so the faces it starts and ends in are cut through too. A face beside the cut's ends gets the cut's point on its side and is split around that point. ⌘Z undoes either. In mesh edit, **Alt + drag a gizmo arrow** extrudes the selection along that arrow (one undo step). Faces with more than four corners that bevel, extrude, inset and Draw leave (a face beside a bevel, say) now stay one face: no diagonals in the wireframe, one click selects them, OBJ export writes them as one polygon. Axes are now shown **Z up**: the third field of Position, Rotation, Scale and Size (and the parametric shape's Size / Segments) is always the vertical one; Y is the depth. The gizmo's up arrow is blue (Z), the depth arrow green (Y), and the floor's depth line is green. The ground grid (with the ground plane and the ground you walk on) is fixed on the scene's origin, 0, 0, 0 — models open standing on it, and adding, moving or deleting layers never moves it (it only grows to cover the scene; Shift+A isolate shows its own grid under the isolated layer). While walking, the number keys 1–9 pick the walk bar's tools in order (1 Select, 2 Measure, 3 Paint — the small number in each button's corner); pressing the number of the tool that is on turns it off, Select too: then no tool is on and clicks only look around (nothing gets selected) until you pick one again. Material → **Texture projection** lays the texture onto the shape: Planar (straight through it from its thinnest side), Box (each face from the side it faces), Spherical, Cylindrical (around its up axis) or Unwrap — the mesh's own texture layout (a mesh without one gets its six sides laid out side by side); going back to Unwrap restores the file's layout. **Texture transformation**: Tiling X / Y (how many times it repeats; the lock beside it keeps their ratio — change one and the other follows), Offset X / Y (1 = a whole tile) and Rotation (degrees, around its middle) — live as you type or step with ↑ / ↓; Reset goes back to 1 × 1, 0, 0°. Both are kept with the session, one ⌘Z each, and on a linked material they change every object that uses it. **Sculpt** (S, the mountain in the mesh-edit bar) is a brush that shapes the surface: Draw pushes it out (+) or in (−) — the panel's Direction, or hold Shift for out and Alt for in (like adding / removing a selection; the ring shows + / −, red for in); Smooth evens out bumps; Flatten levels it towards its plane; Grab drags the surface under the ring along with the pointer. Radius is on screen ([ and ] change it); Sharpness goes from a soft edge to a narrow peak (the dashed inner ring is where it works at full strength); Impact is how much each dab moves. With Apple Pencil (or any pen) pressing harder sculpts more (Pen pressure, on by default); the ring follows the pencil's hover. Points shared by several faces stay one point; each stroke is one ⌘Z; ⌘ / Ctrl+drag still orbits. Settings no longer lists the walking shortcuts (they come back once they can be changed). Drop images (PNG, JPEG, WebP, GIF, BMP, AVIF — or pick them with Open files…) on their own and each opens as a flat 2D plate: standing upright, the image's proportions with its longer side 1 m, seen from both sides (transparent PNGs stay transparent), added to the scene next to what is open (no Add / Replace question); change its size in Transform. Images dropped together with a model are still that model's textures. Measure → **Annotation** (the speech bubble in Measure's menu): click the model to pin a note there and type it (up to 500 characters; the count shows below). A note shows as a small numbered circle on its spot — it moves, hides and goes with the object it is on, and fades or hides behind walls like dimension lines; click the circle to open its board (a small square with the whole text, editable, and Delete), Esc or a click away closes it. Notes are numbered in the order they were made, kept with the session, and every new note, edit and delete is one ⌘Z; a new note left empty simply goes. Mesh edit → **Grow** (the expand icon among the Modeling tools): takes in more of what is around the selection — points, or only whole edges / faces when you select those. Drag the blue dot beside the selection away from it to grow (a dashed ring shows the reach), back towards it to shrink, Esc cancels; or pick **Rings** (rows of neighbours along the edges, 1–20 per press) or **Distance** (how far along the surface; Enter grows, Shift+Enter shrinks) in the panel and press Grow or Shrink. Each grow is one ⌘Z; ⌘+ / ⌘− (Ctrl on Windows / Linux) grow / shrink by the panel's amount anywhere in mesh edit, with any tool. In Settings every section now has its dividing line. What is lit on the mesh shows the selection mode: Points mode lights only the selected points, Edges mode only the edges (no dots, no filled faces), Faces mode the filled faces with their sides (no dots); before the first pick decides, points, edges and faces all light. Something new — a shape from Add or a file added to the scene — goes on the ground under the point the 3D view turns around (walking: on the ground where you look); in a clean project it goes to 0, 0, 0. The ☰ menu has **New file** (everything open leaves the scene for a clean, empty one to work in — no welcome card over it; add a shape or open a file; one ⌘Z brings it all back); the start screen's **New empty scene** starts the same way; the top of the left panel then says Empty scene — it counts what is in the scene now (triangles, points), never "models" (the start screen shows the app's version under the logo, from the moment it appears). Top-level rows delete too: a model or a group of models goes with Delete / Backspace or the row's ⋯ → Delete (one ⌘Z brings it back where it was); deleting the last one keeps the project open, empty, so ⌘Z can bring it back, Open files…, Save as… (⌘S) and **Autosave**: on, the open files, edits and view are kept in the browser and reopen on start (the same switch as Settings → Loading); off, nothing is kept. **Save as…** (⌘S, the ☰ menu or the header's save button) asks what and how: with several models open, the **Whole scene** in one file (every visible model where it stands, in metres) or just the selected model (in its own units and axes); and the format — GLB (recommended), glTF, USDZ, OBJ, STL or PLY (↑ ↓ pick, Enter saves). FreeDee has no project format of its own: what you save always opens in other apps, while the app's settings and the autosaved session stay in this browser. Transform → Position is where the layer stands in the scene, in Global and Local alike: 0, 0, 0 is the centre of the grid, where its red and green lines cross (Local changes only the axes the gizmo turns and scales along). Removing a model or bringing it back (⌘Z) no longer shifts the other models. Actions → **Subdivide** splits every face of the selected meshes into quads (a quad into 4, a triangle into 3, a larger face into as many as it has corners) and keeps the shape; **Smooth** does the same and rounds the shape (Catmull-Clark — a cube becomes a rounded box, an open edge stays in its line); press again for finer. UVs, materials and hard edges (Subdivide) carry over, the faces stay quads; one ⌘Z each; in mesh edit both are in Tools. Sculpt has no symmetry switch of its own: the bar's **Symmetry** button (its section: X · Y · Z and Offset, shown under any tool while on) mirrors every stroke (Draw, Smooth, Flatten, Grab) across the plane square to that axis; the plane shows in the view as a see-through sheet in the axis' colour (X red, Y green, Z blue, like the gizmo), and a dashed twin of the brush ring shows where the mirrored dab lands. **Offset** moves the plane along the axis from the world's 0,0,0 (type a length, ↑ ↓ step, Shift ×10) — at 0 the plane goes through 0,0,0; Centre puts it through the middle of the mesh, Origin back through 0,0,0. The plane follows the mesh's own axes (the one closest to the axis picked), so a turned object mirrors along its own sides. Actions → **Symmetry** mirrors the selected layers: a mirrored copy ("… mirrored") that keeps following the original — moves, turns, scaling and mesh edits (it shares the shape) — until you move the copy on its own or press Unlink (shown when the copy is selected). The Symmetry group, the plane and its settings are described below. Tools and actions are kept apart: the bottom bar holds only **tools** — ways of working in the view (Select, Extrude, Inset, Bevel, Draw, Sculpt, Simplify, Paint) — while one-off **actions** on the selection (Grow / Shrink, Weld, Delete, Flatten, Subdivide…) sit in the right panel and stay greyed out until something is selected. Mesh edit → Tools has a **Grow** row: Rings or Distance, the amount (Enter grows, Shift+Enter shrinks) and − / + buttons. A tool's settings (Simplify, Paint, the Select shapes) now sit at the top of the right panel's Design tab under the tool's name; with the panel closed they float over the view as before. Mesh edit → Tools has **Symmetry** (Off / X / Y / Z, Offset, Centre / Origin) for the whole of mesh edit, the same plane Sculpt uses: while it is on, selecting takes the mirror twins too (turning it on mirrors the current selection), moving, turning or scaling the points with the gizmo or the Transform fields mirrors (the + side follows the gizmo, points on the plane stay on it), Sculpt and the Simplify brush mirror every dab, and Extrude, Inset, Bevel, Weld, Delete, Flatten and Grow work on the mirrored selection. The plane shows in the view all through mesh edit. New shapes start with **3 segments** per side (cube X / Y / Z, plane, the height of cylinders, cones and capsules, plane disc rings) and never go below 2; shapes made before keep theirs. The bottom bar shows **Paint** as its own button (no Tools menu); **Simplify** is a mesh edit tool only (its icon is wind; Sculpt's is an anvil). Hovering a bar button shows its name and key at once (e.g. "Extrude E"); the longer explanation stays for screen readers. **F** turns walk mode on and off (Shift+2 still works too); the walk figure (top right) lights blue while you walk, and its tooltip reads "Walk mode F — Click, or drag and drop onto the model, to enable" (the view buttons above it show their key the same way, e.g. "Fit to view A"). **Notes are layers** too, like dimension lines: each sits in Layers under the object it is pinned to as "Note 1", "Note 2"… with the start of its text. Select one there and its pin lights and its board opens (the panel shows its text); the eye hides it, Delete removes it (⌘Z brings it back), Fit (A) frames it, and the Layers filter "Measurements & notes" lists only these. Every row in Layers has a **⋯** button on hover: **Rename**, **Duplicate**, **Reset** (a layer: back to its place, turn and size in the file; a model: back to the detected units and scale), **Info** (a card with kind, size, triangles, vertices, points, meshes, materials, position, the source file, its format and size, detected units and up axis, animations, a note's text or a line's length) and **Delete** / **Remove model**. The Model cards (file units, scale ÷2 / ×2, up axis, Walk here) are gone from the Design panel; Align grid to model moved to Scene. Dropdowns with 2–4 choices are switches now — icons where they are clear (Lighting: sun, lamp, moon, white), words otherwise — and each choice names itself at once on hover. **Texture projection, placed by hand:** picking Planar, Box, Spherical or Cylindrical (or pressing **Place**) shows the projector on the canvas as a yellow wireframe of its shape, one texture tile big, and the gizmo takes it: move it to shift the texture, turn it to turn it, scale it to make the tiles bigger or smaller — the texture follows live. Each gizmo drag is one ⌘Z; the projector is kept with the session (projections now also survive a reload). **Done**, Esc or selecting something else ends it. **Number fields are invisible sliders:** press on one and drag right / up to raise the value, left / down to lower it (Shift ×10, Alt ×0.1); a plain click still puts the caret in. The Transform fields move the layer live as you drag. **Notes and dimension lines snap to points:** drag a note's pin, or an end of a dimension line (its round yellow handle, shown when the line is selected and all through mesh edit), onto the model — near a point of the mesh it lands exactly on it (a blue ring shows the snap), otherwise on the surface; Alt places freely. A note moves to the layer it is dropped on. One ⌘Z per drag. In mesh edit notes and lines always show (faint behind walls). Notes and lines under a mesh no longer stop Enter or a double-click from editing it — they are selected only by clicking them, on the canvas or in Layers. **Actions are always all listed:** the Selection's Actions show every action (Hide / Show, Isolate, Show all, Lock, Duplicate, Group, Ungroup and Delete are in the **⋯** menu at the right of the Selection header — the Visible row is gone; **Flip normals** is a switch in the Material section under Double-sided (on: the selection's faces are turned inside out; off turns them back; with only some meshes flipped it reads "(some)" and on flips the rest; kept with the session, one ⌘Z); **Symmetry**, **Boolean**, **Cut** and **Edit mesh** (right-most) are buttons in the bottom bar instead, after Paint — greyed when the selection can't take them, lit while Cut's cutter or a Symmetry is on); one that doesn't apply to the selection is greyed out and its tooltip says why. **A clearer selection in mesh edit:** selected points are square yellow dots with a black border, selected edges thick yellow lines with a black outline, selected faces a stronger yellow fill alone (no thick lines, so faces mode reads at a glance); notes and dimension lines turn grey there until you select them. **Rotation with Shift snaps to 15°** (not 10°) — the gizmo's arcs, dragging a rotation field and Shift+↑ / ↓ in it — so 45° and 90° are easy to reach. **Boolean** (bottom bar, the two-circles button, two or more objects selected) works like Symmetry: a live relation — the objects go into a **Boolean** group (its own icon in Layers), the first one is what the others are taken from (Subtract) or combined with (Union, Intersect). Deselected, the group shows only the result; selected (the group or an object in it), its objects show see-through so you can pick and move them, the result follows, and the right panel has the Boolean section — the operation and the main **Apply to geometry**, which makes the result a plain mesh in the group's place. Each change is one ⌘Z and kept with the session; saving a file writes the result. **Cut…** (Actions): a red see-through cutter appears — a plane with an arrow to the side it takes, a box, a sphere or a cylinder — placed with the gizmo (move, turn, scale; Flip turns the plane over, Fit puts it back around the selection); while Cut is open the right panel shows only it and the Select tool is off; the big **Apply** with *Cut away* removes what is inside (the arrow's side), *Keep* keeps only that (crop), *Keep both* divides it into two objects — then Cut closes and Select is back; the X in its header, Esc or the Select button leaves everything as it was. Both are one ⌘Z and are kept with the session (worked out again on reload), and the result can be edited, cut or combined again; they need closed shapes. **Cap holes** (mesh edit): closes holes with one flat face each — with points, edges or faces selected only the holes that touch them, with nothing selected every hole (not the border of an open sheet such as a plane); the new faces are selected. **Loop selection** (mesh edit): double-click an edge to take its edge loop (a plain double-click on an edge or a face also opens the Loop section, where its direction can be switched; Shift+double-click adds a loop) (straight on through every point where four edges meet; it stops at corners and borders), double-click a face to take its face loop (the ring of quads across the edge nearest the click); Shift adds. The **Selection** button in the bottom bar (the scan-box icon, next to Select) holds everything that changes the selection — All (⌘A), None (Esc), Invert, Loop, Grow (⌘+), Shrink (⌘−), Auto-mark — and the actions done to it: Bridge, Flatten, Cap holes, Subdivide and Subdivide smooth. After a Loop through points the panel shows a **Loop** row to pick its direction: the loops crossing there by the axis they mostly run along (X, Y, Z), or ‹ › through them at a pole (one ⌘Z however often you switch); after a Grow or Shrink its settings (Rings / Distance, the amount, Randomize) show in the panel, and changing them redoes that grow (the same ⌘Z). Every amount there is a slider with its value shown (no typed fields), and the canvas follows while you drag it, so you see where to stop: Grow's Rings / Distance and Randomize redo the grow, Bridge's Segments / Twist / Arc / Bulge redo the bridge, Flatten's Blend flattens again, Symmetry's Offset moves the plane, and the Extrude / Inset / Bevel tools' amount slider does the operation to the selection and follows the slider (one ⌘Z). The sliders in Settings show their value the same way. The panel shows an action's settings only once it is used: the brush Size only while Brush is on; Symmetry is one button until it is on (then its axes, Off and Offset); the Weld slider after Weld (it redoes the weld); Bridge's Segments, Twist, Arc, Bulge and Smooth after Bridge (they redo it); Flatten's Blend, Thin and Texture after Flatten (they flatten again, the same ⌘Z). Anything else you do hides them. **Randomize** (the slider under Grow) dissolves the border a Grow or Shrink makes: at 0% the edge is clean; higher, each point a Grow takes in is left out at random, more often the further out it lies, and a Shrink leaves some of what it gives back near the old border (with Symmetry on, twins go together, so it stays mirrored). **Loop** grows the selected edges into their loops; it takes the loop through each selected point — with faces or edges selected it starts along their edges, so a face becomes its whole face loop — and each further click (or the Selection – Loop section in the panel, with the directions named by axis) turns to the next direction (where four edges meet: the two loops crossing there; at a pole like a sphere's top: one whole meridian after another; at a corner: along each edge) — the same direction for every selected point. Edge loops run straight across a pole (a sphere's top or bottom) to the other side, so a vertical loop goes all the way round. **Bridge** joins two sides with a tube: select two faces (or two patches of faces — they are taken out) or a point on the rims of two holes, then Bridge. Segments sets the rings along the tube, Arc bends it (0 straight, 100 % leaves each side square to its face — two faces on the top make a handle), Twist turns one end by whole points, Bulge makes the middle thinner or fatter and Smooth switches the shading; change them right after and the same bridge is re-made (one ⌘Z). Everything you change in mesh edit is kept with the session: after a reload (or Reopen) each edited mesh comes back with its last shape, copies and Boolean results made from it included. Selecting areas in mesh edit follows the usual 3D-tool rules: the **brush** takes every point, edge or face it touches as you paint; the **marquee** dragged left to right takes what is wholly inside, dragged right to left (dashed) whatever it touches; the **lasso** and **polyline** take the faces and edges whose middle is inside. Only what you can see is taken, unless Through walls is on. In Faces and Edges mode the faces and edges you pick are the selection themselves: two opposite edges of a face stay two edges, a ring of faces leaves the one in the middle out, Alt takes a face away without its neighbours, Invert gives the other faces / edges, and Delete removes just the selected faces (in Edges mode the faces along the selected edges). **Actions → Symmetry** makes a live mirrored copy right away, in a **Symmetry** group in Layers with the original and a **Mirror plane** layer (selected, ready to move or turn with the gizmo — the copy follows) (delete the Mirror plane to end the symmetry: the mirrored copy goes and the Symmetry group is ungrouped, its originals back in its place — one ⌘Z). With the plane selected, the Symmetry section switches it between a **Point** (1D: the copy turns over through it) and a **Plane** (2D: turn it any way with the gizmo) — both a see-through red, and the gizmo always sits in their middle (no Pivot choice); with the Symmetry group selected its box covers the original and its mirrored copies together (Pivot, Size, Centre, Fit), while the mirror plane / point itself doesn't count. **Ungroup** (⌘⇧G) on a Symmetry group keeps only the source content: the mirror plane / point and the mirrored copies go (one ⌘Z brings it all back), puts it through the Origin, the original's Middle or its Side, and can Flip the original in place — each one ⌘Z, all kept with the session; you don't walk into the plane. The plane shows only while something in its Symmetry group is selected (click it in the view or in Layers). The mirrored copy can't be selected or changed: clicking it (in the view or in Layers) selects the original, and it dims while the original is selected. Saving keeps the Symmetry group as a plain group with the original and its mirrored copy ("… mirrored") and the plane as a hidden marker named **Mirror plane** (normal: its local Z) or **Mirror point**, so the symmetry can be rebuilt from the names. In glTF / GLB / USDZ the marker is an empty node; in OBJ it is a few loose points (the plane's corners, or its middle). STL and PLY leave it out, and OBJ / STL / PLY turn the copy's triangles round so they still face out. Everything in a Symmetry group is mirrored: duplicate, add, group or edit layers in it and their mirrored copies follow. In Layers the group lists the originals, then the **Mirror plane**, then the mirrored copies — greyed, in italics, with a flipped icon; they are shown only (not layers you can select, rename, drag or edit). Opening a file saved this way (GLB, glTF, OBJ…) makes the Symmetry again from the names: the group with a **Mirror plane** / **Mirror point** marker becomes a Symmetry, and its "… mirrored" layers are made anew from the originals. In mesh edit a quad shape keeps its quads: the wireframe has no diagonals, a click or hover takes a whole quad (its four points), the selected quads are outlined without their diagonals and moving points keeps them; deleting or welding points turns it into triangles. Shapes are welded: a point shared by several faces (corners, edges, seams) is one point in mesh edit, and OBJ export writes it once.

**Other actions** (Actions section, with something selected): Fit, Isolate, Show all, Delete (or Delete / Backspace), Edit mesh, **Duplicate** (**⌘D**: each selected layer gets a copy right after it, on the same level of Layers — layers from different places stay on their own levels; the copy has its own shape and the same, linked materials; the copies get selected; kept with the session; one ⌘Z), **Flip normals** (turns the faces inside out, so a one-sided material shows its other side — e.g. look into a closed box; a shape shared with unselected objects gets its own copy; one ⌘Z, ⌘S saves it into the file), Select same material, **Group** (**⌘G**: the selected layers go into a new group — Group, Group 2… — at the place of the first of them; the group gets selected) and **Ungroup** (**⇧⌘G**: the group's layers go to its place in its parent, the empty group is removed; both keep everything where it is in the view, one ⌘Z, kept with the session), **Lock** (**⇧⌘L**, or the lock beside the eye in Layers: the layer and everything inside it can no longer be picked in the view — clicks, hover, Select area and ⌘A go through it to what is behind; Layers still selects it; duplicating it, or a folder it is in, makes a copy that is locked too; kept with the session; one ⌘Z).

**⌘⇧H** hides or shows the selected object.

## 5. Move, rotate and scale (the gizmo)

Select one or more layers in the 3D view and a gizmo appears, by default at the bottom centre of the selection. It always has the same size on screen (Settings → Tools → *Gizmo size*).

| Handle | Drag to | With Shift | With Alt |
|---|---|---|---|
| Arrow | move along an axis | snap the pivot to the grid | — |
| Triangle (outside an arc) | move in that plane | snap to the grid | — |
| Centre dot | **face placing**: the selection goes onto the face under the pointer, turned to it — the face of its box that needs the least turn lies on that face (a cube sits on a wall or a slope, a 2D plane lies flat on it); when the pivot is on a face of the box, such as Bottom centre or a shape's origin, that face goes down and the pivot stays under the pointer | snap along the surface, keeping its height | move in the screen's plane instead |
| Guides | hovering or dragging a rotation arc shows its whole circle and the axis it turns about (white lines); a move arrow shows the line it moves along | | |
| Grey cube (solid: only its front edges are outlined) | scale along its axis (hold **⌘ / Ctrl**: all three axes 1:1:1, keeping the aspect ratio) | snap the new size to whole steps (1 cm × the Shift multiplier, or Smart Shift's step for the zoom) | — |
| Square (inside an arc) | scale along two axes (⌘ / Ctrl: all three 1:1:1) | snap the new size | — |
| Arc | rotate | 15° steps | — |

- Snapping steps are 1 cm and 1 % × **Settings → Tools → Shift step** (default ×10, so 10 cm and 0.1×); rotation always snaps to 15° (15, 30, 45, 90 …). Moves snap the pivot onto the grid, so it ends on whole steps such as 3.60 m.
- **Smart Shift** (Settings → Tools, on by default) makes a move's Shift step follow the zoom instead: the smallest ruler step (1 · 2 · 5 — 5 mm, 1 cm, 2 cm … 50 cm, 1 m, 2 m, 5 m, 10 m …) that is about 25 px on screen where the gizmo is, so close up on a detail it snaps in 5 mm, in a room in 10–50 cm, over a whole floor plan in 5–10 m; the readout shows it (⇧ steps of …), Shift+arrows use it too.
- With *Pivot* set to a side of the box (default *Bottom centre*), the dot turns the selection so that side lies against the surface: drag a rug along the floor and up onto a wall.
- While dragging, a readout beside the pointer shows the axis and the change (distance, angle, scale factor). **Esc** cancels the drag.
- **Click** a handle without dragging to type the amount: a distance (2, 50cm, 5 mm, 2ft), degrees or a factor (1.5, ×2, 150 %). A scale cube or square opens a **%** field paired with the **new size** of each of its axes in your unit: type either and the other follows (↑ / ↓: 1 % or one unit). The move form shows the selection's size (X × Y × Z). While dragging, the readout shows the sizes too: a scale cube the new size of its axis next to the factor and %, an arrow or triangle the distance and **Size** X × Y × Z. **↑ / ↓** step the value, **Shift+↑ / ↓** by ten steps, Tab moves between fields, Enter applies. **⌘+click** a scale cube (or square) to type one factor for X, Y and Z together. With two or three axes, the **link** icon after the % keeps the sizes in proportion; click it to break the link and type each size on its own (the % is off then), click again to link them back to the %.
- **Alt + drag** an arrow, a triangle or the centre dot: the selection is duplicated (as with ⌘D) and the copy moves, the original stays. One ⌘Z takes back both. An Alt-click without dragging makes no copy.
- **Arrow keys** nudge the selection 1 cm (Shift: one grid step) along the gizmo axes that point most nearly along the screen's right and up. **⌘⇧ + arrows** scale by 1 % a press. Presses in a row are one undo step.

**The Transform section** (right panel)
- **Global / Local** (or **W**): the scene's axes or the layer's own.
- **Pivot in the view:** Click the gizmo's centre dot (without dragging) to see a ball at every place the pivot can go — hover one for its name, click it to put the pivot there (Esc or a click away closes; the current one is orange).
- **Pivot** (or **Shift+W** for the next one): bottom centre, centre, top centre, a side, the layer's own origin, or the scene's origin. Turning and scaling happen around it.
- **Moving the pivot (right-drag):** Right-drag the gizmo's centre dot to move the pivot itself (the selection stays): it snaps to the nearest point of the selection's geometry (in mesh edit, of the edited mesh), else lies on the surface under the pointer. Right-drag an arc to turn the gizmo's axes (Shift: 15° steps). Moves, turns and scales then happen around that pivot and along those axes; it follows the selection as you transform it, and a right-click on the dot, a new selection, Pivot or W brings the usual one back.
- **Size**: the real size along the axes (Global: the scene's, Local: the layer's own), in the app's unit. Type a size to scale the selection to it: a plain number is in the shown unit, 120cm, 1.2m, 45" or 3ft work too; ↑ / ↓ change it by one unit (Shift ×10); drag the axis letter too. The **lock** at the end keeps the proportions (one size changes all three). Scaling happens around the pivot, so with Bottom the object stays on the floor. One ⌘Z each. Size is the last row.
- **Units** (below Size): mm · cm · m for every length in the app — sizes, positions, dimension lines, the Distance box and its Real length field, gizmo readouts, typed amounts (a bare number is in this unit) and the info boxes. The same switch is in **Settings → Display → Units**; the choice is remembered.
- **Position, Rotation, Scale** fields: type a value or drag the axis letter (1 cm / 1° / 1 % per pixel; Shift × the Shift step, rotation in whole 15° steps; Shift+↑ / ↓ in a rotation field: the next 15°). The reset button at the end of each row puts it back as in the file.

In mesh edit the gizmo moves, turns and scales the selected points instead.

## 6. Materials

The **Material** section shows how the selected layers are drawn. A look set on a layer applies to everything inside it, unless a deeper layer has its own.

**Kinds**
- **Solid:** Lit, Flat (unlit) or Clay, with a colour picker.

The material preview (top of the Material section) shows the material on a sphere over the project's background colour (Design → Scene → Background).

Colour pickers: a saturation / brightness area, the hue slider, then the hex field with the eyedropper beside it (where the browser has one). Double-click “Hex” to reset.
- **Texture:** Original (the file's own materials), UV grid or Vertex colours.
- **Shader:** Matcap, Rim, Toon or X-ray.
- **…:** Wireframe, Wireframe + fill, Normals, Face orientation (front blue, back red).

**Adjust** (under Texture, Solid and Shader) fine-tunes what the layer shows:

| Option | Texture / Solid | Shader looks |
|---|---|---|
| Texture (first row) | its tile (click: replace) and its opacity slider — how strongly it shows over the colour (0 %: only the colour) | — |
| Colour (next row) | tints the texture; with the texture at 0 % it is the fill (Texture only). Its slider is the material's opacity (100 % solid) | Matcap only |
| Opacity | in the Colour row | its own row (no Colour row) |
| Roughness, Metalness | yes | — |
| Glow | yes | Toon only |
| Double-sided | yes | — |
| Flat shading | — | Matcap, Rim, X-ray |

Double-sided shows what is drawn: ticked when the faces show from both sides. Settings → Display → Show back faces (on by default) makes every material double-sided unless you choose here — untick it to see a one-sided material (and Flip normals) properly. Values set on a group reach everything inside it; a deeper layer's own values win, one by one. Double-click a slider for the file's value, **Reset** clears them all. Adjustments are saved with the session and written by Save as….

Sliders in Settings, Scene, Walk and Material → Adjust have an editable number beside them (type and press Enter, ↑ / ↓ step it, Shift ×10, double-click resets); their unit shows with the label (Opacity %). Adjust's and Texture transformation's Reset are reset icons.

**The material preview** (the big tile at the top of the Material section) shows the selection's material on a sphere standing on a floor, with a key light, a soft shadow and a studio reflection, so you can see the texture, colour, shine and transparency. It updates as you change the look or Adjust it. Click it to open the same menu as the field below.

**The material field** (under the preview) shows the selection's material: swatch and name, **Mixed (n)** when the selection has several. Click it for a menu in two groups: **In the project** — every material the project uses (swatch, name, number of objects; the current one is ticked) — and **In the app**, a library of simple materials that comes with FreeDee (wood, wood planks, stone, concrete, marble, brick, tiles, brushed metal, polished steel, gold, copper, rust, grass, sand, soil, fabric, glass, water, white plastic, black rubber; the textures are drawn by the app, nothing is downloaded). Pick one and the selection gets it (one ⌘Z, kept with the session; a library material you use then shows under In the project too, and painting it paints the object's own copy). Type to search — the list filters as you type (name or kind); **↑ / ↓** move through the results (Page Up / Down jump), **Enter** picks, **Esc** clears the search, then closes. Its buttons are at the right end of the Material heading (every section heading has its fold chevron on the left, so the right end holds the section's own buttons):
- **Link** (🔗): the material is linked: other objects use it too, and editing it (a look, its colour, Adjust, Reset, Replace texture) changes all of them. Click it to break the link: the selection gets a material of its own, named after the old one with the next number ("Wood" → "Wood 2"), and its edits stay on the selection. Greyed out (a broken link) when only the selection uses the material. Picking a material from the menu or with the eyedropper links the selection to it again, with its Adjust values. Saved with the session; one ⌘Z.
- **Reset material** (↺): back to the file's material; greyed out when nothing changed.
- **Pick material (I)** (eyedropper): click any object in the view; the selection takes its material (or its look).

**Other material actions** (Actions section)
- **Select same material:** selects every object that looks the same.
- **Texture** (Material → Adjust, under Colour): a tile with the texture's preview — click it and the image you choose becomes the texture of the selection (a dashed + when there is none yet); the switch before it turns the texture off. The kind switch, its options, Adjust and texture placing share one box, parts split by lines.

## 7. Measuring and real size

**Measure (M):** every two clicks make a dimension line. It works while walking too, at the crosshair.
- After the first point, a dashed preview follows the pointer with its length.
- **Shift snaps to the model's points:** hold it and a ring marks the nearest corner (vertex) of the face under the pointer; the click lands exactly there. This works for both ends of a line and for Annotation notes. For the second point, when no corner is near, Shift snaps the line to the X / Y / Z axes and 15° steps instead.
- **In the right panel** (Design), Measure and Annotation show only their own section, with a **Measure | Annotation** switch at the top. Measure lists every dimension line (newest first) with its length and the objects its two ends are on; click one to select it. The Rescale field is below the list. Annotation lists every note with its number, its text and the object it's pinned to; click one to open it.
- Backspace removes the last point or line.
- Lines stay as layers under the object the first point was on, so they move and hide with it. Select them in Layers or by clicking the length label; Delete removes them.
- **Rescale:** type the real length of the last line and the model is scaled so it matches.
- Lines behind walls are hidden (Settings → Display → *Behind walls* → Dimension lines: Show / Faint / Hide). A selected line always shows.

**A model's row** in Layers → ⋯: Rename, Reset units & scale (back to what was detected), Info (source file, format, size, triangles, detected units and up axis) and Remove model. Each change is one undo step. Units are found from the file; the Units switch in Settings is how sizes are shown.

## 8. Mesh edit

Open it for one mesh: double-click it in Layers, double-click it in the view once selected, press Enter, or use **Edit mesh**. The bar becomes **× Esc** plus Select, Modeling and Simplify. The mesh shows a see-through normals material with a white wireframe; every other object turns grey and see-through. Esc finishes.

**Selecting points**
- **Select:** a click takes a point (within 12 px), else an edge (8 px), else a face. A blue dot, band or tinted triangle shows what a click would take (red when Alt would remove it). Shift adds, Alt removes.
- **Marquee (M), Lasso (L), Brush (P)** or Shift+V: drag to select many. Shift adds, Alt removes (the pointer shows + or −).
- **Polyline lasso (Shift+L):** click corners around the points; click the first corner, double-click or press Enter to select what is inside (Shift adds, Alt removes). Backspace takes the last corner back, Esc drops it.
- **⌘A** selects every point of the pieces that already have selected points; again selects the whole mesh. **Invert**, **None**, Esc clears.
- Only visible points are taken; **X** (Visible | Through walls) takes hidden ones too.

**Actions on the selected points**
- **Delete:** removes the points and their triangles.
- **Weld:** merges points closer than the slider; at the right end, all into one point. Moving the slider right after Weld redoes it live.
- **Flatten:** removes bumps and blobs. Lasso around the bump with some ground, optionally **Auto-mark**, then Flatten. **Blend** eases rings around it, **Thin** evens out crowded points, **Texture** gives the patch its own texture cloned from the ground beside it and healed into its border.
- **Fill holes:** holes an edit opened are outlined in red; Fill closes them at the density around them, textured to match.
- The gizmo, arrow keys and Transform fields move, turn and scale the selected points.

## 9. Brushes: Paint, Clone, Simplify

**Paint (B):** spray colour onto the model's texture, in the 3D view or while walking (hold the button at the crosshair).
- The paint box has Spray | Clone, recent colours as circles (the current one ringed), **Pick** (or Alt+click), then in the right panel the colour picker (saturation / brightness area, eyedropper, hue, Hex), then Size, Strength and Softness. While Paint, Measure or Annotation is on, the Design tab shows only that tool.
- A stroke can start off the model too (the sky, the ground): it sprays once the brush gets onto a surface — its edge is enough, not just its centre; orbit with right-drag or ⌘-drag.
- On a Symmetry, painting the mirrored copy paints its original (they share the texture). A live Boolean's result can't be painted until you Apply it. A mesh you sculpted or edited paints on its new shape.
- An object showing a material you picked from another object paints its own copy of that material — the other object stays as it is.
- Paint goes on a **paint layer** of its own, drawn over whatever the object shows — its texture, a Solid colour, a Shader — so it stays visible when you change the material; the model's own texture is left as it was, and **⌘S bakes the paint into the saved texture** (on a Solid colour: a texture of that colour with the paint on it). A mirrored copy shows its original's paint. The paint layer never changes the model's own texture or its texture coordinates: when faces share texture (a tiled or repeated texture), the layer gets a layout of its own in a spare texture channel, and ⌘S writes the painted texture with that layout. While an object has paint, its Material section shows a **Paint** row (a picture of the paint) with a reset icon that removes it — one ⌘Z brings it back. **Clone** and Flatten still work on the model's own texture (they copy it), so they switch a Solid / Shader look to Texture · Original first. Alt+click picks the paint's colour where there is paint.
- A mesh whose faces all use the same area of the texture (a cube from Add, and its Cut pieces or Boolean results) gets a texture layout of its own at the first stroke, with its texture copied in — it looks the same, and a stroke shows only where you spray, not on every face.
- The brush works in 3D, so on scans with scattered texture atlases paint lands only where you brush.
- Objects without a texture get one. KTX2 textures can't be painted.

**Clone** (Spray | Clone in the paint box): a clone stamp. Alt+click (or **Set source**) the spot to copy from, then paint where it should go.

**Simplify · Refine (Z or Shift+B):** brush over a dense area to thin its mesh to the density around it.
- **Pick spacing** (the button, then a click) takes the density from an area you like; **Coarser** multiplies it.
- **Keep shape** (default 1 cm) protects curved detail.
- **Merge layers** (with **Depth**) also removes a surface hidden right behind the brushed one, e.g. doubled scan layers.
- **Refine** (its opposite, same tool): hold Shift while you brush, or set the panel's Simplify | Refine switch to Refine — the long edges under the brush are split at their middle until they are the spacing under the brush ÷ **Finer** (or the picked spacing ÷ Finer); the shape stays, texture seams stay closed, neighbouring faces are split too so the mesh stays whole, Symmetry mirrors it, one ⌘Z per stroke. Alt while you brush always simplifies. Z opens the tool in mesh edit (Shift+B too); Pick spacing is now the button only.

For all brushes: **[ / ]** change the size, holding **Alt** arms the picker, ⌘-drag orbits and Space+drag pans while the tool stays on.

## 10. Lidar scans: Heal and Align

Both are in the Selection panel under **Lidar scan**.

**Heal** (a mesh or a group): for "shattered" scans (Scaniverse, Polycam), where every triangle has its own corners and the texture is thousands of scraps.
- Welds the mesh into one surface, cuts it into a few large charts, packs them into one atlas and bakes the old texture into it on the GPU.
- **Texture**: Auto (keeps the scan's detail, up to 8192) or 2048 / 4096 / 8192.
- Afterwards Paint, Clone, Simplify and Flatten work across the old seams.

**Align** (two or more scans): the first selected is the **Reference** and stays; the others move onto it.
- **Start from**: Auto, *Where it is* (only refine), or *Search all turns*.
- **Keep level** (on) only turns about the vertical; off also allows tilt.
- **Match within** sets how far apart surfaces still count as one.
- **Point pairs → Pick…:** click a spot on one scan, then the same spot on the other. One pair shifts, two also turn, three or more also tilt. *Fit surfaces too* refines with the surfaces.
- The panel shows how much lies on the reference and how far apart; up to three placements to choose from. **Distances** colours the moved scans green (on it) to red (far). **Recalculate** fits again.

Both run with progress and **Cancel**, and each is one undo step.

## 11. Undo and history

**⌘Z** undoes and **⌘⇧Z** (Ctrl+Y) redoes, up to 50 steps. In the history:

- selections (layers, and points in mesh edit);
- show, hide, isolate, Show all;
- moves, turns and scales (gizmo drags, typed values, arrow-key nudges, Transform fields and their reset buttons);
- deleting layers and dimension lines; making dimension lines;
- materials: looks, look colours, Adjust, Replace texture, the material field's menu, Reset and Pick material;
- a model's ⋯ menu: Reset units & scale, Remove model; rescale from a measurement;
- mesh edit: Delete, Weld, Flatten, Fill holes, moving points;
- paint and clone strokes, simplify strokes;
- Heal and Align.

Not in the history: the camera, modes, tool and view settings, and opening files.

## 12. Saving and sessions

**Save as… (⌘S)** writes the edited model in the format it came in, where the browser can write it: glb, glTF, OBJ, STL, PLY and USDZ. Others are saved as GLB.
- Saved: visible layers, moves / turns / scales, replaced and painted textures, plain looks and Adjust values. OBJ and STL keep geometry only. Measurements are not saved into the file.
- The Save dialog suggests a name ending in “-edited”. Browsers without one download the file.

**Sessions.** The last models (dropped files too, kept in the browser's IndexedDB), their units, scale, up axis, hidden and deleted parts, moves, looks, adjustments, measurements and your viewpoint come back when you reopen the page. The start screen's **Restore previous session** loads them again as you left them; it is disabled when there is none. Turn it off in Settings → Loading.

## 13. Settings

Settings are saved in the browser. Walking settings are in the **Walk** tab, shown while walking.

- **Display:** back faces, point size, animations, FPS, outline width and stripes, selection and hover colours, hover fill and pulse, view snapping.
- **Behind walls** (where a surface is in front), each Show / Faint / Hide: dimension lines (default Hide), selection outline (default Faint), other markers such as point pairs, hole outlines and boxes (default Show).
- **Tools:** back to Select after each use (not Paint: it stays on until you choose Select or another tool), gizmo size, Smart Shift, Shift step.
- **Panels, Layers, Phones, Loading.**
- **Settings → Advanced:** Icon line thickness (the app's icons are Lucide's; 2 px is theirs).
- **Design tab → Scene:** background colour, ground grid, ground plane (colour, opacity, size, double-sided, lit), perspective, lighting presets, fog, ambient occlusion.

## 14. Phones and tablets

- **Long-press (touch):** in the 3D view, press and hold an object. On an object inside groups, the hold steps in one level each second, the touch form of ⌘+click: after about half a second the outer group is selected, then the group inside it, and so on down to the object itself (a short buzz each step; lift when the right level is selected). On an object with nothing deeper to reach, the hold fits it to the view (same as A). Turning, panning and zooming the view stop as soon as you let go (no momentum).
**Tablets — fingers and pencil:** a **two-finger tap** undoes (⌘Z), a **three-finger tap** redoes. With a pencil (Apple Pencil or another pen), dragging turns the view more slowly (Settings → Phones → *Pencil drag speed*, 0.5× by default), and for the first 100 ms after the tip touches the view doesn't turn at all — so a tap lands where you aimed even if the tip slides a little (a pencil tap may move up to 16 px). While the pencil is down, fingers on the screen act as keys: the **first finger is Shift**, the **second is ⌘** (Ctrl) — e.g. hold a finger to add to the selection, or to snap while measuring; those fingers don't turn or zoom the view.

- **Dim panels when not in use** (Settings → Panels) is off by default on every device, so the side panels stay solid; turn it on to have them turn see-through and fade while you work in the view. Tablets (iPad) show the panel toggles in the bottom corners, as on a desktop.
- **Tablets (iPad)** keep the desktop layout — panels left and right, the bar on top; the walk joystick and buttons show only while walking or flying. The phone layouts below are for screens under 600 px on their short side.
- **Portrait:** the bar sits at the bottom between the two panel buttons; panels open as bottom sheets (drag the grab bar to resize, pull down to close).
- **Landscape:** both panels open on the right; the bar stands upright beside them.
- **Walking:** a move stick, Jump (▲▼ when flying), Shift, Fly, No-clip and Gyro; drag elsewhere to look. In landscape a look stick sits on the right.
- Long-press an object to step into its groups (or, on a plain object, to fit it to the view; see the top of this section). Double-tap a layer row to open it.
- The app can be installed to the home screen.

## 15. Keyboard shortcuts

⌘ is Ctrl on Windows and Linux.

| Keys | Action |
|---|---|
| F | walk mode on / off |
| Shift+1 · Shift+2 | 3D view · walk |
| W A S D, arrows, mouse | move and look (walking) |
| Space (hold) · N | jump / fly while held · no-clip |
| E / Q, C | fly up / down, crouch (hold 1 s still: drop a floor) |
| Shift · wheel, + / − | run · speed |
| R · O | start point · overview |
| A | fit the selection (mesh edit: the selected points) |
| § · Shift+§ | step through front / top / side views |
| T · Shift+P · ⌘\\ | left panel · right panel · both panels |
| H | help |
| G · ⌘' | ground grid |
| Shift+M (walking: M) | measure |
| B · Z (or Shift+B) | paint · simplify / refine (mesh edit) |
| [ · ] · hold Alt | brush smaller · larger · pick |
| I | pick material |
| W · Shift+W | Global / Local axes · next pivot |
| arrows · Shift+arrows · ⌘⇧+arrows | nudge 1 cm · one grid step · scale 1 % |
| Enter · Shift+Enter | first layer inside · parent (mesh: Enter opens mesh edit) |
| Tab · Shift+Tab | next · previous layer on the level |
| ⌘A | select all on the level (mesh edit: points) |
| ⌘F | search layers |
| Shift+A | isolate / show everything |
| ⌘, | Settings (again: close them) |
| M · L · P | Select area: objects by marquee · lasso · brush |
| ⇧⌘L | lock / unlock the selection |
| ⌘G | group the selection |
| ⌘R | rename the selected layer |
| Shift+L | polyline lasso (objects; points in mesh edit) |
| ⇧⌘G | ungroup the selected group |
| ⌘D | duplicate the selection |
| Alt+1 · Alt+2 | left panel: Layers · Materials (again: close it) |
| Alt+7 · Alt+8 · Alt+9 | right panel: Design · Settings · Help (again: close it) |
| Alt+L · Alt+Shift+L | collapse · expand all |
| ⌘⇧H | hide / show the selection |
| Delete · Backspace | delete the selection |
| ⌘Z · ⌘⇧Z | undo · redo |
| ⌘S | save as… |
| Shift+V · M · L · P · X | (mesh edit) select points · marquee · lasso · brush · through walls |
| 1 · 2 · 3 | (mesh edit) select points · edges · faces |
| E | (mesh edit) Extrude tool |
| I | (mesh edit) Inset tool |
| B | (mesh edit) Bevel tool |
| D | (mesh edit) Draw tool |
| ⌘+ · ⌘− | (mesh edit) Grow · shrink the selection |
| S | (mesh edit) Sculpt tool |
| ⌘B | (mesh edit) bevel the selected edges |
| Esc | cancel, deselect, release the mouse, leave a mode |
