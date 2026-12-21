// A mesh's shape as one value, for undo: its attributes, index, material groups and polygons (quads, larger
// faces). Taking a state copies no arrays — edits make new attributes, so the old ones stay as they were.
// Used by every mesh-edit operation that changes the topology (extrude, inset, bevel, draw).

/** The geometry's current shape. */
export function geomState(geom) {
  return { attrs: { ...geom.attributes }, index: geom.index, groups: geom.groups.map((g) => ({ ...g })), quads: geom.userData.quads, ngons: geom.userData.ngons };
}

/** Put a shape from geomState back (the caller then tells mesh edit: vs.changed(geom)). */
export function setGeomState(geom, s) {
  for (const name of Object.keys(geom.attributes)) if (!(name in s.attrs)) geom.deleteAttribute(name);
  for (const [name, at] of Object.entries(s.attrs)) geom.setAttribute(name, at);
  geom.setIndex(s.index);
  geom.clearGroups(); for (const g of s.groups) geom.addGroup(g.start, g.count, g.materialIndex);
  if (s.quads) geom.userData.quads = s.quads; else delete geom.userData.quads;
  if (s.ngons) geom.userData.ngons = s.ngons; else delete geom.userData.ngons;
}
