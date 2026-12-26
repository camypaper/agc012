// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// Where every frame of the video track is in the chosen file: demux(file) -> {codec, desc, width, height, timescale, sizes, offsets, cts, key, ...}.
// mp4 and mov (the tables in moov), fragmented mp4 (moof after moof; also one that was cut off), mkv (the headers of the blocks).
// Only the headers are read, with File.slice. What cannot be read is said with a Say: its .say is for the person, its message for the console.

/** What is read of the chosen file: a File, a Blob, or a stand-in that has the same (videoOf below, grow_video.js) */
                                                                                                            
/** A video in memory (analyzer.d.ts MemoryVideo, said again here: web/video takes nothing of web/site) */
                                                                                                                                                    
                                          
                                         
/** An element of a mkv: its id, where its body begins, how long that is */
                                                      
/** What the decoder is told. desc: null for AV1 */
                                                                                          
                                                                             
/** The samples of a trak of a mp4 */
                                                                                                                                                                          
/** A track as mp4() lists all of them. media: 'vide' or 'soun'; trak: the bytes in the box */
                                                                          
                                                                                     
/** What the walk through a file found: every frame, in the order of the file */
                                
                                                                                                                                                                    
                                                                                                                                                                             
  
/** What demux() gives: the same, with the order the frames are shown in and their times */
                                                                                                                                                               
/** A mkv by its table of key frames: their numbers, the places of their clusters (and of the table), the time of the first (ticks), ms per tick and per frame */
                                                                                                                 
                                                                                                                                                                                   
/** What another worker found in the same file */
                                            
// how much was read of the file so far (the page is told: a slow disk is not a standstill), and an error that means the file is gone or was written to
export const READ = {n: 0};
export const gone = (e         ) => !!e && (/^Not(Readable|Found)Error$/.test((e         ).name) || /\bNot(Readable|Found)Error\b/.test(String(e)));
export class Say extends Error {                      constructor(say        , why         ) { super(why || say); this.say = say; } }
// The bytes of file.slice(a, b): every read of the chosen file goes through here (export_worker.js has its own, the same). Of a file that is gone or was
// written to, Firefox says AbortError, which elsewhere is the name for what was closed (fardecoder.js), so gone() does not take it: here it can only be
// the file, and the error gets a name that gone() knows.
export async function readBytes(file        , a        , b        ) {
  try { return await file.slice(a, b).arrayBuffer(); }
  catch (e) { throw e && (e         ).name === 'AbortError' ? new DOMException(String((e         ).message), 'NotReadableError') : e; }
}
// A video that is in memory (analyzer.d.ts MemoryVideo) with what is used of a File here and by the reader: name, size, slice(a, b).arrayBuffer(). A File as it is
export const videoOf = (v                                                         ) => v.parts ? {name: v.name, size: v.size, slice: (a        , b        ) => ({arrayBuffer: async () => bytesOf(v            , a, b).buffer})} : v;
export function bytesOf(v          , a        , b        ) {
  b = Math.min(b, v.size); const u = new Uint8Array(Math.max(0, b - a));
  for (const q of v.parts) { const s = Math.max(a, q.at), e = Math.min(b, q.at + q.len); if (s < e) u.set(new Uint8Array(q.sab, q.off + s - q.at, e - s), s - a); }
  return u;
}
const REMUX = 'OBS の「ファイル」→「録画の再多重化」で mp4 に変換すると使える場合があります。';
export const WORDS = {
  kind: 'この形式には対応していません。' + REMUX,
  odd: 'ファイルが壊れているか、対応していない形式です。別の動画を選んでください。',
  broken: '動画ファイルが壊れているか、途中で切れています。',
  cut: '録画が正常に終了していないため、解析できません。OBS の録画フォーマットを mkv にしておくと、途中で切れても解析できます。',
  none: '映像が入っていないファイルです。別の動画を選んでください。',
  file: '動画を読み込めませんでした。録画中の場合は、録画を止めてからもう一度選んでください。',
  codec: (name        ) => `このブラウザは ${name} の動画に対応していません。OBS の「設定」→「出力」→「録画」で、エンコーダを H.264 にして録画してください。`,
  h264: 'このブラウザには対応していません。PC 版の最新の Chrome か Edge で開いてください。',
  color: 'この動画の色フォーマットには対応していません。OBS の「設定」→「詳細設定」で、色フォーマットを NV12 にして録画してください。',
};

export function fourcc(u8            , o        ) { return String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]); }
export function* boxes(u8            , dv          , start        , end        )                       {
  let o = start;
  while (o + 8 <= end) {
    let size = dv.getUint32(o), type = fourcc(u8, o + 4), hdr = 8;
    if (size === 1) { size = Number(dv.getBigUint64(o + 8)); hdr = 16; } else if (size === 0) size = end - o;
    if (size < hdr) break;
    yield {type, start: o + hdr, end: o + size};
    o += size;
  }
}
export function child(u8            , dv          , box       , type        ) { for (const b of boxes(u8, dv, box.start, box.end)) if (b.type === type) return b; return null; }
export function path(u8            , dv          , box              , types          ) { for (const t of types) { box = box && child(u8, dv, box, t); } return box; }

// A piece of the file kept in memory, moved on as the headers are walked. ahead: the next piece is asked for before it is needed
// (the walk goes through everything, as in mkv).
export class Piece {
                                                                                                                                                                
                                                                                                           
  constructor(file        , len        , ahead         ) { this.file = file; this.len = len; this.ahead = ahead; this.at = 0; this.u8 = new Uint8Array(0); this.dv = new DataView(this.u8.buffer); this.reads = 0; this.bytes = 0; this.next = null; }
  has(o        , n        ) { return o >= this.at && o + n <= this.at + this.u8.length; }
  async get(o        , n        ) { this.reads++; READ.n++; const b = await readBytes(this.file, o, o + n); this.bytes += b.byteLength; return b; }
  async move(o        , n        ) {           // afterwards this.u8 begins at o or before it, and holds n bytes from o unless the file ends
    const x = this.next; this.next = null;
    let b             ;
    if (x && o >= x.at && o + n <= x.at + this.len) { this.at = x.at; b = await x.p; }
    else { if (x) x.p.catch(() => {}); this.at = o; b = await this.get(o, Math.max(n, this.len)); }
    this.u8 = new Uint8Array(b); this.dv = new DataView(b);
    const end = this.at + b.byteLength;
    if (this.ahead && end < this.file.size) this.next = {at: end, p: this.get(end, this.len)};
    return this.has(o, n);
  }
}

// ---------------------------------------------------------------- what the decoder is told
const hex = (x        ) => x.toString(16).padStart(2, '0');
function avcOf(c                         , type        ) {                // avcC
  const p = c[1];
  if (p === 110 || p === 122 || p === 244 || p === 44) {          // 10 bit, 4:2:2 or 4:4:4 are possible: what the record says at its end (nothing said: taken as such)
    let o = 6; const skip = (n        ) => { for (let k = 0; k < n; k++) o += 2 + (c[o] << 8 | c[o + 1]); };
    skip(c[5] & 31); const n = c[o++]; skip(n);
    if (o + 3 > c.length || (c[o] & 3) !== 1 || (c[o + 1] & 7) || (c[o + 2] & 7)) throw new Say(WORDS.color, 'H.264 profile ' + p);
  }
  return {codec: type + '.' + hex(p) + hex(c[2]) + hex(c[3]), desc: c, name: 'H.264'};
}
function hevcOf(c                         , type        ) {               // hvcC
  if ((c[16] & 3) !== 1 || (c[17] & 7) || (c[18] & 7)) throw new Say(WORDS.color, `HEVC chroma ${c[16] & 3}, bits ${8 + (c[17] & 7)}`);
  let rev = 0; const compat = (c[2] << 24 | c[3] << 16 | c[4] << 8 | c[5]) >>> 0;
  for (let k = 0; k < 32; k++) if (compat >>> k & 1) rev += 2 ** (31 - k);
  const more = [...c.slice(6, 12)]; while (more.length && !more[more.length - 1]) more.pop();
  return {codec: [type, ['', 'A', 'B', 'C'][c[1] >> 6] + (c[1] & 31), rev.toString(16).toUpperCase(), (c[1] & 32 ? 'H' : 'L') + c[12], ...more.map(x => x.toString(16).toUpperCase())].join('.'), desc: c, name: 'HEVC'};
}
function av1Of(c            ) {                      // av1C
  const two = (x        ) => String(x).padStart(2, '0');
  if (c[2] & 0x70 || (c[2] & 0x0c) !== 0x0c) throw new Say(WORDS.color, 'AV1 ' + hex(c[2]));          // high bitdepth, twelve bit, monochrome; not 4:2:0
  return {codec: `av01.${c[1] >> 5}.${two(c[1] & 31)}${c[2] & 0x80 ? 'H' : 'M'}.08`, desc: null, name: 'AV1'};
}
const CODEC_NAME                         = {hvc1: 'HEVC', hev1: 'HEVC', av01: 'AV1', vp08: 'VP8', vp09: 'VP9', V_VP8: 'VP8', V_VP9: 'VP9', ap4h: 'ProRes', ap4x: 'ProRes', apcn: 'ProRes', apch: 'ProRes', apcs: 'ProRes', apco: 'ProRes'};

// ---------------------------------------------------------------- the same for every kind of file
// what stands past the end of the file is not there: the recording, or a copy of it, was cut off
function cutAtEnd(x                 , size        ) {
  let n = 0; while (n < x.sizes.length && x.offsets[n] + x.sizes[n] <= size) n++;
  if (n < x.sizes.length) { x.lost = x.sizes.length - n; for (const a of [x.sizes, x.offsets, x.cts, x.key]) a.length = n; }
  if (!n) throw new Say(WORDS.broken, 'no frame in the file');
}
// the order the frames are shown in, and their times
function finish(x                 )         {
  const {cts, timescale} = x, count = cts.length;
  const order = [...Array(count).keys()].sort((a, b) => cts[a] - cts[b]);
  const presOf = new Array        (count); order.forEach((d, p) => presOf[d] = p);
  const t0 = cts[order[0]];
  const dur = (cts[order[count - 1]] - t0) / timescale;
  const fps = count > 1 ? Math.round((count - 1) / dur * 1000) / 1000 : 30;
  const presTs = new Array        (count);       // presentation number -> its time in s from the first frame
  for (let k = 0; k < count; k++) presTs[k] = (cts[order[k]] - t0) / timescale;
  // vOff: what <video> shows at the time t of the analysis is at t + vOff there (the time of the first frame, less where the edit list starts). The analysis times stay as they are.
  const first = x.kind === 'mkv' ? x.first  : t0 / timescale - (x.edit ? x.edit.media / timescale : 0) + (x.edit ? x.edit.lead : 0);
  return Object.assign(x, {order, presOf, count, fps, presTs, vOff: Math.round(first * 1e6) / 1e6});
}
// the edit list (elst) of a trak: media: where the shown part begins in the media (its timescale), lead: s of nothing shown before it, dur: s it goes on for (0: to the end), only: no other part after it
function editOf(u8            , dv          , trak       , movieScale        )              {
  const elst = path(u8, dv, trak, ['edts', 'elst']); if (!elst) return null;
  const v1 = u8[elst.start] === 1, n = dv.getUint32(elst.start + 4); let o = elst.start + 8, lead = 0;
  for (let i = 0; i < n && o + (v1 ? 20 : 12) <= elst.end; i++, o += v1 ? 20 : 12) {
    const dur = v1 ? Number(dv.getBigUint64(o)) : dv.getUint32(o), media = v1 ? Number(dv.getBigInt64(o + 8)) : dv.getInt32(o + 4);
    if (media === -1) { lead += dur / movieScale; continue; }
    return {media, lead, dur: dur / movieScale, only: i === n - 1};
  }
  return null;
}

// ---------------------------------------------------------------- mp4, mov
function track(u8                         , dv          , trak       , movieScale        ) {           // a video trak of moov
  const stsd = path(u8, dv, trak, ['mdia', 'minf', 'stbl', 'stsd']) ;
  const entry = boxes(u8, dv, stsd.start + 8, stsd.end).next().value       ;
  const width = dv.getUint16(entry.start + 24), height = dv.getUint16(entry.start + 26);
  let c                 = null;
  for (const b of boxes(u8, dv, entry.start + 78, entry.end)) {
    const rec = () => u8.slice(b.start, b.end);
    if (b.type === 'avcC') c = avcOf(rec(), entry.type); else if (b.type === 'hvcC') c = hevcOf(rec(), entry.type); else if (b.type === 'av1C') c = av1Of(rec());
  }
  if (!c) throw new Say(WORDS.codec(CODEC_NAME[entry.type] || 'この形式'), 'codec ' + entry.type);
  return {...c, width, height, ...table(u8, dv, trak, movieScale)};
}
// the samples of a trak, of any kind. all: the times they are decoded at too (dts)
function table(u8            , dv          , trak       , movieScale        , all          )        {
  const mdhd = path(u8, dv, trak, ['mdia', 'mdhd']) ;
  const ver = u8[mdhd.start];
  const timescale = dv.getUint32(mdhd.start + (ver === 1 ? 20 : 12));
  const tkhd = child(u8, dv, trak, 'tkhd') , id = dv.getUint32(tkhd.start + (u8[tkhd.start] === 1 ? 20 : 12));
  const stbl = path(u8, dv, trak, ['mdia', 'minf', 'stbl']) ;
  const get = (t        ) => child(u8, dv, stbl, t);
  const stsz = get('stsz') ; const fixed = dv.getUint32(stsz.start + 4), count = dv.getUint32(stsz.start + 8);
  if (all && count > 5e6) throw new Say(WORDS.kind, count + ' samples in a track (PCM)');
  const sizes = new Array        (count);
  for (let i = 0; i < count; i++) sizes[i] = fixed || dv.getUint32(stsz.start + 12 + 4 * i);
  let co = get('stco'), big = false; if (!co) { co = get('co64') ; big = true; }
  const nch = dv.getUint32(co.start + 4), chunkOff = new Array        (nch);
  for (let i = 0; i < nch; i++) chunkOff[i] = big ? Number(dv.getBigUint64(co.start + 8 + 8 * i)) : dv.getUint32(co.start + 8 + 4 * i);
  const stsc = get('stsc') ; const nsc = dv.getUint32(stsc.start + 4); const runs                     = [];
  for (let i = 0; i < nsc; i++) runs.push([dv.getUint32(stsc.start + 8 + 12 * i), dv.getUint32(stsc.start + 12 + 12 * i)]);
  const offsets = new Array        (count); let s = 0;
  for (let r = 0; r < runs.length; r++) {
    const first = runs[r][0], per = runs[r][1], last = r + 1 < runs.length ? runs[r + 1][0] - 1 : nch;
    for (let c = first; c <= last && s < count; c++) { let o = chunkOff[c - 1]; for (let k = 0; k < per && s < count; k++) { offsets[s] = o; o += sizes[s]; s++; } }
  }
  const stts = get('stts') ; const dts = new Array        (count); let t = 0; s = 0;
  for (let i = 0, n = dv.getUint32(stts.start + 4); i < n; i++) {
    const c = dv.getUint32(stts.start + 8 + 8 * i), d = dv.getUint32(stts.start + 12 + 8 * i);
    for (let k = 0; k < c; k++) { dts[s++] = t; t += d; }
  }
  const cts = all ? dts.slice() : dts; const ctts = get('ctts');
  if (ctts) { s = 0; for (let i = 0, n = dv.getUint32(ctts.start + 4); i < n; i++) {
    const c = dv.getUint32(ctts.start + 8 + 8 * i), d = dv.getInt32(ctts.start + 12 + 8 * i);
    for (let k = 0; k < c; k++) { cts[s] += d; s++; } } }
  const key = new Array         (count).fill(false); const stss = get('stss');
  if (stss) { for (let i = 0, n = dv.getUint32(stss.start + 4); i < n; i++) key[dv.getUint32(stss.start + 8 + 4 * i) - 1] = true; }
  else key.fill(true);
  return {id, timescale, sizes, offsets, cts, key, dtsEnd: t, edit: editOf(u8, dv, trak, movieScale), ...all && {dts}};
}

// One moof: the frames of track x are added to it. A track's data begins where tfhd says, or at the moof, or (neither said) after the track before it.
const NOT_KEY = 0x01010000;              // "not a sync sample" or "depends on others" (as FFmpeg reads it)
function fragment(u8            , dv          , moof       , moofAt        , x       , trex                                                         ) {
  let after = moofAt;
  for (const traf of boxes(u8, dv, moof.start, moof.end)) {
    if (traf.type !== 'traf') continue;
    const h = child(u8, dv, traf, 'tfhd') ; let o = h.start + 8;
    const hf = dv.getUint32(h.start) & 0xffffff, id = dv.getUint32(h.start + 4), d = Object.assign({dur: 0, size: 0, flags: 0}, trex.get(id));
    let base = hf & 0x20000 ? moofAt : after;
    if (hf & 1) { base = Number(dv.getBigUint64(o)); o += 8; }
    if (hf & 2) o += 4;
    if (hf & 8) { d.dur = dv.getUint32(o); o += 4; }
    if (hf & 0x10) { d.size = dv.getUint32(o); o += 4; }
    if (hf & 0x20) d.flags = dv.getUint32(o);
    const mine = id === x.id, tfdt = child(u8, dv, traf, 'tfdt');
    let t = tfdt ? (u8[tfdt.start] === 1 ? Number(dv.getBigUint64(tfdt.start + 4)) : dv.getUint32(tfdt.start + 4)) : x.dtsEnd, at = base;
    for (const r of boxes(u8, dv, traf.start, traf.end)) {
      if (r.type !== 'trun') continue;
      const f = dv.getUint32(r.start) & 0xffffff, n = dv.getUint32(r.start + 4); let p = r.start + 8, first                = null;
      if (f & 1) { at = base + dv.getInt32(p); p += 4; }
      if (f & 4) { first = dv.getUint32(p); p += 4; }
      for (let k = 0; k < n; k++) {
        let dur = d.dur, size = d.size, flags = k === 0 && first != null ? first : d.flags, c = 0;
        if (f & 0x100) { dur = dv.getUint32(p); p += 4; }
        if (f & 0x200) { size = dv.getUint32(p); p += 4; }
        if (f & 0x400) { flags = dv.getUint32(p); p += 4; }
        if (f & 0x800) { c = dv.getInt32(p); p += 4; }
        if (mine) { x.sizes.push(size); x.offsets.push(at); x.cts.push(t + c); x.key.push(!(flags & NOT_KEY)); if (x.dts) x.dts.push(t); t += dur; }
        at += size;
      }
    }
    if (mine) x.dtsEnd = t;
    after = at;
  }
}

// all: a list to be filled with every video and audio track, whatever its codec: what table() says, with media ('vide', 'soun') and trak (the bytes in the box). Without it: the first video track
                                                                                                             
                                                                                            
export async function mp4(file        , piece       , shared                , all         ) {
                                                                                                    
  const size = file.size; let off = 0, x               = null, trex                                                                 = null, seen = false;
  const HEAD = 16;
  while (off + 8 <= size) {
    if (!piece.has(off, HEAD)) await piece.move(off, HEAD);
    if (!piece.has(off, 8)) break;
    let at = off - piece.at, n = piece.dv.getUint32(at), hdr = 8; const type = fourcc(piece.u8, at + 4);
    if (n === 1) { if (!piece.has(off, 16)) break; n = Number(piece.dv.getBigUint64(at + 8)); hdr = 16; } else if (n === 0) n = size - off;
    if (n < hdr || !/^[\x20-\x7e\xa9]{4}$/.test(type)) break;              // not a box: the rest was never written
    if (type === 'mdat' || type === 'moof' || type === 'moov' || type === 'ftyp') seen = true;
    if (type === 'moov') {
      const u8 = new Uint8Array(await piece.get(off, n)), dv = new DataView(u8.buffer);
      if (u8.length < n) break;
      let v               = null; trex = new Map();
      const mvhd = child(u8, dv, {start: hdr, end: n}, 'mvhd'), movieScale = mvhd ? dv.getUint32(mvhd.start + (u8[mvhd.start] === 1 ? 20 : 12)) : 1000;
      for (const b of boxes(u8, dv, hdr, n)) {
        if (b.type === 'trak' && (all || !v)) {
          const h = path(u8, dv, b, ['mdia', 'hdlr']), media = h && fourcc(u8, h.start + 8);
          if (all && (media === 'vide' || media === 'soun')) all.push({...table(u8, dv, b, movieScale, true), media, trak: u8.slice(b.start, b.end)});
          if (media === 'vide' && !v) v = all ? all[all.length - 1] : track(u8, dv, b, movieScale);
        }
        if (b.type === 'mvex') for (const e of boxes(u8, dv, b.start, b.end)) if (e.type === 'trex')
          trex.set(dv.getUint32(e.start + 4), {dur: dv.getUint32(e.start + 12), size: dv.getUint32(e.start + 16), flags: dv.getUint32(e.start + 20)});
      }
      if (!v) throw new Say(WORDS.none, 'no video track');
      x = v;
      if (!child(u8, dv, {start: hdr, end: n}, 'mvex')) break;              // the whole list is here
      x.kind = 'mp4-frag';
      if (shared) return shared()                   ;
    } else if (type === 'moof' && x) {
      if (off + n > size) break;                                             // the last one was cut off
      if (!piece.has(off, n)) { await piece.move(off, n); at = off - piece.at; }
      for (const y of all || [x]) fragment(piece.u8, piece.dv, {start: at + hdr, end: at + n}, off, y, trex );
    }
    off += n;
  }
  if (!x) throw new Say(seen ? WORDS.cut : WORDS.odd, seen ? 'no moov' : 'not a mp4, mov or mkv');
  return all || Object.assign({kind: 'mp4'                  }, x)          ;
}

// ---------------------------------------------------------------- mkv
export const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, INFO = 0x1549a966, TRACKS = 0x1654ae6b, CLUSTER = 0x1f43b675;
// id and size at o: [id, size (-1: not known), where the body begins]; null: not an element
export function element(u8            , o        , end        )                                               {
  const b = u8[o]; if (!(b & 0xf0) || o + 2 > end) return null;
  const il = b & 0x80 ? 1 : b & 0x40 ? 2 : b & 0x20 ? 3 : 4;
  let id = 0; for (let k = 0; k < il; k++) id = id * 256 + u8[o + k];
  const p = o + il, c = u8[p]; if (p >= end || !c) return null;
  const sl = Math.clz32(c) - 23; if (p + sl > end) return null;
  let n = c & (0xff >> sl), all = n === (0xff >> sl);
  for (let k = 1; k < sl; k++) { n = n * 256 + u8[p + k]; all = all && u8[p + k] === 255; }
  return [id, all ? -1 : n, p + sl];
}
export function* inside(u8            , o        , end        )                        { while (o < end) { const e = element(u8, o, end); if (!e || e[1] < 0) return; yield {id: e[0], o: e[2], n: e[1]}; o = e[2] + e[1]; } }
export const uint = (u8            , o        , n        ) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + u8[o + k]; return v; };
function mkvTrack(u8            )           {
  for (const t of inside(u8, 0, u8.length)) {
    if (t.id !== 0xae) continue;
    const g                       = {}; for (const e of inside(u8, t.o, t.o + t.n)) g[e.id] = e;
    const num = (id        ) => g[id] ? uint(u8, g[id].o, g[id].n) : 0;
    if (num(0x83) !== 1) continue;
    const name = new TextDecoder().decode(u8.slice(g[0x86].o, g[0x86].o + g[0x86].n)).replace(/\0+$/, ''), rec = g[0x63a2] ? u8.slice(g[0x63a2].o, g[0x63a2].o + g[0x63a2].n) : null;
    const how = ({'V_MPEG4/ISO/AVC': r => avcOf(r, 'avc1'), 'V_MPEGH/ISO/HEVC': r => hevcOf(r, 'hvc1'), 'V_AV1': av1Of}                                                                           )[name];
    if (!how || !rec) throw new Say(how ? WORDS.broken : WORDS.codec(CODEC_NAME[name] || 'この形式'), 'codec ' + name);
    if (g[0x6d80]) throw new Say(WORDS.kind, 'the blocks of this mkv are packed (ContentEncodings)');
    const v                         = {}; for (const e of inside(u8, g[0xe0].o, g[0xe0].o + g[0xe0].n)) v[e.id] = uint(u8, e.o, e.n);
    return {...how(rec), id: num(0xd7), width: v[0xb0], height: v[0xba], every: num(0x23e383)};
  }
  throw new Say(WORDS.none, 'no video track');
}
// The times of a mkv are rounded to 1 ms. Where every one of them is within 1 ms of an even clock (30, 60, 59.94 ... frames a second), that clock's are taken.
const CLOCKS                     = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [48, 1], [50, 1], [60000, 1001], [60, 1], [120000, 1001], [120, 1], [144, 1]];
function evenClock(x                 ) {
  const n = x.cts.length; if (n < 2) return;
  let lo = Infinity, hi = -Infinity; for (const t of x.cts) { if (t < lo) lo = t; if (t > hi) hi = t; }
  const ms = 1000 / x.timescale, off = (c                  , f        ) => Math.abs(c[0] / c[1] / f - 1), near = (f        ) => CLOCKS.filter(c => off(c, f) < 1e-3).sort((a, b) => off(a, f) - off(b, f))[0];
  for (const c of new Set([x.every ? near(1e9 / x.every) : null, near((n - 1) * 1000 / ((hi - lo) * ms))])) {
    if (!c) continue;
    const step = 1000 * c[1] / c[0], k = new Array        (n), used = new Set();
    let good = true;
    for (let i = 0; i < n && good; i++) { const t = (x.cts[i] - lo) * ms; k[i] = Math.round(t / step); good = Math.abs(k[i] * step - t) <= 1 && !used.has(k[i]); used.add(k[i]); }
    if (good) { x.timescale = c[0]; x.cts = k.map(v => v * c[1]); return; }
  }
}
// Segment, Cluster and BlockGroup are gone into, everything else is passed over by its size: so it does not matter that the size of a
// Segment or Cluster may not be known, or that the file ends in the middle of one.
async function mkv(file        , shared                           ) {
  const piece = new Piece(file, 1 << 20, true), size = file.size, sizes           = [], offsets           = [], cts           = [], key            = [];
  let off = 0, x                  = null, scale = 1e6, time = 0, group                                                = null, junk = false, open = false, room = false, seek = false;
  const HEAD = 16;                       // id 4, size 8, and the first bytes of a block: track 1-2, time 2, flags 1 (looked at again below)
  while (off < size) {
    if (!piece.has(off, HEAD)) await piece.move(off, HEAD);
    const end = piece.u8.length, at = off - piece.at, e = at < end ? element(piece.u8, at, end) : null;
    if (!e) { if (at + 1 < end) junk = true; break; }
    const [id, n, body] = e, bodyAt = piece.at + body;
    // A recorder writes the size of the Segment, and the SeekHead into the room (Void) it left for it, when it ends: neither is there while it still
    // records, or when it died. (What was written to a pipe has no size either, but no such room.)
    if (id === SEGMENT) open = n < 0; else if (!offsets.length) { if (id === 0xec) room = true; else if (id === SEEKHEAD) seek = true; }
    if (id === SEGMENT || id === CLUSTER) { off = bodyAt; continue; }
    if (n < 0) break;
    if (id === 0xa0) { group = {end: bodyAt + n, ref: false, k: -1}; off = bodyAt; continue; }
    if (id === 0xa3 || id === 0xa1) {
      if (!piece.has(bodyAt, 5)) { if (!await piece.move(off, 24)) break; continue; }
      const tn = element2(piece.u8, body);
      if (x && tn[0] === x.id) {
        const p = body + tn[1], flags = piece.u8[p + 2];
        if (flags & 6) throw new Say(WORDS.kind, 'laced video blocks');
        offsets.push(bodyAt + tn[1] + 3); sizes.push(n - tn[1] - 3); cts.push(time + piece.dv.getInt16(p));
        if (id === 0xa3) key.push(!!(flags & 0x80)); else { if (group) group.k = key.length; key.push(!(group && group.ref)); }
      }
    } else if (id === 0xfb && group && bodyAt < group.end) { group.ref = true; if (group.k >= 0) key[group.k] = false; }
    else if (id === 0xe7 || id === INFO || id === TRACKS) {
      if (!piece.has(bodyAt, n)) { if (!await piece.move(off, body - at + n)) break; continue; }
      const u8 = piece.u8.subarray(body, body + n);
      if (id === 0xe7) time = uint(u8, 0, n);
      else if (id === INFO) { for (const i of inside(u8, 0, n)) if (i.id === 0x2ad7b1) scale = uint(u8, i.o, i.n); }
      else if (!x) { x = mkvTrack(u8); if (shared) return shared()                   ; }
    }
    off = bodyAt + n;
  }
  if (piece.next) piece.next.p.catch(() => {});
  if (junk) for (const a of [sizes, offsets, cts, key]) a.pop();          // what follows was never written: the last frame may have been only half written
  if (!x) throw new Say(WORDS.broken, 'no Tracks in the mkv');
  Object.assign(x, {kind: 'mkv', unfinished: open && room && !seek, timescale: 1e9 / scale, sizes, offsets, cts, key, reads: piece.reads, bytes: piece.bytes});
  return x                      ;
}
// ---------------------------------------------------------------- mkv, from its table of key frames (Cues)
// The list of every frame needs a walk through the whole file (3.4 GB for 39 minutes). With an even clock and the table of the key
// frames it is known without: the number of a key frame is its time times the rate, and the frames between two of them are listed when
// that piece is read anyway (Gop). Everything the list would say is checked where it is read, and the whole of it by a walk in the
// background (check.js): anything else than the full list gives (Uneven) and the recording is read again with the full list.
const SEEKHEAD = 0x114d9b74, CUES = 0x1c53bb6b;
export class Uneven extends Error {}
async function mkvQuick(file        )                        {
  const bytes = async (o        , n        ) => { const b = new Uint8Array(await readBytes(file, o, o + n)); READ.n++; return b; };
  let u8 = await bytes(0, 1 << 20), reads = 1, total = u8.length;
  const ebml = element(u8, 0, u8.length); if (!ebml) return null;
  const seg = element(u8, ebml[2] + ebml[1], u8.length); if (!seg || seg[0] !== SEGMENT) return null;
  const base = seg[2]; let o = base, scale = 1e6, x                  = null, cuesAt                = null, first                = null;
  while (o < u8.length) {
    const e = element(u8, o, u8.length); if (!e) return null;
    if (e[0] === CLUSTER) { first = o; break; }
    if (e[1] < 0 || e[2] + e[1] > u8.length) return null;
    const b = u8.subarray(e[2], e[2] + e[1]);
    if (e[0] === INFO) { for (const i of inside(b, 0, b.length)) if (i.id === 0x2ad7b1) scale = uint(b, i.o, i.n); }
    else if (e[0] === TRACKS) x = mkvTrack(b);
    else if (e[0] === SEEKHEAD) for (const s of inside(b, 0, b.length)) if (s.id === 0x4dbb) {
      const g                         = {}; for (const i of inside(b, s.o, s.o + s.n)) g[i.id] = uint(b, i.o, i.n);
      if (g[0x53ab] === CUES) cuesAt = base + g[0x53ac];
    }
    o = e[2] + e[1];
  }
  if (!x || first == null || cuesAt == null || cuesAt + 12 > file.size || !x.every) return null;
  let c = await bytes(cuesAt, 256 << 10); reads++; total += c.length;
  const h = element(c, 0, c.length); if (!h || h[0] !== CUES || h[1] < 0 || cuesAt + h[2] + h[1] > file.size) return null;
  if (h[2] + h[1] > c.length) { c = await bytes(cuesAt, h[2] + h[1]); reads++; total += c.length; }
  const cues                            = [];
  for (const p of inside(c, h[2], h[2] + h[1])) {
    if (p.id !== 0xbb) continue;
    let t                = null;
    for (const e of inside(c, p.o, p.o + p.n)) {
      if (e.id === 0xb3) t = uint(c, e.o, e.n);
      else if (e.id === 0xb7) { const g                         = {}; for (const i of inside(c, e.o, e.o + e.n)) g[i.id] = uint(c, i.o, i.n); if (g[0xf7] === x.id) cues.push([t , base + g[0xf1]]); }
    }
  }
  cues.sort((a, b) => a[0] - b[0]);
  const ms = scale / 1e6, rate = 1e9 / x.every, clock = CLOCKS.filter(c => Math.abs(c[0] / c[1] / rate - 1) < 1e-3).sort((a, b) => Math.abs(a[0] / a[1] / rate - 1) - Math.abs(b[0] / b[1] / rate - 1))[0];
  if (!clock || cues.length < 2 || cues[0][1] !== first) return null;
  const step = 1000 * clock[1] / clock[0], lo = cues[0][0], keys           = [], at           = [];
  for (const [t, p] of cues) {
    const n = Math.round((t - lo) * ms / step);
    if (Math.abs(n * step - (t - lo) * ms) > 1 || (keys.length && (n <= keys[keys.length - 1] || p < at[at.length - 1]))) return null;
    keys.push(n); at.push(p);
  }
  at.push(cuesAt);
  const L = {keys, at, lo, ms, step, clock}, q = Object.assign(x, {kind: 'mkv'         , lazy: L, timescale: clock[0], reads, bytes: total, count: Infinity})         ;
  const last = new Gop(file, q, keys.length - 1); await last.all();              // how many frames there are: the last piece says
  const first1 = new Gop(file, q, 0); await first1.upto(0);
  q.count = keys[keys.length - 1] + last.n.length; q.reads += last.reads + 1; q.bytes += last.have;
  const dur = (q.count - 1) * clock[1] / clock[0];
  q.fps = Math.round((q.count - 1) / dur * 1000) / 1000;
  q.presTs = new Array        (q.count); for (let k = 0; k < q.count; k++) q.presTs[k] = k * clock[1] / clock[0];
  q.vOff = Math.round(lo * ms / 1000 * 1e6) / 1e6;          // as finish() says for the full list: the time of the first frame (a cue: the first key frame; no edit list in a mkv)
  return q;
}
// The frames from one key frame up to the next, and their bytes, read from the front as far as they are asked for. The table names the
// cluster a key frame is in: frames of the piece before may come first in it (passed over), so a piece may also end inside the next one's.
export class Gop {
  file         ; x        ; k         ; L       ; from         ; to         ; start         ; end         ; have         ; o         ; time         ; reads         ; done          ; busy                          ;      // set by the Object.assign below
                                                                                                                                             
                                                                                                   
  constructor(file        , x       , k        ) {
    const L = x.lazy; Object.assign(this, {file, x, k, L, from: L.keys[k], to: k + 1 < L.keys.length ? L.keys[k + 1] : Infinity, start: L.at[k], end: L.at[k + 1], have: 0, o: 0, time: 0, reads: 0, done: false, busy: null});
    this.u8 = new Uint8Array(this.end - this.start); this.dv = new DataView(this.u8.buffer); this.n = []; this.off = []; this.size = []; this.where = new Map(); this.group = null;
  }
  async more(to        ) {
    to = Math.max(to, Math.min(this.u8.length, this.have + (this.have ? 2 << 20 : 1 << 20)));
    if (to > this.u8.length) {                          // into the cluster of the next key frame
      const u8 = new Uint8Array(Math.min(Math.max(to, this.u8.length + (256 << 10)), this.L.at[this.L.at.length - 1] - this.start));
      if (u8.length < to) this.bad('frames are missing');
      u8.set(this.u8); this.u8 = u8; this.dv = new DataView(u8.buffer); to = u8.length;
    }
    const b = new Uint8Array(await readBytes(this.file, this.start + this.have, this.start + to));
    if (b.length < to - this.have) throw new Uneven('the file ends before its table says');
    this.u8.set(b, this.have); this.have = to; this.reads++;
  }
  bad(why        )        { throw new Uneven(`key frame ${this.from}: ${why}`); }
  // one more element of the walk; false: the end of the piece
  async step() {
    const all = this.L.at[this.L.at.length - 1] - this.start;
    if (this.done || this.n.length === this.to - this.from || this.o >= all) { this.finish(); return false; }
    if (this.o + 32 > this.have && this.have < all) await this.more(Math.min(this.o + 32, all));
    const u8 = this.u8;
    const e = element(u8, this.o, this.have); if (!e) this.bad('not an element');
    const [id, n, body] = e;
    if (id === CLUSTER) { this.o = body; return true; }
    if (n < 0) this.bad('an element of unknown size');
    if (id === 0xa0) { this.group = {end: body + n, k: -1, ref: false}; this.o = body; return true; }
    if (id === 0xe7) this.time = uint(u8, body, n);
    else if (id === 0xa3 || id === 0xa1) {
      const tn = element2(u8, body);
      if (tn[0] === this.x.id) {
        const p = body + tn[1], L = this.L;
        if (u8[p + 2] & 6) throw new Say(WORDS.kind, 'laced video blocks');
        const t = (this.time + this.dv.getInt16(p) - L.lo) * L.ms, f = Math.round(t / L.step), i = this.n.length;
        if (!i && f < this.from) { this.o = body + n; return true; }
        if (Math.abs(f * L.step - t) > 1 || f < this.from || f >= this.to || this.where.has(f)) this.bad(`a frame at ${t} ms`);
        if (!i && f !== this.from) this.bad('it is not the first shown');
        const key = id === 0xa3 ? !!(u8[p + 2] & 0x80) : null;
        if (key !== null && key !== !i) this.bad('a key frame that is not in the table');
        if (key === null && this.group) this.group.k = i;
        this.where.set(f, i); this.n.push(f); this.off.push(p + 3); this.size.push(n - tn[1] - 3);
      }
    } else if (id === 0xfb && this.group && body < this.group.end) { this.group.ref = true; if (this.group.k === 0) this.bad('its first frame is not a key frame'); }
    this.o = body + n; return true;
  }
  finish() { if (!this.done) { if (this.to !== Infinity && this.n.length !== this.to - this.from) this.bad(`${this.n.length} frames, not ${this.to - this.from}`); if (this.to === Infinity) for (let f = this.from; f < this.from + this.n.length; f++) if (!this.where.has(f)) this.bad('a frame is missing'); this.done = true; } }
  // one at a time: several decoders may ask for the same piece
  one   (fn                      )             { const p = (this.busy || Promise.resolve()).then(fn); this.busy = p.catch(() => {}); return p; }
  all() { return this.one(async () => { while (await this.step()); }); }
  // the i-th frame of it: {bytes, n}
  upto(i        ) {
    return this.one(async () => {
      while (this.n.length <= i) if (!await this.step()) this.bad('a frame is missing');
      const o = this.off[i], z = this.size[i]; if (o + z > this.have) await this.more(o + z);
      return {bytes: this.u8.subarray(o, o + z), n: this.n[i]};
    });
  }
  // which frame of it (in the order of the file) is shown as number f
  find(f        ) { return this.one(async () => { while (!this.where.has(f)) if (!await this.step()) this.bad('a frame is missing'); return this.where.get(f); }); }
}
export const element2 = (u8            , o        )                                 => u8[o] & 0x80 ? [u8[o] & 0x7f, 1] : [(u8[o] & 0x3f) << 8 | u8[o + 1], 2];      // the track's number in a block: [number, bytes]

// shared: () => what another worker found in the same file. Only asked for the kinds whose frames must be walked through one by one.
// quick: the key frames' table of a mkv is enough, when it can be had.
                                                                                            
                                                                                                                            
export async function demux(file        , shared                , quick          )                          {
  const t0 = performance.now();
  try {
    const piece = new Piece(file, 64 << 10, false);
    await piece.move(0, 16);
    if (quick && piece.u8.length >= 4 && piece.dv.getUint32(0) === EBML) {
      let q               = null; try { q = await mkvQuick(file); } catch (e) { if (e instanceof Say) throw e; q = null; }
      if (q) { q.ms = Math.round(performance.now() - t0); return q; }
    }
    let x                  = piece.u8.length >= 4 && piece.dv.getUint32(0) === EBML ? await mkv(file, shared) : await mp4(file, piece, shared);
    if (x.count) return x          ;                 // from the other worker: ready
    if (x.reads == null) { x.reads = piece.reads; x.bytes = piece.bytes; }
    // Frames end well before the end of the file (mkv, fragmented mp4: nothing but small marks follow the last frame): the walk went wrong at a damaged place and
    // what follows was not read. A file that was cut off in its last block ends at its last frame, and is not this. app.js says how far it was read.
    if (x.kind === 'mkv' || x.kind === 'mp4-frag') { let end = 0; for (let k = 0; k < x.sizes.length; k++) end = Math.max(end, x.offsets[k] + x.sizes[k]); x.stopped = file.size - end > (1 << 20); }
    cutAtEnd(x, file.size);
    if (x.kind === 'mkv') { let lo = Infinity; for (const t of x.cts) if (t < lo) lo = t; x.first = lo / x.timescale; evenClock(x); }
    x = finish(x);
    // a mp4 with its table in front (faststart) that was cut off still opens: more than a second of the frames the table names is not there
    if (x.kind === 'mp4' && x.lost  > (x          ).fps) x.stopped = true;
    x.ms = Math.round(performance.now() - t0);
    return x          ;
  } catch (e) {
    if (e instanceof Say) throw e;
    throw Object.assign(new Say(gone(e) ? WORDS.file : WORDS.broken, String(e)), {stack: e && (e         ).stack});
  }
}
