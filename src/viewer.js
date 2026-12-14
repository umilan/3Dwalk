import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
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

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envMap;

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
    this.grid = null;

    this.updaters = [];
    this.timer = new THREE.Timer();
    this.timer.connect?.(document);
    this.frames = 0; this.fpsTime = 0; this.fps = 0;

    this.applyEnv();
    onSettingChange((k) => {
      if (k === 'envPreset' || k === 'bgColor') this.applyEnv();
      if (k === 'grid' && this.grid) this.grid.visible = settings.grid;
    });

    new ResizeObserver(() => this.resize()).observe(container);
    renderer.setAnimationLoop(() => this.tick());
  }

  /** Background colour of the current lighting preset, as #rrggbb. */
  presetBg() { return '#' + new THREE.Color((ENV_PRESETS[settings.envPreset] || ENV_PRESETS.day).bg).getHexString(); }

  applyEnv() {
    const p = ENV_PRESETS[settings.envPreset] || ENV_PRESETS.day;
    this.scene.background = new THREE.Color(settings.bgColor || p.bg);
    this.scene.environmentIntensity = p.env;
    this.hemi.color.set(p.sky);
    this.hemi.groundColor.set(p.groundCol);
    this.hemi.intensity = p.hemi;
    this.sun.intensity = p.sun;
    this.gridColor = p.grid;
    if (this.gridSize) this.setGrid(this.gridSize, this.gridY);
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
    g.material.transparent = true; g.material.opacity = 0.35; g.material.depthWrite = false;
    g.position.y = y + 0.001;
    g.visible = settings.grid;
    g.renderOrder = -1;
    this.grid = g;
    this.helpers.add(g);
  }

  /** Adjust clipping planes for scene size (meters). */
  setSceneScale(size) {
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
  }

  onUpdate(fn) { this.updaters.push(fn); }

  tick() {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.1);
    for (const fn of this.updaters) fn(dt);
    this.renderer.render(this.scene, this.camera);
    this.frames++; this.fpsTime += dt;
    if (this.fpsTime >= 0.5) { this.fps = Math.round(this.frames / this.fpsTime); this.frames = 0; this.fpsTime = 0; }
  }
}
