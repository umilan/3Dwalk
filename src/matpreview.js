// Material preview: the selection's material on a sphere standing on a floor — a key light with a soft shadow and a
// studio reflection — drawn into the big tile at the top of the Material section (.mat-preview canvas). Its own small
// renderer, set up on first use; redrawn when the tile is new or the material changes (checked every few frames).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/** The material a mesh shows (its first one when it has several). */
const shown = (m) => (Array.isArray(m.material) ? m.material[0] : m.material);

export class MatPreview {
  constructor(app) {
    this.app = app;
    this.canvas = null; // the tile drawn last
    this.sig = '';
    this.n = 0;
    app.viewer.onUpdate(() => { if (++this.n % 8 === 0) this.tick(); });
  }

  /** Build the little scene: floor, sphere, key light with shadow, studio environment. */
  init() {
    const r = this.r = new THREE.WebGLRenderer({ antialias: true });
    const main = this.app.viewer.renderer;
    r.outputColorSpace = main.outputColorSpace; r.toneMapping = main.toneMapping; r.toneMappingExposure = main.toneMappingExposure;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(0xb9bdc3);
    s.fog = new THREE.Fog(0xb9bdc3, 6, 16); // (the floor fades into the backdrop: no horizon line)
    const pm = new THREE.PMREMGenerator(r);
    s.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    s.environmentIntensity = 0.8;
    pm.dispose();
    const floor = this.floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    const key = new THREE.DirectionalLight(0xffffff, 2.6);
    key.position.set(-3, 4, 2); key.castShadow = true;
    Object.assign(key.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5, near: 0.5, far: 15 });
    key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 6; key.shadow.bias = -0.0005;
    const g = new THREE.SphereGeometry(1, 96, 48);
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3)); // (a Vertex-colour look: white, not black)
    this.ball = new THREE.Mesh(g); this.ball.position.y = 1; this.ball.castShadow = true;
    s.add(floor, key, new THREE.HemisphereLight(0xffffff, 0x8a8f96, 0.35), this.ball);
    this.cam = new THREE.PerspectiveCamera(28, 16 / 9, 0.1, 100);
    this.cam.position.set(0, 1.9, 6.2); this.cam.lookAt(0, 0.95, 0);
  }

  /** The first mesh of the selection (its own parts, not looks or measurements). */
  mesh() {
    const sel = this.app.tree?.selection || [];
    let found = null;
    for (const o of sel) { o.traverse((x) => { if (!found && x.isMesh && !x.userData.lookPart && !x.userData.measurePart && !x.userData.symPlane) found = x; }); if (found) break; }
    return found;
  }

  tick() {
    const c = document.querySelector('#design-selection .mat-preview canvas');
    if (!c || !c.isConnected || !c.offsetWidth) { this.canvas = null; return; }
    const mesh = this.mesh(), m = mesh && shown(mesh);
    if (!m) return;
    const sig = `${m.uuid}:${m.version}:${m.map?.version}:${m.map?.uuid}:${m.color?.getHex()}:${m.roughness}:${m.metalness}:${m.opacity}:${m.transparent}:${m.emissive?.getHex()}:${c.offsetWidth}:${this.bg().getHex()}`;
    if (c === this.canvas && sig === this.sig) return;
    this.canvas = c; this.sig = sig;
    this.draw(c, m);
  }

  /** The project's background colour (Design → Scene; the lighting preset's when on Auto). */
  bg() {
    const b = this.app.viewer.scene.background;
    return b?.isColor ? b : this._grey ||= new THREE.Color(0xb9bdc3);
  }

  /** Backdrop, fog and floor in the project's background colour (the floor a touch lighter, so the shadow reads). */
  setBackdrop(col) {
    const s = this.scene;
    s.background.copy(col); s.fog.color.copy(col);
    const hsl = col.getHSL({});
    this.floor.material.color.copy(col).offsetHSL(0, 0, hsl.l > 0.85 ? -0.03 : 0.05);
  }

  /** Render the sphere with material m into canvas c (at the screen's pixel density). */
  draw(c, m) {
    if (!this.r) this.init();
    const dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(c.offsetWidth * dpr), h = Math.round(c.offsetHeight * dpr);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    this.r.setSize(w, h, false);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    this.ball.material = m;
    this.setBackdrop(this.bg());
    try { this.r.render(this.scene, this.cam); } catch (err) { console.warn('Material preview failed', err); return; }
    c.getContext('2d').drawImage(this.r.domElement, 0, 0, w, h);
  }
}
