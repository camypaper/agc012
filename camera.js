// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The matches of a camera (OBS's virtual one) in place of a chosen video: each is read when it is over, and comes into the open viewer. On the
// published page it is fetched when its button is pressed (camera_entry.js); in a test build, with ?camera. Any static host will do: nothing here needs a
// page that is crossOriginIsolated.
//
//   capture/receive.js, capture_worker.js, pool.js, scan_worker.js, segment.py    what comes from the camera, cut into matches (web/site/collect/page/)
//   capture/read.js -> analyzer.js                    one match, read from its File
//   ahead.js                                          a match read while it is still being played (R.realtime)
//   livetab.js                                        the tabs, what the camera shows, its sound and the buttons beside it
//   listen.js                                         that sound, while its button is held
//   sound.js, matchcut.js                             the sound that goes into those videos, fetched when one is chosen
//   footage.js                                        the videos on the disk
//   savefolder.js                                     the folder on the PC the matches are kept in for good, if one was chosen. Never published
//   camera_bench.js                                   ?bench: how fast and how smooth each match was, for the trial server. Never published
//   app.js LIVE                                       what is known of the matches, and the viewer
// This file has what goes on now (R), and leads a match from one to the next: received -> written -> its memory given back -> read -> shown.
// The receiver's memory belongs to its worker, and what others get of it are copies. So a match is copied out once, a few MB at a time, and everyone
// reads the File that comes of it: the one on the disk, or, where none can be kept, one in the browser's memory that is gone after the reading.
import { openFootage } from './footage.js?v=8489b5a36d';
import { drawLive, liveTab } from './livetab.js?v=8489b5a36d';

const AT = new URL('capture/', import.meta.url).href, SITE = new URL('./', import.meta.url).href;
const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error(src)); document.head.append(s); });
const Folder = null;      // build.sh: null, and no savefolder.js, unless it is told otherwise
await Promise.all(['receive.js?v=8489b5a36d', 'read.js?v=8489b5a36d'].map(f => script(AT + f)));

const arg = (k, d) => d;      // for the tests and the measuring; build.sh: always d on the published page
const AUTO = false;                // it begins by itself (at the end of this file); build.sh: never on the published page
const AFTER = arg('after', 42);            // the match is over when its clock was not seen for so long (s)
// What the videos are kept and read in is what comes from the camera, made smaller where it is over w x h, never larger (capture_worker.js sized). The camera
// is asked for that, too. original: the largest H.264 has, so all a camera gives. says: MB of 5 minutes, for the original as if it were 1080p
const QUALITY = { original: { w: 4096, h: 2304, says: 900 }, 1080: { w: 1920, h: 1080, says: 900 }, 720: { w: 1280, h: 720, says: 600 } };
// at 720p; there is more of both for a larger one. MAXMB, the receiver's memory: a match of 15 minutes (segment.py LONGEST) and what is kept around it. ROOM, on the disk: 9 minutes
const MBPS = arg('mbps', 16), MAXMB = 1900, ROOM = arg('room', 1024) * 1048576;
// リアルタイム解析: a match is read from its beginning on, and not only when it is over (ahead.js). REALTIME: whether it is on for who never chose. Where the PC is too slow for it, it is turned off (tooSlow)
const REALTIME = true, EARLY = arg('early', null);      // ?early=1, ?early=0: it is that when the page opens, whatever was the last time
const TOO_SLOW = 2;                        // it is turned off when so many matches on end could not be read as they were played
const NO_PICTURE = 5;                      // s without a frame: the camera does not send any more
const STANDS = 10;                         // s with the same picture, though the clock of a match is on it: OBS sends it over and over. The clock stands for 3 s at the start (0:00 is left out)
const WAITING = 1;                         // matches that may wait while one is read
// The video of a match lacks this share of its frames or more, and this many: it is said. 1% at 60 frames/s is a hitch every 2 s, which is seen; the
// reading takes 5 to 10 frames of a second and does not care. So many: one short hitch is not told of, also in a short match
const CHOPPY = .01, CHOPPY_MIN = 100;
const R = {
  phase: 'idle',                           // on: it receives. rest: it does not any more, the last matches are being read. done
  camera: '', track: null, receiver: null,
  sound: null,                             // the track of sound that goes with it, if one was chosen
  quality: 'original',                     // chosen (a key of QUALITY)
  realtime: REALTIME,                      // chosen
  slow: 0, tooSlow: false,                 // so many matches on end were given up as they were too slow to read; it was turned off for that
  heard: false,                            // the last receiving began with a sound
  lost: false,                             // the camera went away by itself
  next: '',                                // what is to be said once there is 再開 to press (rest)
  later: false,                            // it was changed while a match was on: from the next one on
  halted: new Map(),                       // 解析を中止: n -> { sec, x: what is on show of it { frame, view }, file: its video, kept: the one in the folder }
  starting: false,                         // 開始 was pressed, and the camera is not there yet
  stats: {}, clock: null,                  // of the receiver, each second; the clock of the match that was seen last { sec, at, over: the overtime was, after it }
  ended: 0,                                // リアルタイム解析: when the match seemed to be over (now()), until its clock is seen again
  making: 0,                               // how many matches are being written, or have the room after them made (write)
  partial: new Set(),                      // the matches that were cut off by hand or by the camera, with time left on the clock (segment.py: part)
  lastId: 0, cuts: new Map(),              // the receiver's number of a match; those whose video it is cutting out -> their number here
  queue: [], job: null, flushed: false,    // { n, sec, taken, over, end }: waiting, being read (next). flushed: the receiver has nothing more
  copies: [],                              // the copies the receiver was asked for { ok, no }, in that order
  falls: [],                               // when it broke down
  footage: null, noFootage: '',            // the videos; why none can be kept
  folder: null, saving: false,             // the folder that was chosen (its handle); it is written to
  doing: false,                            // one of the buttons that wait for the browser or the disk is at work
  listed: false,                           // the cameras and the microphones are in their lists
  old: false,                              // the saved matches are being chosen from
  seems: null, shown: new Map(),           // fast: { n, e }: the match that seems to be over, and its begin, until the receiver says what became of it; what is on show of such ones: n -> { frame, view }
  partly: null,                            // fast: { e, frame, view }: what was read of the match that is on, when its reading was given up. It is on show once its video is cut out
  part: null, parts: 0,                    // fast: { id, e, n: 0 until it is on show, file: null until it is written }: the last one of those below that was asked for; how many were
  soFar: new Map(),                        // fast: n -> part: the video of such a match up to there, until the one of all of it is there. It is its own id in footage
  starts: new Map(), kept: new Set(),      // when a match began (ms); those whose video the viewer has from the folder
  seen: null,                              // the last frame of the receiver { sec: its time there, at: when it came (ms) }
  choppy: null,                            // the video of the last match lacks frames { large: it came larger than 720p }
  trying: false,                           // AUTO: it is to begin as soon as it can
  opened: 0,                               // so many matches of the folder were opened
  notes: [], log: [],
};
Object.defineProperty(TRIAL, 'camera', { get: () => R });
const Bench = null;      // build.sh: null on the published page
const log = (...a) => { if (Bench) Bench.log(...a); R.log.push([Math.round(now() - TRIAL.t0) / 1000, ...a]); if (R.log.length > 500) R.log.shift(); console.log('camera:', ...a); };
const FULL = 'ディスクの空きが足りないため、動画なしで記録だけ残します';
const busy = () => R.phase === 'on' || R.phase === 'rest';
const unsaved = () => !!S && S.camera && S.matches.some((_, k) => !R.kept.has(k + 1));      // there are matches that are gone with the page

// ---------------------------------------------------------------- the page
document.head.insertAdjacentHTML('beforeend', `<style>
  #camera { display: flex; flex-wrap: wrap; gap: 8px 10px; align-items: center; justify-content: center; }
  #camera select, #camSettings select { font: inherit; color: inherit; background: var(--field, var(--raise)); border: 1px solid var(--field-line, var(--line)); border-radius: 6px; padding: 4px 8px; min-height: 34px; max-width: 320px; }
  body:has(#status:not([hidden])) { & #pick { display: none; } & #camera { order: 1; margin-left: auto; } }
  body:has(#viewer:not([hidden])) #camera .btn { padding: 0 10px; }
  /* the same before the first start, in the middle of the page, and from then on beside the picture (drawControls) */
  #camSettings#camSettings { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px; width: 100%; padding: 10px 12px; border-radius: 8px; background: var(--panel); color: var(--text); text-align: left; font-size: 15px; }
  #camera #camSettings#camSettings { max-width: 420px; }
  #camSettings > * { grid-column: 1 / -1; margin: 0; } #camSettings > label { grid-column: 1; } #camSettings > select { grid-column: 2; width: 100%; max-width: none; padding-right: 2px; font-size: 14px; }
  #camHead { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0 12px; min-height: 38px; padding-bottom: 8px; border-bottom: 1px solid var(--line); } #camHead h2 { flex: none; margin: 0; font-size: 20px; line-height: 1.4; }
  #camHead span, #camKeep, #liveNote { color: var(--muted); font-size: 13px; } #camChoppy, #liveNote.bad { color: var(--warn); font-size: 13px; }
  #camSettings select:disabled { appearance: none; opacity: 1; background: none; border-color: transparent; color: var(--text); padding-left: 12px; cursor: default; }
  #camLocked:not([hidden]) { display: inline-flex; align-items: center; gap: 5px; }
  #camSettings > .fast { margin: 6px 0 2px; padding: 8px 0; border: solid var(--line); border-width: 1px 0; } .fast label { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 30px; cursor: pointer; }
  .fast input { appearance: none; flex: none; position: relative; width: 44px; height: 24px; margin: 0; border: 2px solid var(--muted); border-radius: 12px; background: var(--bg); cursor: pointer; transition: background .12s, border-color .12s; }
  .fast input::before { content: ''; position: absolute; left: 3px; top: 3px; width: 14px; height: 14px; border-radius: 50%; background: var(--muted); transition: transform .12s; }
  .fast input:checked { border-color: var(--hear); background: var(--hear); } .fast input:checked::before { background: #fff; transform: translateX(20px); } .fast label:hover input { border-color: var(--self); }
  #camKeep { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; } #camKeep .btn { padding: 2px 8px; }
  #camGo { width: 100%; } #camera #camGo { max-width: 420px; } #camGo:not(:has(> :not([hidden]))) { display: none; } #liveSide #camGo { margin-top: auto; } #camGo .btn { width: 100%; min-height: 36px; }
</style>`);
$('pick').insertAdjacentHTML('afterend', `<div id="camera">
  <button class="btn key" id="camAsk">配信を解析</button>
  <button class="btn" id="camSaved" hidden>保存した試合</button>
  <select id="camOld" aria-label="保存した試合" hidden></select><button class="btn key" id="camOpen" hidden>開く</button><button class="btn" id="camClose" hidden>閉じる</button>
  <div id="camSettings" hidden>
    <div id="camHead"><h2>設定</h2><span id="camLocked" hidden><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0V11"/></svg>変更するには停止</span></div>
    <label for="camList">カメラ</label><select id="camList"></select><label for="camSound">ゲーム音声</label><select id="camSound"></select>
    <label for="camQuality">優先画質</label><select id="camQuality"><option value="original">オリジナル</option><option value="1080">1080p</option><option value="720">720p</option></select><div id="camChoppy" role="status" hidden></div>
    <div class="fast"><label>リアルタイム解析<input type="checkbox" role="switch" id="liveFast"></label><span id="liveNote" role="status"></span></div>
    <div id="camKeep"><span id="camNote"></span><button class="btn" id="camFolder"></button><button class="btn" id="camClear" hidden>動画を消す</button></div>
  </div>
  <div id="camGo"><button class="btn key" id="camStart" hidden>開始</button><button class="btn" id="camStop" hidden><span>長押しで停止</span></button></div>
</div>`);
const say = text => { $('err').textContent = text; };
const sayThen = (why, next) => { R.next = why + next; say(why); };
const released = () => `カメラ${R.heard ? '・ゲーム音声' : ''}との接続を解除`;      // of the last receiving. Both tracks are stopped by then (stop, hush)
function statusText() {
  const { phase, job } = R, parts = [];
  if (phase === 'idle') return R.opened ? `保存した ${R.opened} 試合を表示中` : '';
  if (phase === 'on') return '';           // the tab of the camera says it
  if (phase === 'rest') parts.push('残りの試合を処理中');
  else parts.push([!R.lost && `${released()}しました`, unsaved() && 'ページを閉じると試合は消えます'].filter(Boolean).join('。'));
  if (job) parts.push(`${matchOf(job.n)}を${job.reading ? '解析中' : '保存中'}`);
  return parts.filter(Boolean).join('　');
}
// What the tab of the camera says, and its picture. gone: nothing comes from it. stands: the same picture comes again and again. playing: a match is on,
// though its clock may not be seen just now
function liveNow() {
  const { phase, stats, clock: c } = R, on = phase === 'on';
  const gone = on ? (stats.frames ? stats.quiet >= NO_PICTURE : now() - R.since > 10000) : R.lost;
  const playing = on && !gone && !!c && c.at > R.ended && now() - c.at < AFTER * 1000, ticks = playing && !c.over && now() - c.at < 4000;
  const stands = ticks && c.sec > 0 && stats.idle >= STANDS;
  const says = gone ? '映像なし' : !on ? '停止中' : !stats.frames ? '準備中' : !playing ? '受信中' : stands ? '映像停止' : ticks ? `試合中 ${clock(c.sec)}` : '試合中';
  return { on, gone, stands, playing, says };
}
function draw() {
  const { stats, footage, phase } = R, l = R.notes.slice(-3).map(x => x.text);
  const without = R.noFootage || (footage && !footage.room && !R.making ? FULL : '');
  if (without && !R.saving) l.unshift(without);      // with a folder, the videos go there: what became of each is said after it (next)
  if (phase === 'on' && stats.w && Math.abs(stats.w / stats.h - 16 / 9) > .02) l.unshift('映像が 16:9 ではありません。OBS の出力の解像度を 1920x1080 などにしてください');
  const warn = l.join('\n'); if ($('warn').textContent !== warn) $('warn').textContent = warn;
  $('msg').textContent = statusText();
  drawControls(); drawLive();
}
function drawControls() {
  const { folder, phase, listed } = R;
  if (S) R.old = false;
  const ready = listed && !R.old && (phase === 'idle' || phase === 'done');        // the lists and "開始"
  $('camAsk').hidden = listed || R.old || phase !== 'idle';
  $('camSaved').hidden = $('camAsk').hidden || !folder || !!S;
  const home = document.body.dataset.face ? $('liveSide') : $('camera'), panel = $('camSettings');
  if (panel.parentNode !== home) { home.prepend(panel); home.append($('camGo')); }
  panel.hidden = !ready && !busy(); $('camStart').hidden = !ready; $('camLocked').hidden = phase !== 'on';
  for (const id of ['camList', 'camSound', 'camQuality']) $(id).disabled = R.starting || phase === 'on';
  $('camChoppy').hidden = !R.choppy; if (R.choppy) $('camChoppy').textContent = choppyText(R.choppy);
  $('camStart').textContent = phase === 'done' ? '再開' : '開始';
  $('camStop').hidden = phase !== 'on';
  $('camClear').hidden = phase !== 'done' || ![...VIDEOS].some(([m, file]) => file && !R.kept.has(Number(m.slice(5))));
  $('camOld').hidden = $('camOpen').hidden = $('camClose').hidden = !R.old;
  // while matches are received, too: that nothing goes to a folder must be seen before they are lost
  $('camFolder').hidden = !Folder || !ready;
  $('camNote').textContent = !Folder ? '動画が残るのは直近 5 試合です' : phase === 'on' && !R.saving ? 'フォルダに保存していません（直近 5 試合だけ残します）' : folder ? `保存先: ${folder.name}` : `5 分の試合で約 ${QUALITY[R.quality].says} MB`;
  $('camFolder').textContent = folder ? '変更' : '保存先を選択';
}
// How far the match that is read is. share: of its frames, or of its seconds, that were read, never of the time that went by. What failed ahead is read again
// from the file: it stands until that has come as far. stages: what the reader did so far, the last is what it is at (analyzer.js stageOf). After the last frame, from post on, there is more to do, and nothing tells how much
function howFar(j) {
  const reader = READING || j.ahead && j.ahead.job, stages = (reader && reader.measured().stages || []).map(x => x.stage);
  j.share = Math.max(j.share || 0, stages.lastIndexOf('post') > stages.lastIndexOf('read') ? 1 : READING ? READING.status.done : j.ahead ? j.ahead.share() : 0);
  return { stages, share: j.share };
}
function sayHowFar() {                     // on the tabs
  for (const { n, stopped } of R.queue) LIVE.doing(n, stopped ? '' : '待機中');
  const j = R.job; if (!j) return;
  if (j.stopped) { LIVE.doing(j.n, ''); return; }
  if (!j.reading && !j.ahead) { LIVE.doing(j.n, '保存中'); return; }      // what is read ahead is read on while its video is written
  const { share } = howFar(j);
  LIVE.doing(j.n, share < 1 ? `解析中 ${Math.floor(share * 100)}%` : '最終処理中', share);
}
// When a match began (ms), by its first clock; undefined where that is not known: it was not seen from its beginning, and may have been one of 3 or of 5 minutes
function beganAt(first_t, clock) {
  const gone = clock > 180 ? 300 - clock : clock >= 178 ? 180 - clock : null;
  return R.seen && R.seen.sec && gone != null ? R.seen.at - (R.seen.sec - first_t + gone) * 1000 : undefined;
}
// kind: of one kind only the last is on show
const note = (text, kind = text) => { R.notes = [...R.notes.filter(x => x.kind !== kind), { kind, text }]; log(text); draw(); };
// A match in words, as on its tab: by when it began, where that is known (beganAt)
const matchOf = n => { const { at } = S.matches[n - 1], d = at == null ? null : new Date(at); return d ? `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')} の試合` : '試合'; };
const timed = n => S.matches[n - 1].at != null;
// Under 優先画質. 720p is offered only where it makes the video smaller
const choppyText = ({ large }) => (R.phase === 'on' ? 'コマ落ちしています。' : 'コマ落ちがありました。') + (large && R.quality !== '720' ? '優先画質を 720p にすると軽くなります' : '');

// How many frames the video of a match lacks. times: when those in it were taken (µs); dropped: those that came and were not compressed. Both together are what
// came: where that has a gap, frames were lost before it came, so none is counted twice. The step from one frame to the next is that of what came, not what the
// camera says, and is taken anew every 120 frames, as it may change on the way. Frames may come unevenly, 10 ms and 23 ms in turn, with none lost: the short ones
// alone are no step then, and how many are missing is said by the time of all of them. The step is that of a part of the match where nothing is lacking, or else
// is taken from 8 frames at a time, unless that from one to the next fits. Nothing is lacking either where as many come as a usual camera sends, though the times
// are of a coarser clock (10 or 15.6 ms), so that their steps are no camera's
const STEPS = [24, 25, 30, 50, 60].map(x => 1e6 / x);
function lacking(times, dropped) {
  const at = Float64Array.from([...times, ...dropped]).sort(), parts = [], whole = [], like = (x, y) => Math.abs(x / y - 1) < .01;
  for (let a = 0, b; a < at.length - 1; a = b) {
    b = at.length - 1 - a < 240 ? at.length - 1 : a + 120;
    const t = at.subarray(a, b + 1), d = at.slice(a + 1, b + 1).map((x, i) => x - t[i]), one = middle(d), mean = (at[b] - at[a]) / d.length;
    const even = d.filter(x => x > one / 2 && Math.abs(x / one - Math.round(x / one)) < .1).length > d.length * .9;
    const odd = !STEPS.some(x => like(x, one)), usual = odd && STEPS.find(x => Math.abs(mean / x - 1) < .005);
    parts.push({ t, d, one, mean, even, odd }); if (even && like(mean, one)) whole.push(one); else if (usual) whole.push(usual);
  }
  let gaps = 0;
  for (const { t, d, one, mean, even, odd } of parts) {
    if (!(one > 0)) continue;
    const known = whole.some(x => like(x, one)), full = Math.max(0, ...whole.filter(x => x < mean * 1.01 && mean < x * 1.9));
    if (!known && full && odd) { gaps += d.length * (mean / full - 1); continue; }      // below 0, too: the parts begin and end a little off their time
    if (!known && whole.some(x => like(x, mean))) continue;      // as many came as where nothing is lacking
    const all = (t[t.length - 1] - t[0]) / d.reduce((n, x) => n + Math.round(x / one), 0), step = Math.abs(all / one - 1) < .05 ? all : one;      // nearer than `one`, where the longer ones agree with it
    const many = d.length < 24 ? one : middle(d.slice(7).map((_, i) => t[i + 8] - t[i]), one) / 8;
    if (many < one * 1.9 ? even || !full && (like(one, many) || fits(t, step) > fits(t, many) + .1) : even && known) for (const x of d) gaps += Math.round(x / one) - 1;
    else gaps += d.length * (mean / (full || many) - 1);
  }
  return dropped.length + Math.max(0, Math.round(gaps));
}
// One of the short ones, then the middle of those around it (half a step to each side): a gap does not count in it
function middle(d, step = 0) {
  const s = d.slice().sort(); let m = s[s.length >> 2];
  for (let k = 0; k < 10; k++) { const w = (step || m) / 2, near = s.filter(x => Math.abs(x - m) < w); if (near.length) m = near.reduce((x, y) => x + y, 0) / near.length; }
  return m;
}
// How well the times from a frame to the 1st..4th after it are whole numbers of a step: 1 when they all are, about 0 when they are anything. It is so with frames
// missing, too, and with each a little off its time
function fits(t, step) {
  let sum = 0, n = 0;
  for (let k = 1; k <= 4; k++) for (let i = k; i < t.length; i++, n++) sum += Math.cos(2 * Math.PI * (t[i] - t[i - k]) / step);
  return sum / n;
}
function counted(n, { times, dropped = [] }) {
  const lost = lacking(times, dropped), share = lost / (times.length + lost || 1);
  log('frames', n, { in: times.length, lost, dropped: dropped.length });
  R.choppy = share >= CHOPPY && lost >= CHOPPY_MIN ? { large: R.stats.w > 1280 || R.stats.h > 720 } : null;
  draw();
}

// The camera, and then the microphone, are asked for (ask: false, only what was allowed before is listed). Chosen are those they began with the last
// time; a camera else OBS's, a microphone else none: it may be the one they talk into. The first entry of each takes the choice back
async function listInputs(ask) {
  say('');
  if (!window.MediaStreamTrackProcessor || !window.VideoEncoder) { say('この開き方ではカメラを使えません。PC 版の最新の Chrome で、https:// か http://localhost のアドレスから開いてください。'); return; }
  try {
    const cameras = await Receive.cameras(), camera = cameras.find(d => d.deviceId === last(CAMERA_KEY)) || cameras.find(d => /obs/i.test(d.label));
    let mics = [], why = '';
    try { mics = await Receive.sounds(ask); if (ask && !mics.length) why = NO_MIC; }
    catch (e) {
      log('sound', String(e));
      why = e.name === 'NotAllowedError' ? 'マイクの使用が許可されていないため、ゲーム音声は入りません。アドレス欄のアイコンか、Windows の設定の「マイク」で許可できます。'
        : e.name === 'NotReadableError' || e.name === 'AbortError' ? 'ゲーム音声の入力を開けないため、音は入りません。使用中のほかのアプリを閉じて、ページを再読み込みしてください。' : NO_MIC;
    }
    const mic = mics.find(d => d.deviceId === last(SOUND_KEY));
    fill('camList', 'カメラを選択', cameras, camera);
    fill('camSound', 'なし', mics, mic);
    say(why || (last(SOUND_KEY) && !mic ? '前回のゲーム音声の入力が見つかりません' : ''));
    R.listed = true; drawControls();
  } catch (e) { say(Receive.cameraError(e, '配信を解析')); }
}
function fill(id, none, devices, chosen) {
  $(id).replaceChildren(new Option(none, ''), ...devices.map(d => new Option(d.label, d.deviceId)));
  $(id).value = chosen ? chosen.deviceId : '';
}
const NO_MIC = 'ゲーム音声の入力が見つからないため、音は入りません。';
const permitted = name => navigator.permissions.query({ name: /** @type {any} */ (name) }).then(p => p.state === 'granted', () => false);
const unready = () => !$('camList').value;
$('camAsk').onclick = () => listInputs(true);
// what is taken back is forgotten, too
$('camList').onchange = () => { if (!$('camList').value) keep(CAMERA_KEY, ''); $('camStart').disabled = R.doing || unready(); };
$('camSound').onchange = () => { say(''); if (!$('camSound').value) keep(SOUND_KEY, ''); };
const SOUND_KEY = 'splat-camera-sound';
const CAMERA_KEY = 'splat-camera-id';
function last(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function keep(key, id) { try { if (id) localStorage.setItem(key, id); else localStorage.removeItem(key); } catch (e) { /* storage off */ } }
// chosen between two receivings: while one is on, it only shows what it is
const QUALITY_KEY = 'splat-camera-quality', chosen = last(QUALITY_KEY);
if (chosen && Object.hasOwn(QUALITY, chosen)) $('camQuality').value = R.quality = chosen;
$('camQuality').onchange = () => { R.quality = $('camQuality').value; keep(QUALITY_KEY, R.quality); drawControls(); };
// Only what the person chose is kept: turned off because it was too slow, it is on again when the page is opened the next time
const SPEED_KEY = 'splat-camera-speed', speed = EARLY == null ? last(SPEED_KEY) : EARLY ? 'fast' : 'standard';
if (speed) R.realtime = speed === 'fast';
function realtime(on) {
  Object.assign(R, { realtime: on, slow: 0, tooSlow: false, later: liveNow().playing || !!R.job });
  keep(SPEED_KEY, on ? 'fast' : 'standard'); drawLive();
}
function tooSlow() {
  if (++R.slow < TOO_SLOW || !R.realtime) return;
  Object.assign(R, { realtime: false, tooSlow: true, later: false }); log('realtime off'); drawLive();
}
const hush = () => { if (R.sound) R.sound.stop(); R.sound = null; };
$('camClear').onclick = () => { if (confirm('一時的に保存した動画をすべて消しますか？試合の記録は残ります。')) R.footage.clear().then(draw, log); };
$('camStart').onclick = async () => {
  const id = $('camList').value, heard = $('camSound').value; if (!id || busy() || S && !S.live) return;
  const was = R.phase; $('camStart').disabled = $('camFolder').disabled = R.starting = true; drawControls();
  try {
    R.saving = !!R.folder && await mayUse();             // first: the browser asks only right after a click
    if (!R.footage && !R.noFootage) {
      try { R.footage = await openFootage({ letGo, keep: arg('keep', 5), room: ROOM }); }
      catch (e) { log('no storage', String(e)); R.noFootage = e.name === 'QuotaExceededError' ? FULL : 'このブラウザでは動画を保存できないため、記録だけ残します'; }
      if (!R.footage && !R.noFootage) { say('カメラは別のタブで使用中です。'); return; }
    }
    let unready = false; Ahead = null;                   // nothing of the last receiving is read any more (rest)
    Ahead = await readsAhead().catch(e => { log('ahead', String(e)); unready = true; return null; });      // always: whether a match is read as it is played is seen when it begins (found)
    const { w, h } = QUALITY[R.quality], track = await Receive.open(id, { w, h, fps: 60, least: { width: { min: 1280 }, height: { min: 720 }, frameRate: { min: 50 } } });
    const sound = heard ? await Receive.openSound(heard).catch(e => { log('sound', String(e)); return null; }) : null;
    Object.assign(R, { phase: 'on', track, sound, heard: !!sound, camera: track.label, since: now(), stats: {}, clock: null, choppy: null, flushed: false, lost: false, next: '', later: false });
    track.onended = () => { if (R.track === track) { R.lost = true; sayThen('カメラとの接続が切れました。', `OBS の仮想カメラを開始して、左端のタブを開き、設定の下の「再開」を押してください。`); draw(); } if (AUTO) R.trying = true; };
    R.notes = R.notes.filter(x => x.kind !== 'sound');      // of the sound of the last receiving
    launch(); say(''); LIVE.begin(); LIVE.picture(new MediaStream([track]));      // without the sound: they hear it already
    R.old = false; draw();
    if (sound || !heard) keep(SOUND_KEY, heard);
    keep(CAMERA_KEY, id);
    if (unready && R.realtime) note('リアルタイム解析の準備に失敗したため、試合が終わってから解析します');
    if (heard && !sound) note('ゲーム音声の入力を開けなかったため、動画に音は入りません', 'sound');
    if (R.folder && !R.saving) note(`「${R.folder.name}」に保存する許可がないため、直近 5 試合だけ残します`);
  } catch (e) {
    if (R.phase === 'on') { if (R.receiver) R.receiver.terminate(); R.track.stop(); hush(); Object.assign(R, { phase: was, track: null, receiver: null }); draw(); }      // opened, but not begun
    say(Receive.cameraError(e, $('camStart').textContent));
  }
  finally { $('camStart').disabled = $('camFolder').disabled = R.starting = false; drawControls(); }
};

liveTab({
  R, now: liveNow, stoppable, stopReading, readAgain, canReadAgain: n => R.halted.has(n) && !!haltedFile(n) && !jobOf(n), realtime,
  stop() { if (R.track) R.track.stop(); },
});

// ---------------------------------------------------------------- the folder
const mayUse = () => Folder.allowed(R.folder, true).catch(e => { log('folder', String(e)); return false; });
$('camFolder').onclick = async () => {
  say('');
  try { R.folder = await Folder.choose(); drawControls(); }
  catch (e) { if (e.name !== 'AbortError') { log('folder', String(e)); say('このフォルダは使えません。別のフォルダを選んでください。'); } }
};
$('camSaved').onclick = async () => {
  say('');
  try {
    if (!await mayUse()) { say(`「${R.folder.name}」を読む許可がありません。もう一度押して、許可してください。`); return; }
    const list = await Folder.sessions(R.folder);
    if (!list.length) { say(`「${R.folder.name}」に保存した試合はありません。`); return; }
    const when = t => new Date(t).toLocaleString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    R.sessions = list; $('camOld').replaceChildren(...list.map((x, i) => new Option(`${when(x.started)} から ${x.names.length} 試合`, String(i))));
    R.old = true; drawControls();
  } catch (e) { log('folder', String(e)); say(`「${R.folder.name}」を開けません。移動したり消したりしていないか確かめてください。`); }
};
$('camClose').onclick = () => { say(''); R.old = false; drawControls(); };
$('camOpen').onclick = async () => {
  const x = R.sessions[Number($('camOld').value)]; if (S) return;
  let bad = 0;
  for (const name of x.names) {
    let n = 0;
    try {
      const { record: r, file } = await Folder.open(R.folder, name), at = (r.started - x.started) / 1000;
      numbered(r.view, 1);                                   // a broken one fails here, before the page is changed
      if (!S) LIVE.begin(true);
      n = LIVE.add({ start: at, end: at + r.sec }); R.kept.add(n);
      LIVE.show(n, { frame: r.frame, view: numbered(r.view, n), file }); R.opened++;
    } catch (e) { bad++; if (n) LIVE.say(n, FAILED); log('open', name, String(e && e.stack || e)); }
  }
  if (S) LIVE.end();
  draw();
  if (bad) say(`${bad} 試合は開けませんでした。`);
};
// One of these at a time: each waits for the browser or the disk, and goes by what the others would change meanwhile
const BUTTONS = ['camAsk', 'camFolder', 'camSaved', 'camOpen', 'camClose', 'camStart'];
function doing(on) {
  R.doing = on;
  for (const id of BUTTONS) $(id).toggleAttribute('disabled', on || id === 'camStart' && unready());
}
async function alone(act) { if (R.doing) return; doing(true); try { await act(); } finally { doing(false); } }
for (const id of BUTTONS) {
  const button = $(id), act = button.onclick;
  button.onclick = e => alone(() => act.call(button, e));
}
// The video goes there while the match is read. -> { place, file } (file: null without it), or null: nothing can be kept there
async function keepVideo(n, video) {
  const dir = R.folder;
  try {
    const place = await Folder.place(dir, R.starts.get(n));
    try { return { dir, place, file: await Folder.keepVideo(dir, place, video) }; }
    catch (e) {
      if (gone(e)) throw e;
      log('folder', n, String(e)); note(`${matchOf(n)}の動画を「${dir.name}」に保存できませんでした${e.name === 'QuotaExceededError' ? '（ディスクの空き不足）' : ''}`, 'video');
      return { dir, place, file: null };
    }
  } catch (e) { noFolder(e); return null; }
}
// false: the folder is gone, and the video in it
async function keepRecord(n, { dir, place, file }, sec, got) {
  try { await Folder.keepRecord(dir, place, { version: VERSION, started: R.starts.get(n), sec, video: file ? place.video : null, size: file ? file.size : 0, ...got }); }
  catch (e) {
    if (gone(e)) { noFolder(e); return false; }
    log('folder', n, String(e)); note(`${matchOf(n)}の記録を「${dir.name}」に保存できませんでした`, 'record');
  }
  return true;
}
const gone = e => ['NotFoundError', 'NotAllowedError', 'SecurityError', 'TimeoutError'].includes(e.name);      // the folder, the leave to write to it, or its disk
function noFolder(e) {
  log('folder', String(e)); if (!R.saving) return;
  R.saving = false; note(`「${R.folder.name}」に保存できなくなりました。ここからは直近 5 試合だけ残します`);
}
const remembered = Folder && Folder.remembered().then(dir => { if (!R.folder) R.folder = dir; drawControls(); }, e => log('folder', String(e)));
drawControls(); drawLive();
// a video was chosen instead: the camera is of no use any more (LIVE.begin)
const aside = () => { $('camera').hidden = !!S && !S.live; };
new MutationObserver(aside).observe($('status'), { attributes: true, attributeFilter: ['hidden'] }); aside();
addEventListener('beforeunload', e => { if (busy() || unsaved()) e.preventDefault(); });
setInterval(() => { if (!R.receiver) tick(); if (Ahead) Ahead.tick(); if (!R.job && R.queue.length) next(); sayHowFar(); drawLive(); }, 1000);      // the receiver's messages do it else: without them a reading would never be out of time (read.js)

// ---------------------------------------------------------------- received
/** @type {any} */ let Ahead = null;      // of this receiving: null when it is not a fast one
const readsAhead = async () => (await import('./ahead.js?v=8489b5a36d')).readAhead({ send: m => { if (R.receiver) R.receiver.postMessage(m); }, free: () => R.phase === 'on' && !R.job && !waiting().length, base: SITE, log, ended: askSoFar, over: seemsOver, back: goesOn, part: (e, x) => { R.partly = { e, ...x }; }, dropped: () => R.stats.encDrop || 0, late: () => R.stats.encLate || 0, slow: tooSlow });
Object.defineProperty(R, 'ahead', { get: () => Ahead });
function launch(lost = false) {
  R.receiver = Receive.start(R.track, {
    at: AT, site: SITE, sound: R.sound && { track: R.sound, shift: arg('soundshift', 0) / 1000 }, video: { mbps: MBPS, maxMB: MAXMB, w: QUALITY[R.quality].w, h: QUALITY[R.quality].h, own: true, stills: false, camera: true, shared: false, steps: !!Bench }, scan: { after: AFTER, n: R.lastId, lost, early: !!Ahead },
    on: {
      stats(x) { R.stats = x; if (Bench) Bench.stats(x); if (R.footage && x.mbps) R.footage.need(ROOM * x.mbps / MBPS); if (!x.over) R.seen = { sec: x.sec, at: Date.now() - (x.quiet || 0) * 1000 }; tick(); draw(); if (AUTO && !x.over && x.idle >= IDLE && R.phase === 'on' && R.track.readyState === 'live') { R.trying = false; R.track.stop(); } }, silent() { tick(); draw(); },
      events(list, sec, _scan, over) { if (sec != null) R.clock = { sec, at: now() }; else if (over && R.clock) R.clock = { ...R.clock, at: now(), over }; list.forEach(found); },
      grown(m) { Ahead.grown(m); }, early(m) { Ahead.bytes(m); },
      clip: cut, copy(u) { const { ok, no } = R.copies.shift(); if (u) ok(u); else no(new Error('it was given back')); }, piece() {}, full() { log('memory full', R.stats.sec); }, ended() { hush(); R.phase = 'rest'; draw(); }, mute(why) { log('sound', why); hush(); note('音が途切れたため、ここからの動画には音が入りません', 'sound'); }, last() { R.flushed = true; rest(); }, fell,
    } });
}
function found(e) {
  if (e.what === 'begin') { noPart(); discard(); R.partly = null; R.later = false; if (R.realtime) Ahead.begin(e); return; }
  const none = ['broken', 'more', 'small'].includes(e.what), said = none && discard(); if (none || e.what === 'clip') noPart();
  if (Ahead && none) Ahead.drop(e.what);
  if (e.id) R.lastId = Math.max(R.lastId, e.id);
  if (e.what === 'broken') log('broken', e.why, { from: e.t0, to: e.t1, first: e.first, last: e.last, said: !!said, looks: e.looks.map(x => x.join(' ')).join(', ') });      // looks: time and clock, both in s
  if (e.what === 'keep') R.receiver.postMessage({ keep: e.t });
  else if (e.what === 'clip') {
    if (R.seems && !(e.t0 <= R.seems.e.first_t && R.seems.e.first_t <= e.last_t)) discard();
    const times = { start: e.t0, end: e.t1, at: beganAt(e.first_t, e.first) }, n = R.seems ? R.seems.n : LIVE.add(times); R.cuts.set(e.id, n); if (e.part) R.partial.add(n);
    if (R.seems) { LIVE.times(n, times); R.seems = null; }
    const x = R.partly; R.partly = null;
    if (x && !R.shown.has(n) && x.e.t0 === e.t0 && x.e.first_t === e.first_t) R.shown.set(n, { frame: x.frame, view: numbered(x.view, n) });
    R.starts.set(n, R.seen && R.seen.sec ? R.seen.at - (R.seen.sec - e.t0) * 1000 : Date.now() - (e.t1 - e.t0) * 1000);
    R.receiver.postMessage({ cut: e }); log('match', n, e.t0, e.t1, { first_t: e.first_t, end: e.over ? Math.max(e.last_t, e.t1 - AFTER) : e.last_t, misread: e.misread });      // end: with the overtime, in which no clock is seen
  }
  else if (e.what === 'broken' && !said) note(`途中で途切れた試合があり、記録できませんでした（${new Date().toTimeString().slice(0, 5)}）`, 'broken');
}
// A match that seems to be over is on show at once, under the number it keeps; whether it is, and what is on its video, the receiver says later (segment.py)
// (told: it goes on, or is cut off: not at its end, as was thought)
const told = (view, live) => { const m = JSON.parse(view.data); return { ...view, data: JSON.stringify({ ...m, live, events: m.events.filter(e => e.kind !== 'match_end') }) }; };
function seemsOver(e, { frame, view }) {
  const times = { start: e.t0, end: R.seen ? R.seen.sec : null, at: beganAt(e.first_t, e.range.first_clock) };
  R.ended = now(); if (R.seems) LIVE.times(R.seems.n, times); else R.seems = { n: LIVE.add(times), e };
  const { n } = R.seems, x = { frame, view: numbered(view, n) }, p = R.part, was = R.soFar.get(n);
  if (p && p.e === e) { p.n = n; if (p.file) R.soFar.set(n, p); }
  R.shown.set(n, x); log('over', n);
  LIVE.show(n, { ...x, file: partOf(n), final: false, is: 'over' }).then(() => { if (was && R.soFar.get(n) !== was) R.footage.drop(was); });
}
function goesOn() {
  R.ended = 0; if (!R.seems) return;
  const { n } = R.seems; if (R.halted.has(n)) return;
  const { frame, view } = R.shown.get(n);
  LIVE.times(n, { end: null }); LIVE.show(n, { frame, view: told(view, 'playing'), file: partOf(n), final: false, is: 'playing' });
}
// It will not be read to its end: what is there of it stays. discard: the one that seemed to be over; false: there was none
function cutShort(n, why, file = partOf(n)) {
  const { frame, view } = R.shown.get(n); R.shown.delete(n);
  LIVE.show(n, { frame, view: told(view, 'cut'), file, is: CUT }); settled(n, file); partOnly(n, why);
}
const partOnly = (n, why = '') => note((timed(n) ? `${matchOf(n)}は途中までしか解析できませんでした` : '途中までしか解析できなかった試合があります') + (why && `（${why}）`), 'cut');
function discard(why = '') { const x = R.seems; R.seems = null; if (x && !R.halted.has(x.n)) cutShort(x.n, why); return !!x; }
function lose(n, why) { if (R.halted.has(n)) return; if (R.shown.has(n)) { cutShort(n, why); return; } LIVE.say(n, FAILED); note((timed(n) ? `${matchOf(n)}は記録できませんでした` : '記録できなかった試合があります') + `（${why}）`, 'lost'); }
// The video of a match that seems to be over, as far as it goes: it is there some 30 s before the one of all of it, which then takes its place. It is
// asked for before what was read is on show (seemsOver), which takes some seconds, too
const partOf = n => { const p = R.soFar.get(n); return p && R.footage.has(p) ? p.file : null; };
function askSoFar(e) {
  noPart(); if (!R.footage) return;
  const id = `so far ${++R.parts}`; R.part = { id, e, n: 0, file: null }; R.receiver.postMessage({ cut: { id, t0: e.t0, t1: Infinity, soFar: true } });
}
// the one that is not on show will not be: what is asked for next, or all of it, takes its place
function noPart() { const p = R.part; R.part = null; if (p && p.file && !p.n) R.footage.drop(p); }
async function takeSoFar({ id }, mem) {
  if (!mem) return;
  const p = R.part && R.part.id === id ? R.part : null;
  const { clip, done } = lent(id, mem.size), t = now(); let file = null;
  try { if (p) file = await making(() => R.footage.add(p, clip, true)); } catch (e) { log(String(e)); } finally { done(); }
  if (!file) return;
  if (R.part !== p || p.n && !(R.seems && R.seems.n === p.n)) { R.footage.drop(p); return; }      // all of it is being cut out, or it is not on show any more
  p.file = file; log('so far', { mb: Math.round(mem.size / 1048576), ms: Math.round(now() - t) });
  if (!p.n) return;
  const was = R.soFar.get(p.n); R.soFar.set(p.n, p);
  await LIVE.video(p.n, file); if (was) R.footage.drop(was);
}
// file: what the viewer has of match n from now on. given: once it has it
function settled(n, file, given = Promise.resolve()) {
  const x = R.soFar.get(n); if (!x) return;
  if (file === x.file) { R.footage.stay(x); return; }
  R.soFar.delete(n); given.then(() => R.footage.drop(x));
}
function cut(e, mem) {
  if (e.soFar) { takeSoFar(e, mem); return; }
  const { id } = e, n = R.cuts.get(id); R.cuts.delete(id);
  if (mem) counted(n, mem);
  if (!mem) { if (Ahead) Ahead.drop('no clip'); lose(n, '映像が残っていません'); }
  else if (R.job && !R.job.again && waiting().length >= WAITING && !R.halted.has(n)) { R.receiver.postMessage({ release: id }); lose(n, '解析が追いつきませんでした'); }
  else {
    const sec = mem.end - mem.start, j = { n, sec, taken: take(n, id, mem.size, sec), stopped: R.halted.has(n) };
    j.taken.catch(() => {});               // next hears of it
    if (Ahead) j.ahead = Ahead.clip(e, mem, j.taken);
    j.over = new Promise(ok => { j.end = ok; });
    R.queue.push(j); if (R.job && R.job.again) giveWay(R.job); next(); sayHowFar();
  }
}
const AGAIN = `左端のタブを開き、設定の下の「再開」を押すと、もう一度始めます。`;
// One of the workers broke down: both are made anew. What it was cutting out, what is not copied out yet and the match
// that is on are lost; those that wait are not
function fell(why) {
  log('fell', why); discard('処理が落ちました'); if (Ahead) Ahead.drop('the receiver broke down'); R.receiver = null; R.falls = [...R.falls.filter(t => now() - t < 600000), now()];
  for (const n of R.cuts.values()) lose(n, '処理が落ちました');
  R.cuts.clear();
  for (const { no } of R.copies.splice(0)) no(new Error('the receiver broke down'));
  if (R.clock && now() - R.clock.at < AFTER * 1000) note('処理が落ちたため、途中の試合を記録できませんでした');
  R.clock = null;
  if (R.track.readyState === 'live' && R.falls.length < 5) {
    try { launch(true); return; } catch (e) { log('not begun again', String(e)); R.track.stop(); sayThen(`${released()}しました。`, AGAIN); }
  }
  if (R.falls.length >= 5) { R.track.stop(); sayThen(`何度も止まるため、${released()}しました。`, AGAIN); R.falls = []; }
  hush(); R.phase = 'rest'; R.flushed = true; rest();
}
function rest() {
  draw();
  if (R.phase !== 'rest' || !R.flushed || R.job || R.queue.length) return;
  if (Ahead) Ahead.drop('the end');
  discard();
  if (R.receiver) R.receiver.terminate();
  R.receiver = null; R.phase = 'done'; LIVE.end(); if (R.next) say(R.next); R.next = ''; draw(); begin();
}

// ---------------------------------------------------------------- written
// A match out of the receiver's memory -> { file: its video, or null when none is kept; video: what is to be read; alone: see write }
async function take(n, id, size, sec) {
  const { clip, there, done } = lent(id, size), t = now();
  try {
    const { file, alone } = await write(n, clip, there), video = new File(file ? [file] : await inMemory(clip), 'カメラ');
    log('taken', n, { mb: Math.round(size / 1048576), bytes: size, sec, ms: Math.round(now() - t), video: !!file });
    return { file, video, alone };
  } catch (e) { if (!there()) e.why = '処理が落ちました'; throw e; }
  finally { done(); }
}
// What the receiver has cut out (pool.js), until done(). there: it still has it
function lent(id, size) {
  const from = R.receiver, there = () => R.receiver === from;
  return { there, done() { from.postMessage({ release: id }); }, clip: { size, bytes: (a, b) => new Promise((ok, no) => {
    if (!there()) { no(new Error('the receiver broke down')); return; }
    R.copies.push({ ok, no }); from.postMessage({ copy: { id, a, b } });
  }) } };
}
// -> { file: its video, or null: the match is there without it; alone: what is to be said of that if the folder does not get the video either }
// alive: the receiver still has the match
async function write(n, clip, alive) {
  if (!R.footage) return { file: null, alone: '' };
  try { return { file: await making(() => R.footage.add(n, clip)), alone: '' }; }
  catch (e) {
    if (!alive()) throw e;
    log(String(e));
    const alone = `${matchOf(n)}は記録だけ残しました（${e.name === 'QuotaExceededError' ? 'ディスクの空き不足' : '動画を保存できませんでした'}）`;
    if (!R.saving) note(alone, 'alone');
    return { file: null, alone: R.saving ? alone : '' };
  }
}
// After something was written the room for the next is being made: whether there is any is not known until then
async function making(write) { R.making++; try { return await write(); } finally { R.footage.settled().then(() => { R.making--; draw(); }); } }
// In Blobs: the workers that read get them without a copy
async function inMemory({ size, bytes }) {
  const parts = [], step = 16 * 1048576;
  for (let a = 0; a < size; a += step) parts.push(new Blob([await bytes(a, Math.min(size, a + step))]));
  return parts;
}
// A video that is being read, or waits for it, is in use, though the viewer does not have it yet (footage.js letGo)
async function letGo(id, when) {
  const n = id.e ? id.n : id; if (id.e && R.soFar.get(n) !== id) return true;      // the viewer has another one by now
  const j = jobOf(n);
  if (j && when === 'unused') return false;
  if (j && j.again) stopReading(n);        // room is needed for what comes: it is not waited for
  if (j) await j.over;
  if (R.kept.has(n)) return true;          // the viewer has the one in the folder
  return takeVideo('match' + n, when);
}

// ---------------------------------------------------------------- read, shown: one match after the other
async function next() {
  if (R.job || !R.queue.length) { rest(); return; }
  let k = R.queue.findIndex(j => !j.again);                            // what is read once more waits for all the others
  if (k < 0) { if (R.phase === 'on' && Ahead && Ahead.job) return; k = 0; }
  const [j] = R.queue.splice(k, 1), { n } = j; R.job = j;
  let keeping = null, early = null;        // early: what is on show of it while it is read
  if (!R.shown.has(n) && !j.stopped) LIVE.say(n, '解析中');
  draw(); sayHowFar();
  try {
    const { file, video, alone } = await j.taken, t = now(); j.reading = true; draw(); sayHowFar();
    j.file = file; if (j.again) keeping = j.kept; else if (R.saving) keeping = keepVideo(n, video);
    const mine = () => file && R.footage.has(n) ? file : partOf(n);      // it may have been cleared meanwhile
    const some = x => {
      if (j.stopped || j.yields) return;
      const on = x.view.sec ? R.shown.get(n) : null, whole = on && (on.view.over || x.view.sec <= on.view.sec) ? on : null;      // as much of it is on show already: it is not put back to a smaller part
      if (whole && early) return;
      early = { frame: x.frame, view: whole ? whole.view : numbered(x.view, n), file: mine() }; j.early = early; settled(n, early.file, LIVE.show(n, { ...early, final: false, is: early.view.over ? 'over' : '' }));
    };
    if (j.stopped) throw new Error(STOPPED_BY_HAND);
    if (R.shown.has(n)) some(R.shown.get(n));                          // now with its video
    const ahead = j.ahead && await j.ahead.result(some).catch(() => null); if (j.stopped) throw new Error(STOPPED_BY_HAND);
    const got = ahead || await read(video, j.sec, some);      // what fails ahead is read from the file
    if (j.stopped || j.yields) throw new Error(STOPPED_BY_HAND);
    if (R.partial.has(n)) got.view = { ...got.view, data: '{"part": true, ' + got.view.data.slice(1) };
    j.read = true; if (ahead) R.slow = 0;
    log('read', n, { ahead: !!ahead, sec: Math.round(j.sec), readMs: Math.round(now() - t) });
    let kept = await keeping; if (kept && !await keepRecord(n, kept, j.sec, got)) kept = null;
    const inFolder = kept && kept.file, playing = early && early.file;
    if (inFolder && !playing) R.kept.add(n); else if (!inFolder && alone) note(alone, 'alone');
    const last = !playing && inFolder || mine(); settled(n, last, LIVE.show(n, { frame: got.frame, view: numbered(got.view, n), file: last }));
    if (inFolder && playing) toFolder(n, inFolder); else if (inFolder && R.footage) R.footage.drop(n);
  } catch (e) {
    if (j.stopped || j.yields) {           // its video stays, among those of the last matches
      const { file = null } = await j.taken.catch(() => ({})), kept = await keeping;
      if (j.yields && !j.stopped) R.queue.push(oncemore(n, j.sec, j.file, j.kept));
      else { R.halted.set(n, { ...R.halted.get(n), sec: j.sec, file, kept }); halt(n); }
      return;
    }
    log(String(e && e.stack || e));
    if (early && early.view.over) { R.shown.set(n, early); cutShort(n, '', early.file); }
    else if (early) { LIVE.show(n, { ...early, view: told(early.view, 'failed') }); LIVE.say(n, FAILED); partOnly(n); }      // what is on show stays, with its video
    else lose(n, e && e.why || '解析に失敗しました');
    const kept = await keeping; if (kept && kept.file) note(`${matchOf(n)}の動画は「${kept.dir.name}」にあります（${kept.place.video}）`, 'there');
    if (R.footage && !early) R.footage.drop(n);
  }
  finally { R.job = null; if (!j.yields || j.stopped) { R.shown.delete(n); LIVE.doing(n, ''); } j.end(); draw(); next(); if (Ahead) Ahead.go(); }
}
// The viewer has had the video of this browser since before the one in the folder was whole. It gets that one when the match is not on show: it would stop it
function toFolder(n, file) {
  takeVideo('match' + n, 'left').then(() => { R.kept.add(n); settled(n, file, giveVideo('match' + n, file)); if (R.footage) R.footage.drop(n); draw(); }).catch(e => log(String(e)));
}
// As a chosen video is read (app.js start). Each is a video of its own in which the match is the first. some: called with what there is before it is all read
const STOPPED_BY_HAND = 'it was stopped';
const jobOf = n => [R.job, ...R.queue].find(j => j && j.n === n);
const waiting = () => R.queue.filter(j => !j.again && !j.stopped);
// 解析を中止: match n is not read any further, wherever its reading is. It is known by its number, as its clip may still come (cut)
function stoppable(n) { const j = jobOf(n); return !R.halted.has(n) && (j ? !j.read : !!R.seems && R.seems.n === n || [...R.cuts.values()].includes(n)); }
function stopReading(n) {
  if (!stoppable(n)) return;
  const j = jobOf(n), x = R.shown.get(n) || j && j.early || null; log('stopped', n);
  const again = j && j.again; if (again) R.queue = R.queue.filter(q => q !== j);
  R.halted.set(n, { sec: j && j.sec, x, file: again ? j.file : null, kept: again ? j.kept : null });
  if (j) j.stopped = true;
  if (j && j.ahead) j.ahead.stop(); else if (!j && Ahead) Ahead.drop('it was stopped');
  if (j && j === R.job && READING) READING.stop();
  if (again && j !== R.job) j.end();
  R.shown.delete(n); halt(n); next();
}
// What is there of it stays on show
function halt(n) {
  const { x } = R.halted.get(n), file = partOf(n) || haltedFile(n);
  LIVE.doing(n, '');
  if (x) LIVE.show(n, { frame: x.frame, view: told(x.view, 'stopped'), file, is: '中止' }); else LIVE.say(n, '中止');
  drawLive();
}
function haltedFile(n) { const { file, kept } = R.halted.get(n) || {}; return kept && kept.file || (file && R.footage && R.footage.has(n) ? file : null); }
// もう一度解析: behind all that is new
function readAgain(n) {
  const file = haltedFile(n), h = R.halted.get(n); if (!file || jobOf(n)) return;
  R.halted.delete(n);
  if (h.x) { R.shown.set(n, h.x); LIVE.show(n, { ...h.x, file, final: false, is: '待機中' }); } else LIVE.say(n, '待機中');
  R.queue.push(oncemore(n, h.sec, h.file, h.kept)); LIVE.doing(n, '待機中'); next(); drawLive();
}
function oncemore(n, sec, file, kept) {
  const j = { n, sec, again: true, file, kept, taken: Promise.resolve({ file, video: kept && kept.file || file, alone: '' }) };
  j.over = new Promise(ok => { j.end = ok; });
  return j;
}
// ..and what comes meanwhile is read first
function giveWay(j) { if (j.read || j.yields) return; j.yields = true; if (j.early) R.shown.set(j.n, j.early); if (READING) READING.stop(); }
async function read(video, sec, some) {
  let frame = '', view = null;
  await analyse(video, Math.max(600, 3 * sec), false, false, { base: SITE, on(m) { if (m.type === 'frame') frame = m.data; else if (m.final) view = m.view; else if (frame && m.view.data != null) some({ frame, view: m.view }); } });
  if (!view || view.data == null) throw new Error('nothing to show');
  return { frame, view };
}
// ..and it gets its number when it is shown
function numbered(view, n) {
  const data = view.data.replace(/"(folder|snapdir)": "match1(?=["/])/g, `"$1": "match${n}`).replace(/"name": "試合1(?=["・])/, `"name": "試合${n}`);
  return { ...view, data };
}

// ---------------------------------------------------------------- ?auto: opened by obswatch.py when a game begins
// With the camera, the sound and the folder of the last time, and only when nothing has to be asked for: else what is missing is left to be pressed.
// The camera is let go when nothing moved for IDLE. That is longer than obscam.py waits (GONE): so it has opened the page anew by the time a game goes on,
// and the tab that is there already hears of that, begins again, and the new one closes.
const IDLE = 12 * 60;
async function begin() {
  if (R.phase === 'on' && R.track.readyState === 'live') R.trying = false;
  if (!AUTO || !R.trying || busy() || R.doing) return;
  if (S && !S.live) { R.trying = false; return; }
  const missing = await lacks().catch(e => { log('auto', String(e)); return ''; });
  if (missing === 'camera' || !R.trying || busy() || R.doing) return;      // it may come yet
  if (missing != null) { R.trying = false; say(missing); return; }
  await $('camStart').onclick();
  if (R.phase === 'on' || !R.footage && !R.noFootage) R.trying = false;    // or another tab has it
}
// null: nothing. 'camera': it is not there. Else what is to be said ('': the button that is there says it)
async function lacks() {
  await remembered;
  const id = last(CAMERA_KEY), heard = last(SOUND_KEY);
  if (!R.folder || !await permitted('camera')) return '';
  if (heard && !await permitted('microphone')) return 'ゲーム音声に使うマイクの許可がありません。「配信を解析」を押して、許可してください。';
  if (R.phase === 'idle') await alone(() => listInputs(false));
  if (!id) return '';                        // the lists wait to be chosen from
  const chosen = [...$('camList').options].find(o => o.value === id);
  if (!chosen) return 'camera';
  if (!/^OBS Virtual Camera/i.test(chosen.text)) return '';
  $('camList').value = id;
  if (heard && ![...$('camSound').options].some(o => o.value === heard)) return '前回のゲーム音声の入力が見つかりません。ゲーム音声を選んで「開始」を押してください。';
  $('camSound').value = heard || ''; $('camStart').disabled = unready();
  return await Folder.allowed(R.folder, false) ? null : `「${R.folder.name}」に保存する許可がありません。「${$('camStart').textContent}」を押して、許可してください。`;
}
if (AUTO) {
  const tabs = new BroadcastChannel('agc012b-camera-auto'), me = Math.random();
  let first = true;
  tabs.onmessage = ({ data: m }) => {
    if (m.open && !(S && !S.live)) { tabs.postMessage({ here: m.open }); R.trying = true; begin(); }
    if (m.here === me && first) { first = false; tabs.close(); window.close(); say('カメラは別のタブで使用中です。'); }
  };
  tabs.postMessage({ open: me });
  setTimeout(() => { if (first) { first = false; R.trying = true; begin(); setInterval(begin, 5000); } }, 1000);
  for (const what of ['click', 'change']) $('camera').addEventListener(what, e => { if (e.isTrusted) R.trying = false; }, true);      // they do it themselves
}
