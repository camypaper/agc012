// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The video decoder in a worker of its own, behind the VideoDecoder interface worker.js uses. In worker.js's own thread the
// decoder stands still while Python works: the chunks handed to it are passed on, and the frames taken, by that thread's event
// loop. Here they are decoded meanwhile. The same chunks in the same order give the same frames.

/** To the worker */
                                                                                                                                                   
                                                                                                                     
/** From it: the answer to `hello`, or news of the decoder `id` */
                                                                                                                               
/** The worker's decoder of an id */
                                                                                                                                                                  
/** The page's stand-in for it, as far as the answers need it */
                                                                                                                                                                             

if (self.name === 'fardecoder') {
  const DEC = new Map             ();              // id -> {dec, got}: got: chunks received
  self.onmessage = ({data: m}                     ) => {
    if (m.op === 'hello') { self.postMessage({hello: typeof VideoDecoder !== 'undefined'}); return; }
    if (m.op === 'new') {
      const s = {got: 0}       , say             = (x, t) => self.postMessage({id: m.id, done: s.got - (s.dec && s.dec.state !== 'closed' ? s.dec.decodeQueueSize : 0), ...x}, t || []);
      s.dec = new VideoDecoder({output: f => say({frame: f}, [f]), error: e => { say({error: e.message || String(e)}); DEC.delete(m.id); }});
      s.dec.ondequeue = () => say({});
      s.say = say;
      DEC.set(m.id, s);
      return;
    }
    const s = DEC.get(m.id);
    if (!s) return;
    try {
      if (m.op === 'configure') s.dec.configure(m.config);
      else if (m.op === 'decode') { s.got++; s.dec.decode(new EncodedVideoChunk({type: m.type, timestamp: m.timestamp, duration: m.duration, data: m.data})); }
      else if (m.op === 'flush') s.dec.flush().then(() => s.say({flushed: m.n}), e => s.say({flushed: m.n, why: String(e)}));
      else if (m.op === 'close') { DEC.delete(m.id); s.dec.close(); }
    } catch (e) { if (m.op !== 'close') { s.say({error: (e         ).message || String(e)}); DEC.delete(m.id); try { s.dec.close(); } catch (x) {} } }
  };
}

// true when the decoders are made there from now on; when that worker does not start, everything stays as it was
export async function install() {
  if (typeof Worker === 'undefined') return false;
  const Near = self.VideoDecoder, MAP = new Map              ();
  const far = new Worker(import.meta.url, {type: 'module', name: 'fardecoder'}); let ids = 0;
  const ok = await new Promise                     (r => { far.onmessage = ({data: m}                       ) => r(m.hello); far.onerror = () => r(false); setTimeout(() => r(false), 5000); far.postMessage({op: 'hello'}); });
  if (!ok) { far.terminate(); return false; }
  let near = false, asked                             = [];
  far.onmessage = ({data: m}                       ) => {
    if (m.hello !== undefined) { for (const f of asked.splice(0)) f(true); return; }
    const d = MAP.get(m.id);
    if (!d) { if (m.frame) m.frame.close(); return; }
    d.done = m.done;
    if (m.frame) d.init.output(m.frame);
    else if (m.error) d.broke(m.error);
    else if (m.flushed !== undefined) { const w = d.waits.get(m.flushed); d.waits.delete(m.flushed); if (w) m.why ? w.ng(new Error(m.why)) : w.ok(); }
    else if (d.ondequeue) d.ondequeue();
  };
  // it did not start (or broke): whoever waits is told, and the next decoders are made here as before
  far.onerror = e => { near = true; self.VideoDecoder = Near; for (const d of [...MAP.values()]) d.broke('decoder worker: ' + (e.message || 'error')); };
  self.VideoDecoder = (class {
                                                                                                                                                                                                                           
    constructor(init                  ) { this.init = init; this.id = ++ids; this.sent = this.done = 0; this.waits = new Map(); this.flushes = 0; this.state = 'unconfigured'; this.ondequeue = null;
                        MAP.set(this.id, this); far.postMessage({op: 'new', id: this.id}); }
    get decodeQueueSize() { return this.sent - this.done; }
    configure(config                    ) { this.state = 'configured'; far.postMessage({op: 'configure', id: this.id, config}); }
    // The bytes go over, not the chunk: with EncodedVideoChunks posted to another worker, the renderer's memory grew by GBs (Chromium).
    decode(chunk                   ) {
      this.sent++; const data = new ArrayBuffer(chunk.byteLength); chunk.copyTo(data);
      far.postMessage({op: 'decode', id: this.id, type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration ?? undefined, data}, [data]);
    }
    broke(why        ) {         // as a decoder of this thread: the error first, then whoever waits for flush()
      this.state = 'closed'; MAP.delete(this.id); this.init.error(new Error(why)                );
      for (const w of this.waits.values()) w.ng(new DOMException('closed', 'AbortError')); this.waits.clear();
    }
    flush() { if (this.state === 'closed') return Promise.reject(new DOMException('closed', 'InvalidStateError')); const n = ++this.flushes; far.postMessage({op: 'flush', id: this.id, n}); return new Promise      ((ok, ng) => this.waits.set(n, {ok, ng})); }
    // Asked when no frame has come for long: does that worker still answer? After 5 s without a word (50 short waits: a PC that
    // slept is not a dead worker) the next decoders are made here. Those it has are left alone: if it was only slow, they go on.
    async answers() {
      let yes = false; asked.push(() => { yes = true; }); if (!near) far.postMessage({op: 'hello'});
      for (let k = 0; k < 50 && !yes && !near; k++) await new Promise(r => setTimeout(r, 100));
      if (!yes) { near = true; self.VideoDecoder = Near; }
      return yes;
    }
    close() {
      if (this.state === 'closed') return;
      this.state = 'closed'; MAP.delete(this.id); far.postMessage({op: 'close', id: this.id});
      for (const w of this.waits.values()) w.ng(new DOMException('closed', 'AbortError')); this.waits.clear();
    }
    static isConfigSupported(c                    ) { return Near.isConfigSupported(c); }
  })                                  ;
  return true;
}
