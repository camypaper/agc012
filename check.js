// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The whole list of a mkv's frames, walked through in the background: is it what demux.js made from the key frames' table?
import {demux, videoOf} from './demux.js?v=4b33d828f4';
self.onmessage = async (ev                                                                                                           ) => {
  const {file, count, fps, keys} = ev.data, t0 = performance.now(); let why = '';
  try {
    const x = await demux(videoOf(file)), k = []; for (let d = 0; d < x.count; d++) if (x.key[d]) k.push(d);
    if (x.count !== count) why = `${x.count} frames, not ${count}`;
    else if (x.fps !== fps) why = `fps ${x.fps}, not ${fps}`;
    else if (k.length !== keys.length || k.some((d, i) => d !== keys[i] || x.presOf[d] !== d)) why = 'other key frames';
    else if (Math.abs(x.presTs[count - 1] - (count - 1) / fps) > 0.5) why = 'a gap in the times';
    else for (let n = 1; n < count; n++) if (x.cts[x.order[n]] - x.cts[x.order[n - 1]] !== x.cts[x.order[1]] - x.cts[x.order[0]]) { why = `a gap at frame ${n}`; break; }
  } catch (e) { why = String(e); }
  self.postMessage({ok: !why, why, ms: Math.round(performance.now() - t0)});
};
