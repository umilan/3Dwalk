// Projects: a project is one scene — what you opened, added and changed, with its view. Every drop, Open files…
// and New file starts a new project; the one that was open is put aside (its files stay in IndexedDB, its edits and
// view in localStorage — the same pieces the autosave keeps) and listed under Recent projects (☰ menu and the start
// screen), from where it opens again as you left it. Import into this scene… (☰) adds files to the open project.
// Needs the autosave (Settings) — without it nothing is kept in the browser.
import { settings } from './settings.js';
import { archivedProjects, PROJECTS_KEY, STATE_KEY_NAME, idbGet, idbPut } from './session.js';

const MAX = 12; // projects kept aside; the oldest is forgotten (and its stored files freed on the next save)

function store(list) {
  try { localStorage.setItem(PROJECTS_KEY, JSON.stringify(list.slice(0, MAX))); return true; } catch { return false; }
}

export class Projects {
  constructor(app) { this.app = app; }

  /** The projects put aside, newest first: [{ id, name, updated }]. */
  list() { return archivedProjects(); }

  /** The open project's name: the file opened (or the first of them), else Scene. */
  nameOf() {
    const es = this.app.models.entries;
    const files = es.filter((e) => e.source?.kind !== 'scene');
    return files.length ? files[0].name + (files.length > 1 ? ` + ${files.length - 1}` : '') : 'Scene';
  }

  /** Put the open project aside (before another one replaces it). Returns true if it was kept. */
  async archive() {
    const app = this.app, s = app.session;
    if (!settings.restoreLast || !app.models.entries.length) return false;
    s.saveStateNow();
    await s.saveSources(); // its files stored now, not 400 ms later
    const sources = await idbGet('sources').catch(() => null);
    if (!sources?.length) return false;
    let state = {};
    try { state = JSON.parse(localStorage.getItem(STATE_KEY_NAME) || '{}'); } catch { /* ignore */ }
    const list = this.list();
    list.unshift({ id: `p${Date.now().toString(36)}`, name: this.nameOf(), updated: Date.now(), sources, state });
    return store(list);
  }

  /** Close the open project without keeping a history of it (after archive()). */
  clear() {
    const app = this.app;
    if (app.meshEdit) app.exitMeshEdit();
    app.setTool(null);
    app.tree.setSelection([], null);
    for (const u of app.undoStack || []) u.drop?.(); // deleted models' memory
    app.undoStack = []; app.redoStack = [];
    for (const e of [...app.models.entries]) app.models.remove(e);
    app.models.entries = [];
    app.blankProject = false;
    app.syncUndoButtons();
  }

  /** Start a new project: the open one is put aside first. */
  async startNew() {
    const kept = await this.archive();
    this.clear();
    return kept;
  }

  /** Open a project that was put aside (the open one is put aside in its place). */
  async open(id) {
    const app = this.app;
    const p = this.list().find((x) => x.id === id);
    if (!p) return false;
    await this.archive();
    store(this.list().filter((x) => x.id !== id));
    this.clear();
    try {
      await idbPut('sources', p.sources);
      localStorage.setItem(STATE_KEY_NAME, JSON.stringify(p.state || {}));
    } catch { app.toast('Could not open the project (browser storage)', 'warn'); return false; }
    const ok = await app.session.restore('sources');
    if (!ok) app.toast(`Could not open ${p.name} — its files are no longer in this browser`, 'warn', 3500);
    app.tree.render(); app.renderDesign(); app.updateHud();
    return ok;
  }

  /** Forget a project put aside. */
  forget(id) { store(this.list().filter((x) => x.id !== id)); }
}

/** "3 min ago", "yesterday", or a date. */
export function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 172800) return 'yesterday';
  return new Date(t).toLocaleDateString();
}
