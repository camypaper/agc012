// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The sound of the matches of a camera: what a track of sound gives (a capture card, a microphone, a shared window: it is not known here which) is
// encoded, held, and cut out for a match. It runs in the worker that has the video (collect/page/capture_worker.js), which fetches it only when there is sound.
//
//   const s = new Sound({shift, lost})     shift: s the sound is put later than it came. lost(why): it is over, and the video is not
//   s.run(readable)                        of AudioData (MediaStreamTrackProcessor)
//   s.frame(ts, t0)                        a frame of the video came just now: its timestamp, and that of the first one (s)
//   s.trim(t), s.cut(start, end, from)     in the time of the video, s from its first frame. cut: {bytes, trak} for a mp4 (pool.js), or null
//   await s.end()                          the video is over: what came until now can still be cut out
//
// Two clocks. The timestamps of the frames and of the sound do not count from the same moment (12/25, Chromium 160: those of a camera went by the clock of the
// PC, those of a microphone began at 0). What is common to both is when they come here. So each stream has a Clock: what is to be added to its
// timestamps for the time it comes at. How long a device takes until it gives something cannot be seen from here: that is what `shift` is for.
//
// The sound that is written has no holes and just as many samples as time went by, whatever the device counts: where it runs a little fast or slow, a sample
// is added or left out here and there; where nothing came, there is silence. A player may go by the number of samples or by the times: it is the same.
import {soundTrack} from './matchcut.js?v=4b33d828f4';

const AHEAD = .3;                        // s of sound that are looked at before the first of it is used: one that came late alone is no hole
const HOLE = .04, NEAR = .001;           // s off: from here on it is silence, or left out; up to here it is nothing
const PULL = .005;                       // in between: so much faster or slower. Not to be heard
const LONGEST = 1200;                    // s of silence at most: no match, and no video in memory, is as long
const KEEP = 32 << 20;                   // bytes held (some 25 minutes: more than there is of the video)
const BITRATE = 160000;

/** A piece of sound as it came */
                                                                        
                                

/** What is to be added to the timestamps of a stream for the time they come at (s). The soonest of the last seconds counts: anything can be late, nothing comes too soon. */
export class Clock {
                                                                   
  constructor() { this.off = NaN; this.low = [Infinity, Infinity]; this.turn = 0; }
  add(ts        , now        ) {
    const d = now - ts;
    if (now >= this.turn) {              // every 10 s
      const low = Math.min(...this.low);
      if (low > this.off) this.off = low - this.off > .25 ? low : Math.min(low, this.off + .003);      // clocks drift apart by less; a PC that is busy for a while is none
      this.low = [this.low[1], Infinity]; this.turn = now + 10;
    }
    this.low[1] = Math.min(this.low[1], d);
    if (!(d >= this.off)) this.off = d;
  }
}

const reclaimed = (e       ) => e.name === 'QuotaExceededError';      // the browser takes an encoder back that had nothing to do for a while

export class Sound {
                                                                                                                             
                                               
                                                                           
                                                                                                                                                                                        
                                                                   
                                                                                                                                                             
                              
  constructor({shift = 0, lost}                                               ) {
    this.shift = shift; this.lost = lost; this.clock = new Clock(); this.video = new Clock(); this.t0 = NaN;
    this.queue = []; this.held = 0;
    this.packets = []; this.bytes = 0;
    this.enc = null; this.cfg = null; this.what = null; this.late = 0;
    this.start = NaN; this.made = 0;     // the samples that went into the encoder, from `start` (s, in the time of the video)
    this.out = NaN;                      // up to where (the same time) what went in has come out
    this.failed = null; this.over = this.gone = false; this.last = performance.now(); this.reader = null;
    this.done = Promise.resolve();
  }
  get quiet() { return (performance.now() - this.last) / 1000; }
  frame(ts        , t0        ) { this.t0 = t0; this.video.add(ts, performance.now() / 1000); }
  run(readable                           ) { this.done = this.all(readable); }
  async all(readable                           ) {
    const r = this.reader = readable.getReader(); let why = 'the track ended';
    try {
      while (true) { const {done, value} = await r.read(); if (done) break; await this.take(value); }
    } catch (e) { why = String(e); r.cancel().catch(() => {}); }
    try { while (this.queue.length) await this.next(); if (this.enc) await this.enc.flush(); } catch (e) { why = String(e); }
    if (this.enc && this.enc.state !== 'closed') this.enc.close();
    this.enc = null; this.queue = [];
    this.gone = true; if (!this.over) this.lost(why);
  }
  async end() {
    this.over = true; if (this.reader) this.reader.cancel().catch(() => {});
    await Promise.race([this.done, new Promise(ok => setTimeout(ok, 3000))]);
  }

  async take(d           ) {
    const now = performance.now(), n = d.numberOfFrames, rate = d.sampleRate, ts = d.timestamp / 1e6, pcm                 = [];
    this.last = now; this.clock.add(ts, now / 1000 - n / rate);                       // it comes when its last sample was heard
    try { for (let c = 0; c < Math.min(2, d.numberOfChannels); c++) { const x = new Float32Array(n); d.copyTo(x, {planeIndex: c, format: 'f32-planar'}); pcm.push(x); } } finally { d.close(); }
    if (!this.cfg) await this.choose(rate, pcm.length);
    this.queue.push({ts, n, rate, pcm}); this.held += n / rate;
    while (this.held > AHEAD) await this.next();
  }
  // The first of the queue into the encoder
  async next() {
    if (this.failed) throw this.failed;
    const q = this.queue[0], R = this.cfg .sampleRate, drop = () => { this.queue.shift(); this.held -= q.n / q.rate; };
    if (!(this.video.off === this.video.off)) { drop(); return; }                      // no video yet
    const to = this.clock.off + this.shift - this.video.off - this.t0;                 // from its timestamps to the time of the video
    if (!this.enc || this.enc.state === 'closed') {                                     // the first one, or one anew
      if (!(this.start === this.start)) this.begin(q.ts + to);
      else {                             // what was still in the one before is lost: go on where the sound ends, with silence for that
        const on = this.start + this.made / R, from = Math.min(this.out, on);
        this.begin(from); await this.silence(on - from);
      }
    }
    let at = this.start + this.made / R, e = Infinity;
    for (const x of this.queue) { e = Math.min(e, x.ts + to - at); at += x.n / x.rate; }
    if (e > LONGEST || e < -5) { if (e < 0) this.shed(this.packets.length); if (this.enc) this.enc.close(); this.begin(q.ts + to); e = 0; }      // e < -5: the time of the video was set back
    if (e < -HOLE) { drop(); return; }
    if (e > HOLE) { await this.silence(e); e = 0; }
    const n = q.n * R / q.rate, m = Math.round(n + (Math.abs(e) < NEAR ? 0 : Math.max(-PULL * n, Math.min(PULL * n, e * R)))); drop();
    await this.encode(Array.from({length: this.cfg .numberOfChannels}, (_, c) => stretched(q.pcm[Math.min(c, q.pcm.length - 1)], m)), m);
  }
  begin(start        ) {
    this.start = this.out = start; this.made = 0;
    const {rate} = this.what , base = Math.round((start - this.late) * rate);
    this.enc = new AudioEncoder({error: e => { if (reclaimed(e)) this.enc = null; else this.failed = e; }, output: c => {
      const data = new Uint8Array(c.byteLength); c.copyTo(data); this.bytes += data.length;
      const at = base + Math.round(c.timestamp * rate / 1e6); this.packets.push({at, data});
      this.out = (at + Math.round((c.duration || 0) * rate / 1e6)) / rate + this.late;
      while (this.bytes > KEEP && this.packets.length) this.shed(1);
    }});
    this.enc.configure(this.cfg );
  }
  async silence(s        ) {
    const R = this.cfg .sampleRate;
    for (let left = Math.round(s * R); left > 0; left -= R) await this.encode(Array.from({length: this.cfg .numberOfChannels}, () => new Float32Array(Math.min(left, R))), Math.min(left, R));
  }
  async encode(pcm                , m        ) {
    const enc = this.enc, R = this.cfg .sampleRate; if (!enc || !m) return;
    const data = new Float32Array(m * pcm.length); pcm.forEach((x, c) => data.set(x, c * m));
    const a = new AudioData({format: 'f32-planar', sampleRate: R, numberOfFrames: m, numberOfChannels: pcm.length, timestamp: Math.round(this.made / R * 1e6), data});
    try { enc.encode(a); } catch (e) { if (enc.state !== 'closed') throw e; } finally { a.close(); }      // closed: failed, or it is made anew (next)
    this.made += m;
    while (enc.state === 'configured' && enc.encodeQueueSize > 8) await new Promise(ok => { enc.addEventListener('dequeue', ok, {once: true}); setTimeout(ok, 100); });
  }
  // AAC where it can be made (more players know it in a mp4), else Opus. One that is said to work but does not is passed over
  async choose(rate        , channels        ) {
    let why          = null;
    for (const [codec, sampleRate] of [['mp4a.40.2', rate], ['mp4a.40.2', 48000], ['opus', 48000]]                      ) {
      const cfg = {codec, sampleRate, numberOfChannels: channels, bitrate: BITRATE};
      if (!(await AudioEncoder.isConfigSupported(cfg).catch(() => ({supported: false}))).supported) continue;
      try {
        const {desc, late} = await tried(cfg);
        this.what = {codec: codec === 'opus' ? 'A_OPUS' : 'A_AAC', desc, channels, rate: sampleRate}; this.late = late; this.cfg = cfg; return;
      } catch (e) { why = e; }
    }
    throw why || new Error('no encoder for sound');
  }

  shed(k        ) { for (const p of this.packets.splice(0, k)) this.bytes -= p.data.length; }
  trim(t        ) { if (!this.what) return; const at = (t - 1) * this.what.rate; let k = 0; while (k < this.packets.length && this.packets[k].at < at) k++; this.shed(k); }
  cut(start        , end        , from        ) { return this.what && soundTrack(this.what, this.packets, start, end, {from, id: 2, movie: 1000000}); }
}

function stretched(x              , m        ) {
  const n = x.length; if (m === n) return x;
  const y = new Float32Array(m);
  for (let i = 0; i < m; i++) { const q = i * n / m, k = Math.floor(q), a = x[k]; y[i] = a + ((k + 1 < n ? x[k + 1] : a) - a) * (q - k); }
  return y;
}

// A click is encoded and decoded: -> {desc: what a decoder needs, late: s by which it comes out later than it went in}. An encoder may put some silence
// before the sound (AAC up to 44 ms), and whether its timestamps make up for it depends on the encoder
async function tried(cfg                    ) {
  const R = cfg.sampleRate, ch = cfg.numberOfChannels, n = R / 2, click = Math.round(R / 4), x = new Float32Array(n * ch);
  for (let c = 0; c < ch; c++) for (let i = -24; i <= 24; i++) x[c * n + click + i] = .8 * Math.cos(i / 24 * Math.PI / 2);
  let bad = null                , desc = null                     , top = 0, at = 0; const stop = (e       ) => { bad = bad || e; };
  const got                      = [];
  const enc = new AudioEncoder({error: stop, output: (c, m) => { got.push(c); const d = m && m.decoderConfig && m.decoderConfig.description; if (d) desc = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)) : new Uint8Array(d).slice(); }});
  const dec = new AudioDecoder({error: stop, output: d => {
    const y = new Float32Array(d.numberOfFrames); d.copyTo(y, {planeIndex: 0, format: 'f32-planar'});
    y.forEach((v, i) => { if (Math.abs(v) > top) { top = Math.abs(v); at = d.timestamp / 1e6 + i / d.sampleRate; } }); d.close();
  }});
  const all = async () => {
    enc.configure(cfg); const a = new AudioData({format: 'f32-planar', sampleRate: R, numberOfFrames: n, numberOfChannels: ch, timestamp: 0, data: x}); enc.encode(a); a.close(); await enc.flush();
    if (!desc) throw new Error('no description');
    dec.configure({...cfg, description: desc}); for (const c of got) dec.decode(c); await dec.flush();
  };
  try {
    await Promise.race([all(), new Promise((_, no) => setTimeout(() => no(new Error('the encoder of sound does not answer')), 3000))]);
    if (bad) throw bad;
    // The decoder of Opus takes the start (312 samples here) off by itself, so there it is not to be seen. In a mp4 it is there: its times count all that is decoded
    const late = cfg.codec === 'opus' ? (desc [10] | desc [11] << 8) / 48000 + got[0].timestamp / 1e6 : at - click / R;
    return {desc: desc , late: top > .1 && Math.abs(late) < .1 ? late : 0};
  } finally { for (const c of [enc, dec]) if (c.state !== 'closed') c.close(); }
}
