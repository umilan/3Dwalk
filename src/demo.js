// A small procedural two-storey house (metres) to try walking, jumping, stairs and the object tree.
import * as THREE from 'three';

export function buildDemoHouse() {
  const root = new THREE.Group();
  root.name = 'Demo house';
  const mat = (color, rough = 0.85) => new THREE.MeshStandardMaterial({ color, roughness: rough });
  const M = {
    ground: mat(0x6f8f5a), floor: mat(0xb8956a, 0.7), wall: mat(0xe9e4da), roof: mat(0x8a4b3a),
    stair: mat(0x9c7a54), wood: mat(0x7a5235, 0.6), fabric: mat(0x3f6f9f), glass: new THREE.MeshStandardMaterial({ color: 0x9fd3ff, transparent: true, opacity: 0.35, roughness: 0.1 }),
    metal: mat(0x9aa0a6, 0.4),
  };
  const box = (name, w, h, d, x, y, z, m, parent) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.name = name; mesh.position.set(x + w / 2, y + h / 2, z + d / 2);
    parent.add(mesh);
    return mesh;
  };
  const group = (name, parent = root) => { const g = new THREE.Group(); g.name = name; parent.add(g); return g; };

  // Site
  const site = group('Site');
  box('Ground', 40, 0.1, 40, -20, -0.1, -20, M.ground, site);
  box('Path', 1.4, 0.02, 12, -0.7, 0, 4, mat(0xa8a39a), site);

  // House footprint: x -5..5, z -4..4. Wall thickness 0.2, storey height 3.0 (2.7 clear + 0.3 slab).
  const W = 10, D = 8, T = 0.2, H = 2.7, S = 0.3;
  const x0 = -W / 2, z0 = -D / 2;
  const house = group('House');

  const storey = (label, y, withDoor) => {
    const g = group(label, house);
    const walls = group('Walls', g);
    // back wall (z0) and side walls
    box('Wall back', W, H, T, x0, y, z0, M.wall, walls);
    box('Wall left', T, H, D, x0, y, z0, M.wall, walls);
    box('Wall right', T, H, D, x0 + W - T, y, z0, M.wall, walls);
    // front wall with a door gap (1.0 m wide, 2.1 m high) and a window
    const fz = z0 + D - T;
    const doorX = -0.5;
    if (withDoor) {
      box('Wall front L', doorX - x0, H, T, x0, y, fz, M.wall, walls);
      box('Wall front R', x0 + W - (doorX + 1.0), H, T, doorX + 1.0, y, fz, M.wall, walls);
      box('Wall front above door', 1.0, H - 2.1, T, doorX, y + 2.1, fz, M.wall, walls);
    } else {
      box('Wall front L', 3, H, T, x0, y, fz, M.wall, walls);
      box('Wall front sill', 4, 0.9, T, x0 + 3, y, fz, M.wall, walls);
      box('Wall front lintel', 4, 0.5, T, x0 + 3, y + 2.2, fz, M.wall, walls);
      box('Window glass', 4, 1.3, 0.02, x0 + 3, y + 0.9, fz + T / 2, M.glass, walls).userData.noCollide = false;
      box('Wall front R', W - 7, H, T, x0 + 7, y, fz, M.wall, walls);
    }
    // interior partition with a doorway
    box('Wall interior A', 0.12, H, 3, 1.5, y, z0, M.wall, walls);
    box('Wall interior B', 0.12, H, D - 4.2, 1.5, y, z0 + 4.2, M.wall, walls);
    box('Wall interior lintel', 0.12, H - 2.1, 1.2, 1.5, y + 2.1, z0 + 3, M.wall, walls);
    return g;
  };

  const gf = storey('Ground floor', 0, true);
  box('Floor', W, 0.05, D, x0, 0, z0, M.floor, gf);
  const ff = storey('First floor', H + S, false);
  // first-floor slab with stairwell opening at x 3..4.6, z -3.8..0.2
  const slab = group('Slab', ff);
  const sy = H;
  box('Slab A', 3 - x0, S, D, x0, sy, z0, M.floor, slab);
  box('Slab B', x0 + W - 4.6, S, D, 4.6, sy, z0, M.floor, slab);
  box('Slab C', 1.6, S, D - 4.2, 3, sy, z0 + 4.2, M.floor, slab);

  // Stairs: 15 risers of 0.2 m, treads 0.27 m, along -z → going up towards the back
  const stairs = group('Stairs', gf);
  const rise = (H + S) / 15, tread = 0.27;
  for (let i = 0; i < 15; i++) {
    box(`Step ${i + 1}`, 1.5, rise * (i + 1), tread, 3.05, 0, z0 + 4.2 - (i + 1) * tread, M.stair, stairs);
  }
  // railing around the opening upstairs
  // (gap left open at the back so you can step off the top stair onto the landing)
  box('Railing', 0.05, 1.0, 3.0, 2.95, H + S, z0 + 1.2, M.metal, ff);
  box('Railing front', 1.65, 1.0, 0.05, 2.95, H + S, z0 + 4.2, M.metal, ff);

  // Roof
  const roof = group('Roof', house);
  box('Roof slab', W + 0.6, 0.3, D + 0.6, x0 - 0.3, 2 * (H + S) - S, z0 - 0.3, M.roof, roof);

  // Furniture
  const fur = group('Furniture', gf);
  const table = group('Table', fur);
  box('Table top', 1.6, 0.05, 0.9, -3.5, 0.72, -2.5, M.wood, table);
  for (const [dx, dz] of [[0, 0], [1.5, 0], [0, 0.8], [1.5, 0.8]]) box('Table leg', 0.06, 0.72, 0.06, -3.5 + dx, 0, -2.5 + dz, M.wood, table);
  for (let i = 0; i < 2; i++) {
    const ch = group(`Chair ${i + 1}`, fur);
    const cx = -3.2 + i * 0.9;
    box('Seat', 0.45, 0.05, 0.45, cx, 0.45, -1.4, M.wood, ch);
    box('Back', 0.45, 0.45, 0.05, cx, 0.5, -0.98, M.wood, ch);
    for (const [dx, dz] of [[0, 0], [0.4, 0], [0, 0.4], [0.4, 0.4]]) box('Chair leg', 0.04, 0.45, 0.04, cx + dx, 0, -1.4 + dz, M.wood, ch);
  }
  const sofa = group('Sofa', fur);
  box('Sofa base', 2.2, 0.45, 0.9, -4.6, 0, 1.6, M.fabric, sofa);
  box('Sofa back', 2.2, 0.85, 0.2, -4.6, 0, 2.5, M.fabric, sofa);
  const upFur = group('Furniture', ff);
  const bed = group('Bed', upFur);
  box('Bed frame', 1.6, 0.45, 2.1, -4.5, H + S, -3.6, M.wood, bed);
  box('Mattress', 1.5, 0.15, 2.0, -4.45, H + S + 0.45, -3.55, mat(0xf0f0f0), bed);

  // A few crates outside to jump on
  const crates = group('Crates', site);
  box('Crate', 1, 1, 1, 7, 0, 6, M.wood, crates);
  box('Crate', 1, 1, 1, 8.2, 0, 6, M.wood, crates);
  box('Crate', 1, 1, 1, 7.6, 1, 6, M.wood, crates);

  return root;
}
