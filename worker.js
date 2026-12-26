// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// Web Worker: Pyodide + the product's Python (copied in py.zip) + WebCodecs frames.
// The page sends {type:'start', file, opts}; this worker reads the whole recording and sends back stages, the frame
// position, the matches and the viewer HTML. Nothing leaves the PC: the file is read with File.slice only.
import {startPython} from './startpython.js?v=8489b5a36d';
import {demux, videoOf, Say, WORDS, Gop, Uneven, READ, gone, readBytes} from './demux.js?v=8489b5a36d';
                                                           
                                              
                                               

// ---------------------------------------------------------------- the page and this worker
// What is used here of `opts`; prep (trial_glue) reads more of it
                                                                                                                                                                                                              
/** The file, or for a video that is still being recorded the port it is read by (grow_video.js) */
                                                                                                                                              
/** From the page (analyzer.js, maps.js). frames: what another worker posted, handed on */
                                                                                                                                                   
/** To it. What stage, stop and message carry is made in Python (trial_glue) and is not checked here */
                 
                                              
                                                                                 
                             
                                                              
                              
                                                                                                                                                                    
                                               
                                                                            
                                                                            
                                                                    
                                           
                                                                                         
                                                 
                                 
                                               
                                                                             

// ---------------------------------------------------------------- what is read
// What is used here of what demux() gives (or received() of grow_video.js). Of a mkv read by its table of key frames (lazy) there is no list of the
// frames but presTs: the others are not read then.
            
                                                                                                                                                                                                
                                                                                                       
                                                                                                                                                
  
                                                                     
/** A frame as retrieve() hands it to Python: [form, bytes, width, height] */
                                                                                         
/** One that lookAhead has ready */
                                  
/** What a way of decoding gave (pickDecoder): true: planes. null: nothing is learnt */
                                      
                                                                                
/** What is thrown here, as far as it is looked at */
                                                    

const now = () => performance.now();
const post = (m            ) => self.postMessage(m);

// ---------------------------------------------------------------- frames with seek, as cv2.VideoCapture gives them
const STATS                         = {opens: 0, seeks: 0, resets: 0, grabs: 0, syncGrabs: 0, retrieves: 0, chunks: 0, ms: 0, waitMs: 0, dataMs: 0, decodeMs: 0, flushWaitMs: 0};
let PROGRESS = {pos: 0, t: 0, state: ''}, ASIDE                = null;
// after flush() was asked, how long to wait without a new frame before taking the stream as ended (s)
let FLUSH_GRACE = 10;
// ... and how long to wait for a decoder that takes nothing more and gives nothing (s)
const STUCK_SEC = 30;
const SILENT = 1800;      // chunks taken without one frame coming out (a minute of 30 fps): the decoder has stopped
// Where a decoder was given up: the frame it should have given next. Only what really happened here (no more frames came, or an error),
// never the true end (TAIL frames from the last one). trial_glue takes them after each step and says which match it was.
const TAIL = 120, STOPS           = [];
self.takeStops = () => JSON.stringify(STOPS.splice(0));
// Frames the decoder cannot give even from a new one (a damaged place in the file): [first, last] frame numbers. They are given as frames
// with nothing in them (retrieve() says so, as cv2 does for a frame it cannot decode), and the page says that part could not be read.
const LOST                     = [];
const lostAt = (n        ) => LOST.some(r => n >= r[0] && n <= r[1]);
// How a decoded frame is handed to Python (trial_glue.to_bgr): its planes as they are, or, from a browser that gives no planes (Firefox: BGRX),
// 4 bytes a pixel in the order B G R X. null: neither.
const PLANES                    = ['I420', 'NV12'], PACKED                    = ['BGRX', 'BGRA', 'RGBX', 'RGBA'];
const formOf = (f            ) => PLANES.includes(f.format) ? f.format : PACKED.includes(f.format) ? 'BGRX' : null;
const copyAs = (f            )                          => /^RGB/.test(f.format ) ? {format: 'BGRX'} : {};
class FrameSource {
  // No frame in all that time. true: the decoders' own worker (fardecoder.js) is dead, this source has a decoder of this thread
  // now and goes on from the frame it stands at: nothing is lost. false: the decoder itself has stopped (or there is no such worker).
  async revived() {
    if (!this.dec .answers || await this.dec .answers()) return false;
    post({type: 'log', text: `decoder: its worker does not answer; decoders of this thread from frame ${this.pos}`, err: true}); this.reset(); return true;
  }
  gaveUp(n        ) { if (!this.gave && !this.quiet) { this.gave = true; STOPS.push(n); post({type: 'log', text: `decoder: given up at frame ${n} of ${this.mp4.count}`, err: true}); } }
  // true: a new decoder still reads the start of the file and gives its picture. false after an error or 5 s.
  async gpuGives() {
    const at = PROGRESS.pos, s = new FrameSource(this.file, this.mp4); s.quiet = true; s.tries = 1;      // tries 1: no second decoder
    const read = async () => {
      if (!await s.grabAt(0) || !s.cur) return false;
      const f = s.cur; if (!formOf(f)) return false;
      await f.copyTo(new Uint8Array(f.allocationSize(copyAs(f))), copyAs(f)); return true;
    };
    let late                    ; const ok = await Promise.race([read().catch(() => false), new Promise(r => { late = setTimeout(r, 5000, false); })]);
    clearTimeout(late); s.close(); PROGRESS.pos = at; return ok;
  }
  // Called where the decoder stopped, broke or gave no picture, also after a new one. With GPU_ONLY, when a new decoder cannot read even the start
  // of the file, it is not this place of the file but the graphics card's decoder: the page is told and reads the rest with new workers, and this
  // one waits here for its end (nothing is given up, so what is finished stays whole). Else it returns, and the place is treated as before.
  // sure: the new decoders have been tried already.
  async gpuGone(why        , sure = false) {
    if (!GPU_ONLY || this.quiet) return;
    if (this.dec) try { this.dec.close(); } catch (e) {}
    this.need = true;
    if (!sure && await this.gpuGives()) return;
    post({type: 'gpulost', why, pos: this.pos});
    await new Promise(() => {});
  }
  err              ;
  wake                     ;
  quiet                     ;
                                                                                                                                                                                
                                                                                                                                                                      
                                                                                                                                                                                          
                                                                                                             
                                                                                                                                                                    
                                                                                            
  constructor(file        , mp4     ) {
    this.file = file; this.mp4 = mp4; this.pos = 0; this.need = true; this.q = []; this.cur = null; this.dec = null;
    this.buf = null; this.block = null; this.blockOff = 0; this.wake = null; this.got = null; this.err = null; this.curN = -1;
    this.tries = 0; this.sw = false; this.bad = 0;
    this.left = new Set(); this.hollow = false; this.lastGot = -1; this.gap = 0; this.same = 0; this.every = 0; this.missed = 0;
    this.tsToN = TS_TO_N;
    this.keyOf = KEY_OF;
    STATS.opens++;
  }
  seek(n        ) {
    STATS.seeks++; this.same = this.every = 0; this.lastGot = -1;
    this.far = !!GROW && GROW.open && n >= this.mp4.count;      // it may come yet: grab() waits for it
    n = Math.max(0, this.far ? n : Math.min(n, this.mp4.count - 1));
    // forward inside the same group of pictures: decode on instead of starting again at the key frame
    if (!this.need && this.dec && n >= this.pos && this.keyOf[n] === this.keyOf[Math.min(this.pos, this.mp4.count - 1)]) { this.pos = n; return; }
    this.pos = n; this.need = true;
  }
  poke() { if (this.wake) { const w = this.wake; this.wake = null; w(); } }
  reset() {
    STATS.resets++;
    if (this.dec) { try { this.dec.close(); } catch (e) {} }
    for (const f of this.q) f.close(); this.q = [];
    if (this.cur) { this.cur.close(); this.cur = null; }
    this.err = null; this.gave = false; this.got = null; this.fed = 0; this.left.clear(); this.hollow = false;
    this.dec = new VideoDecoder({output: f => { this.lastOut = now(); this.fed = 0; this.q.push(f); this.poke(); }, error: e => { this.err = e; this.poke(); }});
    this.dec.ondequeue = () => this.poke();
    this.dec.configure((this.sw || SW_ONLY) && SW_OK ? {...DEC_CONFIG, hardwareAcceleration: 'prefer-software'} : DEC_CONFIG);
    this.di = this.keyOf[this.pos]; this.flushP = null; this.flushDone = false; this.flushAt = 0; this.lastOut = now(); this.need = false;
  }
  // Frames nothing else is made from (H.264 nal_ref_idc 0: most B frames of OBS, 4 of 10 at 60 fps) need not be decoded when nobody asks for
  // their picture: the others come out the same. Nobody asks for those before pos, and where every 12th frame has been asked for, for those
  // between (learn()). Such a frame is grabbed as any other, but hollow: if its picture is wanted after all, again() decodes it. ?drop=0: off.
  wanted(n        ) { return n === this.pos || n > this.pos && !(this.every && (n - this.lastGot) % this.every); }
  learn() {            // the picture of curN is asked for
    const d = this.curN - this.lastGot; if (!d) return;
    if (this.lastGot >= 0 && d === this.gap) this.same++; else this.same = 0;
    this.gap = d; this.lastGot = this.curN;
    this.every = this.same >= 2 && d > 1 && this.missed < 3 ? d : 0;
  }
  pass() {             // the frame at pos was left out: it is the current one, without a picture
    if (!this.left.has(this.pos)) return false;
    if (this.cur) { this.cur.close(); this.cur = null; }
    this.left.delete(this.pos); this.got = null; this.hollow = true; this.curN = this.pos; PROGRESS.pos = this.pos; this.pos++; return true;
  }
  async again() {      // the picture of a hollow frame: from its key frame, everything from it on decoded
    const n = this.curN, need = this.need;
    this.missed++; this.same = this.every = 0; STATS.again = (STATS.again || 0) + 1;
    this.pos = n; this.reset();
    const ok = await this.grab(); this.need = this.need || need;
    return ok && !!this.cur && this.curN === n;
  }
  // the chunk with decode number d. last: nothing after that one is wanted (a look): only so much is read from the file
  async chunk(d        , last         ) {
    if (!LAZY) { const m = this.mp4, bytes = await this.data(d, last); this.dn = m.presOf[d]; this.idle = DROP && unused(bytes); return new EncodedVideoChunk({type: m.key[d] ? 'key' : 'delta', timestamp: Math.round(m.cts[d] * 1e6 / m.timescale), data: bytes}); }
    const k = this.keyOf[d], r = await gopAt(k).upto(d - k).catch(uneven);
    this.dn = r.n; this.idle = DROP && unused(r.bytes);
    return new EncodedVideoChunk({type: d === k ? 'key' : 'delta', timestamp: tsOf(r.n), data: r.bytes});
  }
  async data(d        , last         ) {
    const o = this.mp4.offsets[d], n = this.mp4.sizes[d];
    if (!this.block || o < this.blockOff || o + n > this.blockOff + this.block.length) {
      this.blockOff = o; this.block = new Uint8Array(await readBytes(this.file, o, o + (last != null ? Math.max(n, Math.min(8 << 20, this.mp4.offsets[last] + this.mp4.sizes[last] - o)) : Math.max(n, 8 << 20))));
    }
    return this.block.subarray(o - this.blockOff, o - this.blockOff + n);
  }
  hold(h      ) {            // a frame that lookAhead has ready: it is the current one; the next grab starts the decoder again
    for (const f of this.q) f.close(); this.q = [];
    if (this.cur) this.cur.close();
    this.cur = null; this.hollow = false; this.got = h.got; this.curN = h.n; this.pos = h.n + 1; this.need = true;
    PROGRESS.pos = h.n;
  }
  take() {             // a decoded frame at or after pos is waiting: make it the current one
    while (this.q.length) {
      const f = this.q.shift() , n = this.tsToN.get(f.timestamp);
      if (n === undefined || n < this.pos) { f.close(); continue; }
      if (n > this.pos && !this.sw) { this.q.unshift(f); this.err = this.err || new Error(`frame ${this.pos} skipped, ${n} came`); return false; }
      if (this.cur) this.cur.close();
      this.cur = f; this.hollow = false; this.got = null; this.curN = n; this.pos = n + 1;
      PROGRESS.pos = n;
      return true;
    }
    return false;
  }
  grabSync() {         // without waiting: true when a frame was ready; undefined (Python None) when the async grab is needed
    if (this.need || this.err) return undefined;
    if (this.pass() || this.take()) { STATS.grabs++; STATS.syncGrabs++; return true; }
    return undefined;
  }
  // Ask the decoder for what it still holds, WITHOUT stopping to wait for it: frames come out while we keep taking them
  // (and closing the ones we are done with). A decoder with a fixed pool of output frames (hardware) gives the last ones
  // only as the earlier ones are closed; waiting for flush() with the frames piled up in this.q never ends.
  startFlush() {
    const dec = this.dec ; this.flushAt = now();
    this.flushP = dec.flush().then(() => { if (dec === this.dec) { this.flushDone = true; this.poke(); } },
                                   e => { if (dec === this.dec) { post({type: 'log', text: 'decoder flush failed: ' + e, err: true}); this.flushDone = true; this.poke(); } });
  }
  // The decoder broke (this.err) while frame this.pos was wanted, and the frames that came out before are all taken. true: a new decoder
  // stands at the key frame, once, in software (it may have been the hardware's fault); false: it broke there again (or this place is known to).
  mend() {
    if (this.tries >= 1 || lostAt(this.pos)) return false;
    this.tries++; this.sw = true; STATS.mends = (STATS.mends || 0) + 1;
    post({type: 'log', text: `decoder: broke at frame ${this.pos} (${this.err && this.err.message || this.err}); a new one in software from its key frame`, err: true});
    this.reset(); return true;
  }
  // The frame at pos cannot be had: it is given with nothing in it, and so are the frames up to the next key frame; the grab after those starts there.
  gone() {
    if (this.cur) { this.cur.close(); this.cur = null; }
    for (const f of this.q) f.close(); this.q = []; this.got = null; this.hollow = false;
    this.curN = this.pos; PROGRESS.pos = this.pos; this.pos++; this.need = true; STATS.gone = (STATS.gone || 0) + 1;
    return true;
  }
  // gave up at this.pos: true: that frame is lost (gone()); false: the rest of the recording is (cut, as before); thrown: it breaks everywhere
  async lose() {
    const mp4 = this.mp4, n = this.pos, e = this.err; let k                     = this.keyOf[n] + 1;
    if (LAZY) { const ks = mp4.lazy .keys; k = ks.find(v => v > n); if (k === undefined) k = mp4.count; }           // a mkv from its table of key frames: the frame numbers are shown-order numbers
    else while (k < mp4.count ? !mp4.key[k] : await grown()) if (k < mp4.count) k++;
    this.err = null; this.tries = 0; this.sw = false;
    if (this.quiet) throw e;
    await this.gpuGone('broke: ' + (e && e.message || e));
    if (k >= mp4.count) { this.gaveUp(n); this.need = true; return false; }
    if (++this.bad > 30) { this.gaveUp(n); throw e; }          // one place after another: not a damaged place
    const end = Math.max(n, LAZY ? k - 1 : mp4.presOf[k] - 1);
    this.lostRange(n, end, e);
    return this.gone();
  }
  lostRange(a        , b        , e              ) {
    if (lostAt(a) && lostAt(b)) return;
    LOST.push([a, b]); this.need = true;
    post({type: 'lost', from: a, to: b, t0: this.mp4.presTs[a], t1: this.mp4.presTs[b]});
    post({type: 'log', text: `decoder: frames ${a}-${b} (${this.mp4.presTs[a].toFixed(1)}-${this.mp4.presTs[b].toFixed(1)} s) cannot be decoded (${e && e.message || e}); going on after them`, err: true});
  }
  async grab() {
    const t0 = now(); STATS.grabs++;
    try {
      if (lostAt(this.pos)) return this.gone();
      if (this.need) {
        while (this.pos >= this.mp4.count && await grown());
        if (this.far) { this.far = false; this.pos = Math.min(this.pos, this.mp4.count - 1); }
        if (this.pos >= this.mp4.count) return false;      // the frame taken alone was the last one
        const h = await ahead(this.pos);
        if (h) { this.hold(h); return true; }
        this.reset();
      }
      const mp4 = this.mp4; let still = 0;
      while (true) {
        if (this.pass()) { PROGRESS.state = ''; return true; }
        if (this.take()) { if (this.tries) softer(); this.tries = 0; this.sw = false; this.bad = 0; PROGRESS.state = ''; return true; }
        if (this.err) { if (this.mend()) { still = 0; continue; } return await this.lose(); }
        while (this.di < mp4.count && this.dec .decodeQueueSize < 16 && this.q.length < 4) {
          const td = now(), piece = await this.chunk(this.di); STATS.dataMs += now() - td;
          if (this.idle && !this.wanted(this.dn)) { if (this.dn >= this.pos) this.left.add(this.dn); this.di++; STATS.left = (STATS.left || 0) + 1; still = 0; if (this.dn === this.pos || this.left.has(this.pos)) break; continue; }
          const tc = now();
          try { this.dec .decode(piece); } catch (e) { this.err = this.err || e         ; break; }           // a decoder that has broken takes no more
          STATS.decodeMs += now() - tc;
          this.di++; STATS.chunks++; still = 0; this.fed++;
        }
        if (this.err) continue;
        if (this.q.length || this.left.has(this.pos)) continue;
        // the decoder takes the chunks and gives nothing back: do not push the rest of the recording (2 hours of it) through it
        if (this.fed > SILENT && this.pos < mp4.count - TAIL) { if (await this.revived() || this.mend()) { still = 0; continue; } await this.gpuGone('silent'); this.gaveUp(this.pos); if (this.cur) { this.cur.close(); this.cur = null; } PROGRESS.state = ''; return false; }
        if (this.di >= mp4.count && GROW && GROW.open) { await Promise.race([grown(), new Promise      (r => { this.wake = r; })]); still = 0; continue; }
        if (this.di >= mp4.count) {
          if (!this.flushP) this.startFlush();
          // no more frames to come: flush() is done, or it has been silent too long (frames still held inside the decoder are lost)
          if (!this.flushDone && now() - Math.max(this.flushAt, this.lastOut) > FLUSH_GRACE * 1000) {
            if (await this.revived()) { still = 0; continue; }
            // near the end (the last ~4 s): the frames the decoder still holds are given up. Anywhere else it is a real stop.
            if (this.pos < mp4.count - TAIL) { if (this.mend()) { still = 0; continue; } await this.gpuGone('no more frames'); this.gaveUp(this.pos); throw new Error(`decoder: no more frames (frame ${this.pos} / ${mp4.count}, waited ${FLUSH_GRACE} s)`); }
            post({type: 'log', text: `decoder: no frame ${FLUSH_GRACE} s after flush; the stream is taken as ended at frame ${this.pos} of ${mp4.count}`, err: true});
            STATS.flushTimeouts = (STATS.flushTimeouts || 0) + 1; this.flushDone = true;
          }
          if (this.flushDone) { if (this.pos < mp4.count - TAIL && this.mend()) { still = 0; continue; } if (this.pos < mp4.count - TAIL) { await this.gpuGone('flush ended'); this.gaveUp(this.pos); } if (this.cur) { this.cur.close(); this.cur = null; } PROGRESS.state = ''; return false; }
        }
        PROGRESS.state = `waiting for decoder (sent ${this.di}/${mp4.count}${this.flushP ? ', flush' : ''})`;
        const tw = now();
        await new Promise      (r => { this.wake = r; setTimeout(r, 20); });
        STATS.waitMs += now() - tw; if (this.flushP) STATS.flushWaitMs += now() - tw;
        // the chunks are not taken any more (a wait counts 1 s at most: the PC may have slept)
        still += Math.min(1000, now() - tw);
        const stuck = GPU_ONLY ? 10 : STUCK_SEC;       // GPU_ONLY: sooner than the page says it has stopped (app.js STALL_SEC)
        if (!this.flushP && still > stuck * 1000 && !this.q.length) { if (await this.revived() || this.mend()) { still = 0; continue; } await this.gpuGone('stuck'); this.gaveUp(this.pos); throw new Error(`decoder: stuck (frame ${this.pos} / ${mp4.count}, waited ${stuck} s)`); }
      }
    } finally { STATS.ms += now() - t0; }
  }
  // One frame alone (a look of the coarse find): the chunks from its key frame up to it in decode order, then flush() for
  // what the decoder still holds. Nothing more is decoded (grab() feeds up to 16 chunks ahead for the frames after it).
  // The decoder is started again for the next one. The frame is the same as grab() gives: the same chunks are decoded.
  async grabAt(n        )                   {
    const t0 = now(); STATS.grabs++; STATS.seeks++;
    try {
      const mp4 = this.mp4;
      this.pos = Math.max(0, Math.min(n, mp4.count - 1));
      if (lostAt(this.pos)) { this.need = true; return false; }
      // the decoder of the last look is kept when its flush() is over: after a flush the next chunk is a key frame, as here.
      // (?reuse=0: a new decoder for every look)
      if (REUSE && this.dec && this.flushP && !this.err) {     // the last look's flush: its frame came out, the rest follows at once
        let late                    ; await Promise.race([this.flushP, new Promise(r => { late = setTimeout(r, FLUSH_GRACE * 1000); })]); clearTimeout(late);
        if (!this.flushDone && !await this.revived()) { REUSE = false; post({type: 'log', text: 'decoder: flush() does not end; a new decoder for every look from here', err: true}); }
      }
      if (REUSE && this.dec && this.flushDone && !this.err && this.dec.state === 'configured') {
        STATS.reuses = (STATS.reuses || 0) + 1;
        for (const f of this.q) f.close(); this.q = [];
        if (this.cur) { this.cur.close(); this.cur = null; }
        this.di = this.keyOf[this.pos]; this.flushP = null; this.flushDone = false; this.flushAt = 0; this.lastOut = now(); this.need = false; this.gave = false; this.left.clear(); this.hollow = false;
      } else this.reset();
      const dEnd = LAZY ? this.keyOf[this.pos] + (await gopAt(this.keyOf[this.pos]).find(this.pos).catch(uneven))  : mp4.order[this.pos];
      for (; this.di <= dEnd; this.di++) {
        const td = now(), piece = await this.chunk(this.di, dEnd); STATS.dataMs += now() - td;
        if (this.idle && this.dn !== this.pos) { STATS.left = (STATS.left || 0) + 1; continue; }
        const tc = now();
        try { this.dec .decode(piece); } catch (e) { this.err = this.err || e         ; break; }
        STATS.decodeMs += now() - tc; STATS.chunks++;
      }
      this.startFlush();
      while (true) {
        if (this.take()) { if (this.tries) softer(); this.need = true; this.tries = 0; this.sw = false; PROGRESS.state = ''; return true; }      // the next grab starts a decoder again
        if (this.err) {           // once more with a new decoder, in software; if that breaks too, this frame cannot be had: false (the look says so, the next one goes on)
          if (this.tries < 1) { this.tries++; this.sw = true; STATS.mends = (STATS.mends || 0) + 1; return this.grabAt(n); }
          const e = this.err; this.err = null; this.tries = 0; this.sw = false; this.need = true;
          await this.gpuGone('broke: ' + (e && e.message || e));
          if (!this.quiet) this.lostRange(this.pos, this.pos, e);
          return false;
        }
        if (this.flushDone) { if (this.tries < 1) { this.tries++; this.sw = true; this.need = true; this.flushDone = false; this.flushP = null; return this.grabAt(n); } this.need = true; await this.gpuGone('flush ended'); this.gaveUp(n); return false; }
        if (now() - Math.max(this.flushAt, this.lastOut) > FLUSH_GRACE * 1000) { if (await this.revived()) return this.grabAt(n); if (this.tries < 1) { this.tries++; this.sw = true; this.flushP = null; return this.grabAt(n); } await this.gpuGone('no more frames'); this.gaveUp(n); throw new Error(`decoder: no more frames (frame ${n} / ${mp4.count}, waited ${FLUSH_GRACE} s)`); }
        const tw = now();
        await new Promise      (r => { this.wake = r; setTimeout(r, 20); });
        STATS.waitMs += now() - tw; STATS.flushWaitMs += now() - tw;
      }
    } finally { STATS.ms += now() - t0; }
  }
  // the current frame's picture (formOf): [form, bytes, width, height]
  async retrieve() {
    STATS.retrieves++;
    if (this.hollow && !await this.again()) return undefined;
    this.learn();
    if (this.got) return this.got;
    if (!this.cur) return undefined;
    try { return await this.planes(); } catch (e) {
      if (e instanceof Say) throw e;
      for (let k = 0; ; k++) {
        if (!await this.anew(e)) return undefined;
        try { return await this.planes(); } catch (x) { if (x instanceof Say) throw x; if (gone(x)) throw SAID = new Say(WORDS.file, String(x)); if (k >= 2) { await this.gpuGone('no picture: ' + (x && (x         ).message || x), true); throw SAID = new Say(WORDS.h264, String(x && (x         ).message || x)); } }
      }
    }
  }
  // retrieve() for a piece of the current frame, which is w x h: only it is copied. x, y, pw, ph: even. null: not this way (another form or
  // size, no picture yet, or the copy failed): retrieve() then does it, with all it does for a frame without a picture.
  async retrieveRect(x        , y        , pw        , ph        , w        , h        ) {
    const f = this.cur, v = (f && f.visibleRect) ;
    const form = f && formOf(f);
    if (!f || this.hollow || this.got || !form || v.width !== w || v.height !== h) return null;
    try {
      const as = {...copyAs(f), rect: {x: v.x + x, y: v.y + y, width: pw, height: ph}}, buf = new Uint8Array(f.allocationSize(as));
      await f.copyTo(buf, as);
      STATS.retrieves++; this.learn();
      return [form, buf];
    } catch (e) { return null; }
  }
  // The current frame came out, but its picture cannot be had (the graphics card has lost it: format null). The same frame again from a new
  // decoder, in software, and so is every decoder this worker makes from here. false: that one cannot give the frame either (gone()).
  async anew(e         ) {
    const n = this.curN, need = this.need;
    if (!SW_ONLY) post({type: 'log', text: `decoder: frame ${n} has no picture (${e && (e         ).message || e}); ${SW_OK ? 'decoders in software' : 'a new decoder'} from here`, err: true});
    SW_ONLY = SW_OK; STATS.anew = (STATS.anew || 0) + 1;
    this.pos = n; this.reset();
    const ok = await this.grab(); this.need = this.need || need;
    return ok && !!this.cur && this.curN === n;
  }
  async planes()               {
    const f = this.cur , form = formOf(f), as = copyAs(f), size = f.allocationSize(as);
    if (!this.buf || this.buf.length !== size) this.buf = new Uint8Array(size);
    if (!form) throw SAID = new Say(WORDS.color, 'frame format ' + f.format);      // 10 bit, 4:4:4: Python would take them for I420
    await f.copyTo(this.buf, as);
    if (!FRAME_INFO) FRAME_INFO = {format: f.format, colorSpace: JSON.stringify(f.colorSpace), coded: [f.codedWidth, f.codedHeight], visible: JSON.stringify(f.visibleRect)};
    return [form, this.buf, f.visibleRect .width, f.visibleRect .height];      // what copyTo gave; a GPU decoder's codedHeight is 1088 for 1080
  }
  posMsec() { return this.curN >= 0 ? this.mp4.presTs[this.curN] * 1000 : 0; }
  close() { if (this.cur) this.cur.close(); this.cur = null; for (const f of this.q) f.close(); this.q = []; if (this.dec) try { this.dec.close(); } catch (e) {} this.dec = null; }
}
// Frames whose numbers are known beforehand (the 20 looks for the game picture) are decoded by a few
// decoders side by side, each look as grabAt does it, while Python works on the one before. What comes out waits as plain
// bytes, not as a frame of the decoder (hardware ones have few). A look that fails here is done in the usual way when asked for.
const AHEAD = new Map                              ();
let LOOKERS = 3;            // ?la=N: how many (0 or 1: none)
self.lookAhead = (json) => {
  const ns = [...new Set        (JSON.parse(json))], put = new Map                                     (), k = Math.min(LOOKERS, ns.length); let next = 0, good = true;
  AHEAD.clear();
  if (k < 2) return;
  for (const n of ns) AHEAD.set(n, new Promise(ok => put.set(n, ok)));
  for (let j = 0; j < k; j++) (async () => {
    const s = new FrameSource(FILE, MP4); s.quiet = true;        // what stops here is read again: the match is not cut
    while (next < ns.length) {
      const n = ns[next++]; let h              = null;
      if (good) try { if (await s.grabAt(n)) { const got = await s.retrieve(); if (got) h = {n: s.curN, got}; else good = false; s.buf = null; } else good = false; } catch (e) { good = false; }       // one failed: no more here
      put.get(n) (h);
    }
    s.close();
  })();
};
async function ahead(n        ) { const p = AHEAD.get(n); if (!p) return null; AHEAD.delete(n); STATS.ahead = (STATS.ahead || 0) + 1; return p; }
let REUSE = true;
let SAID             = null;            // what is thrown to Python comes back as an error of Python's: the words for the person are kept here
let FILE         = null , MP4      = null , TS_TO_N                      = null , KEY_OF           = null , DEC_CONFIG         = null , FRAME_INFO                = null;      // null!: start() sets them before anything reads them
let DROP = 0;                           // bytes of a NAL unit's length in this file's chunks; 0: every frame is decoded
// Is nothing made from this chunk's picture? Only plain slices with nal_ref_idc 0 (and SEI, delimiter, filler) in it; anything else: no.
function unused(b            ) {
  let any = false;
  for (let p = 0; p < b.length;) {
    if (p + DROP >= b.length) return false;
    let n = 0; for (let i = 0; i < DROP; i++) n = n * 256 + b[p + i];
    const h = b[p + DROP], type = h & 31;
    if (type === 1) { if (h & 0x60) return false; any = true; } else if (type !== 6 && type !== 9 && type !== 12) return false;
    p += DROP + n;
  }
  return any;
}
// A video that is still being recorded (grow_video.js); null: a whole one. grown(): waits until more of it is there. false: nothing more comes
let GROW              = null;
async function grown() {
  if (!GROW || !GROW.open) return false;
  PROGRESS.state = 'waiting for the video'; await GROW.more(); return true;      // the words: analyzer.js look
}
let SW_OK = true, SW_ONLY = false;      // is there a software decoder for this video; only that one from now on (anew())
// GPU_ONLY: the graphics card's decoder alone reads this video, and it has given pictures: one that stops is its failure, not the file's
// (gpuGone()). RETRY: how many times the page has started the reading again for that (app.js decoderLost).
let GPU_ONLY = false, RETRY = 0;
// software gave a frame the first decoder broke at: the second time, it is that decoder and not the file
let BROKE = 0; const softer = () => { if (++BROKE >= 2 && SW_OK && !SW_ONLY) { SW_ONLY = true; post({type: 'log', text: 'decoder: broke twice where software does not; in software from here', err: true}); } };
// Does the decoder this browser gives hand out its pictures, in a form Python takes? Not everywhere (Vivaldi 156, 12/20: frames with format
// null). Files of other colours (10 bit, 4:4:4) were turned away by demux.js, so this is the
// browser's doing, not the recording's. One frame is taken from the decoder meant to be used, then from the others, until one does; the first
// that gives planes is used from here on; where none does, the first that gives BGRX and the like (Firefox 162). A frame that does not come out at all says nothing (a damaged file): it is left to the reading.
async function pickDecoder(hand         ) {
  let got                = null;
  const gives = async ()                => {
    const s = new FrameSource(FILE, MP4); s.quiet = true;
    try { if (!await s.grabAt(0) || !s.cur) return null; const f = s.cur; got = f.format; if (!formOf(f)) return false; await f.copyTo(new Uint8Array(f.allocationSize(copyAs(f))), copyAs(f)); return PLANES.includes(got) || 'packed'; } catch (e) { if (gone(e)) throw new Say(WORDS.file, String(e)); return e instanceof Uneven ? null : false; } finally { s.close(); }
  };
  const ways = [...new Set                      ([SW_ONLY ? 'prefer-software' : DEC_CONFIG.hardwareAcceleration, ...(hand ? [] : ['no-preference', ...(SW_OK ? ['prefer-software'] : []), 'prefer-hardware']                          )])], tried           = [];
  let blank = true;                                  // every way tried gave frames with no picture
  let packed                                                = null;                                 // the first way whose pictures are not planes
  const use = (ok      ) => {
    if (tried.length > 1 && !packed) post({type: 'log', text: `decoder: no picture from some: ${tried.join(', ')}`, err: true});
    GPU_ONLY = !SW_OK && !SW_ONLY && (ok === true || RETRY > 0);
    return tried;
  };
  for (const way of ways) {
    const soft = way === 'prefer-software';
    if (tried.length) {
      if (!soft && !(await VideoDecoder.isConfigSupported({...DEC_CONFIG, hardwareAcceleration: way}).catch(() => null))?.supported) continue;
      SW_ONLY = soft; if (!soft) DEC_CONFIG = {...DEC_CONFIG, hardwareAcceleration: way};
    }
    got = 'nothing'; const ok = await (packed ? Promise.race([gives(), new Promise      (r => setTimeout(r, 2000, null))]) : gives()); tried.push(`${way}: ${got}`);
    if (got !== null) blank = false;
    if (ok === 'packed') { packed = packed || {SW_ONLY, DEC_CONFIG}; continue; }
    if (ok !== false && !(ok === null && packed)) return use(ok);
    if (soft) SW_OK = false;             // not to be turned to later, either
  }
  if (packed) { ({SW_ONLY, DEC_CONFIG} = packed); return use(true); }
  throw Object.assign(new Say(WORDS.h264, 'no decoder gives its pictures: ' + tried.join(', ')), {gpu: RETRY > 0 || blank});      // gpu: may be the graphics card's
}
const errorText = (e        ) => { const t = String(e && e.stack || e), m = e && e.message; return m && !t.includes(m) ? `${/^[\w.]*(Error|Exception):/.test(m) ? '' : `${e.name}: `}${m}\n${t}` : t; };      // Firefox: the stack is without the name and the words
let UNEVEN                = null; const uneven = (e         )        => { if (e instanceof Uneven && !UNEVEN) { UNEVEN = e.message; post({type: 'uneven', why: UNEVEN}); } throw e; };
let LAZY                             = null; const GOPS = new Map             ();
function gopAt(k        ) {
  let g = GOPS.get(k);
  if (g) GOPS.delete(k); else g = new Gop(FILE, MP4         , LAZY .get(k) );
  GOPS.set(k, g); if (GOPS.size > 6) GOPS.delete(GOPS.keys().next().value );
  return g;
}
const tsOf = (n        ) => Math.round(n * MP4.lazy .clock[1] * 1e6 / MP4.timescale);
self.makeSource = () => new FrameSource(FILE, MP4);
self.videoInfo = () => ({fps: MP4.fps, count: MP4.count, width: MP4.width, height: MP4.height, presTs: MP4.presTs});
// of a video that is still being recorded (trial_glue.GrowTimes, settle)
self.videoOpen = () => !!GROW && GROW.open;
self.videoGrown = grown;
self.timesFrom = n => MP4.presTs.slice(n);
// the key frames' times (s from the first frame, in presentation order) from the file's own marks (demux.js): what coarsefind gets from ffprobe
self.keyTimes = () => { const t = []; if (LAZY) return JSON.stringify(MP4.lazy .keys.map(n => MP4.presTs[n])); for (let d = 0; d < MP4.count; d++) if (MP4.key[d]) t.push(MP4.presTs[MP4.presOf[d]]); return JSON.stringify(t); };

// ---------------------------------------------------------------- what Python says
let gotFrames                     = null ; const FRAMES = new Promise     (ok => { gotFrames = ok; });
let ID = 0;                 // this worker's number (the page gives it)
self.trialStage = (json) => post({type: 'stage', ...JSON.parse(json), pos: PROGRESS.pos, grabs: STATS.grabs});
self.trialStats = () => JSON.stringify(STATS);
// while a match is shown in the middle of its reading, frames from before are read again: not how far it has read (the position is put back after)
let SO_FAR = false; self.trialSoFar = () => SO_FAR;      // the page wants to see what there is of the match that is being read (analyzer.Analyzer so_far)
self.trialAside = (on) => { if (on) ASIDE = PROGRESS.pos; else if (ASIDE != null) { PROGRESS.pos = ASIDE; ASIDE = null; } };
self.trialStop = (json) => post({type: 'stop', ...JSON.parse(json)});
// what comes out of the reading: a message of analyzer/analyzer.py, with what trial_glue.send puts in. What is JSON text in it stays text: 330.0 must not become 330
self.trialMessage = (text) => post({type: 'message', message: JSON.parse(text), pos: PROGRESS.pos, grabs: STATS.grabs});

let lastPos = 0, lastState = '';
setInterval(() => {
  if (PROGRESS.pos !== lastPos || PROGRESS.state !== lastState) { lastPos = PROGRESS.pos; lastState = PROGRESS.state; post({type: 'pos', pos: PROGRESS.pos, state: PROGRESS.state, grabs: STATS.grabs, aside: ASIDE != null}); }
}, 500);

// ---------------------------------------------------------------- load and run
let PY          = null , WARM                                         = null;          // WARM: load() begun before a file was chosen (app.js warmUp)
// While loading, the page is told every 2 s how much has come in (bytes of what is fetched, requests still open, the step), so that it can tell a slow line
// that goes on from one that has stopped (app.js loadStalled). The responses are only counted on a copy (clone): what Pyodide gets is untouched.
const LOADP = {bytes: 0, open: 0, step: 0, failed: 0};
function watchLoad() {
  const f0 = self.fetch;
  self.fetch = async (...a) => {
    LOADP.open++; let r          ;
    try { r = await f0(...a); } catch (e) { LOADP.open--; LOADP.failed++; throw e; }
    if (!r.ok) LOADP.failed++;
    if (!r.ok || !r.body) { LOADP.open--; return r; }
    const rd = r.clone().body .getReader();
    (async () => { try { for (;;) { const x = await rd.read(); if (x.done) break; LOADP.bytes += x.value.length; } } catch (e) { LOADP.failed++; } LOADP.open--; })();
    return r;
  };
  const iv = setInterval(() => post({type: 'loadprog', ...LOADP}), 2000);
  return () => { clearInterval(iv); self.fetch = f0; };
}
async function load() {
  const unwatch = watchLoad();
  try { return await load1(); } finally { unwatch(); }
}
async function load1() {
  const T                         = {}; let t = now();
  PY = await startPython({done: part => { T[part + '_ms'] = now() - t; t = now(); LOADP.step++; }, say: (text, err) => post({type: 'log', text, ...(err ? {err} : {})})});
  return T;
}

// frame number of a time stamp, and decode number of the key frame before a frame: for the frames from number a on
function index(a        ) {
  for (let d = a; d < MP4.count; d++) TS_TO_N.set(Math.round(MP4.cts[d] * 1e6 / MP4.timescale), MP4.presOf[d]);
  for (let n = a; n < MP4.count; n++) { let k = MP4.order[n]; while (k > 0 && !MP4.key[k]) k--; KEY_OF[n] = k; }
}

// the page's steps, one at a time: {type:'call', req, name, args}; the answer is {type:'result', req, value}
async function call(name        , args            ) {
  PY.globals.set('ARGS', PY.toPy(args || []));
  const r = await PY.runPythonAsync(`trial_glue.${name}(*ARGS)`);
  return r === undefined ? null : r;
}

async function start(m       ) {
  const T                          = {}; const t00 = now();
  ID = m.id; RETRY = m.opts.retry || 0;
  post({type: 'stage', stage: 'load'});
  // the file is looked at while Python is still loading: one that cannot be read is said at once. Where its frames must be walked
  // through one by one (fragmented mp4, mkv), the first worker does it and the page hands it to the others.
  if (!m.port) FILE = videoOf(m.file)          ;
  const loading = WARM || load(); loading.catch(() => {});
  const disk = setInterval(() => post({type: 'disk', n: READ.n}), 2000);
  try {
    if (m.port) ({file: FILE, mp4: MP4, grow: GROW} = await (await import('./grow_video.js?v=8489b5a36d')).received(m.port, a => { if (KEY_OF) index(a); })                                                   );      // its file has no size: only demux() and a Gop ask for one
    else MP4 = await demux(FILE, ID > 0 ? () => FRAMES : null, m.opts.lazy)       ;
  } finally { clearInterval(disk); }
  T.demux_ms = MP4.ms;
  if (ID === 0 && MP4.lazy) post({type: 'lazy', count: MP4.count, fps: MP4.fps, keys: MP4.lazy.keys});
  else if (ID === 0 && MP4.kind !== 'mp4' && !GROW) post({type: 'frames', mp4: MP4});
  if (ID === 0) post({type: 'log', text: `file: ${MP4.kind} ${MP4.codec}, ${MP4.count} frames, ${MP4.reads} reads, ${Math.round(MP4.bytes  / 1e3)} KB, ${MP4.ms} ms${MP4.lost ? `, ${MP4.lost} frames past the end` : ''}`});
  if (m.opts.flushGrace) FLUSH_GRACE = m.opts.flushGrace;
  if (m.opts.reuse === false) REUSE = false;
  LOOKERS = m.opts.la ?? (navigator.hardwareConcurrency >= 4 ? 3 : 1);
  DEC_CONFIG = {codec: MP4.codec, ...(MP4.desc ? {description: MP4.desc} : {}), codedWidth: MP4.width, codedHeight: MP4.height,
                hardwareAcceleration: m.opts.hw || 'no-preference'};
  const sup = typeof VideoDecoder !== 'undefined' && await VideoDecoder.isConfigSupported(DEC_CONFIG).catch(() => null);
  if (!sup || !sup.supported) throw new Say(MP4.name === 'H.264' ? WORDS.h264 : WORDS.codec(MP4.name), 'not supported: ' + MP4.codec);
  SW_OK = !!(await VideoDecoder.isConfigSupported({...DEC_CONFIG, hardwareAcceleration: 'prefer-software'}).catch(() => null))?.supported;
  if (m.opts.soft === false && /^avc/.test(MP4.codec)) SW_OK = false;      // the page's probe got no picture from software (Vivaldi)
  // Where there are cores to spare, software from the start: a hardware decoder is quicker, but to get each picture back from the graphics card
  // takes longer than that (RTX 4060, 1080p: 15 ms a picture; 39 min of it: 429 s, in software 401 s).
  if (!m.opts.hw && SW_OK && navigator.hardwareConcurrency >= 12) SW_ONLY = true;
  const avcc = /^avc[13]/.test(MP4.codec) && MP4.desc && new Uint8Array((MP4.desc.buffer || MP4.desc)               , MP4.desc.byteOffset || 0);
  DROP = avcc && avcc[0] === 1 && m.opts.drop !== false ? (avcc[4] & 3) + 1 : 0;
  if (MP4.lazy) {
    LAZY = new Map(MP4.lazy.keys.map((n, k)                   => [n, k]));
    TS_TO_N = new Map(); for (let n = 0; n < MP4.count; n++) TS_TO_N.set(tsOf(n), n);
    KEY_OF = new Array(MP4.count); for (let n = 0, k = 0; n < MP4.count; n++) { if (LAZY.has(n)) k = n; KEY_OF[n] = k; }
  } else { TS_TO_N = new Map(); KEY_OF = new Array(MP4.count); index(0); }
  T.codec = MP4.codec; T.frames = MP4.count; T.fps = MP4.fps;
  post({type: 'video', vOff: MP4.vOff || 0, short: MP4.stopped ? MP4.presTs[MP4.count - 1] : null, unfinished: !!MP4.unfinished, fps: MP4.fps, count: MP4.count, width: MP4.width, height: MP4.height, codec: MP4.codec, kind: MP4.kind});
  Object.assign(T, await loading);
  T.load_ms = now() - t00;
  if (m.opts.far !== false) await (await import('./fardecoder.js?v=8489b5a36d')).install();      // ?far=0: the decoder in this thread
  T.decoder = await pickDecoder(!!m.opts.hw);
  await call('prep', [GROW ? {...m.opts, grows: true, even: GROW.even} : m.opts]);
  T.start_ms = now() - t00;
  post({type: 'ready', T});
}

self.onmessage = async (ev                        ) => {
  const m = ev.data;
  if (m.type === 'frames') { gotFrames(m.mp4); return; }
  if (m.type === 'soFar') { SO_FAR = true; return; }
  try {
    if (m.type === 'warm') { WARM = load(); await WARM; return; }
    if (m.type === 'start') { await start(m); return; }
    if (m.type === 'call') {
      let value;
      if (m.name === '_stats') {              // the totals of this worker, at the end
        const files = m.args[0] ? JSON.parse(PY.runPython('trial_glue.files_json()')          ) : null;
        value = {T: {py: JSON.parse(PY.runPython('trial_glue.timings_json()')          ), src: STATS, frame: FRAME_INFO,
                     wasm_heap_mb: PY._module && PY._module.HEAP8 ? PY._module.HEAP8.length / 1e6 : null}, files};
      } else value = await call(m.name, m.args);
      PROGRESS.state = '';
      post({type: 'stage', stage: 'idle'});
      post({type: 'result', req: m.req, value});
    }
  } catch (e) {
    if (UNEVEN) { post({type: 'uneven', why: UNEVEN}); return; }
    const unfetched = /dynamically imported module|module script failed/i.test(String(e && (e          ).message));      // import(): a file of the page did not come in
    post({type: 'error', net: unfetched || !PY && LOADP.failed > 0, text: errorText(e          ), say: (e          ) && (e          ).say || SAID && SAID.say || (gone(e) ? WORDS.file : undefined), gpu: (e          ) && (e          ).gpu});
  }
};
