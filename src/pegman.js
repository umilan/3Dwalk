// "Pegman": drag the little figure from the view controls onto the model to start walking there
// (like Street View in Google Maps). A click on it starts walking from where you are; while walking, a click leaves.
import * as THREE from 'three';
import { formatLen } from './scale.js';
import { icon } from './icons.js';
import { settings } from './settings.js';

export class Pegman {
  constructor(app, button) {
    this.app = app;
    this.button = button;
    this.armed = false;
    this.dragging = false;

    // floating icon that follows the pointer
    this.ghost = document.createElement('div');
    this.ghost.className = 'pegman-ghost';
    this.ghost.innerHTML = icon('pegman');
    this.ghost.hidden = true;
    document.getElementById('app').appendChild(this.ghost);

    // Drop preview: a beam of light from the sky down to the spot, and a small target circle there.
    const col = 0xffbf47;
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true).translate(0, 0.5, 0);
    const pos = beamGeo.attributes.position;
    const rgba = new Float32Array(pos.count * 4);
    const c = new THREE.Color(col);
    for (let i = 0; i < pos.count; i++) rgba.set([c.r, c.g, c.b, pos.getY(i) > 0.5 ? 0 : 0.9], i * 4); // fades out upwards
    beamGeo.setAttribute('color', new THREE.BufferAttribute(rgba, 4));
    const noDepth = { transparent: true, depthTest: false, depthWrite: false };
    this.beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ vertexColors: true, ...noDepth }));
    this.target3d = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.75, 1, 40), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, ...noDepth }));
    const ringShadow = new THREE.Mesh(new THREE.RingGeometry(0.6, 1.15, 40), new THREE.MeshBasicMaterial({ color: 0x000000, opacity: 0.35, side: THREE.DoubleSide, ...noDepth }));
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.22, 20), new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, ...noDepth }));
    ringShadow.renderOrder = 997; ring.renderOrder = 998; dot.renderOrder = 998; this.beam.renderOrder = 996;
    this.target3d.add(ringShadow, ring, dot);
    this.target3d.rotation.x = -Math.PI / 2;
    this.marker = new THREE.Group();
    this.marker.add(this.beam, this.target3d);
    this.marker.visible = false;
    app.viewer.helpers.add(this.marker);
    this.target = null;

    button.addEventListener('pointerdown', (e) => this.start(e));
    this.onMove = (e) => this.move(e);
    this.onUp = (e) => this.end(e);
  }

  start(e) {
    if (!this.app.models.entries.length) { this.app.toast('Load a model first'); return; }
    e.preventDefault();
    this.dragging = true;
    this.downAt = { x: e.clientX, y: e.clientY };
    this.moved = false;
    this.ghost.hidden = false;
    this.placeGhost(e);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
  }

  placeGhost(e) {
    this.ghost.style.left = `${e.clientX}px`;
    this.ghost.style.top = `${e.clientY}px`;
  }

  move(e) {
    if (!this.dragging) return;
    if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 8) this.moved = true;
    this.placeGhost(e);
    this.updateTarget(e);
  }

  /** Find the drop point under the pointer and show the preview there. */
  updateTarget(e) {
    const canvas = this.app.viewer.renderer.domElement;
    const overCanvas = document.elementFromPoint(e.clientX, e.clientY) === canvas;
    this.target = overCanvas ? this.findStandPoint(e) : null;
    this.marker.visible = !!this.target;
    if (this.target) this.placeMarker(this.target);
    this.ghost.classList.toggle('ok', !!this.target);
  }

  /** Put the beam + target at `p`, sized in screen pixels so they look the same at any zoom. */
  placeMarker(p) {
    const cam = this.app.viewer.camera;
    const h = this.app.viewer.renderer.domElement.clientHeight || 1;
    const dist = cam.position.distanceTo(p);
    const px = (2 * dist * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / h; // world size of one pixel
    this.marker.position.copy(p);
    const height = Math.max(dist * 1.5, 50);
    this.beam.scale.set(1.5 * px, height, 1.5 * px);
    this.target3d.position.y = 0.01 * px;
    this.target3d.scale.setScalar(12 * px);
  }

  /** Raycast at the pointer and work out where the player's feet would go. */
  findStandPoint(pos) {
    const app = this.app;
    const hit = app.pick(pos);
    if (!hit) return null;
    const player = app.player;
    let feet = hit.point.clone();
    // Dropped on a wall or a steep surface: step back towards the camera and look for the floor.
    const n = hit.normal;
    if (n && Math.abs(n.y) < 0.6) {
      const back = app.viewer.camera.position.clone().sub(hit.point).setY(0).normalize().multiplyScalar(player.radius + 0.1);
      feet.add(back);
      const floor = player.probeFloor(app.collider, feet, 0.5, 50);
      if (floor != null) feet.y = floor;
    }
    // Push the capsule out of nearby geometry so we don't start inside a wall.
    if (app.collider) player.resolve(app.collider, feet, feet);
    return feet;
  }

  end(e) {
    if (!this.dragging) return;
    this.dragging = false;
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
    this.ghost.hidden = true;
    if (!this.moved) {
      // a click on the figure: walk from where you are (standing on the floor under the camera)
      this.marker.visible = false;
      const app = this.app;
      if (!app.mode.orbit) { app.setMode('orbit'); return; } // (lit while walking or flying: a tap leaves, like Esc)
      if (!app.brushTool) app.setTool(null);
      app.setMode('walk');
      app.toast(`Walking — eye height ${formatLen(app.eyeHeight)} · hold ${app.isTouch ? 'Jump' : 'Space'} to fly`, '', 1800);
      return;
    }
    this.updateTarget(e);
    this.marker.visible = false;
    if (this.target) this.drop(this.target);
    else this.app.toast('Drop the figure on the model to walk there', '', 2000);
  }

  setArmed(on) {
    this.armed = on;
    this.button.classList.toggle('on', on);
    if (on) this.app.toast(`${this.app.isTouch ? 'Tap' : 'Click'} on the model where you want to stand`, '', 2500);
    this.app.updateHud();
  }

  /** Called by the app for a click on the canvas while armed. */
  dropAt(pos) {
    const feet = this.findStandPoint(pos);
    this.setArmed(false);
    if (feet) this.drop(feet); else this.app.toast('Nothing there', '', 1200);
  }

  drop(feet) {
    const app = this.app;
    const cam = app.viewer.camera;
    // look the way the camera was looking (horizontal), like Street View
    const dir = cam.getWorldDirection(new THREE.Vector3()).setY(0);
    if (app.mode.orbit) app.setOrbit(false);
    app.mode.fly = false; app.mode.noclip = false;
    app.player.place(feet);
    app.eyeY = null;
    if (dir.lengthSq() > 1e-6) {
      dir.normalize();
      app.yaw = Math.atan2(-dir.x, -dir.z);
    }
    app.pitch = 0; app.gyroYaw = 0;
    // a sensible walking speed again (no carry-over from orbit/flying around)
    app.speedMult = 1;
    app.updateHud();
    app.toast(`Walking — eye height ${formatLen(app.eyeHeight)}`, '', 1500);
  }
}
