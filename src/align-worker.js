// Lidar Align, off the main thread: aligns one scan's samples onto the reference's (see aligncore.js).
import { align, distances } from './aligncore.js';

self.onmessage = (e) => {
  const { A, B, spacing, level } = e.data;
  try {
    const r = align(A, B, { spacing, level, progress: (f) => self.postMessage({ progress: f }) });
    const near = distances(A, B, r.M, spacing * 12);
    self.postMessage({ done: true, M: r.M, rms: r.rms, inliers: r.inliers, agree: r.agree, from: r.from, good: r.good, p: near.p, d: near.d }, [near.p.buffer, near.d.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  }
};
