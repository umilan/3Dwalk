// Persistent user settings (localStorage).
const KEY = '3dwalk.settings.v1'; // the app's old name, kept so saved settings stay

const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;

export const DEFAULTS = {
  walkSpeed: 5,        // m/s
  sprintMult: 5,
  flySpeed: 6.0,         // m/s
  eyeHeight: 1.8,       // m
  crouchEye: 0.5,        // m — eye height while crouching (hold C when walking)
  jumpHeight: 1.5,       // m
  mouseSens: 1.0,
  mapFolded: false,     // the top-right view controls folded into one button (main.js foldMapCtrls)
  fab: true,            // tablets: the floating action button with undo / redo / A / Tab and the modifier keys (fab.js)
  fabPos: null,          // its place: { x, y } as fractions of the window (null: the view's top-left corner)
  settingsTab: 'walk',   // Settings panel: the tab shown — 'walk', 'view', 'tools' or 'app'
  railSide: 'left',      // tablets: the navigation rail (and its panel) on the 'left' or 'right' edge
  barSide: 'auto',       // the toolbar's edge of the view: 'bottom', 'top', 'left', 'right' ('auto': bottom, on tablets right)
  sheetH: null,          // phones: the bottom sheet's height in px, as its grab bar left it (kept for every panel and visit; null: the default)
  fabDockPhone: null,
  modBar: false,         // the Mods bar (Shift · Alt · Cmd) at the bottom of the panel — Mods in the rail turns it on and off    // phones: the same, kept apart (null: it floats, in the view's bottom-left corner until moved)
  fabDock: 'menu',       // tablets: closed, it sits in the rail before this item ('menu', 'layers'…, 'gap', '' = last); null: it floats at fabPos
  penSens: 0.5,         // tablets: how fast a pencil drag turns the view (× the usual speed; tablet.js)
  touchSens: 1.0,       // one-finger drag look speed (phones)
  joySens: 1.0,         // joystick: deflection × this, capped at full speed
  invertY: false,
  gyro: false,
  collisions: true,
  groundPlane: true,
  gravity: 50,         // m/s² — a bit stronger than Earth (9.81) feels snappier in games
  doubleSided: true,
  envPreset: 'day',
  presetMix: 100,        // light mix: 0 = pure ambient, 50 = 1:1, 100 = pure preset
  grid: true,
  groundVisible: false,  // solid ground plane under the model (visual only)
  groundColor: '',       // '' = from the lighting preset
  groundOpacity: 100,    // %
  groundSize: 4,         // × the scene size
  groundDoubleSide: false, // also visible from below
  groundLit: true,
  gridAlignModel: true,
  paintColor: '#6aa84f',  // paint tool
  paintSize: 24,         // px on screen (brush radius)
  paintStrength: 0.35,   // opacity of one dab
  paintMode: 'spray',    // paint: 'spray' a colour, or 'clone' the texture from a source spot
  paintSoft: 0.6,        // 0 = hard edge, 1 = all feather
  simpSize: 48,          // simplify brush radius, screen px
  simpTol: 0.01,         // simplify: how far the surface may move (m)
  simpMul: 1,            // simplify: × the spacing around the brush
  simpMode: 'simplify',  // Simplify tool: what a plain drag does — 'simplify' or 'refine' (Alt / Shift held: that one)
  refineMul: 2,          // refine: the spacing under the brush ÷ this (how much finer)
  simpMerge: false,      // simplify: also remove a surface hidden right behind the brushed one
  simpDepth: 0.05,       // simplify: how far behind (m) a hidden layer is merged
  gizmo: true,           // the move / rotate / scale gizmo on the selection (G)
  gizmoPivot: 'bottom',  // where the gizmo sits: center, bottom, top, left, right, front, back, origin, world
  shiftMult: 10,         // Shift: gizmo moves in steps of 1 cm × this; field scrubbing goes this much faster
  shiftSmart: true,      // Smart Shift: a gizmo move's Shift step follows the zoom (5 mm close up … 1 m a room … 10 m a floor plan)
  // behind walls (show / faint / hide): dimension lines, the selection outline, other markers
  behindMeasure: 'hide', behindOutline: 'faint', behindMarkers: 'show',
  outlineWidth: 4,       // px: the selection / hover outline
  outlineStripes: true,
  outlineSelColor: '#ffcc33', // the selection's outline
  outlineHovColor: '#4da3ff', // the hovered object's outline
  hoverFill: 25,
  hoverPulse: true,      // the hover fill slowly pulses         // % white laid over the hovered object  // the outline as moving stripes (lighter and darker shade)
  gizmoSize: 165,        // px from the gizmo's centre to an arrow tip (v0.446: two thirds bigger than the old 100)
  oselMode: 'marquee',   // Select area (object mode): 'marquee', 'lasso' or 'brush'
  oselThrough: false,    // Select area: also objects behind walls
  oselDeep: false,       // Select area: the objects themselves instead of the level a click picks
  oselSize: 24,          // Select area: brush radius (px)
  iconStroke: 2,         // px (of 24): line thickness of the icons (Lucide's own is 2)
  isoLocal: true,        // isolating shows the layer on its own: at the origin, its own frame (not the scene's turn / scale)
  units: 'cm',           // lengths in the whole app (dimensions, sizes, positions, readouts): 'mm', 'cm' or 'm'
  tileLock: false,       // Material → Texture transformation → Tiling: X and Y change together, keeping their ratio
  sizeLock: false,       // Transform → Size: one dimension changes the others in proportion
  gizmoSpace: 'world',   // 'world' (Global) or 'local' axes for the gizmo and the Transform fields
  alignStart: 'auto',    // Lidar align: 'auto', 'current' (only refine) or 'search' (try every turn)
  alignTol: 0,           // Lidar align: how far apart surfaces still match (m); 0 = auto
  alignSurfaces: true,   // Lidar align with point pairs: also fit the surfaces
  alignLevel: true,      // Lidar align: only turn about the vertical and shift (scans are level)
  healSize: 'auto',      // Lidar heal: the new texture's size ('auto' keeps the scan's detail, or 2048 / 4096 / 8192)
  toolOnce: true,        // tools (paint, simplify, select points, measure) go back to Select after each use
  meshOp: 'extrude',     // the Modeling tool (mesh edit): 'extrude', 'inset', 'bevel', 'draw' or 'sculpt'
  editSurface: 'normals', // mesh edit: how the edited mesh's faces show — normals, clay, xray (white glass) or material (its own)
  editFacing: 70,        // mesh edit: faces / wire lines turned to the camera show stronger (0: flat see-through; 100–200 %: what is turned away fades out)
  editOpacity: 35,       // mesh edit: how solid the see-through surfaces are (%)
  editWireOpacity: 100,  // mesh edit: the wireframe's strength (% of what suits the zoom)
  editWiresBehind: true, // mesh edit: wire lines behind other faces show (off: the surfaces hide them)
  editFill: '',          // mesh edit: the surfaces' colour (Clay, X-ray, Own); '' = the style's own
  sculptMode: 'draw',    // Sculpt (mesh edit): 'draw' | 'smooth' | 'flatten' | 'grab'
  sculptSize: 60,        // its radius on screen (px; [ and ])
  sculptSharp: 0.5,      // 0 a soft edge … 1 a narrow peak
  sculptImpact: 0.3,     // how much each dab moves (0 … 1)
  sculptDir: 'add',      // Draw: 'add' (out) or 'sub' (in); Shift / Alt while held
  growMode: 'rings',     // Grow (mesh edit): 'rings' (steps along edges) or 'dist' (how far along the surface)
  growRings: 1,          // Grow: rings per Grow / Shrink press (the drag sets it too)
  growDist: 0.1,         // Grow: distance per press (m)
  growRandom: 0,         // Grow: how much the new border dissolves at random, 0–1 (0: a clean grow / shrink)
  symLast: 'x',          // Symmetry: the axis it comes back on with (the Symmetry button)
  sculptSym: '',         // Mesh edit symmetry (selection, moving points, Sculpt): '' off, or the axis as shown — 'x', 'y' (depth), 'z' (up); mirrors across the plane square to it
  sculptSymOffset: 0,    // Mesh edit symmetry: the plane's distance from the mesh's origin along that axis (m)
  osymAxis: 'x',         // Actions → Symmetry: 'x', 'y' (depth), 'z' (up) or 'point'
  osymThrough: 'middle', // Symmetry: the plane through 'origin', the selection's 'middle' or its 'side'
  osymOffset: 0,         // Symmetry: the plane moved along its axis (m)
  osymLive: true,        // Symmetry: a mirror copy follows its original
  boolOp: 'subtract',    // Actions → Boolean: 'union', 'subtract' or 'intersect'
  boolKeep: false,       // Boolean: keep the other objects (the tools) instead of removing them
  cutShape: 'plane',     // Actions → Cut: the cutter — 'plane', 'box', 'sphere' or 'cyl'
  cutMode: 'cut',        // Cut: 'cut' removes what is inside the cutter (above the plane), 'keep' keeps only that (crop)
  sculptPressure: true,  // a pen's pressure scales the impact
  drawMode: 'free',      // Draw (mesh edit): 'free' (a polyline on a plane facing the camera) or 'mesh' (cut the faces)
  extrudeOneWay: false,  // Extrude: all one way (the mean normal) instead of each face along its own normal (W)
  extrudeDist: 0.2,      // the last Extrude / Inset / Bevel amount (m): the panel's field, Apply uses it
  insetDist: 0.05,
  bevelWidth: 0.05,
  vselMode: 'marquee',   // select points (mesh edit): 'marquee', 'lasso', 'poly' (polyline lasso) or 'brush'
  vselSize: 24,          // select points: brush radius, screen px
  vselThrough: false,    // select points: also the hidden ones (behind the surface)
  vselWeld: 0.4,
  bridgeSegs: 8,         // mesh edit → Bridge: rings of faces along the tube
  bridgeArc: 0.5,        // Bridge: 0 = a straight tube, 1 = leaves each side square to its face (an arc)
  bridgeTwist: 0,        // Bridge: extra turn, in points of the loop
  bridgeBulge: 0,        // Bridge: −1 … 1 — thinner / fatter in the middle
  bridgeSmooth: true,    // Bridge: smooth shading along the tube
  vselBlend: 2,          // flatten: rings outside the selection eased into the patch
  vselThin: true,        // flatten: merge the crowded points to the spacing around
  vselTex: true,         // flatten: repaint the patch with the texture beside it         // select points: weld strength 0…1 (1 = all into one point)
  simpSpacing: 0,        // simplify: picked spacing (m); 0 = match the mesh around the brush
  viewSnap: 1,           // ° — the 3D view snaps to front/top/side (orthographic) when you let go this close to one (0 = off)  // the ground grid turns with the model when its walls are not along the world axes       // shaded by the lights (off: flat colour)
  fog: false,
  fogNear: 80,           // %: fog starts at this share of the scene size
  fogFar: 400,           // %: fully fogged at this share of the scene size
  fogColor: '',          // '' = the background colour
  ao: false,             // ambient occlusion (post-processing; costs some frame rate)
  aoRadius: 100,         // %: of the automatic radius (follows the scene size)
  aoIntensity: 120,      // %: how dark the occlusion gets
  aoQuality: 'medium',   // low / medium / high: samples per pixel
  aoOnly: false,         // show only the occlusion (grey image), to tune it
  smoothMove: true,      // ease into and out of walking instead of starting / stopping instantly
  showFps: false,
  pointSize: 1.0,        // multiplier on the auto-estimated point size
  maxPoints: isTouch ? 3_000_000 : 10_000_000,
  replaceOnLoad: true,
  loadMode: 'ask',       // opening files while a model is open: 'ask', 'add' (to the scene) or 'replace'
  playAnimations: true,
  saveFormat: '',         // Save as…: the last format chosen ('' = the model's own)
  saveScope: 'scene',    // Save as… with several models open: 'scene' (all, one file) or 'model'
  restoreLast: true,
  leftPanel: true,
  rightPanel: true,
  bgColor: '',
  treeIndent: 8,         // px: Layers indent per level
  leftTab: 'layers',     // left panel: 'layers' or 'materials'
  matSort: 'name',       // Materials tab order: 'name', 'type' or 'count'
  matSortDir: 1,         // 1 ascending (A–Z, fewest first), -1 descending
  layersFilter: 'all',   // Layers filter: 'all', or the kinds listed (in their folders): 'measure,camera,light'
  treeGap: 8,
  zoomCtrlsOpen: false,  // top-right view controls: collapsed into one button by default, or the full bar            // px: Layers gap between chevron, icon and name
  panelDim: false,       // side panels see-through and slowly fading while not in use (off by default since v0.386)
  railLeftOnce: true,    // (migration flag: v0.399 put the tablet rail back on the left once)
  panelDimOff: true,     // (migration flag: v0.386 turned panelDim off once for settings saved before)
  panelIdle: 75,         // % opacity right after leaving a panel
  panelMin: 10,          // % opacity the fade stops at
  panelDelay: 3,         // s before the fade starts
  panelFadeRate: 1,      // % per second
  panelHover: 90,        // % opacity while hovered / focused
  fov: 70,
  leftWidth: 256,
  rightWidth: 296,
};

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    // v0.189: the gizmo's default pivot became the bottom centre (once, for settings saved before)
    if (raw.measureThrough != null) { if (raw.measureThrough === true) raw.behindMeasure = 'show'; delete raw.measureThrough; }
    if (raw.sizeUnit) { raw.units ??= raw.sizeUnit; delete raw.sizeUnit; } // v0.219: one unit for the whole app
    if (!raw.pivotBottom) { if (raw.gizmoPivot === 'center') delete raw.gizmoPivot; raw.pivotBottom = true; }
    if (raw.meshOp === 'grow' || raw.meshOp === 'weld') raw.meshOp = 'extrude'; // v0.289: Grow / Weld are panel actions now
    if (!raw.railLeftOnce) { raw.railSide = 'left'; raw.railLeftOnce = true; } // v0.399: the rail back on the left (v0.398 had it right)
    if (!raw.panelDimOff) { raw.panelDim = false; raw.panelDimOff = true; } // v0.386: panel dimming off by default (once)
    if (!raw.gizmoBig) { if (raw.gizmoSize == null || raw.gizmoSize === 100) raw.gizmoSize = 165; raw.gizmoBig = true; } // v0.446: the gizmo two thirds bigger (once; a size the user chose stays)
    return { ...DEFAULTS, ...raw };
  } catch {
    return { ...DEFAULTS };
  }
}

export const settings = load();
const listeners = new Set();

export function setSetting(key, value) {
  if (settings[key] === value) return;
  settings[key] = value;
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  listeners.forEach((fn) => fn(key, value));
}

export function resetSettings() {
  for (const k of Object.keys(DEFAULTS)) setSetting(k, DEFAULTS[k]);
}

export function onSettingChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export { isTouch };
