// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// 圧縮した映像の入れ物。16 MB のメモリ（ページ）を使い回し、試合 1 つ分を mp4 として貸し出す。
// shared: ページは SharedArrayBuffer で、cut の parts からほかのワーカーがそのまま読む（crossOriginIsolated のときだけ作れる）。
// shared でないとき: ページは普通の ArrayBuffer で、parts は渡さない（渡すと全部が複写される）。借りた人は bytes で少しずつ写し取る。
// 時刻は、受け取りはじめからの秒。Blob は使わない（大きいとブラウザがディスクに置くことがあるため）。
export class Pool {
  constructor(maxMB, pageMB = 16, shared = true) { this.shared = shared; this.bytes = pageMB * 1048576; this.max = Math.max(2, Math.floor(maxMB / pageMB)); this.made = 0; this.free = []; this.cur = null; this.list = []; this.clips = new Map(); this.desc = null; this.lost = []; this.skip = false; this.peak = 0; this.ahead = null; }
  get used() { return this.made - this.free.length; }
  get mb() { return this.used * this.bytes / 1048576; }
  page() {
    const p = this.free.pop() || (this.made < this.max ? (this.made++, {sab: this.shared ? new SharedArrayBuffer(this.bytes) : new ArrayBuffer(this.bytes)}) : null);
    if (p) { p.at = 0; p.n = 0; p.holds = 0; this.peak = Math.max(this.peak, this.used); } return p;
  }
  give(p) { if (p.n === 0 && p.holds === 0 && p !== this.cur) this.free.push(p); }
  drop(k) {
    const old = this.list.splice(0, k), F = this.ahead; if (F && F.id == null && old.length && old[old.length - 1].t >= F.L[0].t) this.ahead = null;
    for (const c of old) { c.p.n--; this.give(c.p); }      // give: once, as n comes to 0
  }
  // 圧縮の設定が変わった: まだ切り出していない映像は、あとの映像とつなげられないので捨てる。かかる切り出しは null になる
  reset() {
    const old = this.cur; this.cur = null; this.skip = false;
    if (!this.list.length) { if (old) this.give(old); return; }
    this.lost.push([this.list[0].t, this.list[this.list.length - 1].t]); if (this.lost.length > 50) this.lost.shift();
    const held = old && old.n > 0; this.drop(this.list.length); if (old && !held) this.give(old);
  }
  // c: EncodedVideoChunk, t: 秒。'full': 上限なので、まだ切り出していない映像を捨てた。'lost': 捨てても空きがなく、このコマは残らない
  add(c, t) {
    const n = c.byteLength, key = c.type === 'key'; let said = '';
    if (this.skip && !key) return 'lost';
    if (!this.cur || this.cur.at + n > this.bytes) {
      const old = this.cur; let p = this.page();
      if (!p) { said = 'full'; const from = this.list.length ? this.list[0].t : t; this.cur = null; if (this.list.length) this.drop(this.list.length); if (old) { const k = this.free.indexOf(old); if (k < 0) this.give(old); } p = this.page(); this.lost.push([from, t]); if (this.lost.length > 50) this.lost.shift(); }
      else if (old) { this.cur = p; if (old.n === 0) this.give(old); }
      this.cur = p;
      if (!p) { this.skip = true; return 'lost'; }
      if (said && !key) { this.skip = true; return said; }
    }
    if (this.skip) { this.lost[this.lost.length - 1][1] = t; this.skip = false; }
    const b = new Uint8Array(n); c.copyTo(b); const p = this.cur; new Uint8Array(p.sab, p.at, n).set(b);      // copyTo は共有メモリを受けない
    this.list.push({p, off: p.at, n, t, ts: c.timestamp, key}); p.at += n; p.n++; const F = this.ahead; if (F && F.id == null) F.push(this.list[this.list.length - 1]); return said;
  }
  at(t) { let k = 0; for (let i = 0; i < this.list.length && this.list[i].t <= t; i++) if (this.list[i].key) k = i; return k; }      // t 以前で最後のキーフレーム
  trim(t) { const k = this.at(t); if (k) this.drop(k); }
  // t0 から t1 の映像。null: 上限で捨てたところがかかっている。sound(はじめ, 終わり, 置く場所): その間の音 {bytes, trak} か null（web/site/sound.js）。音は映像のあとに置くので、映像の場所は音がないときと同じ
  // soFar: 試合はまだ続くかもしれず、同じ映像をあとでもう一度切り出す。follow はそのまま続く
  cut(id, t0, t1, codec, w, h, sound = null, soFar = false) {
    if (this.lost.some(([a, b]) => a < t1 && b > t0)) return null;
    const L = this.list.slice(this.at(t0)).filter(c => c.t <= t1); if (L.length < 2) return null;
    const pages = [], parts = []; let at = 36;
    for (const c of L) { let q = parts[parts.length - 1]; if (!q || q.p !== c.p) { q = {p: c.p, at, off: c.off, len: 0}; parts.push(q); pages.push(c.p); c.p.holds++; } c.v = q.at + c.off - q.off; q.len = c.off + c.n - q.off; at = q.at + q.len; }
    const more = sound && sound(L[0].t, L[0].t + lasts(L) / 1e6, at), bytes = more ? more.bytes : new Uint8Array(0), heard = {at, sab: bytes.buffer, off: bytes.byteOffset, len: bytes.length}; at += bytes.length;
    const {head, moov} = boxes(L, at, this.desc, codec, w, h, more && more.trak);
    const size = at + moov.length, all = [{at: 0, sab: head.buffer, off: 0, len: head.length}, ...parts.map(q => ({at: q.at, sab: q.p.sab, off: q.off, len: q.len})), ...(more ? [heard] : []), {at, sab: moov.buffer, off: 0, len: moov.length}];
    const F = this.ahead, ahead = !soFar && !!F && F.id == null && F.L[0] === L[0];
    if (ahead) { F.id = id; for (const c of F.L.slice(L.length)) if (!pages.includes(c.p)) { pages.push(c.p); c.p.holds++; } }      // t1 よりあとのコマも、もう頼まれているかもしれない
    this.clips.set(id, {pages, L, desc: this.desc, codec, w, h, size, all});
    return {name: 'capture.mp4', size, start: L[0].t, end: L[L.length - 1].t, mb: at / 1048576, times: L.map(c => c.ts), ...(ahead && {ahead}), ...(this.shared && {parts: all})};
  }
  // 貸し出し中の映像 id の、mp4 としての a バイト目から b の手前までの写し。null: もう返された
  copy(id, a, b) {
    const c = this.clips.get(id); if (!c) return null;
    b = Math.min(b, c.size); const u = new Uint8Array(Math.max(0, b - a));
    for (const q of c.all) { const s = Math.max(a, q.at), e = Math.min(b, q.at + q.len); if (s < e) u.set(new Uint8Array(q.sab, q.off + s - q.at, e - s), s - a); }
    return u;
  }
  // 貸し出し中の映像 id のうち a から b（その映像のはじめからの秒）だけの、小さい mp4。複写するので、release のあとも使える。from: 実際のはじまり（a 以前で最後のキーフレーム）
  piece(id, a, b) {
    const c = this.clips.get(id); if (!c || a > c.L[c.L.length - 1].t - c.L[0].t) return null;
    const t0 = c.L[0].t; let k = 0; c.L.forEach((x, i) => { if (x.key && x.t - t0 <= a) k = i; });
    const L = c.L.slice(k).filter(x => x.t - t0 <= b).map(x => ({...x})); if (L.length < 2) return null;
    let at = 36; for (const x of L) { x.v = at; at += x.n; }
    const {head, moov} = boxes(L, at, c.desc, c.codec, c.w, c.h), out = new Uint8Array(at + moov.length); out.set(head); out.set(moov, at);
    for (const x of L) out.set(new Uint8Array(x.p.sab, x.off, x.n), x.v);
    return {bytes: out, from: L[0].t - t0, to: L[L.length - 1].t - t0};
  }
  // 切り出す前から読む: t0 からの映像を、来た分ずつ知らせる（fresh）。場所は、cut(id, t0, ..) が返す mp4 の中と同じ。1 度に 1 試合。
  // メモリは借りない: 切り出すまでは ahead の映像が捨てられれば ahead も終わり（null）、切り出したあとは release までその id が持つ
  follow(t0) {
    this.ahead = null; if (!this.list.length || this.list[0].t > t0 + 1 || this.lost.some(([, b]) => b > t0)) return false;
    const F = this.ahead = {id: null, L: [], v: [], end: 36, told: 0, push(c) { F.L.push(c); F.v.push(F.end); F.end += c.n; }};
    for (const c of this.list.slice(this.at(t0))) F.push(c); return true;
  }
  // まだ知らせていないコマ（grow_video.js の Frame）
  fresh() { const F = this.ahead, k = F.told; F.told = F.L.length; return F.L.slice(k).map((c, i) => ({offset: F.v[k + i], size: c.n, cts: c.ts - F.L[0].ts, key: c.key})); }
  // ahead の a バイト目から b の手前まで（まだ来ていなければ、ある所まで）の写し。null: もうない
  early(a, b) {
    const F = this.ahead; if (!F) return null;
    const u = new Uint8Array(Math.max(0, Math.min(b, F.end) - a)); let i = 0, j = F.v.length; while (j - i > 1) { const m = i + j >> 1; if (F.v[m] <= a) i = m; else j = m; }
    for (; i < F.v.length && F.v[i] < b; i++) { const c = F.L[i], s = Math.max(a, F.v[i]), e = Math.min(b, F.v[i] + c.n); if (s < e) u.set(new Uint8Array(c.p.sab, c.off + s - F.v[i], e - s), s - a); }
    return u;
  }
  release(id) { if (this.ahead && this.ahead.id === id) this.ahead = null; for (const p of (this.clips.get(id) || {pages: []}).pages) { p.holds--; this.give(p); } this.clips.delete(id); }
}

const lasts = L => 2 * L[L.length - 1].ts - L[L.length - 2].ts - L[0].ts;      // 映像の長さ（マイクロ秒）。最後のコマは、その前のコマと同じ長さ
function boxes(L, end, desc, codec, w, h, heard = null) {
  const u32 = (...a) => a.flatMap(x => [x >>> 24 & 255, x >>> 16 & 255, x >>> 8 & 255, x & 255]), str = s => [...s].map(c => c.charCodeAt(0)), z = n => Array(n).fill(0);
  const box = (t, ...p) => { const b = p.flat(1); return u32(b.length + 8).concat(str(t), b); };
  const mat = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), n = L.length, dur = i => i + 1 < n ? L[i + 1].ts - L[i].ts : L[n - 1].ts - L[n - 2].ts;
  const list = (a, f) => { const o = []; for (let i = 0; i < a.length; i++) o.push(...u32(f(a[i], i))); return o; }, total = lasts(L), keys = L.map((c, i) => c.key ? i + 1 : 0).filter(Boolean);
  const cfg = codec.startsWith('avc1') ? box('avcC', [...desc]) : box('av1C', [0x81, +codec.split('.')[1] << 5 | parseInt(codec.split('.')[2]), 0x0c, 0]);
  const entry = box(codec.slice(0, 4), z(6), [0, 1], z(16), [w >> 8, w & 255, h >> 8, h & 255], u32(0x480000, 0x480000, 0), [0, 1], z(32), [0, 24, 255, 255], cfg);
  const stts = []; for (let i = 0; i < n; i++) stts.push(...u32(1, dur(i)));
  const stbl = box('stbl', box('stsd', u32(0, 1), entry), box('stts', u32(0, n), stts), box('stsc', u32(0, 1, 1, 1, 1)), box('stsz', u32(0, 0, n), list(L, c => c.n)), box('stco', u32(0, n), list(L, c => c.v)), box('stss', u32(0, keys.length), list(keys, x => x)));
  const moov = box('moov', box('mvhd', u32(0, 0, 0, 1000000, total, 0x10000), [1, 0], z(10), mat, z(24), u32(heard ? 3 : 2)),
    box('trak', box('tkhd', u32(3, 0, 0, 1, 0, total), z(8), z(8), mat, u32(w << 16, h << 16)),
      box('mdia', box('mdhd', u32(0, 0, 0, 1000000, total), [0x55, 0xc4, 0, 0]), box('hdlr', u32(0, 0), str('vide'), z(12), [0]), box('minf', box('vmhd', u32(1), z(8)), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))), stbl))), heard ? [...heard] : []);
  return {head: new Uint8Array(u32(28).concat(str('ftypisom'), u32(512), str('isomiso2mp41'), u32(end - 28), str('mdat'))), moov: new Uint8Array(moov)};
}
