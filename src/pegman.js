// "Pegman": drag the little figure from the toolbar onto the model to start walking there
// (like Street View in Google Maps). A tap on the button arms it; the next tap on the model drops it.
import * as THREE from 'three';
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

    // 3D preview of where you'd stand, at real scale (1.8 m capsule + ring)
    const mat = new THREE.MeshBasicMaterial({ color: 0xffbf47, transparent: true, opacity: 0.45, depthTest: false });
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffbf47, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthTest: false });
    this.marker = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 1.2, 4, 12), mat);
    body.position.y = 0.9;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.35, 0.5, 32), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
    this.marker.add(body, ring);
    this.marker.traverse((o) => { o.renderOrder = 997; });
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
    if (this.target) this.marker.position.copy(this.target);
    this.ghost.classList.toggle('ok', !!this.target);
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
      // simple tap/click on the button: arm it, the next click on the model drops the figure
      this.setArmed(!this.armed);
      this.marker.visible = false;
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
    app.toast(`Walking — eye height ${settings.eyeHeight.toFixed(2)} m`, '', 1500);
  }
}
