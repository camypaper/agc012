// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// 共有されたタブかカメラのコマを受け取り、圧縮して pool.js に入れる。1 秒に 1 枚は、時計を読む担当（scan_worker）へ生のまま渡す。
import {Pool} from './pool.js?v=4b33d828f4';
const GAP = 1.5;                         // これより長くコマが来なければ「止まった」（秒）
let O = null, enc = null, pool = null, t0 = null, last = null, lastAt = 0, sampled = -9, busy = 0, stilled = -9, drawing = false, lastKey = null, over = false;
const N = {frames: 0, encDrop: 0, encLate: 0, late: 0, fitted: 0, sizes: 0, format: '', fps: 0, w: 0, h: 0, reopened: 0, reopenedAt: null, encError: '', stills: 0, stillBad: 0, color: '', idle: 0}; let count = 0;      // idle: 映像に動きがない秒数（来ない間も数える）
let made = null; const FAILS = [];       // made: the codec and size of the video in the pool. FAILS: when an encoder failed (not reclaimed)
const DROPS = [];                        // 圧縮が追いつかず捨てたコマの時刻（f.timestamp）。切り出しに添える（camera.js lacking）
const STEPS = {longest: 0, wide: []};    // O.steps: 前の知らせから、コマの間隔の最大（ミリ秒）と、50 ミリ秒を超えた所 [秒, ミリ秒]（camera_bench.js）
let S = null;                            // 音（web/site/sound.js）。選んだときだけ
const bad = e => postMessage({error: String(e && e.stack || e)});

// 使える圧縮を選ぶ。読む側（demux.js）が受けるのは H.264 と AV1。レベルは、60fps でその大きさを入れられるもの（H.264 の 5.1 は 1440p まで、AV1 の 4.1 は 1080p まで）
async function encoderFor(w, h) {
  const blocks = Math.ceil(w / 16) * Math.ceil(h / 16) * 60, avc = blocks > 983040 ? '34' : '33', av1 = `av01.0.${blocks > 552960 ? '13' : '09'}M.08`;
  for (const [codec, hw] of [[`avc1.6400${avc}`, 'prefer-hardware'], [`avc1.6400${avc}`, 'no-preference'], [`avc1.42e0${avc}`, 'no-preference'], [av1, 'prefer-hardware'], [av1, 'no-preference']]) {
    const cfg = /** @type {any} */ ({codec, width: w, height: h, bitrate: O.mbps * 1e6, framerate: 60, latencyMode: 'realtime', hardwareAcceleration: hw, ...(codec[2] === 'c' ? {avc: {format: 'avc'}} : {})});
    if (!(await VideoEncoder.isConfigSupported(cfg).catch(() => ({supported: false}))).supported) continue;
    const me = {codec, hw, w, h, in: 0, out: 0, gone: false};
    me.e = new VideoEncoder({error: x => died(me, x), output: (c, meta) => {
      const d = meta && meta.decoderConfig && meta.decoderConfig.description, desc = d && new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0));
      // one mp4 has one setting: after a new encoder that answers with another one, the video from before cannot be joined to what follows
      if (!me.out++ && made && (made.codec !== codec || desc && String(desc) !== String(pool.desc))) pool.reset();
      made = {codec, w, h}; if (desc) pool.desc = desc;
      if (pool.add(c, c.timestamp / 1e6 - t0) === 'full') postMessage({full: true});
      if (pool.ahead && pool.ahead.L.length - pool.ahead.told >= 15) grown();
    }});
    me.e.configure(cfg); return me;
  }
  throw new Error('使える圧縮がありません');
}

// 切り出す前から読む映像（pool.js follow）の、増えたコマ
const grown = () => { if (pool.ahead && pool.ahead.told < pool.ahead.L.length) postMessage({grown: {frames: pool.fresh()}}); };

// 圧縮器は閉じることがある（裏のタブで 1 分ほどコマが来ないとブラウザが回収する、GPU の異常など）。取った映像と時刻はそのまま、次のコマで作り直す。
// me: 閉じた圧縮器、x: そのエラー（次のコマが閉じたのを先に見つけると、エラーはあとから来る）
function died(me, x) {
  if (!me.gone) { me.gone = true; if (enc === me) enc = null; N.reopened++; N.reopenedAt = Math.round(last || 0); N.encDrop += Math.max(0, me.in - me.out); }
  if (!x) return;
  if (!N.encError) N.encError = String(x);                             // the first one: the errors after it say less
  if (x.name === 'QuotaExceededError') return;                         // reclaimed while nothing came: as often as the video stops
  if (!me.out && smaller()) return;                                    // it said that it takes this size, and does not
  const now = performance.now(); FAILS.push(now); while (now - FAILS[0] > 600000) FAILS.shift();
  if (FAILS.length >= 5) bad(x);                                       // it does not work: the page starts over, and gives up if that does not help
}

async function encode(g, t) {
  if (enc && enc.e.state === 'closed') died(enc);
  if (!enc) {
    try { enc = await encoderFor(O.w & ~1, O.h & ~1); } catch (x) { if (!smaller()) throw x; enc = await encoderFor(O.w, O.h); }
    lastKey = null;
  }
  if (enc.e.encodeQueueSize > 30) { N.encDrop++; N.encLate++; DROPS.push(g.timestamp); return; }             // 圧縮が追いつかない: 捨てて数える
  const me = enc, key = lastKey == null || t - lastKey >= 1; if (key) lastKey = t;
  try { me.e.encode(g, {keyFrame: key}); me.in++; } catch (x) { if (me.e.state !== 'closed') throw x; died(me); N.encDrop++; }
}

// カメラは、大きさが違っても 16:9 の I420・NV12 なら、そのまま圧縮器に渡す（圧縮器が YUV のまま縮める）。下の canvas を通すと RGB になり、
// 圧縮し直すと色の範囲が変わって（黒 16 が 0、白 235 が 255）、読む側の式と合わなくなる
const asIs = (f, w, h, W, H) => w === W && h === H || O.camera && (f.format === 'I420' || f.format === 'NV12') && Math.abs(w / h - W / H) < .02;
// 圧縮の大きさは変えず、違う大きさのコマは縦横比のまま黒の上に置く（黒帯は読む側が外す）
let CV = null, CX = null;
function fitted(f, W, H) {
  if (!CV) { CV = new OffscreenCanvas(W, H); CX = CV.getContext('2d', {alpha: false}); }
  const w = f.displayWidth, h = f.displayHeight, k = Math.min(W / w, H / h), x = Math.round((W - w * k) / 2), y = Math.round((H - h * k) / 2);
  CX.fillStyle = '#000'; CX.fillRect(0, 0, W, H); CX.drawImage(f, x, y, Math.round(w * k), Math.round(h * k)); return new VideoFrame(CV, {timestamp: f.timestamp});
}

// 前の 1 枚と違うか。明るさの面（BGRA は緑）を約 4000 か所だけ比べる
let moved = false, points = new Uint8Array(0);
function changed(buf, bytes, size) {
  const step = Math.max(1, Math.floor(size / 4001)) | 1, now = new Uint8Array(Math.ceil(size / step)), was = points; let n = now.length === was.length ? 0 : 9;
  for (let i = 0; i < now.length; i++) { now[i] = buf[i * step * bytes + (bytes > 1 ? 1 : 0)]; if (Math.abs(now[i] - was[i]) > 8) n++; }
  points = now; return n > 3;
}

async function sample(f, t) {            // 時計を読むための 1 枚
  const opt = f.format === 'I420' || f.format === 'NV12' ? {} : {format: 'BGRA'}, buf = new Uint8Array(f.allocationSize(opt)); await f.copyTo(buf, opt);
  if (changed(buf, opt.format ? 4 : 1, f.visibleRect.width * f.visibleRect.height)) moved = true;
  busy++; postMessage({frame: {t, fmt: opt.format || f.format, w: f.visibleRect.width, h: f.visibleRect.height, buf}}, [buf.buffer]);
}

// 1 秒に 1 枚の画像を collect.py に渡す（--stills のときだけ）。待たない。前の 1 枚が終わっていなければ飛ばし、失敗しても数えるだけで、受け取りと解析は続ける
async function still(g, t) {
  if (!O.stills || drawing || t - stilled < .98) return;
  drawing = true; stilled = t; const at = Date.now();
  try {
    const c = new OffscreenCanvas(g.displayWidth, g.displayHeight); c.getContext('2d', {alpha: false}).drawImage(g, 0, 0);          // before the first await: the frame is closed after it
    const body = await c.convertToBlob({type: 'image/jpeg', quality: .75}), a = await fetch(`/still/${O.stills}/${at}-${Math.round(t * 1000)}`, {method: 'POST', headers: {'Content-Type': 'image/jpeg'}, body, signal: AbortSignal.timeout(10000)});
    if (!a.ok) throw new Error(String(a.status)); N.stills++;
  } catch { N.stillBad++; } finally { drawing = false; }
}

// O.own: 映像の大きさは、最初のコマの大きさ。O.w x O.h に収まらなければ縦横比のまま縮め、拡大はしない（端数は偶数にする）。途中で届く大きさが変わっても、映像の大きさはそのまま。
// O.mbps と O.maxMB は 1280x720 のときの値で、画素の数の平方根に合わせて変える（1920x1080 で 1.5 倍）。mp4 の中の場所は 32 ビットなので、4 GB は超えさせない
let from = null;
function sized(W, H) {
  const {w, h, mbps, maxMB} = from, k = Math.min(1, W / w, H / h), even = x => Math.max(2, 2 * (k < 1 ? Math.round(x * k / 2) : x >> 1)), more = Math.sqrt(even(w) * even(h) / (1280 * 720));
  O.w = even(w); O.h = even(h); O.mbps = mbps * more; pool.max = Math.max(2, Math.floor(Math.min(3900, maxMB * more) * 1048576 / pool.bytes));
}
// この大きさを圧縮できない: 1080p に収める。false: もう収まっている
function smaller() { if (!from || O.w <= 1920 && O.h <= 1080) return false; sized(1920, 1080); return true; }

async function one(f) {
  const ts = f.timestamp; if (t0 == null) t0 = ts / 1e6; if (S) S.frame(ts / 1e6, t0); const t = ts / 1e6 - t0, w = f.visibleRect.width, h = f.visibleRect.height;
  if (O.own && !from) { from = {w, h, mbps: O.mbps, maxMB: O.maxMB}; sized(O.w, O.h); }
  if (w !== N.w || h !== N.h) N.sizes++; N.w = w; N.h = h; N.format = String(f.format); N.color = `${f.colorSpace.matrix}/${f.colorSpace.fullRange}`; N.frames++; count++;
  if (last != null && t - last > GAP) postMessage({gap: [last, t]});
  if (O.steps && last != null) { const ms = Math.round((t - last) * 1e4) / 10; STEPS.longest = Math.max(STEPS.longest, ms); if (ms > 50) STEPS.wide.push([Math.round(t * 1000) / 1000, ms]); }
  last = t; lastAt = performance.now();
  const W = O.w & ~1, H = O.h & ~1, g = asIs(f, w, h, W, H) ? f : fitted(f, W, H); if (g !== f) N.fitted++;
  still(g, t); await encode(g, t);
  if (t - sampled >= 1) { if (busy < 3) { sampled = sampled < 0 || t - sampled > 1.5 ? t : sampled + 1; await sample(g, t); } else if (t - sampled >= 2) { N.late++; sampled = t; moved = true; } }
  if (g !== f) g.close(); f.close();
}

const steps = () => { const x = {longest: STEPS.longest, wide: STEPS.wide}; STEPS.longest = 0; STEPS.wide = []; return x; };
function tick() {                        // 1 秒ごと。裏に回ったページのタイマーは遅くなるので、ここから知らせる
  if (over) { postMessage({stats: {...stats(), over}}); return; }
  N.fps = count; count = 0; N.idle = moved ? 0 : N.idle + 1; moved = false; const quiet = last == null ? 0 : (performance.now() - lastAt) / 1000;
  if (quiet > GAP && busy === 0) postMessage({quiet: last + quiet});    // コマが来ない間も、試合の終わりは決められるように
  postMessage({stats: {...stats(), quiet}});
}
// 音の失敗は、音だけの話にする: 知らせて、映像はそのまま続ける。それまでの音は、まだ切り出せる
async function listen({readable, code, shift}) {
  const lost = why => { if (!over) postMessage({mute: String(why)}); };
  try { const {Sound} = await import(code); if (over) return; S = new Sound({shift, lost}); S.run(readable); } catch (e) { lost(e); }
}
const stats = () => ({...N, ...(S && !S.gone && {sound: {quiet: S.quiet}}), ...(O.steps && {steps: steps()}), sec: last || 0, mb: pool.mb, mbps: O.mbps, made: made && [made.w, made.h], peak: pool.peak * pool.bytes / 1048576, enc: enc && [enc.codec, enc.hw]});

onmessage = async ({data: m}) => {
  try {
    if (m.readable) {
      O = m; pool = new Pool(O.maxMB, 16, O.shared !== false); setInterval(tick, 1000); const r = O.readable.getReader();
      if (O.sound) listen(O.sound);
      while (true) { const x = await r.read(); if (x.done) break; await one(x.value); }
      if (enc && enc.e.state !== 'closed') try { await enc.e.flush(); enc.e.close(); } catch (e) { if (enc && enc.e.state !== 'closed') throw e; }      // closed meanwhile: what it gave is there
      over = true; if (S) await S.end(); postMessage({ended: last || 0});
    } else if (m.read) busy--;
    else if (m.keep != null) { pool.trim(m.keep); if (pool.list.length) { while (DROPS[0] < pool.list[0].ts) DROPS.shift(); if (S) S.trim(pool.list[0].t); } }
    else if (m.follow) {
      const ok = made && pool.follow(m.follow.t0), L = ok && pool.ahead.L, n = ok && L.length;
      postMessage({grown: ok && n > 1 ? {t0: L[0].t, head: {codec: made.codec, desc: pool.desc, width: made.w, height: made.h, timescale: 1000000, fps: Math.round((n - 1) / (L[n - 1].ts - L[0].ts) * 1e9) / 1000}, frames: pool.fresh()} : null});
    } else if (m.leave) pool.ahead = null;
    else if (m.early) { const {id, a, b} = m.early, u = pool.early(a, b); postMessage({early: {id, bytes: u && u.buffer}}, u ? [u.buffer] : []); }
    else if (m.cut) { grown(); const c = m.cut, mem = made && pool.cut(c.id, c.t0, c.t1, made.codec, made.w, made.h, S && ((a, b, from) => S.cut(a, b, from)), c.soFar); if (mem) mem.dropped = DROPS.filter(x => x >= mem.times[0] && x <= mem.times[mem.times.length - 1]); postMessage({clip: c, mem}); }
    else if (m.copy) { const {id, a, b} = m.copy, u = pool.copy(id, a, b); postMessage({copy: u}, u ? [u.buffer] : []); }
    else if (m.piece) { const {id, k, t0, t1} = m.piece; let x = null; try { x = pool.piece(id, t0, t1); } catch { /* 場面が出ないだけ。受け取りは続ける */ } postMessage({piece: {id, k, ...x}}, x ? [x.bytes.buffer] : []); }
    else if (m.last) postMessage({last: true});                          // 切り出しは全部すんだ
    else if (m.release != null) pool.release(m.release);
  } catch (e) { bad(e); }
};
