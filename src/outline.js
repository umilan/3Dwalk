// Selection / hover outlines: a border that follows the real silhouette of the selected (yellow) and hovered
// (blue) objects instead of their bounding boxes. The objects are drawn into a mask (whole shape, and the part
// that is visible: depth-tested against the scene), then a full-screen pass draws a band just outside the
// shape — full strength where the object can be seen, faint where something stands in front of it.
import * as THREE from 'three';
import { settings } from './settings.js';

const SEL = 30, HOV = 31; // layers that mark what gets outlined

export class Outliner {
  constructor(viewer) {
    this.viewer = viewer;
    this.sel = []; this.hov = [];
    this.marked = new Set();
    this.rt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
    this.rt.texture.generateMipmaps = false;
    const flat = (color, opacity, depthTest) => new THREE.MeshBasicMaterial({
      color, opacity, transparent: true, depthTest, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
    });
    // channels: r = selection (whole), g = selection (visible), b = hover (whole), a = hover (visible)
    this.mats = {
      depth: new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }),
      selAll: flat(0xff0000, 0, false), selVis: flat(0x00ff00, 0, true),
      hovAll: flat(0x0000ff, 0, false), hovVis: flat(0x000000, 1, true),
    };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: {
        mask: { value: this.rt.texture }, px: { value: new THREE.Vector2(1, 1) }, width: { value: 4 },
        time: { value: 0 }, stripe: { value: 8 }, stripes: { value: 1 },
        // sRGB as written (the pass writes straight to the screen): a lighter and a darker shade of each
        selA: { value: new THREE.Color() }, selB: { value: new THREE.Color() },
        hovA: { value: new THREE.Color() }, hovB: { value: new THREE.Color() }, fill: { value: 0.25 }, pulse: { value: 1 }, hid: { value: 0.4 },
      },
      vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D mask; uniform vec2 px; uniform float width; uniform float time; uniform float stripe; uniform float stripes;
        uniform vec3 selA; uniform vec3 selB; uniform vec3 hovA; uniform vec3 hovB; uniform float fill; uniform float pulse; uniform float hid;
        void main() {
          vec2 uv = gl_FragCoord.xy * px;
          vec4 c = texture2D(mask, uv);
          vec4 m = vec4(0.0);
          for (int i = 0; i < 16; i++) {
            float a = float(i) * 0.3926991;
            vec2 d = vec2(cos(a), sin(a)) * px;
            m = max(m, texture2D(mask, uv + d * width));
            m = max(m, texture2D(mask, uv + d * width * 0.66));
            m = max(m, texture2D(mask, uv + d * width * 0.33));
          }
          float s = step(0.5, m.r) * (1.0 - step(0.5, c.r));         // just outside the selected shape
          float h = step(0.5, m.b) * (1.0 - step(0.5, c.b)) * (1.0 - s);
          float sv = mix(hid, 1.0, step(0.5, m.g)), hv = mix(hid, 1.0, step(0.5, m.a));
          float alpha = max(s * sv, h * hv);
          if (alpha <= 0.0) { // inside: the hovered object's visible part gets a white veil
            float f = step(0.5, c.a) * (1.0 - step(0.5, c.g)) * fill * pulse;
            if (f <= 0.0) discard;
            gl_FragColor = vec4(1.0, 1.0, 1.0, f);
            return;
          }
          // barber-pole stripes: diagonal bands in screen space that slide along
          float k = fract((gl_FragCoord.x + gl_FragCoord.y) / (2.0 * stripe) - time);
          float b = stripes > 0.5 ? smoothstep(-0.25, 0.25, sin(6.2831853 * k)) : 0.0; // half light, half dark, soft edges
          vec3 col = s > 0.0 ? mix(selA, selB, b) : mix(hovA, hovB, b);
          gl_FragColor = vec4(col, alpha);
        }`,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    Object.assign(this.quad, { frustumCulled: false, renderOrder: 997, visible: false });
    this.quad.raycast = () => {};
    viewer.helpers.add(this.quad);
    viewer.overlays?.add(this.quad);
    // the outline is not part of the scene's other passes (ambient occlusion, the mask's own depth pass)
    const prev = viewer.scene.onBeforeRender;
    viewer.scene.onBeforeRender = (...a) => { this.quad.visible = this.active && !document.body.classList.contains('proj-edit') /* placing a texture projector: its wireframe shows */ && !viewer.scene.overrideMaterial && !this.masking && !viewer.inAO; prev?.apply(viewer.scene, a); };
  }

  /** What to outline: the selected and the hovered layers (each with everything inside). */
  set(sel, hov) {
    this.sel = sel || []; this.hov = hov || [];
    this.dirty = true;
  }

  /** Does o hold anything the outline can draw (a mesh)? Others (points, lines, empties) keep a box. */
  static drawable(o) {
    let yes = false;
    o?.traverse((m) => { if (!yes && m.isMesh && !m.userData.measurePart && !m.userData.lookPart) yes = true; });
    return yes;
  }

  mark() {
    for (const m of this.marked) { m.layers.disable(SEL); m.layers.disable(HOV); }
    this.marked.clear();
    const put = (list, layer) => {
      for (const o of list) o.traverse((m) => {
        if (!m.isMesh || m.userData.measurePart || m.userData.lookPart) return;
        m.layers.enable(layer); this.marked.add(m);
      });
    };
    put(this.sel, SEL); put(this.hov, HOV);
    this.dirty = false;
  }

  /** Before the frame: draw the mask (only while something is outlined). */
  render() {
    if (this.dirty) this.mark();
    this.active = this.marked.size > 0;
    if (!this.active) return;
    const v = this.viewer, r = v.renderer, scene = v.scene, cam = v.camera;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    if (this.rt.width !== size.x || this.rt.height !== size.y) this.rt.setSize(size.x, size.y);
    const u = this.quad.material.uniforms;
    u.px.value.set(1 / size.x, 1 / size.y);
    const pr = r.getPixelRatio();
    u.width.value = Math.max(1, Math.round((settings.outlineWidth ?? 4) * pr));
    u.stripe.value = Math.max(3, Math.round(5 * pr));
    u.stripes.value = settings.outlineStripes === false ? 0 : 1;
    shades(settings.outlineSelColor || '#ffcc33', u.selA.value, u.selB.value);
    shades(settings.outlineHovColor || '#4da3ff', u.hovA.value, u.hovB.value);
    u.hid.value = { show: 1, faint: 0.4, hide: 0 }[settings.behindOutline] ?? 0.4; // the part behind other objects
    u.fill.value = THREE.MathUtils.clamp((settings.hoverFill ?? 25) / 100, 0, 1);
    // the fill breathes slowly: between 40 % and 100 % of its strength, one breath in 1.8 s
    u.pulse.value = settings.hoverPulse === false ? 1 : 0.7 + 0.3 * Math.sin(performance.now() / 1000 * 2 * Math.PI / 1.8);
    u.time.value = (performance.now() / 1000) * 0.6 % 1; // bands move ~0.6 stripe pairs a second
    const keep = { target: r.getRenderTarget(), bg: scene.background, layers: cam.layers.mask, helpers: v.helpers.visible,
      clear: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha(), auto: r.autoClear };
    this.masking = true;
    try {
      r.setRenderTarget(this.rt);
      r.setClearColor(0x000000, 0); r.clear(true, true, false);
      r.autoClear = false;
      scene.background = null;
      v.helpers.visible = false;
      scene.overrideMaterial = this.mats.depth; r.render(scene, cam); // what stands in front
      const pass = (layer, mat) => { cam.layers.set(layer); scene.overrideMaterial = mat; r.render(scene, cam); };
      if (this.sel.length) { pass(SEL, this.mats.selVis); pass(SEL, this.mats.selAll); }
      if (this.hov.length) { pass(HOV, this.mats.hovVis); pass(HOV, this.mats.hovAll); }
    } finally {
      scene.overrideMaterial = null;
      scene.background = keep.bg;
      cam.layers.mask = keep.layers;
      v.helpers.visible = keep.helpers;
      r.setClearColor(keep.clear, keep.alpha);
      r.autoClear = keep.auto;
      r.setRenderTarget(keep.target);
      this.masking = false;
    }
  }
}

/**
 * The stripes' two shades of a colour: a lighter one (towards white) and a darker one (towards black), as
 * sRGB numbers (the pass writes straight to the screen, so no conversion to linear).
 */
function shades(css, light, dark) {
  const c = new THREE.Color().setStyle(css, THREE.LinearSRGBColorSpace);
  light.copy(c).lerp(_white, 0.35);
  dark.copy(c).multiplyScalar(0.72);
}
const _white = new THREE.Color(1, 1, 1);
