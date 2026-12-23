// Remembers the last loaded model(s), their adjustments and the viewpoint between visits.
// Model files go to IndexedDB (they can be large); the small state goes to localStorage.
import * as THREE from 'three';
import { duplicateNode } from './duplicate.js';
import { makePrimitive, buildPrimitive, primParams, flipGeometry } from './primitives.js';
import { settings } from './settings.js';
import { serializeLooks } from './looks.js';
import { movedPaths } from './gizmo.js';
import { linkMirror, unlinkMirror, makeMirrorPlane } from './objsym.js';
import { replayBool, replayCut } from './boolean.js';
import { registerBoolGroup, replayBoolApply } from './boollive.js';

const DB_NAME = '3dwalk';
const STORE = 'kv';
const STATE_KEY = '3dwalk.state.v1';
const RECENT_KEY = '3dwalk.recent.v1'; // the last models after you closed them, for "Reopen" on the start screen
export const PROJECTS_KEY = '3dwalk.projects.v1'; // projects put aside (projects.js): [{ id, name, updated, sources, state }]
export const STATE_KEY_NAME = STATE_KEY;

/** The projects put aside (newest first). */
export function archivedProjects() {
  try { return JSON.parse(localStorage.getItem(PROJECTS_KEY) || '[]'); } catch { return []; }
}

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB not available')); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const req = fn(store);
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}
export const idbGet = (k) => tx('readonly', (s) => s.get(k));
export const idbPut = (k, v) => tx('readwrite', (s) => s.put(v, k));
export const idbDel = (k) => tx('readwrite', (s) => s.delete(k));
export const idbKeys = () => tx('readonly', (s) => s.getAllKeys());

/** The stored mesh shapes (meshsave.js) the open session or Reopen still refers to. */
export function referencedGeoKeys() {
  const keys = new Set();
  const states = [STATE_KEY, RECENT_KEY].map((k) => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } });
  for (const p of archivedProjects()) states.push(p.state || {});
  for (const st of states) for (const e of st.entries || []) for (const g of e.geos || []) keys.add(g.key);
  return keys;
}

let nextSourceId = Date.now();
export const newSourceId = () => String(nextSourceId++);

/** Paths (child indices from the entry's inner group) of hidden nodes. */
function hiddenPaths(entry) {
  const out = [];
  const walk = (o, path) => {
    o.children.forEach((c, i) => {
      if (c.userData.measure || c.userData.lookPart) return; // measurements are saved separately (with their own visibility)
      const p = path ? `${path}/${i}` : String(i);
      if (!c.visible) out.push(p);
      walk(c, p);
    });
  };
  walk(entry.inner, '');
  return out;
}

/**
 * Layer edits made in the app, replayed in the same order (paths taken at the time): a path string is a deleted
 * layer, { dup: path } a duplicated one (⌘D: the copy goes right after it), { prim } an added primitive,
 * { grp: parent, i, name } a new group (⌘G), { mv: path, to: parent, i, m } a layer moved in Layers (drag, ⌘G, ⌘⇧G),
 * { ren: path, name } a renamed layer, { pp: path, p } a shape's new parameters (Parametric shape),
 * { flip: path } a mesh's normals flipped (Material → Flip normals).
 */
export function applyDeletedPaths(entry, paths = []) {
  const at = (path) => { let o = entry.inner; if (path) for (const i of String(path).split('/')) { o = o?.children[+i]; if (!o) break; } return o || null; };
  const insert = (par, o, i) => { par.add(o); par.children.splice(par.children.indexOf(o), 1); par.children.splice(Math.min(i ?? par.children.length, par.children.length), 0, o); };
  for (const p of paths) {
    if (p?.grp != null) { // Group (⌘G): a new, empty group at its place (the layers go into it with the moves after it)
      const par = at(p.grp);
      if (!par) continue;
      const g = new THREE.Group();
      g.name = p.name || 'Group';
      insert(par, g, p.i);
      entry.deleted.push(p);
      continue;
    }
    if (p?.ren != null) { // renamed in Layers
      const o = at(p.ren);
      if (o && o !== entry.inner) { o.name = p.name; entry.deleted.push(p); }
      continue;
    }
    if (p?.mv != null) { // a layer dragged to another place in Layers (or into / out of a group), with its new transform
      const o = at(p.mv), par = at(p.to);
      if (!o || !par || o === entry.inner || o === par) continue;
      let inside = false;
      for (let x = par; x; x = x.parent) if (x === o) inside = true;
      if (inside) continue;
      o.parent.remove(o);
      insert(par, o, p.i);
      if (p.m) new THREE.Matrix4().fromArray(p.m).decompose(o.position, o.quaternion, o.scale);
      entry.deleted.push(p);
      continue;
    }
    if (p?.symp != null) { // Symmetry: the mirror plane layer of a live copy (its place comes with the moves)
      const par = at(p.symp);
      if (!par) continue;
      const pl = makeMirrorPlane(p.kind, p.size, p.ax);
      if (p.name) pl.name = p.name;
      insert(par, pl, p.i);
      pl.userData.moved = true;
      pl.userData.symOp = p; // its later shape changes go into this step
      entry.deleted.push(p);
      continue;
    }
    if (p?.sym != null) { // Actions → Symmetry: a live mirror copy (or its unlink)
      const o = at(p.sym);
      if (!o) continue;
      if (p.off) unlinkMirror(o);
      else if (p.plane != null) { o.visible = false; o.userData.symGhost = true; } // (v0.305: a copy layer; the Symmetry group makes its own now)
      else {
        const src = at(p.src);
        if (!src) continue;
        const a = [], b = [];
        src.traverse((x) => { if (x.isMesh) a.push(x); });
        o.traverse((x) => { if (x.isMesh) b.push(x); });
        if (a.length === b.length) b.forEach((m, k) => { m.geometry = a[k].geometry; });
        linkMirror(o, src, new THREE.Matrix4().fromArray(p.m), p.plane != null ? at(p.plane) : null); // follows its mirror plane layer
      }
      entry.deleted.push(p);
      continue;
    }
    if (p?.bool != null) { if (replayBool(p, at)) entry.deleted.push(p); continue; } // Actions → Boolean: worked out again
    if (p?.boolg != null) { const g = at(p.boolg); if (g) { registerBoolGroup(g, p); entry.deleted.push(p); } continue; } // a live Boolean group
    if (p?.boolApply != null) { if (replayBoolApply(p, at)) entry.deleted.push(p); continue; } // its Apply
    if (p?.cut != null) { if (replayCut(p, at)) entry.deleted.push(p); continue; } // Actions → Cut
    if (p?.flip != null) { // Material → Flip normals: the mesh's faces turned inside out (on its own copy of the geometry)
      const o = at(p.flip);
      if (!o?.isMesh || !o.geometry) continue;
      o.geometry = o.geometry.clone();
      flipGeometry(o.geometry);
      entry.deleted.push(p);
      continue;
    }
    if (p?.pp != null) { // Selection → Parametric shape: the shape rebuilt from its parameters
      const o = at(p.pp);
      const g = o?.isMesh && o.userData.prim && buildPrimitive(o.userData.prim, p.p);
      if (!g) continue;
      o.geometry.dispose();
      o.geometry = g;
      o.userData.primParams = primParams(o.userData.prim, p.p);
      entry.deleted.push(p);
      continue;
    }
    if (p?.prim) { // Add: a primitive, at its place in Layers
      let par = entry.inner;
      if (p.at) for (const i of p.at.split('/')) { par = par?.children[+i]; if (!par) break; }
      const m = par && makePrimitive(p.prim, p.v ? undefined : { v: 0 }); // before v0.290: the old defaults (1 segment)
      if (!m) continue;
      m.name = p.name || m.name;
      new THREE.Matrix4().fromArray(p.m).decompose(m.position, m.quaternion, m.scale);
      par.add(m);
      par.children.splice(par.children.indexOf(m), 1);
      par.children.splice(Math.min(p.i ?? par.children.length, par.children.length), 0, m);
      entry.deleted.push(p);
      continue;
    }
    const path = typeof p === 'string' ? p : p?.dup;
    if (typeof path !== 'string') continue;
    let o = entry.inner;
    for (const i of path.split('/')) { o = o?.children[+i]; if (!o) break; }
    if (!o || o === entry.inner) continue;
    if (typeof p === 'string') { o.parent.remove(o); entry.deleted.push(p); }
    else if (duplicateNode(o)) entry.deleted.push({ dup: path });
  }
}

/** Paths of locked layers (Layers → lock: not selectable in the view). */
function lockedPaths(entry) {
  const out = [];
  const walk = (o, path) => {
    o.children.forEach((c, i) => {
      if (c.userData.measure || c.userData.lookPart) return;
      const p = path ? `${path}/${i}` : String(i);
      if (c.userData.locked) out.push(p);
      walk(c, p);
    });
  };
  walk(entry.inner, '');
  return out;
}

export function applyLockedPaths(entry, paths = []) {
  for (const p of paths) {
    let o = entry.inner;
    for (const i of p.split('/')) { o = o?.children[+i]; if (!o) break; }
    if (o && o !== entry.inner) o.userData.locked = true;
  }
}

export function applyHiddenPaths(entry, paths = []) {
  for (const p of paths) {
    let o = entry.inner;
    for (const i of p.split('/')) { o = o?.children[+i]; if (!o) break; }
    if (o) o.visible = false;
  }
}

export class Session {
  constructor(app) {
    this.app = app;
    this.restoring = false;
    this.lastView = '';
    // remember the viewpoint now and then, and when the page is hidden/closed
    setInterval(() => this.saveView(), 1500);
    const flush = () => { this.saveView(); this.saveStateNow(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
  }

  // ---------------------------------------------------------------- saving
  /** Models were added/removed/changed. */
  changed() {
    if (this.restoring) return;
    clearTimeout(this._srcTimer);
    this._srcTimer = setTimeout(() => this.saveSources(), 400);
    this.saveState();
  }

  async saveSources() {
    if (this.restoring) return;
    const entries = this.app.models.entries;
    const sources = entries.map((e) => e.source).filter(Boolean);
    try {
      if (!settings.restoreLast) { await this.clearStored(); return; }
      for (const s of sources) {
        if (s.kind === 'files' && !s.stored) {
          try {
            await idbPut(`src:${s.id}`, s.files.map((f) => ({ path: f.path, file: f.file })));
            s.stored = true;
          } catch (err) {
            console.warn(err);
            s.tooBig = true;
            this.app.toast('This model is too large to remember for next time (browser storage full)', 'warn', 5000);
          }
        }
      }
      const list = sources.filter((s) => !s.tooBig).map((s) => ({ id: s.id, kind: s.kind, url: s.url, name: s.name }));
      // everything closed: keep what was open as "recent", so the start screen can reopen it
      let recent = (await idbGet('recent')) || [];
      if (!list.length) {
        const prev = (await idbGet('sources')) || [];
        if (prev.length) {
          recent = prev;
          await idbPut('recent', prev);
          try { localStorage.setItem(RECENT_KEY, localStorage.getItem(STATE_KEY) || '{}'); } catch { /* ignore */ }
        }
      } else if (recent.length) {
        recent = [];
        await idbDel('recent');
        try { localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
      }
      await idbPut('sources', list);
      this.app.updateReopen?.();
      // drop stored files that are no longer loaded (or reopenable)
      const keep = new Set([...list, ...recent, ...archivedProjects().flatMap((p) => p.sources || [])].map((s) => `src:${s.id}`));
      for (const k of await idbKeys()) if (String(k).startsWith('src:') && !keep.has(k)) await idbDel(k);
    } catch (err) {
      console.warn('FreeDee: could not save session', err);
    }
  }

  async clearStored() {
    try {
      for (const k of await idbKeys()) await idbDel(k);
    } catch { /* ignore */ }
    try { localStorage.removeItem(STATE_KEY); localStorage.removeItem(RECENT_KEY); } catch { /* ignore */ }
  }

  /** What "Reopen" on the start screen would load: the open session, else the models closed last. */
  async reopenable() {
    if (!settings.restoreLast) return null;
    try {
      const cur = await idbGet('sources');
      if (cur?.length) return { key: 'sources', sources: cur };
      const rec = await idbGet('recent');
      if (rec?.length) return { key: 'recent', sources: rec };
    } catch { /* no storage */ }
    return null;
  }

  saveState() {
    if (this.restoring) return;
    clearTimeout(this._stTimer);
    this._stTimer = setTimeout(() => this.saveStateNow(), 300);
  }

  saveStateNow() {
    if (this.restoring || !settings.restoreLast) return;
    if (!this.app.models.entries.length) return; // keep the last models' adjustments for Reopen
    const entries = this.app.models.entries.map((e) => ({
      id: e.source?.id, mpu: e.mpu, userScale: e.userScale, upAxis: e.upAxis,
      name: e.name, flat: !!e.flat, place: e.place?.toArray(), visible: e.wrapper.visible, hidden: hiddenPaths(e), locked: lockedPaths(e), fileLocked: !!e.wrapper.userData.locked, deleted: e.deleted || [], moved: movedPaths(e), measures: this.app.measure.serialize(e), notes: this.app.annotate?.serialize(e) || [], looks: serializeLooks(e), geos: this.app.meshSave?.list(e) || [],
    }));
    const prev = this.readState();
    const project = this.app.projectTree?.() || [];
    try { localStorage.setItem(STATE_KEY, JSON.stringify({ ...prev, entries, project })); } catch { /* full/private */ }
  }

  viewState() {
    const app = this.app;
    const cam = app.viewer.camera;
    return {
      mode: app.mode.orbit ? 'orbit' : app.mode.noclip ? 'noclip' : app.mode.fly ? 'fly' : 'walk',
      feet: app.player.feet.toArray(), yaw: app.yaw, pitch: app.pitch,
      cam: cam.position.toArray(), target: app.orbit.target.toArray(), speed: app.speedMult, person: app.personScale,
    };
  }

  saveView() {
    if (this.restoring || !settings.restoreLast || !this.app.models.entries.length) return;
    const v = this.viewState();
    const s = JSON.stringify(v);
    if (s === this.lastView) return;
    this.lastView = s;
    const prev = this.readState();
    try { localStorage.setItem(STATE_KEY, JSON.stringify({ ...prev, view: v })); } catch { /* ignore */ }
  }

  readState() {
    try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); } catch { return {}; }
  }

  // ---------------------------------------------------------------- restoring
  /** Reload the last session. Returns true if something was restored. */
  async restore(key = 'sources') {
    if (!settings.restoreLast) return false;
    let sources;
    try { sources = await idbGet(key); } catch { return false; }
    if (!sources?.length) return false;
    let state = this.readState();
    if (key === 'recent') { try { state = JSON.parse(localStorage.getItem(RECENT_KEY) || '{}'); } catch { state = {}; } }
    const states = new Map((state.entries || []).map((e) => [e.id, e]));
    const app = this.app;
    this.restoring = true;
    let ok = 0;
    try {
      for (const s of sources) {
        const opts = { keep: ok > 0, state: states.get(s.id), source: s, quiet: true };
        if (s.kind === 'demo') { await app.loadDemo(opts); ok++; continue; }
        if (s.kind === 'scene') { await app.newScene(opts); ok++; continue; }
        if (s.kind === 'url') { if (await app.loadUrls([s.url], opts)) ok++; continue; }
        if (s.kind === 'files') {
          const files = await idbGet(`src:${s.id}`);
          if (!files?.length) continue;
          if (await app.loadFiles(files, { ...opts, source: { ...s, files, stored: true } })) ok++;
        }
      }
    } finally {
      this.restoring = false;
    }
    if (!ok) return false;
    app.applyProjectTree?.(state.project); // groups of models (⌘G on models) and the order of the top level
    if (state.view) app.applyView(state.view);
    // the app always opens with the Select tool; a saved walk/fly view keeps its camera position
    app.enterSelectMode(!state.view);
    app.toast(`Restored your last session (${sources.map((s) => s.name).join(', ')})`, '', 3500);
    this.saveSources();
    return true;
  }
}
