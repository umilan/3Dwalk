// Lidar → Heal: a shattered scan (thousands of loose triangles, each with its own scrap of texture atlas) becomes
// one continuous mesh with a few large charts and a texture baked into them — Paint, Clone, Simplify and Flatten
// then work across what used to be seams. The geometry work is in healcore.js; here: the bake (GPU), the swap
// of the mesh's geometry and material (undoable) and the panel.
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { weld, charts, layout } from './healcore.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

const BAKE_VS = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy * 2.0 - 1.0, 0.0, 1.0); }`;
const BAKE_FS = `
uniform sampler2D map; uniform bool hasMap; uniform vec3 color;
varying vec2 vUv;
vec3 toSRGB(vec3 c) { c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec3 c = (hasMap ? texture2D(map, vUv).rgb : vec3(1.0)) * color;
  gl_FragColor = vec4(toSRGB(c), 1.0);
}`;
// empty texels take the mean of their filled neighbours: the charts' colours bleed outwards (no dark seams from
// filtering or mipmaps)
const DILATE_FS = `
uniform sampler2D src; uniform vec2 texel;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(src, vUv);
  if (c.a > 0.5) { gl_FragColor = c; return; }
  vec3 s = vec3(0.0); float n = 0.0;
  for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
    vec4 q = texture2D(src, vUv + vec2(float(dx), float(dy)) * texel);
    if (q.a > 0.5) { s += q.rgb; n += 1.0; }
  }
  gl_FragColor = n > 0.0 ? vec4(s / n, 1.0) : vec4(0.0);
}`;
const QUAD_VS = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const MAP_SLOTS = ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'bumpMap', 'displacementMap', 'alphaMap', 'lightMap', 'specularMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap', 'specularColorMap', 'specularIntensityMap'];

export class Healer {
  constructor(app) {
    this.app = app;
    this.job = null; // { label, frac, cancelled }
  }

  /** The material a mesh really has (not mesh edit's normals view or a look's override). */
  baseMaterial(mesh) {
    const app = this.app;
    return mesh.userData.origMaterial ?? (app._editMat?.mesh === mesh ? app._editMat.orig : mesh.material);
  }

  /** Meshes in the selection that Heal can work on: triangles with texture coordinates and a texture. */
  healable(sel) {
    const out = [];
    for (const s of sel) s.traverse((x) => {
      if (!x.isMesh || x.userData.lookPart || x.userData.measurePart || !x.visible) return;
      const g = x.geometry;
      if (!g?.attributes?.position || !g.attributes.uv || Object.keys(g.morphAttributes || {}).length) return;
      if ((g.index ? g.index.count : g.attributes.position.count) < 3) return;
      if (![this.baseMaterial(x)].flat().some((m) => m?.map)) return;
      out.push(x);
    });
    return [...new Set(out)];
  }

  // ---------------------------------------------------------------- panel
  panelHtml(sel) {
    const meshes = this.healable(sel), alignRows = this.app.aligner.rowsHtml(sel);
    if (!meshes.length && !this.job && !alignRows) return '';
    const j = this.job;
    const again = meshes.length && meshes.every((m) => [this.baseMaterial(m)].flat().every((x) => x?.userData?.healed));
    const sizes = [['auto', 'Auto'], ['2048', '2048'], ['4096', '4096'], ['8192', '8192']];
    const max = this.app.viewer.renderer.capabilities.maxTextureSize;
    return `<div class="divider"></div><div class="section-title">Lidar scan</div>
      ${!meshes.length && !j ? '' : j ? `<div class="heal-job"><div class="heal-text">${j.label}</div><div class="bar"><div class="heal-fill" style="width:${Math.round(j.frac * 100)}%"></div></div>
        <div class="btn-row"><button class="btn small" data-heal-cancel>Cancel</button></div></div>`
        : `<div class="row"><label for="heal-size" title="Size of the new texture. Auto keeps about as much detail as the scan's own textures">Texture</label>
        <select id="heal-size">${sizes.filter(([v]) => v === 'auto' || +v <= max).map(([v, t]) => `<option value="${v}"${String(settings.healSize) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>
        <div class="btn-row"><button class="btn small" data-heal title="Weld the shattered scan into one continuous mesh and bake its texture into a few large pieces, so painting and editing work across the old seams (⌘Z undoes)">${again ? 'Heal again' : 'Heal'}${meshes.length > 1 ? ` ${meshes.length} meshes` : ''}</button></div>`}
      ${alignRows ? `${meshes.length || j ? '<div class="sub-divider"></div>' : ''}${alignRows}` : ''}`;
  }

  bindPanel(el, sel) {
    el.querySelector('#heal-size')?.addEventListener('change', (e) => setSetting('healSize', e.target.value));
    el.querySelector('[data-heal]')?.addEventListener('click', () => this.run(this.healable(sel)));
    this.app.aligner.bindRows(el, sel);
    el.querySelector('[data-heal-cancel]')?.addEventListener('click', () => { if (this.job) { this.job.cancelled = true; this.progress('Cancelling…', this.job.frac); } });
  }

  progress(label, frac) {
    if (!this.job) return;
    this.job.label = label; this.job.frac = frac;
    const el = document.querySelector('#design-selection .heal-job');
    if (el) { el.querySelector('.heal-text').textContent = label; el.querySelector('.heal-fill').style.width = `${Math.round(frac * 100)}%`; }
  }

  async run(meshes) {
    const app = this.app;
    if (this.job || this.app.aligner.job || !meshes.length) return;
    this.job = { label: 'Starting…', frac: 0, cancelled: false };
    app.renderSelection();
    const done = [];
    try {
      for (let i = 0; i < meshes.length && !this.job.cancelled; i++) {
        const pre = meshes.length > 1 ? `${i + 1}/${meshes.length} · ` : '';
        const r = await this.healMesh(meshes[i], (label, f) => this.progress(pre + label, (i + f) / meshes.length));
        if (r) done.push(r);
      }
    } catch (e) {
      console.error('heal', e);
      app.toast(`Heal failed: ${e.message || e}`, 'error', 4000);
    }
    const cancelled = this.job.cancelled;
    this.job = null;
    if (done.length) {
      // one undo step for all of them
      const undo = () => {
        for (const r of done) r.apply(r.before);
        app.toast('Heal undone', '', 1000);
        return () => { for (const r of done) r.apply(r.after); app.toast('Heal redone', '', 1000); return undo; };
      };
      app.pushUndo({ undo });
      const sum = (k) => done.reduce((a, r) => a + r[k], 0).toLocaleString();
      const sizes = [...new Set(done.map((r) => `${r.size}×${r.size}`))].join(', ');
      app.toast(`Healed${done.length > 1 ? ` ${done.length} meshes` : ''}: ${sum('verts')} points welded from ${sum('verts0')} · texture in ${sum('charts')} pieces (${sizes})${cancelled ? ' — the rest was cancelled' : ''}`, '', 4000);
    } else if (cancelled) app.toast('Heal cancelled', '', 1500);
    app.renderSelection();
  }

  /** Heal one mesh. Returns { apply, before, after, … } once its new geometry and material are in place. */
  async healMesh(mesh, report) {
    const app = this.app, job = this.job, renderer = app.viewer.renderer;
    const geom = mesh.geometry, pos = geom.attributes.position, uvA = geom.attributes.uv;
    const base = this.baseMaterial(mesh), slots = [base].flat();
    report('Welding…', 0.02);
    await tick();
    // the triangles as they are (Simplify and point edits leave a shorter index count)
    const nI = geom.index ? geom.index.count : pos.count;
    const I = new Uint32Array(nI);
    if (geom.index) for (let i = 0; i < nI; i++) I[i] = geom.index.getX(i); else for (let i = 0; i < nI; i++) I[i] = i;
    const nf = (nI / 3) | 0;
    const slotOf = new Uint8Array(nf);
    if (geom.groups.length && Array.isArray(base)) for (const g of geom.groups) {
      const s = Math.min(255, g.materialIndex);
      for (let f = (g.start / 3) | 0, e = Math.min(nf, ((g.start + g.count) / 3) | 0); f < e; f++) slotOf[f] = s;
    }
    const n = pos.count, P = new Float32Array(3 * n);
    for (let v = 0; v < n; v++) { P[3 * v] = pos.getX(v); P[3 * v + 1] = pos.getY(v); P[3 * v + 2] = pos.getZ(v); }
    if (!geom.boundingBox) geom.computeBoundingBox();
    const diag = geom.boundingBox.getSize(new THREE.Vector3()).length() || 1;
    const w = weld(P, I.subarray(0, nf * 3), diag * 2e-6);
    if (job.cancelled) return null;
    report('Cutting charts…', 0.12);
    await tick();
    const ch = charts(w.W, w.T);
    if (job.cancelled) return null;
    // how much texture detail the scan has: its texels on the surface
    let oldTexels = 0;
    for (let k = 0; k < w.src.length; k++) {
      const f = w.src[k], m = slots[slotOf[f]], img = m?.map?.image;
      if (!img) continue;
      const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
      const ar = Math.abs((uvA.getX(b) - uvA.getX(a)) * (uvA.getY(c) - uvA.getY(a)) - (uvA.getX(c) - uvA.getX(a)) * (uvA.getY(b) - uvA.getY(a))) / 2;
      oldTexels += ar * (img.width || 1024) * (img.height || 1024);
    }
    report('Packing…', 0.2);
    await tick();
    const maxTex = Math.min(renderer.capabilities.maxTextureSize, 8192);
    let size = settings.healSize === 'auto' ? 8192 : +settings.healSize || 4096;
    size = Math.min(size, maxTex);
    let L = layout(w.W, w.T, ch, size, 4);
    if (settings.healSize === 'auto') {
      // the smallest size that keeps the scan's detail (phones: at most 4096)
      const used = uvArea(L) * size * size;
      const cap = matchMedia('(pointer: coarse)').matches ? Math.min(4096, maxTex) : maxTex;
      let s = 1024;
      while (s < cap && used * (s / size) ** 2 < oldTexels * 0.9) s *= 2;
      s = Math.min(s, cap);
      if (s !== size) { size = s; L = layout(w.W, w.T, ch, size, 4); }
    }
    if (job.cancelled) return null;
    report('Baking texture…', 0.3);
    await tick();
    const canvas = this.bake(L, w, I, slotOf, slots, uvA, size);
    if (job.cancelled) return null;
    report('Building mesh…', 0.85);
    await tick();
    // the new geometry: a vertex per (chart, place); normals smooth across the charts
    const nv = L.vw.length, NP = new Float32Array(3 * nv), NN = new Float32Array(3 * nv);
    // the scan's own normals where it has them (averaged per welded point: the same shading as before), else smooth
    const WN = geom.attributes.normal ? carryNormals(geom.attributes.normal, w) : smoothNormals(w.W, w.T);
    for (let i = 0; i < nv; i++) {
      const v = L.vw[i];
      NP[3 * i] = w.W[3 * v]; NP[3 * i + 1] = w.W[3 * v + 1]; NP[3 * i + 2] = w.W[3 * v + 2];
      NN[3 * i] = WN[3 * v]; NN[3 * i + 1] = WN[3 * v + 1]; NN[3 * i + 2] = WN[3 * v + 2];
    }
    const index = new THREE.BufferAttribute(nv > 65535 ? L.T : Uint16Array.from(L.T), 1);
    const after = {
      attrs: { position: new THREE.BufferAttribute(NP, 3), normal: new THREE.BufferAttribute(NN, 3), uv: new THREE.BufferAttribute(L.uv, 2) },
      index, groups: [], mat: null,
    };
    // the material: the first textured slot's, with only the new texture (its other maps were in the old layout)
    const src = slots.find((m) => m?.map) || slots[0];
    const mat = src.clone();
    for (const k of MAP_SLOTS) if (mat[k]) mat[k] = null;
    if (mat.color) mat.color.set(0xffffff);
    if (mat.vertexColors) mat.vertexColors = false;
    const tex = new THREE.CanvasTexture(canvas);
    tex.flipY = false; tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    tex.name = `${src.map?.name || src.name || 'scan'}-healed`;
    tex.userData.paintCtx = canvas.getContext('2d'); // Paint and Clone paint on it directly
    mat.map = tex; mat.name = `${src.name || 'scan'}-healed`;
    mat.userData = { ...src.userData, healed: true };
    mat.needsUpdate = true;
    after.mat = mat;
    const before = { attrs: { ...geom.attributes }, index: geom.index, groups: geom.groups.map((g) => ({ ...g })), mat: base };
    const apply = (st) => {
      for (const k of Object.keys(geom.attributes)) geom.deleteAttribute(k);
      for (const [k, a] of Object.entries(st.attrs)) geom.setAttribute(k, a);
      geom.setIndex(st.index);
      geom.clearGroups();
      for (const g of st.groups) geom.addGroup(g.start, g.count, g.materialIndex);
      app.vsel.changed(geom);
      if (app.vsel.mesh === mesh) { app.vsel.sel = null; app.vsel.recount?.(); }
      app.setBaseMaterial(mesh, st.mat);
      app.renderSelection();
    };
    apply(after);
    report('Done', 1);
    return { apply, before, after, size, charts: ch.count, verts: w.W.length / 3, verts0: n };
  }

  /** Render each triangle at its new place in the atlas, coloured from its old texture; then bleed the edges. */
  bake(L, w, I, slotOf, slots, uvA, size) {
    const renderer = this.app.viewer.renderer;
    const nf = L.T.length / 3;
    // per slot: a triangle soup with position = new uv and uv = old uv (pulled a little inwards: the old atlas'
    // pieces often have a dark or foreign rim)
    const bySlot = new Map();
    for (let f = 0; f < nf; f++) { const s = slotOf[w.src[f]]; bySlot.set(s, (bySlot.get(s) || 0) + 1); }
    const scene = new THREE.Scene(), cam = new THREE.Camera(), mats = [], geos = [];
    const ou = [0, 0, 0], ov = [0, 0, 0], e = new THREE.Vector3();
    for (const [s, cnt] of bySlot) {
      const m = slots[s], map = m?.map || null;
      const Pp = new Float32Array(cnt * 9), Uu = new Float32Array(cnt * 6);
      const tw = map?.image?.width || 1024, th = map?.image?.height || 1024;
      if (map?.matrixAutoUpdate) map.updateMatrix();
      const M = map?.matrix;
      let k = 0;
      for (let f = 0; f < nf; f++) {
        const o = w.src[f];
        if (slotOf[o] !== s) continue;
        let cu = 0, cv = 0;
        for (let q = 0; q < 3; q++) {
          const v = I[3 * o + q];
          e.set(uvA.getX(v), uvA.getY(v), 1);
          if (M) e.applyMatrix3(M);
          ou[q] = e.x; ov[q] = e.y; cu += e.x / 3; cv += e.y / 3;
        }
        for (let q = 0; q < 3; q++) {
          const nv = L.T[3 * f + q];
          Pp[9 * k + 3 * q] = L.uv[2 * nv]; Pp[9 * k + 3 * q + 1] = L.uv[2 * nv + 1];
          // 0.7 texel towards the old piece's centre (at most halfway)
          const du = (cu - ou[q]) * tw, dv = (cv - ov[q]) * th, d = Math.hypot(du, dv);
          const t = d > 0 ? Math.min(0.5, 0.7 / d) : 0;
          Uu[6 * k + 2 * q] = ou[q] + (cu - ou[q]) * t; Uu[6 * k + 2 * q + 1] = ov[q] + (cv - ov[q]) * t;
        }
        k++;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(Pp, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(Uu, 2));
      const sm = new THREE.ShaderMaterial({
        vertexShader: BAKE_VS, fragmentShader: BAKE_FS, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
        uniforms: { map: { value: map }, hasMap: { value: !!map }, color: { value: (m?.color || new THREE.Color(1, 1, 1)).clone() } },
      });
      const me = new THREE.Mesh(g, sm);
      me.frustumCulled = false;
      scene.add(me); mats.push(sm); geos.push(g);
    }
    const opts = { depthBuffer: false, generateMipmaps: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.UnsignedByteType };
    let a = new THREE.WebGLRenderTarget(size, size, opts), b = new THREE.WebGLRenderTarget(size, size, opts);
    const prevTarget = renderer.getRenderTarget(), prevColor = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
    const prevAuto = renderer.autoClear, prevXr = renderer.xr.enabled;
    renderer.xr.enabled = false;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(a); renderer.clear(true, false, false);
    renderer.render(scene, cam);
    // bleed outwards
    const dm = new THREE.ShaderMaterial({ vertexShader: QUAD_VS, fragmentShader: DILATE_FS, depthTest: false, depthWrite: false, uniforms: { src: { value: null }, texel: { value: new THREE.Vector2(1 / size, 1 / size) } } });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), dm);
    quad.frustumCulled = false;
    const qs = new THREE.Scene(); qs.add(quad);
    for (let i = 0; i < 16; i++) {
      dm.uniforms.src.value = a.texture;
      renderer.setRenderTarget(b); renderer.render(qs, cam);
      [a, b] = [b, a];
    }
    // read back in strips into a canvas (no copy of the whole image at once)
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const ctx = canvas.getContext('2d');
    const rows = Math.max(1, Math.min(size, Math.floor((32 << 20) / (size * 4))));
    const buf = new Uint8Array(size * rows * 4);
    for (let y = 0; y < size; y += rows) {
      const h = Math.min(rows, size - y);
      renderer.readRenderTargetPixels(a, 0, y, size, h, buf);
      const px = new Uint8ClampedArray(buf.buffer, 0, size * h * 4);
      for (let i = 3; i < px.length; i += 4) px[i] = 255;
      ctx.putImageData(new ImageData(px, size, h), 0, y);
    }
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevColor, prevAlpha);
    renderer.autoClear = prevAuto; renderer.xr.enabled = prevXr;
    a.dispose(); b.dispose(); dm.dispose(); quad.geometry.dispose();
    for (const m of mats) m.dispose();
    for (const g of geos) g.dispose();
    return canvas;
  }
}

function uvArea(L) {
  let s = 0;
  const T = L.T, U = L.uv;
  for (let f = 0; f < T.length / 3; f++) {
    const a = T[3 * f], b = T[3 * f + 1], c = T[3 * f + 2];
    s += Math.abs((U[2 * b] - U[2 * a]) * (U[2 * c + 1] - U[2 * a + 1]) - (U[2 * c] - U[2 * a]) * (U[2 * b + 1] - U[2 * a + 1])) / 2;
  }
  return s;
}

function smoothNormals(W, T) {
  const N = new Float32Array(W.length);
  for (let f = 0; f < T.length / 3; f++) {
    const a = 3 * T[3 * f], b = 3 * T[3 * f + 1], c = 3 * T[3 * f + 2];
    const ux = W[b] - W[a], uy = W[b + 1] - W[a + 1], uz = W[b + 2] - W[a + 2];
    const vx = W[c] - W[a], vy = W[c + 1] - W[a + 1], vz = W[c + 2] - W[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; // area-weighted
    for (const v of [a, b, c]) { N[v] += nx; N[v + 1] += ny; N[v + 2] += nz; }
  }
  for (let v = 0; v < N.length; v += 3) {
    const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1;
    N[v] /= l; N[v + 1] /= l; N[v + 2] /= l;
  }
  return N;
}

function carryNormals(nrm, w) {
  const N = new Float32Array(w.W.length), wid = w.wid;
  for (let v = 0; v < wid.length; v++) {
    const j = 3 * wid[v];
    N[j] += nrm.getX(v); N[j + 1] += nrm.getY(v); N[j + 2] += nrm.getZ(v);
  }
  for (let v = 0; v < N.length; v += 3) {
    const l = Math.hypot(N[v], N[v + 1], N[v + 2]);
    if (l > 1e-9) { N[v] /= l; N[v + 1] /= l; N[v + 2] /= l; } else N[v + 1] = 1;
  }
  return N;
}
