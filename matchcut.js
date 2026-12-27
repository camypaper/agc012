// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// One match taken out of a recording as a mp4, not encoded again: cutMatch(file, t0, t1) -> {blob, start, end, ...}.
// mp4, mov, fragmented mp4 and mkv; H.264, HEVC, AV1 (in mp4 also VP9). Every audio track is kept. No page and no global state is used: it runs in a page or in a worker.
//
// The blob is a new header (ftyp, moov) and then pieces of the file itself (File.slice): nothing of the video is read into memory or copied.
// So the file must still be there, and unchanged, when the blob is saved or played; if it is not, reading the blob fails (NotReadableError).
// What stands between the samples in the file (block headers of a mkv, moof boxes) comes along inside mdat; nothing points at it.
//
// It begins at the last key frame at or before t0 and ends with the last frame before t1. The edit list is only used for what is shorter than a frame or two (the delay
// of B-frames; audio packets that do not begin where the video does), never to hide the stretch between the key frame and t0: a player that leaves edit lists out
// would then show that stretch, with the sound off by all of it (up to some seconds).
import {CLUSTER, EBML, INFO, Piece, SEGMENT, Say, TRACKS, WORDS, boxes, child, element, element2, gone, inside, mp4, path, uint, readBytes} from './demux.js?v=4b33d828f4';
                                          

/**
 * Why it cannot be done. `kind`, for the page to choose its words by:
 * - `format`: a container, or something in it, that is not supported (laced or packed mkv blocks, several edits, several sample descriptions, PCM)
 * - `video` / `audio`: a codec that is not put into a mp4 here (`codec`: its name in the file)
 * - `none`: no video track
 * - `cut`: a mp4 whose recording was not ended properly: its table is missing
 * - `broken`: damaged
 * - `range`: no frame of the file is in the range
 * - `file`: the file could not be read (gone, or written to)
 */
                                                                                                       
export class CutError extends Error {
                                                                
  constructor(kind              , why        , codec         ) { super(why); this.name = 'CutError'; this.kind = kind; this.codec = codec; }
}

                        
                                          
                                                                                                                                                
                                                      
                                                                                                         
                                                                                         
                                                                             
  
/** A track of the source. Times are in 1/scale s; a sample is shown at pts / scale + shift (s, in the source's own time). */
              
                 
                
                
                                                                                       
                
                                                      
                 
                  
                    
                
                                                               
                                        
                                                                                                        
                                        
                                            
                                                        
  
/** A track of a mkv. delay: s; rate, long (how long a packet is, from its first two bytes, in 1/rate s): of a sound track */
                                                                                                                                                                                    
/** The blocks of one track of a mkv, in the order of the file */
                                                                                                                      

const EPS = 5e-4;                        // s: times are compared to half a ms (a mkv has no finer ones)
const MOVIE = 90000;                     // the timescale of the movie: the length of edits
const JOIN = 64 << 10;                   // samples closer than this in the file are taken in one piece, with what is between them
const VIDEO = ['avc1', 'avc3', 'hvc1', 'hev1', 'av01', 'vp09'], AUDIO = ['mp4a', 'Opus', 'fLaC', 'alac', 'ac-3', 'ec-3'];

// ---------------------------------------------------------------- writing boxes
function join(parts                     ) { let n = 0; for (const p of parts) n += p.length; const u = new Uint8Array(n); n = 0; for (const p of parts) { u.set(p, n); n += p.length; } return u; }
const str = (s        ) => [...s].map(c => c.charCodeAt(0));
function u32s(list                   ) { const u = new Uint8Array(4 * list.length), v = new DataView(u.buffer); for (let i = 0; i < list.length; i++) v.setUint32(4 * i, list[i]); return u; }
const u32 = (...list          ) => u32s(list);
const u16 = (...list          ) => list.flatMap(x => [x >> 8 & 255, x & 255]);
const zeros = (n        ) => new Uint8Array(n);
function box(type        , ...parts                     ) { const b = join(parts); return join([u32(8 + b.length), str(type), b]); }
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
const lookOf = (video         , w        , h        ) => join([zeros(8), u16(0, video ? 0 : 1, video ? 0 : 0x100, 0), MATRIX, u32(w * 65536, h * 65536)]);
const hdlrOf = (video         ) => box('hdlr', u32(0, 0), str(video ? 'vide' : 'soun'), zeros(12), str(video ? 'VideoHandler' : 'SoundHandler'), [0]);
// as [how many, value], one after the other
function runs(list          ) { const o           = []; for (const v of list) { if (o.length && o[o.length - 1] === v) o[o.length - 2]++; else o.push(1, v); } return o; }

// ---------------------------------------------------------------- mp4, mov
async function readMp4(file             )                   {
  const all = await mp4(file, new Piece(file, 64 << 10, false), null, []), first = all.find(x => x.media === 'vide');
  return all.filter(x => x === first || x.media === 'soun').map(x => {
    const u8 = x.trak, dv = new DataView(u8.buffer), trak = {start: 0, end: u8.length}, video = x === first;
    const stsd = path(u8, dv, trak, ['mdia', 'minf', 'stbl', 'stsd']) , e = boxes(u8, dv, stsd.start + 8, stsd.end).next().value;
    if (!e || dv.getUint32(stsd.start + 4) !== 1) throw new CutError('format', 'not one sample description');
    if (!(video ? VIDEO : AUDIO).includes(e.type)) throw new CutError(video ? 'video' : 'audio', 'codec ' + e.type, e.type);
    if (x.edit && !x.edit.only) throw new CutError('format', 'several edits');
    const tkhd = child(u8, dv, trak, 'tkhd') , mdhd = path(u8, dv, trak, ['mdia', 'mdhd']) , hdlr = path(u8, dv, trak, ['mdia', 'hdlr']) , udta = child(u8, dv, trak, 'udta');
    const mov = dv.getUint32(hdlr.start + 4) !== 0;                         // QuickTime's handler: 'mhlr' where a mp4 has 0
    const lead = x.edit ? x.edit.lead : 0;
    return {
      video, scale: x.timescale, shift: lead - (x.edit ? x.edit.media / x.timescale : 0), until: x.edit && x.edit.dur ? lead + x.edit.dur : Infinity,
      pts: x.cts, dts: x.dts , key: x.key, sizes: x.sizes, offsets: x.offsets, codec: e.type, entry: video ? u8.slice(e.start - 8, e.end) : soundEntry(u8, dv, e),
      flags: dv.getUint32(tkhd.start) & 0xffffff, look: u8.slice(tkhd.end - 60, tkhd.end), lang: u8.slice(mdhd.end - 4, mdhd.end - 2),
      hdlr: mov ? hdlrOf(video) : u8.slice(hdlr.start - 8, hdlr.end), udta: mov || !udta ? zeros(0) : u8.slice(udta.start - 8, udta.end),
    };
  });
}
// the sample entry of a sound track as a mp4 has it. QuickTime has longer ones, with what a mp4 needs (esds) one box further in
function soundEntry(u8            , dv          , e     ) {
  const version = dv.getUint16(e.start + 8), kids = {start: e.start + [28, 44, 64][version], end: e.end};
  if (version === 0 && !child(u8, dv, kids, 'wave')) return u8.slice(e.start - 8, e.end);
  const esds = version <= 2 && (child(u8, dv, kids, 'esds') || path(u8, dv, kids, ['wave', 'esds']));
  if (e.type !== 'mp4a' || !esds || version === 2) throw new CutError('audio', `${e.type}, a QuickTime entry of version ${version}`, e.type);
  return box('mp4a', u8.slice(e.start, e.start + 8), zeros(8), u8.slice(e.start + 16, e.start + 18), u16(16, 0, 0), u8.slice(e.start + 24, e.start + 28), u8.slice(esds.start - 8, esds.end));
}

// ---------------------------------------------------------------- mkv
const TIME = 0xe7, CRC = 0xbf, BLOCK = 0xa1, SIMPLE = 0xa3, GROUP = 0xa0, REFERENCE = 0xfb;
const AFTER = 3;                         // s read past t1: the frames that are shown before t1 and stand after it, and the sound, which may stand later than the video
// The elements one after the other from `off`. see(id, size, where the body is in the file, the same in piece.u8) says 'in' (go into it), 'stop', or nothing: go past it.
// It is not called before all of the body is there, if wants(id). Returns whether something that is no element was met: what follows was never written.
async function walk(piece       , off        , end        , wants                         , see                                                                               ) {
  while (off < end) {
    if (!piece.has(off, 32)) await piece.move(off, 32);
    const at = off - piece.at, e = element(piece.u8, at, piece.u8.length);
    if (!e) return true;
    const [id, n, body] = e, need = body - at + n;
    if (wants(id) && !piece.has(off, need)) { if (!await piece.move(off, need)) return true; continue; }
    const go = see(id, n, piece.at + body, body);
    if (go === 'stop') return false;
    if (go !== 'in' && n < 0) return true;
    off = go === 'in' ? piece.at + body : piece.at + body + n;
  }
  return false;
}
async function readMkv(file             , t0        , t1        )                                             {
  // 1. the head, and where every cluster is up to t1 (only their headers are read)
  const small = new Piece(file, 4 << 10, false);
  const clusters                               = [];
  let found                    = null;
  let tick = 1e-3, base = NaN;
  await walk(small, 0, file.size, id => id === INFO || id === TRACKS || id === TIME, (id, n, bodyAt, o) => {
    const u8 = small.u8;
    if (id === SEGMENT) return 'in';
    if (id === INFO) { for (const i of inside(u8, o, o + n)) if (i.id === 0x2ad7b1) tick = uint(u8, i.o, i.n) / 1e9; }
    else if (id === TRACKS && !found) found = mkvTracks(u8.subarray(o, o + n));
    else if (id === CLUSTER) {
      let t = element(u8, o, u8.length); if (t && t[0] === CRC) t = element(u8, t[2] + t[1], u8.length);
      const known = n >= 0 && t && t[0] === TIME && t[2] + t[1] <= u8.length;
      const c = {at: bodyAt, time: known ? uint(u8, t [2], t [1]) * tick : NaN}; clusters.push(c);
      if (!known) { small.len = 1 << 20; small.ahead = true; return 'in'; }           // block by block from here: all of it is read
      if (clusters.length === 1) base = c.time;
      if (c.time > base + t1 + AFTER) return 'stop';
    } else if (id === TIME && clusters.length) {                           // of a cluster whose size is not known: it is gone through
      const c = clusters[clusters.length - 1]; c.time = uint(u8, o, n) * tick;
      if (clusters.length === 1) base = c.time;
      if (c.time > base + t1 + AFTER) return 'stop';
    }
    return undefined;
  });
  if (small.next) small.next.p.catch(() => {});
  if (!found || !clusters.length) throw new CutError('broken', 'no Tracks or no Cluster in the mkv');
  const tracks = found              , video = tracks.find(t => t.video) ;
  if (clusters.length > 1 && !(clusters[clusters.length - 1].time >= 0)) clusters.pop();      // cut off before its time was written
  const lastAt = clusters[clusters.length - 1].time > base + t1 + AFTER ? clusters.pop() .at : file.size;

  // 2. the blocks of the clusters from i up to (not with) j
  // most: video blocks at most
  const blocks = async (i        , j        , most = Infinity) => {
    const piece = new Piece(file, 1 << 20, most === Infinity);
    const got = new Map                (tracks.map(t => [t.id, {ticks: [], key: [], sizes: [], offsets: [], cluster: [], toc: []}]));
    let time = 0, c = i, seen = 0; let group                                                          = null;
    const junk = await walk(piece, clusters[i].at, j < clusters.length ? clusters[j].at : lastAt, id => id === TIME, (id, n, bodyAt, o) => {
      const u8 = piece.u8;
      if (id === CLUSTER) { while (c + 1 < clusters.length && clusters[c + 1].at <= bodyAt) c++; return 'in'; }
      if (id === GROUP) { group = {end: bodyAt + n, ref: false, last: null}; return 'in'; }
      if (id === TIME) time = uint(u8, o, n);
      else if (id === REFERENCE && group && bodyAt < group.end) { group.ref = true; if (group.last) group.last.key[group.last.key.length - 1] = false; }
      else if (id === SIMPLE || id === BLOCK) {
        const [no, w] = element2(u8, o), g = got.get(no); if (!g) return undefined;
        const p = o + w;
        if (p + 5 > u8.length) return undefined;                                       // the file ends here
        if (u8[p + 2] & 6) throw new CutError('format', 'laced blocks');
        g.ticks.push(time + piece.dv.getInt16(p)); g.offsets.push(bodyAt + w + 3); g.sizes.push(n - w - 3); g.cluster.push(c); g.toc.push(u8[p + 3] << 8 | u8[p + 4]);
        g.key.push(id === SIMPLE ? !!(u8[p + 2] & 0x80) : !(group && group.ref));
        if (id === BLOCK && group) group.last = g;
        if (no === video.id && ++seen >= most) return 'stop';
      }
      return undefined;
    });
    if (piece.next) piece.next.p.catch(() => {});
    if (junk) for (const g of got.values()) for (const a of Object.values(g)) a.pop();     // the last one may be only half written
    return got;
  };
  const head = (await blocks(0, clusters.length, 40)).get(video.id) ;
  if (!head.ticks.length) throw new CutError('broken', 'no frame in the file');
  const origin = Math.min(...head.ticks) * tick;
  // the cluster with the last key frame before t0, and one more: the sound that goes with the key frame may stand before it
  let near = 0; while (near + 1 < clusters.length && clusters[near + 1].time <= origin + t0 + EPS) near++;
  let from = near;
  for (let back = 1; from > 0; back *= 2) {
    from = Math.max(0, near - back);
    const v = (await blocks(from, near + 1)).get(video.id) ; let k = v.key.length - 1;
    while (k >= 0 && !(v.key[k] && v.ticks[k] * tick <= origin + t0 + EPS)) k--;
    if (k >= 0 && v.cluster[k] > from) { from = v.cluster[k] - 1; break; }
  }
  const got = await blocks(from, clusters.length);
  return {origin, tracks: tracks.map(t => {
    const g = got.get(t.id) ; let scale = t.rate , pts          ;
    if (t.video) { scale = Math.round(1 / tick); if (Math.abs(scale * tick - 1) > 1e-9) scale = 1e6; pts = g.ticks.map(x => Math.round(x * tick * scale)); }
    else pts = evenSound(g.ticks.map(x => x * tick * scale), g.toc.map(t.long ), 1.5 * tick * scale);
    return {...t, scale, shift: -t.delay, until: Infinity, pts, dts: null, key: g.key, sizes: g.sizes, offsets: g.offsets};
  })};
}
// The times of a mkv are rounded (to 1 ms), an audio packet is not a whole number of ms long: the packets follow one another without gaps as long as that agrees with the times.
// most: how far off a time may be
function evenSound(times          , long          , most        ) {
  const o           = [];
  for (let i = 0; i < times.length; i++) { const next = i ? o[i - 1] + long[i - 1] : NaN; o.push(Math.abs(times[i] - next) <= most ? next : Math.max(Math.round(times[i]), i ? o[i - 1] + 1 : -Infinity)); }
  return o;
}
// u8: the body of Tracks
function mkvTracks(u8            ) {
  const out             = [];
  for (const t of inside(u8, 0, u8.length)) {
    if (t.id !== 0xae) continue;
    const g                       = {}; for (const e of inside(u8, t.o, t.o + t.n)) g[e.id] = e;
    const num = (from                      , id        , none = 0) => from[id] ? uint(u8, from[id].o, from[id].n) : none;
    const type = num(g, 0x83), video = type === 1;
    if (type !== 1 && type !== 2 || video && out.some(x => x.video)) continue;
    const codec = new TextDecoder().decode(u8.slice(g[0x86].o, g[0x86].o + g[0x86].n)).replace(/\0+$/, ''), priv = g[0x63a2] ? u8.slice(g[0x63a2].o, g[0x63a2].o + g[0x63a2].n) : null;
    if (g[0x6d80]) throw new CutError('format', 'the blocks of this mkv are packed (ContentEncodings)');
    const v                       = {}, sub = g[video ? 0xe0 : 0xe1]; if (sub) for (const e of inside(u8, sub.o, sub.o + sub.n)) v[e.id] = e;
    let what                                                              ;
    if (video) {
      const as = ({'V_MPEG4/ISO/AVC': ['avc1', 'avcC'], 'V_MPEGH/ISO/HEVC': ['hvc1', 'hvcC'], V_AV1: ['av01', 'av1C']}                                                           )[codec];
      if (!as || !priv) throw new CutError(as ? 'broken' : 'video', 'codec ' + codec, codec);
      const w = num(v, 0xb0), h = num(v, 0xba), dw = num(v, 0x54b0, w) * h, dh = num(v, 0x54ba, h) * w;          // DisplayWidth and -Height: the shape of a pixel
      const pasp = dw !== dh && num(v, 0x54b2) === 0 ? box('pasp', u32(dw, dh)) : [];
      what = {codec: as[0], look: lookOf(true, w, h), entry: box(as[0], zeros(6), u16(1), zeros(16), u16(w, h), u32(0x480000, 0x480000, 0), u16(1), zeros(32), u16(24, 0xffff), box(as[1], priv), pasp)};
    } else what = {...soundOf(codec, priv, num(v, 0x9f, 1)), look: lookOf(false, 0, 0)};
    out.push({...what, video, id: num(g, 0xd7), delay: num(g, 0x56aa) / 1e9, flags: video || !out.some(x => !x.video) ? 3 : 2, lang: [0x55, 0xc4], hdlr: hdlrOf(video), udta: zeros(0)});
  }
  if (!out.some(x => x.video)) throw new CutError('none', 'no video track');
  return out;
}
// an audio track of a mkv: its sample entry, its rate, and how long a packet is (long(its first two bytes), in 1/rate s)
function soundOf(codec        , priv                   , ch        )                                                                                  {
  const entry = (type        , rate        , more            ) => box(type, zeros(6), u16(1), zeros(8), u16(ch, 16, 0, 0), u32((rate < 65536 ? rate : 0) * 65536), more);
  if (codec === 'A_AAC' && priv && priv.length >= 2) {
    let at = 0; const bits = (n        ) => { let v = 0; for (; n; n--, at++) v = v * 2 + (priv[at >> 3] >> (7 - (at & 7)) & 1); return v; };
    if (bits(5) === 31) bits(6);
    const i = bits(4), rate = i === 15 ? bits(24) : [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350][i];
    bits(4); const frame = bits(1) ? 960 : 1024;
    const desc = (tag        , ...parts                     )             => { const b = join(parts); return join([[tag, 0x80, 0x80, 0x80 | b.length >> 7, b.length & 127], b]); };
    if (rate) return {codec: 'mp4a', rate, long: () => frame, entry: entry('mp4a', rate, box('esds', u32(0), desc(3, [0, 1, 0], desc(4, [0x40, 0x15, 0, 0, 0], u32(0, 0), desc(5, priv)), desc(6, [2]))))};
  }
  if (codec === 'A_OPUS' && priv && priv.length >= 19) {
    const p = priv, dops = [0, p[9], p[11], p[10], p[15], p[14], p[13], p[12], p[17], p[16], ...p.slice(18)];       // OpusHead has its numbers the other way round
    return {codec: 'Opus', rate: 48000, entry: entry('Opus', 48000, box('dOps', dops)), long: (x        ) => {
      const toc = x >> 8, c = toc >> 3, one = c < 12 ? [480, 960, 1920, 2880][c & 3] : c < 16 ? [480, 960][c & 1] : [120, 240, 480, 960][c & 3];
      return one * [1, 2, 2, x & 63][toc & 3];
    }};
  }
  throw new CutError('audio', 'codec ' + codec, codec);
}

// ---------------------------------------------------------------- which samples
/** list: the samples; last: how long the last one is; media, lead: the edit list */
                                                                                                                
const at = (t       , i        ) => t.pts[i] / t.scale + t.shift;
function pickVideo(t       , t0        , t1        )                                           {
  const count = t.pts.length; t1 = Math.min(t1, t.until);
  let k = -1; for (let i = 0; i < count; i++) if (t.key[i] && (k < 0 || at(t, i) <= t0 + EPS)) k = i;
  if (k < 0) throw new CutError('range', 'no key frame');
  const start = at(t, k);
  let n = k, high = -Infinity;
  for (let i = k; i < count; i++) if (at(t, i) < t1 - EPS) n = i + 1;
  if (n === k || t0 >= t1) throw new CutError('range', 'no frame in the range');
  // Frames stand in the order they are decoded. One that is shown later may stand before the last one: then all that are shown before it are taken too, so that none is missing in between
  for (let i = k; i < n; i++) high = Math.max(high, at(t, i));
  for (let i = n; i < count; i++) if (at(t, i) < high) { for (; n <= i; n++) high = Math.max(high, at(t, n)); }
  // Frames after the key frame that are shown before it need frames from before the cut (open GOP): left out. Nothing after them needs them
  const list           = []; for (let i = k; i < n; i++) if (t.pts[i] >= t.pts[k]) list.push(i);
  let next = Infinity; for (let i = n; i < count; i++) next = Math.min(next, t.pts[i]);
  const pts = list.map(i => t.pts[i]), order = pts.slice().sort((a, b) => a - b), top = order[order.length - 1];
  if (next === Infinity) next = top + (order.length > 1 ? Math.max(1, Math.round((top - order[0]) / (order.length - 1))) : Math.round(t.scale / 30));
  if (next / t.scale + t.shift <= t0 + EPS) throw new CutError('range', 'the recording ends before the range');
  // mkv: the times of decoding are not in the file. The times of showing in order, earlier by as much as it takes for no frame to be shown before it is decoded
  let dts          ; if (t.dts) { const d = t.dts; dts = list.map(i => d[i]); } else { let late = 0; order.forEach((x, i) => late = Math.max(late, x - pts[i])); dts = order.map(x => x - late); }
  return {part: part(t, list, dts, pts, next - top, 0, 0), start, end: next / t.scale + t.shift};
}
function pickSound(t       , start        , end        )              {
  const count = t.pts.length, d = t.dts || t.pts;
  const long = (i        ) => i + 1 < count ? d[i + 1] - d[i] : i ? d[i] - d[i - 1] : 1024;
  let a = 0; while (a < count && at(t, a) + long(a) / t.scale <= start + 1e-6) a++;       // the packet that is playing at the start
  while (a > 0 && a < count && !t.key[a]) a--;
  let b = a; while (b < count && at(t, b) < Math.min(end, t.until) - 1e-6) b++;
  if (a === b) return null;
  const list = Array.from({length: b - a}, (_, i) => a + i), off = start - at(t, a);
  return part(t, list, list.map(i => d[i]), list.map(i => t.pts[i]), long(b - 1), Math.max(0, Math.round(off * t.scale)), Math.max(0, -off));
}
function part(t       , list          , dts          , pts          , last        , skip        , lead        )       {
  let low = 0; for (let i = 0; i < list.length; i++) low = Math.min(low, pts[i] - dts[i]);       // a frame shown before the time it is decoded at (ctts with a sign): all are moved, and the edit list with them
  return {t, list, dts, pts: pts.map(x => x - low), last, media: pts[0] - low - dts[0] + skip, lead};
}

// ---------------------------------------------------------------- the file
// place: where a byte of the source is in the new file
function moov(parts        , place                            , big         , seconds        ) {
  const total = Math.round(seconds * MOVIE);
  return box('moov', box('mvhd', u32(0, 0, 0, MOVIE, total, 0x10000), u16(0x100), zeros(10), MATRIX, zeros(24), u32(parts.length + 1)), ...parts.map((p, no) => trak(p, no + 1, place, big, total, MOVIE)));
}
// one track. total: how long the movie is, in 1/movie s
function trak(p      , id        , place                            , big         , total        , movie        ) {
  const {t, list, dts, pts, last} = p, n = list.length, long = dts.map((x, i) => i + 1 < n ? dts[i + 1] - x : last), media = dts[n - 1] - dts[0] + last;
  const later = pts.map((x, i) => x - dts[i]), keys = list.flatMap((s, i) => t.key[s] ? [i + 1] : []);
  if (media >= 2 ** 32) throw new CutError('format', 'too long for its timescale');
  const chunks           = [], per           = [];                    // samples that stand one after the other are one chunk
  list.forEach((s, i) => { if (i && t.offsets[s] === t.offsets[list[i - 1]] + t.sizes[list[i - 1]]) per[per.length - 1]++; else { chunks.push(place(t.offsets[s])); per.push(1); } });
  const stsc = per.flatMap((x, i) => i && per[i - 1] === x ? [] : [i + 1, x, 1]), stts = runs(long), ctts = runs(later);
  const where = big ? box('co64', u32(0, chunks.length), u32s(chunks.flatMap(x => [Math.floor(x / 2 ** 32), x % 2 ** 32]))) : box('stco', u32(0, chunks.length), u32s(chunks));
  const lead = Math.round(p.lead * movie), shown = t.video ? total : Math.min(total - lead, Math.round((media - (p.media - later[0])) / t.scale * movie));
  const elst = box('elst', u32(0, lead ? 2 : 1), lead ? u32(lead, 0xffffffff, 0x10000) : [], u32(shown, p.media, 0x10000));
  return box('trak', box('tkhd', u32(t.flags, 0, 0, id, 0, lead + shown), t.look), box('edts', elst),
    box('mdia', box('mdhd', u32(0, 0, 0, t.scale, media), t.lang, u16(0)), t.hdlr,
      box('minf', t.video ? box('vmhd', u32(1, 0, 0)) : box('smhd', u32(0, 0)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
        box('stbl', box('stsd', u32(0, 1), t.entry), box('stts', u32(0, stts.length / 2), u32s(stts)), later.some(x => x) ? box('ctts', u32(0, ctts.length / 2), u32s(ctts)) : [],
          keys.length < n ? box('stss', u32(0, keys.length), u32s(keys)) : [], box('stsc', u32(0, stsc.length / 3), u32s(stsc)), box('stsz', u32(0, 0, n), u32s(list.map(s => t.sizes[s]))), where))), t.udta);
}
function write(file             , parts        , seconds        ) {
  const all                     = []; for (const {t, list} of parts) for (const s of list) all.push([t.offsets[s], t.offsets[s] + t.sizes[s]]);
  all.sort((a, b) => a[0] - b[0]);
  const pieces                                           = [];
  for (const [a, b] of all) { const p = pieces[pieces.length - 1]; if (p && a - p.to <= JOIN) p.to = Math.max(p.to, b); else pieces.push({from: a, to: b, at: 0}); }
  let size = 0; for (const p of pieces) { p.at = size; size += p.to - p.from; }
  let base = 0;
  const place = (o        ) => { let a = 0, b = pieces.length - 1; while (a < b) { const m = a + b + 1 >> 1; if (pieces[m].from <= o) a = m; else b = m - 1; } return base + pieces[a].at + o - pieces[a].from; };
  const big = size > 2 ** 32 - 2 ** 26;                                      // room for the header
  const ftyp = box('ftyp', str('isom'), u32(512), str('isomiso2mp41')), mdat = big ? join([u32(1), str('mdat'), u32(Math.floor((size + 16) / 2 ** 32), (size + 16) % 2 ** 32)]) : join([u32(size + 8), str('mdat')]);
  base = ftyp.length + moov(parts, place, big, seconds).length + mdat.length;       // the length does not depend on the places
  return new Blob([ftyp, moov(parts, place, big, seconds), mdat, ...pieces.map(p => file.slice(p.from, p.to))], {type: 'video/mp4'});
}

// The sound that goes with a video whose mp4 is written elsewhere (pool.js): the packets of a stream that are heard from start to end.
/**
 * @param sound  desc: the description of its decoder (WebCodecs)
 * @param packets  at: when it is heard, in 1/rate s (the rate of an A_AAC; 48000 for A_OPUS)
 * @param start  s, in the time of the packets: where the video begins
 * @param where  from: the place of `bytes` in the file; id: the number of the track; movie: the timescale of the movie
 * @returns null: there is none
 */
export function soundTrack({codec, desc, channels}                                                                 , packets                                  , start        , end        ,
    {from, id, movie}                                           )                                               {
  const what = soundOf(codec, desc, channels), sizes = packets.map(p => p.data.length);
  const t        = {...what, video: false, scale: what.rate, shift: 0, until: Infinity, pts: packets.map(p => p.at), dts: null, key: packets.map(() => true), sizes, offsets: [],
    flags: 3, look: lookOf(false, 0, 0), lang: [0x55, 0xc4], hdlr: hdlrOf(false), udta: zeros(0)};
  const p = pickSound(t, start, end); if (!p) return null;
  let o = from; for (const i of p.list) { t.offsets[i] = o; o += sizes[i]; }
  return {trak: trak(p, id, x => x, false, Math.round((end - start) * movie), movie), bytes: join(p.list.map(i => packets[i].data))};
}

/**
 * @param file  the recording
 * @param t0  s from the first frame of the recording, as the analysis counts (demux.js: a <video> shows t at t + vOff)
 * @returns rejects with a CutError
 */
export async function cutMatch(file             , t0        , t1        )                    {
  try {
    if (!(t1 > t0)) throw new CutError('range', `from ${t0} to ${t1}`);
    const head = new Uint8Array(await readBytes(file, 0, 4));
    let tracks         , origin        ;
    if (head.length === 4 && uint(head, 0, 4) === EBML) ({tracks, origin} = await readMkv(file, t0, t1));
    else { tracks = await readMp4(file); const v = tracks.find(t => t.video) ; origin = v.pts.reduce((a, b) => Math.min(a, b), Infinity) / v.scale + v.shift; }
    for (const t of tracks) {              // what stands past the end of the file is not there
      let n = 0; while (n < t.sizes.length && t.offsets[n] + t.sizes[n] <= file.size) n++;
      // of the frames that are there, one may be shown after one that is not: it goes too, or there would be a hole before it
      if (t.video && n < t.pts.length) for (let low = Infinity, m = t.pts.length; m > n;) { while (m > n) low = Math.min(low, t.pts[--m]); const k = t.pts.findIndex(x => x > low); if (k >= 0 && k < n) n = k; }
      for (const a of [t.sizes, t.offsets, t.pts, t.key, t.dts]) if (a) a.length = Math.min(a.length, n);
    }
    const {part: v, start, end} = pickVideo(tracks.find(t => t.video) , t0 + origin, t1 + origin);
    const parts = [v]; for (const t of tracks) { const p = t.video ? null : pickSound(t, start, end); if (p) parts.push(p); }
    return {blob: write(file, parts, end - start), start: start - origin, end: end - origin, short: Math.max(0, t1 + origin - end) > EPS ? t1 + origin - end : 0,
      video: v.t.codec, audio: parts.slice(1).map(p => p.t.codec)};
  } catch (e) {
    if (e instanceof CutError) throw e;
    if (gone(e)) throw new CutError('file', String(e));
    const kind = e instanceof Say && new Map                      ([[WORDS.kind, 'format'], [WORDS.odd, 'format'], [WORDS.cut, 'cut'], [WORDS.none, 'none']]).get(e.say);
    throw Object.assign(new CutError(kind || 'broken', String((e         ).message || e)), {stack: (e         ).stack});
  }
}
