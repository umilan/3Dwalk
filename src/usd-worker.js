// Parses USD / USDZ off the main thread (unzip + USDA/USDC parse), so the page stays responsive and Cancel works.
// The main thread only builds the three.js scene from the result (USDLoader.composeParsed).
import { unzipSync } from '../vendor/three/addons/libs/fflate.module.js';
import { USDAParser } from '../vendor/three/addons/loaders/usd/USDAParser.js';
import { USDCParser } from '../vendor/three/addons/loaders/usd/USDCParser.js';

const extOf = (n) => { const d = n.lastIndexOf('.'), s = n.lastIndexOf('/'); return d < 0 || s > d ? '' : n.slice(d + 1).toLowerCase(); };
const isCrate = (b) => { const h = [0x50, 0x58, 0x52, 0x2D, 0x55, 0x53, 0x44, 0x43]; if (b.byteLength < 8) return false; for (let i = 0; i < 8; i++) if (b[i] !== h[i]) return false; return true; };
const toAB = (d) => (d.byteOffset === 0 && d.byteLength === d.buffer.byteLength ? d.buffer : d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
const dec = new TextDecoder();
const parseLayer = (bytes) => (isCrate(bytes) ? new USDCParser().parseData(toAB(bytes)) : new USDAParser().parseData(dec.decode(bytes)));

self.onmessage = ({ data: { buffer } }) => {
  try {
    const bytes = new Uint8Array(buffer);
    if (!(bytes[0] === 0x50 && bytes[1] === 0x4B)) { // a single .usda / .usdc layer
      self.postMessage({ type: 'done', result: { data: parseLayer(bytes) } });
      return;
    }
    const zip = unzipSync(bytes);
    const names = Object.keys(zip);
    const total = names.reduce((s, n) => s + zip[n].byteLength, 0) || 1;
    const assets = {};
    let done = 0;
    for (const n of names) {
      const f = zip[n], e = extOf(n);
      if (['png', 'jpg', 'jpeg', 'avif'].includes(e)) assets[n] = f; // raw image bytes (made into URLs by the composer)
      else if (['usd', 'usda', 'usdc'].includes(e)) assets[n] = parseLayer(f);
      done += f.byteLength;
      self.postMessage({ type: 'progress', frac: done / total });
    }
    // Per AOUSD core spec v1.0.1 §16.4.1.2 the first ZIP entry is the root layer
    const root = names[0], re = root ? extOf(root) : '';
    if (!root || !['usd', 'usda', 'usdc'].includes(re)) throw new Error('THREE.USDLoader: Invalid USDZ package. The first ZIP entry must be a USD layer (.usd/.usda/.usdc).');
    if (!assets[root]) throw new Error(`THREE.USDLoader: Failed to parse root layer "${root}".`);
    const slash = root.lastIndexOf('/');
    self.postMessage({ type: 'done', result: { data: assets[root], assets, basePath: slash >= 0 ? root.slice(0, slash) : '' } });
  } catch (err) {
    self.postMessage({ type: 'error', message: err?.message || String(err) });
  }
};
self.postMessage({ type: 'ready' });
