// Small inline SVG icon set (stroke icons, 24×24).
const P = {
  save: '<path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 19h14"/>',
  open: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13l3-3 3 3"/>',
  models: '<path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  tree: '<path d="M4 4h6v4H4zM14 10h6v4h-6zM14 17h6v4h-6z"/><path d="M7 8v11h7M7 12h7"/>',
  measure: '<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
  orbit: '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="4"/>',
  // mode icons (bottom bar, outline): edit = pointing hand, walk = walking person, fly = airplane
  modeEdit: '<path d="M9 14.5V4.2a1.5 1.5 0 0 1 3 0V11M12 10.6V9.7a1.5 1.5 0 0 1 3 0v1.4M15 11.1v-.3a1.5 1.5 0 0 1 3 0v.9M18 11.7a1.5 1.5 0 0 1 3 0V16a6 6 0 0 1-6 6h-2.2a4 4 0 0 1-3.2-1.6L5.2 15.4a1.6 1.6 0 0 1 2.4-2.1L9 14.5"/>',
  modeWalk: '<circle cx="13.2" cy="3.8" r="1.9"/><path d="M12.4 8.2 10.6 14.6 8 21M10.6 14.6l2.6 2.6.9 3.8M12.4 8.2 15 11.2l2.4.9M12.4 8.2 9.4 10l-1 3"/>',
  modeFly: '<path transform="rotate(45 12 12)" d="M12 2.5c.9 0 1.4.8 1.4 1.8V9l7.6 4.4v1.9l-7.6-2.4v5.2l2.6 1.8v1.4L12 20.4l-4 .9v-1.4l2.6-1.8v-5.2L3 15.3v-1.9L10.6 9V4.3c0-1 .5-1.8 1.4-1.8z"/>',
  fly: '<path d="M2 16l20-8-6 12-3-5z"/><path d="m13 15-2 5"/>',
  walk: '<circle cx="13" cy="4" r="2"/><path d="m9 21 3-7 3 3v4M7 11l3-4 4 1 3 3M12 14l-2-4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.5"/>',
  levelUp: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/>',
  cube: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="8.5" y="8.5" width="7" height="7" rx="1"/>',
  // layers panel: a stack of three sheets
  panelLeft: '<path d="M12 3.5l8.5 4.25L12 12 3.5 7.75z"/><path d="M3.5 12L12 16.25 20.5 12"/><path d="M3.5 16.25L12 20.5l8.5-4.25"/>',
  // properties panel: three upright sliders
  panelRight: '<path d="M5.5 3v9.25M5.5 17.75V21M12 3v2.75M12 11.25V21M18.5 3v9.25M18.5 17.75V21"/><circle cx="5.5" cy="15" r="2.75"/><circle cx="12" cy="8.5" r="2.75"/><circle cx="18.5" cy="15" r="2.75"/>',
  expandAll: '<path d="m8 9 4-4 4 4M8 15l4 4 4-4"/>',
  collapseAll: '<path d="m8 5 4 4 4-4M8 19l4-4 4 4"/>',
  fullscreen: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  collapseUp: '<path d="m7 14 5-5 5 5"/>',
  viewCtrls: '<rect x="8" y="3" width="8" height="18" rx="3"/><path d="M12 7v4M10 9h4M10 15h4"/>',
  filter: '<path d="M4 5h16l-6 7.5V19l-4-2v-4.5z"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
  // paint: a spray can
  brush: '<rect x="6" y="9" width="8" height="12" rx="1.5"/><path d="M8 9V6.5h4V9M10 6.5V4.5h2.5"/><path d="M17 5h.01M19.5 3.5h.01M19.5 6.5h.01M21.5 5h.01" stroke-width="2.4"/>',
  // simplify: a dense mesh corner thinning out into a big triangle
  simplify: '<path d="M3 20 12 4l9 16z"/><path d="M7.5 12h3M5.3 16h6M8.2 16 6.5 12.7M9 12l-.8 4"/>',
  // select points: a dashed marquee around three vertices
  // Select area (objects): a dashed box with a pointer
  osel: '<path d="M3 7V5a2 2 0 0 1 2-2h2M11 3h2M17 3h2a2 2 0 0 1 2 2v2M3 13v-2M7 21H5a2 2 0 0 1-2-2v-2M11 21h1"/><path d="m13 13 8 3-3.5 1.5L16 21z"/>',
  vsel: '<path d="M3 7V5a2 2 0 0 1 2-2h2M11 3h2M17 3h2a2 2 0 0 1 2 2v2M21 11v2M21 17v2a2 2 0 0 1-2 2h-2M13 21h-2M7 21H5a2 2 0 0 1-2-2v-2M3 13v-2"/><circle cx="8.5" cy="15" r="1.5"/><circle cx="15.5" cy="15.5" r="1.5"/><circle cx="12" cy="8.5" r="1.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  warn: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  eyedropper: '<path d="m14 6 4 4"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L17 9l1 1-1.5 1.5-5-5L13 5l1 1z"/><path d="m12.5 7.5-7 7L4 19l4.5-1.5 7-7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 3.8v3.4h3.4"/>',
  caret: '<path d="m7 10 5 5 5-5"/>',
  // material field: linked to a material other objects use too / its own material
  link: '<path d="M10 13.5a4 4 0 0 0 5.7.3l2.8-2.8a4 4 0 0 0-5.7-5.7l-1.3 1.3"/><path d="M14 10.5a4 4 0 0 0-5.7-.3L5.5 13a4 4 0 0 0 5.7 5.7l1.3-1.3"/>',
  unlink: '<path d="M14.5 8.2 15.8 7a2.6 2.6 0 0 1 3.7 3.7l-1.6 1.6M9.5 15.8 8.2 17a2.6 2.6 0 0 1-3.7-3.7l1.6-1.6"/><path d="M8 3.5V6M3.5 8H6M16 20.5V18M20.5 16H18"/>',
  // object-tree type icons
  tFile: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/><path d="m9 13 3-1.6 3 1.6v3.4L12 18l-3-1.6z"/>',
  tFolder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  tMesh: '<path d="M12 3 4 7.5v9L12 21l8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  tInstanced: '<path d="M10 6 4 9.3v6.4L10 19l6-3.3V9.3z"/><path d="M4 9.3 10 12.6l6-3.3M10 12.6V19"/><path d="M13 4.5 15 3.4l6 3.3v6.6l-2 1.1"/>',
  tSkinned: '<circle cx="12" cy="5" r="2"/><path d="M12 7v7M8 10h8M12 14l-3 7M12 14l3 7"/>',
  tPoints: '<circle cx="6" cy="7" r="1.2" fill="currentColor"/><circle cx="12" cy="5" r="1.2" fill="currentColor"/><circle cx="18" cy="8" r="1.2" fill="currentColor"/><circle cx="8" cy="13" r="1.2" fill="currentColor"/><circle cx="15" cy="13" r="1.2" fill="currentColor"/><circle cx="5" cy="19" r="1.2" fill="currentColor"/><circle cx="12" cy="18" r="1.2" fill="currentColor"/><circle cx="19" cy="17" r="1.2" fill="currentColor"/>',
  tLine: '<path d="M4 18 9 8l5 7 6-10"/><circle cx="4" cy="18" r="1.2"/><circle cx="20" cy="5" r="1.2"/>',
  tLight: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  tCamera: '<path d="M3 8h12v9H3z"/><path d="m15 11 6-3v9l-6-3"/>',
  tBone: '<path d="M7 17 17 7"/><circle cx="6" cy="15.5" r="2"/><circle cx="8.5" cy="18" r="2"/><circle cx="15.5" cy="6" r="2"/><circle cx="18" cy="8.5" r="2"/>',
  tEmpty: '<path d="M12 4v16M4 12h16" stroke-dasharray="2 2"/><circle cx="12" cy="12" r="2"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.8"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  pegman: '<g fill="#ffbf47" stroke="#3a2a00" stroke-width="1"><circle cx="12" cy="4.8" r="3"/><path d="M8.2 9.5h7.6c.9 0 1.5.7 1.4 1.6l-.7 5.4h-1.8l-.6 6h-4.2l-.6-6H7.5l-.7-5.4c-.1-.9.5-1.6 1.4-1.6z"/></g>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  pick: '<path d="M4 4l7 17 2.5-7.5L21 11z"/>',
};

export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}
