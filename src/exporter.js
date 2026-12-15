// Save an edited model back to a file: the same format it came from where the browser can write it
// (glb, gltf, obj, stl, ply, usdz), else glb. Saved: what is visible (hidden / deleted layers are left
// out), replaced textures and plain looks (solid, unlit, clay, UV, vertex colours); measurements and
// the app's helpers are not part of the file. The model keeps the file's own units and axes.
import * as THREE from 'three';

/** Format written for a loaded format (null = can't write it here: glb instead). */
const WRITES = { glb: 'glb', gltf: 'gltf', obj: 'obj', stl: 'stl', ply: 'ply', usdz: 'usdz', usda: 'usdz', usdc: 'usdz', usd: 'usdz' };
const MIME = { glb: 'model/gltf-binary', gltf: 'model/gltf+json', obj: 'text/plain', stl: 'model/stl', ply: 'application/octet-stream', usdz: 'model/vnd.usdz+zip' };

/** { ext, note } — the format a model loaded as `fmt` is saved as. */
export function saveFormat(fmt) {
  const ext = WRITES[fmt] || 'glb';
  let note = '';
  if (!WRITES[fmt]) note = `.${fmt} can't be written in the browser — saved as .glb`;
  else if (ext !== fmt) note = `.${fmt} is saved as .${ext} (the packaged USD format)`;
  else if (ext === 'obj') note = 'OBJ keeps geometry only (no materials or textures)';
  else if (ext === 'stl') note = 'STL keeps geometry only (no colours or textures)';
  return { ext, note };
}

// a look's material that a file can carry (the rest — matcap, x-ray, toon… — saves the file's material)
const plain = (m) => m && (m.isMeshStandardMaterial || m.isMeshBasicMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial || m.isPointsMaterial || m.isLineBasicMaterial) && !m.wireframe;

function materialFor(o) {
  const shown = o.material, orig = o.userData.origMaterial ?? shown;
  const ok = Array.isArray(shown) ? shown.every(plain) : plain(shown);
  return ok ? shown : orig;
}

/** USDZ wants MeshStandardMaterial: keep colour, texture, opacity. */
function toStandard(m) {
  if (Array.isArray(m)) return m.map(toStandard);
  if (!m || m.isMeshStandardMaterial) return m;
  return new THREE.MeshStandardMaterial({
    name: m.name, color: m.color ? m.color.clone() : 0xffffff, map: m.map || null, transparent: m.transparent,
    opacity: m.opacity ?? 1, side: m.side, vertexColors: !!m.vertexColors, roughness: 0.8, metalness: 0,
  });
}

/** A copy of the model to write: only visible layers, without the app's own parts. */
function exportCopy(entry, ext) {
  const skip = (o) => !o.visible || o.userData.measure || o.userData.measurePart || o.userData.lookPart;
  const copy = (o) => {
    const c = o.clone(false);
    if (o.isMesh || o.isPoints || o.isLine) {
      c.material = materialFor(o);
      if (ext === 'usdz' && o.isMesh) c.material = toStandard(c.material);
      delete c.userData.origMaterial; delete c.userData.look;
    }
    for (const k of o.children) if (!skip(k)) c.add(copy(k));
    return c;
  };
  const root = copy(entry.inner);
  root.visible = true;
  root.updateMatrixWorld(true);
  return root;
}

async function write(root, ext, clips) {
  switch (ext) {
    case 'glb': case 'gltf': {
      const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
      // the model's top layers as the file's scene (no extra unnamed level), unless the root itself is moved
      const plainRoot = root.matrix.equals(new THREE.Matrix4()) && root.children.length;
      const input = plainRoot ? root.children : root;
      const run = (animations) => new GLTFExporter().parseAsync(input, { binary: ext === 'glb', animations, onlyVisible: true });
      let out;
      try { out = await run(clips || []); } catch (err) { if (!clips?.length) throw err; out = await run([]); } // a clip may target a deleted layer
      return ext === 'glb' ? out : JSON.stringify(out);
    }
    case 'obj': { const { OBJExporter } = await import('three/addons/exporters/OBJExporter.js'); return new OBJExporter().parse(root); }
    case 'stl': { const { STLExporter } = await import('three/addons/exporters/STLExporter.js'); return new STLExporter().parse(root, { binary: true }); }
    case 'ply': { const { PLYExporter } = await import('three/addons/exporters/PLYExporter.js'); return new PLYExporter().parse(root, null, { binary: true }); }
    case 'usdz': { const { USDZExporter } = await import('three/addons/exporters/USDZExporter.js'); return new USDZExporter().parseAsync(root); }
  }
  throw new Error(`Can't write .${ext}`);
}

/** Build the file for a model: { blob, name, ext, note }. */
export async function exportEntry(entry) {
  const fmt = entry.formats?.[0] || 'glb';
  const { ext, note } = saveFormat(fmt);
  const root = exportCopy(entry, ext);
  const data = await write(root, ext, entry.clips);
  const base = (entry.fileName || entry.name || 'model').replace(/\.[^./]+$/, '');
  return { blob: new Blob([data], { type: MIME[ext] }), name: `${base}.${ext}`, ext, note };
}

/** Ask where to save (Save dialog where the browser has one, else a download). false = cancelled. */
export async function saveBlob(blob, name, ext) {
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: `.${ext} file`, accept: { [MIME[ext]]: [`.${ext}`] } }] });
      const w = await h.createWritable();
      await w.write(blob); await w.close();
      return true;
    } catch (err) {
      if (err?.name === 'AbortError') return false;
      // no permission / unsupported type: fall back to a download
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return true;
}
