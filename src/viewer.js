import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { settings, onSettingChange } from './settings.js';

const ENV_PRESETS = {
  day:    { bg: 0xa9c4dc, env: 0.7, hemi: 0.6, sun: 2.4, sky: 0xdfefff, groundCol: 0x6b6152, grid: 0x5a6a7a },
  studio: { bg: 0x2a2e35, env: 1.0, hemi: 0.6, sun: 1.2, sky: 0xffffff, groundCol: 0x404040, grid: 0x50565f },
  night:  { bg: 0x0b0e14, env: 0.35, hemi: 0.25, sun: 0.4, sky: 0x8090c0, groundCol: 0x101010, grid: 0x2a303a },
  white:  { bg: 0xf2f3f5, env: 1.1, hemi: 0.8, sun: 1.2, sky: 0xffffff, groundCol: 0xbbbbbb, grid: 0xc4c8ce },
};
export const ENV_NAMES = Object.keys(ENV_PRESETS);

export class Viewer {
  constructor(container) {
    this.container = container;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    container.appendChild(renderer.domElement);
    renderer.domElement.tabIndex = 0;
    this.renderer = renderer;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(settings.fov || 70, container.clientWidth / container.clientHeight, 0.05, 5000);
    this.camera.rotation.order = 'YXZ';
    this.camera.position.set(0, 1.65, 5);
    this.scene.add(this.camera);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.buildEnvironment(1);

    this.hemi = new THREE.HemisphereLight(0xdfefff, 0x6b6152, 1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.8);
    this.sun.position.set(0.6, 0.9, 0.4);
    this.scene.add(this.sun);

    this.content = new THREE.Group();
    this.content.name = 'content';
    this.scene.add(this.content);

    this.helpers = new THREE.Group();
    this.scene.add(this.helpers);
    // drawn on top after ambient occlusion (the gizmo, the outline): AO would shade them as scene geometry
    this.overlays = new Set();
    this.grid = null;

    this.updaters = [];
    this.lateUpdaters = []; // after every updater (the camera has moved): things drawn over the view in HTML
    this.timer = new THREE.Timer();
    this.timer.connect?.(document);
    this.frames = 0; this.fpsTime = 0; this.fps = 0;

    this.applyEnv();
    onSettingChange((k) => {
      if (k === 'envPreset' || k === 'bgColor') { this.applyEnv(); this.applyGround(); }
      if (k === 'grid' && this.grid) { this.grid.visible = settings.grid; this.axes.visible = settings.grid; }
      if (k?.startsWith('ground')) this.applyGround();
      if (k === 'fog' || k?.startsWith('fog')) this.applyFog();
      if (k === 'presetMix') this.applyLightMix();
      if (k === 'ao' || k?.startsWith('ao')) this.setupAO();
    });

    new ResizeObserver(() => this.resize()).observe(container);
    renderer.setAnimationLoop(() => this.tick());
  }

  /** Background colour of the current lighting preset, as #rrggbb. */
  presetBg() { return '#' + new THREE.Color((ENV_PRESETS[settings.envPreset] || ENV_PRESETS.day).bg).getHexString(); }

  applyEnv() {
    const p = ENV_PRESETS[settings.envPreset] || ENV_PRESETS.day;
    this.scene.background = new THREE.Color(settings.bgColor || p.bg);
    this.hemi.color.set(p.sky);
    this.hemi.groundColor.set(p.groundCol);
    this.applyLightMix();
    { // grid lines: white at 25 % — black on a very light background — so they show on every background
      const c = this.scene.background, lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      this.gridColor = lum > 0.7 ? 0x000000 : 0xffffff;
    }
    if (this.gridSize) this.setGrid(this.gridSize, this.gridY);
    this.applyFog();
  }

  /**
   * Light mix between two complete setups, blended linearly:
   *  - pure ambient (0): soft light from all around — even (lamp-free) environment + strong sky/ground light, no sun;
   *  - the preset as designed (100): its environment, sky light and directional sun.
   * 50 = 1 : 1 of both.
   */
  applyLightMix() {
    const p = ENV_PRESETS[settings.envPreset] || ENV_PRESETS.day;
    const t = THREE.MathUtils.clamp((settings.presetMix ?? 100) / 100, 0, 1);
    // the environment's bright "studio lamps" fade into an even glow, so ambient shows no highlights on glossy textures
    if (t !== this.envMix) {
      clearTimeout(this._envTimer);
      this._envTimer = setTimeout(() => this.buildEnvironment(t), this.envMix == null ? 0 : 60);
    }
    // ambient: mostly soft sky / ground light (diffuse only), a weaker even environment for reflections and metals
    const ambient = { env: p.env, hemi: p.hemi * 3, sun: 0 };
    const mix = (key) => ambient[key] * (1 - t) + p[key] * t;
    this.scene.environmentIntensity = mix('env');
    this.hemi.intensity = mix('hemi');
    this.sun.intensity = mix('sun');
  }

  /**
   * Reflection environment for the light mix t (0 = ambient … 1 = preset): the studio room of three.js, with its
   * lamps and main light faded by t and an even glow of the same overall strength faded in by 1 − t. At 0 it is a
   * uniform environment: glossy and metal surfaces are still lit, but there is no hot spot to reflect.
   */
  buildEnvironment(t) {
    this.envMix = t;
    const GLOW = 1.5; // even radiance: same average brightness as the room (measured on a matte white sphere)
    const room = new RoomEnvironment();
    room.traverse((o) => {
      if (o.isPointLight) o.intensity *= t;
      const m = o.material;
      if (!m) return;
      if (m.isMeshLambertMaterial) m.emissiveIntensity = GLOW * (1 - t) + m.emissiveIntensity * t; // lamp panels
      else if (m.emissive) m.emissive.setScalar(GLOW * (1 - t)); // walls and boxes
    });
    const old = this.envMap;
    this.envMap = this.pmrem.fromScene(room, 0.04).texture;
    this.scene.environment = this.envMap;
    room.dispose();
    old?.dispose();
  }

  /** Fog in the background colour, scaled to the scene, for a sense of depth in large scenes. */
  applyFog() {
    const had = !!this.scene.fog;
    const size = Math.max(this.gridSize || 50, 10);
    const near = size * (settings.fogNear ?? 80) / 100;
    const far = Math.max(near + 0.01, size * (settings.fogFar ?? 400) / 100);
    const col = settings.fogColor ? new THREE.Color(settings.fogColor) : this.scene.background;
    this.scene.fog = settings.fog ? new THREE.Fog(col, near, far) : null;
    if (had !== !!this.scene.fog) this.scene.traverse((o) => { for (const m of [].concat(o.material || [])) m.needsUpdate = true; });
  }

  /** Ambient occlusion (GTAO post-processing), created on first use. Radius follows the scene size. */
  setupAO() {
    if (!settings.ao) return;
    const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
    if (!this.composer) {
      const c = new EffectComposer(this.renderer);
      c.setPixelRatio(this.renderer.getPixelRatio());
      c.setSize(w, h);
      c.addPass(new RenderPass(this.scene, this.camera));
      this.gtao = new GTAOPass(this.scene, this.camera, w, h);
      c.addPass(this.gtao);
      c.addPass(new OutputPass());
      this.composer = c;
    }
    const r = THREE.MathUtils.clamp((this.gridSize || 20) * 0.035, 0.05, 4) * (settings.aoRadius ?? 100) / 100;
    const samples = { low: 8, medium: 16, high: 32 }[settings.aoQuality] || 16;
    this.gtao.updateGtaoMaterial({ radius: r, distanceFallOff: 1, thickness: 1.5, scale: 1.6, samples });
    this.gtao.blendIntensity = (settings.aoIntensity ?? 120) / 100;
    this.gtao.output = settings.aoOnly ? GTAOPass.OUTPUT.Denoise : GTAOPass.OUTPUT.Default;
  }

  /** (Re)build the ground grid to cover `size` meters, at height y. */
  setGrid(size, y = 0) {
    this.gridSize = size; this.gridY = y;
    if (this.grid) { this.helpers.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); }
    const s = Math.max(20, Math.ceil(size * 1.6 / 10) * 10);
    // ~1 m cells for small scenes, coarser for big ones
    const step = s <= 200 ? 1 : s <= 2000 ? 10 : 100;
    const div = Math.min(1000, Math.round(s / step));
    const g = new THREE.GridHelper(div * step, div, this.gridColor, this.gridColor);
    g.material.transparent = true; g.material.opacity = 0.25; g.material.depthWrite = false; g.material.toneMapped = false;
    g.visible = settings.grid;
    g.renderOrder = -1;
    this.grid = g;
    this.helpers.add(g);
    // centre lines: x axis reddish, z axis bluish (through the grid centre: the origin, or the isolated object)
    if (this.axes) { this.helpers.remove(this.axes); this.axes.geometry.dispose(); this.axes.material.dispose(); }
    const h = (div * step) / 2;
    const ag = new THREE.BufferGeometry();
    ag.setAttribute('position', new THREE.Float32BufferAttribute([-h, 0, 0, h, 0, 0, 0, 0, -h, 0, 0, h], 3));
    const cx = new THREE.Color(0xe06a5f), cz = new THREE.Color(0x6fc46f); // X red, Y (depth) green — Z is up
    ag.setAttribute('color', new THREE.Float32BufferAttribute([cx.r, cx.g, cx.b, cx.r, cx.g, cx.b, cz.r, cz.g, cz.b, cz.r, cz.g, cz.b], 3));
    this.axes = new THREE.LineSegments(ag, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false }));
    this.axes.renderOrder = -1;
    this.axes.visible = settings.grid;
    this.helpers.add(this.axes);
    // solid ground plane just under the grid (pushed back in depth so the model's own floor wins)
    if (this.ground) { this.helpers.remove(this.ground); this.ground.geometry.dispose(); this.ground.material.dispose(); }
    this.groundSize = s;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    plane.name = 'ground plane';
    this.ground = plane;
    this.helpers.add(plane);
    this.applyGround();
    this.placeGrid();
    this.applyFog();
    if (settings.ao) this.setupAO();
  }

  /** Ground plane colour from the lighting preset (used while no colour is set). */
  groundAutoColor() {
    const pr = ENV_PRESETS[settings.envPreset] || ENV_PRESETS.day;
    return '#' + new THREE.Color(pr.bg).lerp(new THREE.Color(pr.groundCol), 0.55).getHexString();
  }

  /** Ground plane look from the settings: colour, opacity, size, double-sided, lit or flat. */
  applyGround() {
    const g = this.ground;
    if (!g) return;
    g.visible = settings.groundVisible;
    const lit = settings.groundLit !== false;
    if (!g.material || g.material.isMeshStandardMaterial !== lit) {
      g.material?.dispose?.();
      // pushed back in depth so the model's own floor wins
      const common = { polygonOffset: true, polygonOffsetFactor: 4, polygonOffsetUnits: 4 };
      g.material = lit ? new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, ...common }) : new THREE.MeshBasicMaterial(common);
    }
    const m = g.material;
    m.color.set(settings.groundColor || this.groundAutoColor());
    const a = THREE.MathUtils.clamp((settings.groundOpacity ?? 100) / 100, 0, 1);
    m.transparent = a < 1; m.opacity = a; m.depthWrite = a >= 1;
    m.side = settings.groundDoubleSide ? THREE.DoubleSide : THREE.FrontSide;
    m.needsUpdate = true;
    const size = (this.groundSize || 10) * Math.max(0.1, settings.groundSize || 4);
    g.scale.set(size, 1, size);
  }

  /**
   * Where the grid sits: normally centred on the origin at ground height; while a layer is isolated,
   * centred under it and at its bottom (anchor = {x, y, z, yaw}, or null for the normal place).
   */
  setGridAnchor(anchor, baseYaw = 0) {
    this.gridAnchor = anchor;
    this.gridBaseYaw = baseYaw; // the whole model's turn, used while nothing is isolated
    this.placeGrid();
  }

  placeGrid() {
    if (!this.grid) return;
    const a = this.gridAnchor;
    const x = a ? a.x : 0, z = a ? a.z : 0, y = a ? a.y : (this.gridY || 0);
    this.grid.position.set(x, y + 0.001, z);
    this.axes.position.set(x, y + 0.002, z);
    this.ground.position.set(x, y, z);
    const yaw = this.gridYaw = a ? a.yaw || 0 : this.gridBaseYaw || 0; // turned with the isolated layer / the model
    this.grid.rotation.y = this.axes.rotation.y = this.ground.rotation.y = yaw;
  }

  /** Adjust clipping planes for scene size (meters). */
  setSceneScale(size) {
    this.sceneSize = size;
    this.camera.near = size > 2000 ? 0.2 : 0.03;
    this.camera.far = Math.max(2000, size * 6);
    this.baseNear = this.camera.near;
    this.camera.updateProjectionMatrix();
  }

  /**
   * The canvas runs under the (see-through) side panels. `l` / `r` are the pixels covered on each side;
   * the projection is shifted so the centre of the view stays the centre of the uncovered area.
   */
  setUnderlay(l, r) {
    if (this.underL === l && this.underR === r) return;
    this.underL = l; this.underR = r;
    this.resize();
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    if (!w || !h) return;
    const l = this.underL || 0, r = this.underR || 0;
    const sw = Math.max(1, w - l - r), m = Math.max(l, r), fw = sw + 2 * m;
    const cam = this.camera;
    cam.aspect = fw / h;
    if (l || r) cam.setViewOffset(fw, h, m - l, 0, w, h); else cam.clearViewOffset();
    cam.updateProjectionMatrix();
    // aspect of the uncovered part of the view, and its centre in canvas NDC
    this.visibleAspect = sw / h;
    this.centerNdcX = ((l + sw / 2) / w) * 2 - 1;
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    // draw now: setSize clears the canvas, and the next frame comes after the page is painted (a blank flash while a sheet is dragged)
    try { if (settings.ao && this.composer && !this.ortho) this.renderAO(0); else this.renderer.render(this.scene, this.camera); } catch { /* not ready yet */ }
  }

  onUpdate(fn) { this.updaters.push(fn); }
  /** fn() each frame after the updaters, with the camera where this frame draws it (HTML over the view stays in step). */
  onLateUpdate(fn) { this.lateUpdaters.push(fn); }

  /**
   * Orthographic projection (the side views): the same camera, with a flat projection that shows the
   * orbit target's plane at the size the perspective view had (so zoom = moving the camera, as before).
   */
  setOrtho(on, target) {
    if (target) this.orthoTarget = target;
    if (this.ortho === !!on) return;
    this.ortho = !!on;
    if (on) this.applyOrtho(); else this.camera.updateProjectionMatrix();
  }

  applyOrtho() {
    const cam = this.camera;
    const d = Math.max(this.orthoTarget ? cam.position.distanceTo(this.orthoTarget) : 10, 1e-3);
    const top = d * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2), right = top * cam.aspect;
    let l = -right, r = right, t = top, b = -top;
    const v = cam.view;
    if (v && v.enabled) { // panels over the view: the same shift as the perspective view
      const sw = (r - l) / v.fullWidth, sh = (t - b) / v.fullHeight;
      l += sw * v.offsetX; r = l + sw * v.width; t -= sh * v.offsetY; b = t - sh * v.height;
    }
    const far = Math.max(this.sceneSize || 100, d) * 4;
    cam.projectionMatrix.makeOrthographic(l, r, t, b, -far, far); // negative near: nothing behind the camera is cut
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  }

  /** The frame with ambient occlusion: the scene through the composer, then the overlays on top, unshaded. */
  renderAO(dt) {
    const ov = [...this.overlays].filter((o) => o.visible);
    this.inAO = true;
    for (const o of ov) o.visible = false;
    try { this.composer.render(dt); } finally { this.inAO = false; for (const o of ov) o.visible = true; }
    if (!ov.length && !this.overlays.size) return;
    // only the overlays (and the lights) this time, over what is already on the screen
    const r = this.renderer, scene = this.scene, hidden = [];
    const hide = (o) => { if (o.visible) { o.visible = false; hidden.push(o); } };
    for (const c of scene.children) if (c !== this.helpers && !c.isLight) hide(c);
    for (const c of this.helpers.children) if (!this.overlays.has(c)) hide(c);
    const bg = scene.background, auto = r.autoClear;
    scene.background = null; r.autoClear = false;
    try { r.setRenderTarget(null); r.render(scene, this.camera); } finally {
      scene.background = bg; r.autoClear = auto;
      for (const o of hidden) o.visible = true;
    }
  }

  tick() {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.1);
    for (const fn of this.updaters) fn(dt);
    if (this.ortho) this.applyOrtho();
    if (this.lateUpdaters.length) { this.camera.updateMatrixWorld(); for (const fn of this.lateUpdaters) fn(dt); }
    this.outliner?.render();
    if (settings.ao && this.composer && !this.ortho) this.renderAO(dt); // (AO expects perspective)
    else this.renderer.render(this.scene, this.camera);
    this.frames++; this.fpsTime += dt;
    if (this.fpsTime >= 0.5) { this.fps = Math.round(this.frames / this.fpsTime); this.frames = 0; this.fpsTime = 0; }
  }
}
