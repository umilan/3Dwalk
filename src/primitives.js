// Add (toolbar): 3D primitives, 1 m in size, standing on their base (pivot at the bottom centre).
import * as THREE from 'three';

/** [kind, label, icon] — the order of the Add menu. */
export const PRIMITIVES = [
  ['cube', 'Cube', 'primCube'],
  ['sphere', 'Sphere', 'primSphere'],
  ['cylinder', 'Cylinder', 'primCylinder'],
  ['cone', 'Cone', 'primCone'],
  ['pyramid', 'Pyramid', 'primPyramid'],
  ['torus', 'Torus', 'primTorus'],
  ['capsule', 'Capsule', 'primCapsule'],
  ['plane', 'Plane', 'primPlane'],
];

function geometry(kind) {
  switch (kind) {
    case 'cube': return new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    case 'sphere': return new THREE.SphereGeometry(0.5, 48, 24).translate(0, 0.5, 0);
    case 'cylinder': return new THREE.CylinderGeometry(0.5, 0.5, 1, 48).translate(0, 0.5, 0);
    case 'cone': return new THREE.ConeGeometry(0.5, 1, 48).translate(0, 0.5, 0);
    case 'pyramid': return new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0).toNonIndexed();
    case 'torus': return new THREE.TorusGeometry(0.375, 0.125, 24, 64).rotateX(-Math.PI / 2).translate(0, 0.125, 0);
    case 'capsule': return new THREE.CapsuleGeometry(0.25, 0.5, 8, 32).translate(0, 0.5, 0);
    case 'plane': return new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    default: return null;
  }
}

/** A new primitive mesh (its own grey material), or null for an unknown kind. */
export function makePrimitive(kind) {
  const g = geometry(kind);
  if (!g) return null;
  if (kind === 'pyramid') g.computeVertexNormals(); // flat sides
  const label = PRIMITIVES.find((p) => p[0] === kind)[1];
  const mat = new THREE.MeshStandardMaterial({ color: 0xd9d9d9, roughness: 0.8, metalness: 0, side: kind === 'plane' ? THREE.DoubleSide : THREE.FrontSide });
  mat.name = label;
  const m = new THREE.Mesh(g, mat);
  m.name = label;
  m.userData.prim = kind;
  m.castShadow = m.receiveShadow = true;
  return m;
}
