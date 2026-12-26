// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// A video that is still being recorded, in place of a File (analyzer.d.ts GrowingVideo). The page's side has the list of its frames and is asked for
// their bytes; each worker has a copy of the list (received), which grows in place, and waits where the next frame is not there yet (worker.ts grab).
// Between them is a MessagePort and nothing shared, so the page need not be crossOriginIsolated.

                                                                                    // offset: of its bytes, for read(). cts: when it is shown, in the timescale
                                                                                                                                                                        
                                                                             
/** The list of frames, as demux() gives one for a file */
                                                                                                                                                                                                               
/** What the worker's side is sent: the answer to what it asked for by `id`, or news of the list */
                                                                                                                          

export class GrowingVideo {
  grows = true; size = 0;
                       
  #frames          = [];
  #end                             = null;
  #ports                = [];
  #head      ; #read      ;
  /**
   * @param name  another one for every video
   * @param head  as demux() gives it. even: frame n is shown at n / fps (else the frames' own times count)
   * @param read  the bytes, or as many of them as there are yet. The buffer is given away
   */
  constructor(name        , head      , read      ) { this.name = name; this.#head = head; this.#read = read; }
  /** More frames, in the order they are decoded. None of them is shown before one of an earlier call. */
  add(frames         ) {
    if (this.#end) throw new Error('add after end');
    for (const f of frames) this.#frames.push(f);
    for (const p of this.#ports) p.postMessage({frames});
  }
  /** No frame comes any more, and those shown later than `at` (s from the first frame) do not count. */
  end(at                = null) { if (this.#end) return; this.#end = {at}; for (const p of this.#ports) p.postMessage({end: this.#end}); }
  /** For analyzer.js: the port a worker reads it by */
  connect() {
    const {port1, port2} = new MessageChannel();
    port1.onmessage = async (e                                                      ) => {
      const {id, from, to} = e.data;
      try { const bytes = await this.#read(from, to); port1.postMessage({id, bytes}, [bytes]); } catch (x) { port1.postMessage({id, error: x}); }
    };
    port1.postMessage({head: this.#head, frames: this.#frames, end: this.#end});
    this.#ports.push(port1); return port2;
  }
}

/**
 * The worker's side: what demux() gives of a File, for what is there so far, and a stand-in for the File. Comes with the first frames.
 * more(): when the next frames or the end have come.
 * grown: the list has grown from this frame on
 */
export async function received(port             , grown                        ) {
  const asked = new Map                                                                        (); let id = 0, first = true;
  let tell                        ;
  let news = new Promise(ok => { tell = ok; });
  const file = {name: '', slice: (from        , to        ) => ({arrayBuffer: () => new Promise             ((ok, no) => { asked.set(++id, [ok, no]); port.postMessage({id, from, to}); })})};
  // the head's fields come with the first message, before anything reads them
  const mp4 = {kind: 'growing', count: 0, offsets: [], sizes: [], cts: [], key: [], order: [], presOf: [], presTs: [], reads: 0, bytes: 0, ms: 0}                                        ;
  const grow = {open: true, even: false, more: () => news};
  const add = (frames         ) => {
    const a = mp4.count, n = a + frames.length;
    for (const f of frames) { mp4.offsets.push(f.offset); mp4.sizes.push(f.size); mp4.cts.push(f.cts); mp4.key.push(f.key); }
    const order = Array.from(frames, (_, k) => a + k).sort((x, y) => mp4.cts[x] - mp4.cts[y]);
    if (a && n > a && mp4.cts[order[0]] <= mp4.cts[mp4.order[a - 1]]) throw new Error('a growing video: a frame is shown before one that was given earlier');
    order.forEach((d, k) => { mp4.order.push(d); mp4.presOf[d] = a + k; mp4.presTs.push((mp4.cts[d] - mp4.cts[mp4.order[0]]) / mp4.timescale); });
    mp4.count = n; if (!first) grown(a);
  };
  const end = ({at}                     ) => {
    let n = mp4.count;
    while (at != null && n && mp4.presTs[n - 1] > at + 1e-6) n--;
    while (n && mp4.presOf.slice(Math.max(0, n - 64), n).some(p => p >= n)) n--;      // what is left is whole in the order it is decoded, too (64: more than any reordering)
    for (const a of [mp4.offsets, mp4.sizes, mp4.cts, mp4.key, mp4.order, mp4.presOf, mp4.presTs]) a.length = n;
    mp4.count = n; grow.open = false;
  };
  port.onmessage = (e                    ) => {
    const m = e.data;
    if (m.id) { const [ok, no] = asked.get(m.id) ; asked.delete(m.id); if (m.bytes) ok(m.bytes); else no(m.error); return; }
    if (m.head) { Object.assign(mp4, {vOff: 0}, m.head); grow.even = !!m.head.even; }
    if (m.frames) add(m.frames);
    if (m.end) end(m.end);
    const t = tell; news = new Promise(ok => { tell = ok; }); t();
  };
  while (!mp4.count && grow.open) await news;
  if (!mp4.count) throw new Error('a growing video ended without a frame');
  first = false;
  return {file, mp4, grow};
}
