// Lidar Align, off the main thread: aligns one scan's samples onto the reference's (see aligncore.js).
import { align, distances } from './aligncore.js';

self.onmessage = (e) => {
  const { A, B, spacing, level, pairs, surfaces, tol, start } = e.data;
  try {
    const r = align(A, B, { spacing, level, pairs, surfaces, tol, start, progress: (f) => self.postMessage({ progress: f }) });
    const near = distances(A, B, r.M, spacing * 12);
    const cands = r.cands.map((c) => ({ M: c.M, rms: c.rms, inliers: c.inliers, agree: c.agree, from: c.from, good: c.good, pairErr: c.pairErr }));
    self.postMessage({ done: true, cands, p: near.p, d: near.d }, [near.p.buffer, near.d.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  }
};
