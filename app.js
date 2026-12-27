// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The page: pick a video, have it read (analyzer.js), show how far it is and the matches, and the viewer in an iframe.
// Results are kept in IndexedDB (by what is in the video: keyOf) so the same video shows at once next time.
'use strict';
/** @type {(id: string) => any} */      // the element of an id: which kind it is, the page knows
const $ = id => document.getElementById(id);
const now = () => performance.now();
const params = new URLSearchParams(location.search);      // the page's own: only ?saved
if (null === '1') $('dp').checked = true;

// what the measuring driver reads (drive.py)
window.TRIAL = {get stages() { return S && S.job ? S.job.measured().stages : []; }, T: null, files: null, error: null, done: false, viewers: 0, t0: null, marks: {}, scenes: []};

// ---------------------------------------------------------------- IndexedDB
const DB = {
  open() {
    return new Promise((ok, ng) => {
      const r = indexedDB.open('splat-trial', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('results');
      r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
    });
  },
  async run(mode, fn) {
    const db = await this.open();
    return new Promise((ok, ng) => {
      const tx = db.transaction('results', mode), st = tx.objectStore('results');
      const r = fn(st);
      tx.oncomplete = () => ok(r && r.result); tx.onerror = () => ng(tx.error); tx.onabort = () => ng(tx.error || new Error('aborted'));
    });
  },
  get(k) { return this.run('readonly', st => st.get(k)); },
  put(k, v) { return this.run('readwrite', st => st.put(v, k)); },
  del(k) { return this.run('readwrite', st => st.delete(k)); },
  all() { return this.run('readonly', st => st.getAll()); },
};
// The file that was picked, without looking into it. Up to 0.2.0 results were kept under this
const pickOf = f => `${f.name}|${f.size}|${f.lastModified}`;
// The video, whatever its name, place and date: its size, and a hash of 1 MB each at its start, middle and end. Where that cannot be made (no
// crypto.subtle: an http page, which cannot decode either; a file that cannot be read) it is the file that was picked, as before
async function keyOf(f) {
  const MB = 1 << 20, at = [0, Math.max(0, Math.floor((f.size - MB) / 2)), Math.max(0, f.size - MB)];
  try {
    const h = await crypto.subtle.digest('SHA-256', await new Blob(at.map(a => f.slice(a, a + MB))).arrayBuffer());
    return `video-${f.size}-${[...new Uint8Array(h)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('')}`;
  } catch (e) { console.log('no hash of the video: ' + e); return pickOf(f); }
}

const KEEP = params.get('saved') !== '0';      // results kept in this browser: on (?saved=0 stops it). The list of them on the first screen: only with ?saved=1
// A result, and the weapons corrected by hand (localStorage, viewer/kept.ts), are gone a week after the video was last opened. A result is used only
// by the same VERSION (build.sh puts the mark of the files in it); the corrections go on to the next one.
const KEEP_MS = 7 * 24 * 60 * 60 * 1000, FIXES = 'agc012b_weapon_fixes@', OPEN = 'splat-open:';
const expired = at => Date.now() - at > KEEP_MS;      // no time, or one to come (the clock was changed): not expired. Opening it sets the time right
const fresh = r => !!r && !!r.data && r.ver === VERSION;
// Takes away what has expired: of this video, or of all. Not what is open in some tab (hold), and nothing at all when that cannot be told
async function sweep(only) {
  try {
    const open = new Set((await navigator.locks.query()).held.map(l => l.name)), gone = (key, at) => expired(at) && !open.has(OPEN + key);
    for (const k of Object.keys(localStorage)) {
      if (!k.startsWith(FIXES) || only && k !== FIXES + only) continue;
      let x = null; try { x = JSON.parse(localStorage.getItem(k)); } catch (e) { /* not ours to judge */ }
      if (x && Array.isArray(x.fixes) && gone(k.slice(FIXES.length), x.at)) localStorage.removeItem(k);
    }
    await DB.run('readwrite', st => { st.openCursor(only).onsuccess = e => {
      const c = e.target.result; if (!c) return;
      if (c.value && gone(c.key, c.value.openedAt ?? c.value.savedAt)) c.delete();      // openedAt: none up to 0.2.0
      c.continue();
    }; });
  } catch (e) { console.log('nothing old was taken away: ' + e); }
}
// The video is open now: its week begins again. more: what else to write into its result
async function touch(key, more) {
  try { const x = JSON.parse(localStorage.getItem(FIXES + key)); if (x && Array.isArray(x.fixes)) localStorage.setItem(FIXES + key, JSON.stringify({...x, at: Date.now()})); } catch (e) { /* storage off */ }
  try { await DB.run('readwrite', st => { st.get(key).onsuccess = e => { const r = e.target.result; if (r) st.put({...r, ...more, openedAt: Date.now()}, key); }; }); } catch (e) {}
}
// This tab has this video open, until another is: said to the other tabs by a lock, and written down every hour
let letOff = () => {}, held = 0;
async function hold(key, more) {
  letOff(); clearInterval(held);
  const end = /** @type {Promise<void>} */ (new Promise(ok => { letOff = ok; }));
  if (navigator.locks) navigator.locks.request(OPEN + key, {mode: 'shared'}, () => end).catch(() => {});
  held = setInterval(() => touch(key), 60 * 60 * 1000);
  await touch(key, more);
}
// What the viewer needs for the corrections (page.d.ts fixes_of): the video, and what was kept of this file up to 0.2.0: under which name, and
// when its matches begin, if that result is still there (its corrections know only the numbers of the matches)
async function fixesOf(key, file) {
  const was = `${Analysis.hashKey(pickOf(file))}|${file.name}`, starts = {};
  try {
    const old = localStorage.getItem('splat_weapon_labels@' + was) && await DB.get(pickOf(file));
    for (const m of old && old.data && old.data.matches || []) starts[Number(/\d+$/.exec(m.folder)[0])] = m.t0;
  } catch (e) {}
  return {id: key, was, starts};
}
async function listSaved() {
  await sweep();
  if (!KEEP) return;
  let all = [];
  try { all = await DB.all(); } catch (e) { return; }
  if (params.get('saved') !== '1') return;
  const box = $('saved'); box.textContent = '';
  all = all.filter(r => r.done && fresh(r)).sort((a, b) => b.savedAt - a.savedAt);
  if (!all.length) return;
  const h = document.createElement('div'); h.textContent = '前回の結果'; box.append(h);
  for (const r of all) {
    const d = document.createElement('div');
    d.textContent = `${r.name} (${new Date(r.savedAt).toLocaleString('ja-JP')}、${r.total} 試合)`;
    const b = document.createElement('button'); b.textContent = '動画なしで見る';
    b.onclick = () => { if (F) { F.have = null; F.loaded = false; setFace('viewer'); } hold(r.key); showViewer(r.data, null); };
    const x = document.createElement('button'); x.textContent = '消す';
    x.onclick = async () => { await DB.del(r.key); listSaved(); };
    d.append(b, x); box.append(d);
  }
}

// ---------------------------------------------------------------- the viewer and this page
// All that this page and the viewer in its iframe do with each other. They only send each other messages: the list of them is in
// web/viewer/host.js. Nothing else here reaches into the iframe, and of the viewer's elements and functions nothing is known here.
// The one thing done to its window itself is focus(): the keys go to an iframe only when the page around it gives them away.
let videoURL = null, videoFile = null;         // the chosen file, and its address for #fv
let pages = 0;                                 // how many times the viewer's page was loaded: each has an address of its own, to tell its hello from that of the one before
// open: what the page on show was opened with. up: it said hello, so it can be spoken to. dead: it came in and said nothing.
// asks: what was asked and is not answered yet, id -> [resolve, reject]. told: the link as it was last sent. export: how its writing goes. wait: to be called when it is up
const GUEST = {url: null, open: null, up: false, dead: false, asks: new Map(), n: 0, told: '', export: null, wait: []};
const GONE = new Error('another viewer was loaded');      // the answer to what was asked of a page that is not there any more
function showViewer(data, file, behind = false) {      // data: what it shows (viewer.d.ts PageData). behind: it is loaded unseen, and openViewer() brings it up
  window.agcViewerData = data;                         // viewer.html takes it from here when it loads (web/viewer/viewerpage.py hosted_page)
  const off = file ? vOff() : 0;
  Object.assign(GUEST, {url: new URL('viewer.html?v=4b33d828f4&n=' + ++pages, location.href).href, open: {file: file || null, offset: Math.abs(off) < 0.0005 ? 0 : -off}, up: false, dead: false, told: '', export: null});
  const f = $('viewer'); f.classList.toggle('load', behind); f.hidden = behind; f.src = GUEST.url;
  Look.inks(null);
  TRIAL.viewers++;
  dropAsks();
}
// A file is being saved in the viewer: it is lost with the page in there. endSaving: when nothing is being saved any more, and what was made of one
// that did not come to its end is gone; stop: it is stopped now
const saving = () => !!GUEST.export && GUEST.export.state === 'run';
const endSaving = stop => askViewer('end-saving', {stop}).catch(e => { if (e !== GONE) console.log('end-saving: ' + e); });
function dropAsks() { const asks = [...GUEST.asks.values()]; GUEST.asks.clear(); for (const a of asks) a[1](GONE); }
function tellViewer(type, more) { if (GUEST.up) $('viewer').contentWindow.postMessage({agc: 1, type, ...more}, location.origin); }
function askViewer(type, more) {
  return new Promise((ok, no) => {
    if (!GUEST.up) { no(GONE); return; }
    const id = ++GUEST.n; GUEST.asks.set(id, [ok, no]);
    try { tellViewer(type, {id, ...more}); } catch (e) { GUEST.asks.delete(id); no(e); }
  });
}
// A match with a video of its own (a camera has no recording of it all). VIDEOS: match -> its File, or null when it has none: a viewer that is loaded
// anew is told all of them again. takeVideo: true when the viewer does not use it any more, so that it can be deleted. when: host.js let-go
const VIDEOS = new Map();
// giveVideo: settles once the viewer does not use the one it had before
function giveVideo(match, file) { VIDEOS.set(match, file); return askViewer('source', {match, file}).catch(e => { if (e !== GONE) console.log('source: ' + e); }); }
async function takeVideo(match, when) {
  while (true) {
    if (!GUEST.up && (when !== 'left' || !GUEST.url)) break;      // nothing is open that uses it
    if (!GUEST.up) await new Promise(ok => GUEST.wait.push(ok));
    try { if (!await askViewer('let-go', {match, when})) return false; break; } catch (e) { if (e !== GONE) throw e; }      // loaded anew meanwhile: that one is asked
  }
  VIDEOS.set(match, null); return true;
}
const FROM_VIEWER = {
  hello(m) {
    const reloaded = GUEST.up && VIDEOS.size > 0;      // the same page once more: it has nothing of what it was told
    if (m.page === GUEST.url && saving()) { GUEST.export = null; dropAsks(); }      // what it was saving went with it
    if (m.page !== GUEST.url || GUEST.up && !reloaded) return;      // of the page that was there before
    if (reloaded) dropAsks();
    GUEST.up = true; GUEST.dead = false;
    tellViewer('look', Look.now); tellViewer('open', GUEST.open); GUEST.told = ''; tellFeedback();
    for (const [match, file] of VIDEOS) tellViewer('source', {match, file});
    for (const go of GUEST.wait.splice(0)) go();
    viewerIn();
    if (reloaded && F && F.have && !F.opening) { F.next = F.next || F.have; again(0); }
  },
  tabs(m) { if (!F || !camera()) return; F.tabs = m.list; F.reel = m.reel; if (F.face === 'bare' && viewerHas(F.asked)) chooseMatch(F.asked); TABS.draw(); },      // what is looked at has something to show now
  inks(m) { if (!m.hues) return; Look.inks(m.hues); },
  'pick-video'() { $('file').click(); },               // the open viewer covers the page: its 「選び直す」 chooses a video to read, and one can be dropped on it, as on the page
  'video-file'(m) { if (m.file && CAN) start(m.file); },
  export(m) { GUEST.export = m.state; },
  reply(m) { const a = GUEST.asks.get(m.id); if (!a) return; GUEST.asks.delete(m.id); if ('error' in m) a[1](new Error(m.error)); else a[0](m.value); },
};
addEventListener('message', e => {
  const m = e.data;
  if (e.source !== $('viewer').contentWindow || e.origin !== location.origin || !m || m.agc !== 1 || !Object.hasOwn(FROM_VIEWER, m.type) || !GUEST.up && m.type !== 'hello') return;
  safe(FROM_VIEWER[m.type])(m);
});
// hello comes before the page has loaded to its end: none by then, its script does not run
$('viewer').addEventListener('load', () => {
  const url = GUEST.url; if (!url || GUEST.up) return;
  setTimeout(safe(() => { if (GUEST.url === url && !GUEST.up) { GUEST.dead = true; console.log('the viewer does not run'); viewerDead(); } }), 1000);
});
// its 「ご意見・ご感想」 has the words, the colour and the lines of this page's own (tellFeedback() is called every 500 ms, too: the lines are never older when it is pressed)
function tellFeedback() {
  if (!GUEST.up) return;
  const d = {href: noteHref(), text: $('fb').textContent, bad: $('fb').classList.contains('bad')}, sig = JSON.stringify(d);
  if (sig !== GUEST.told) { GUEST.told = sig; tellViewer('feedback', d); }
}
$('looks').addEventListener('change', () => tellViewer('look', Look.now));      // the colours (looks.js), chosen at any time
// The camera: the tabs are here, the one of what it shows and those of the matches (livetab.js draws them). The matches come into the viewer behind whatever is on show,
// and only a tab that is pressed brings it up. Which of them is on show, and what its tab says, the viewer tells (FROM_VIEWER.tabs); a match it has nothing of is 'bare'
const camera = () => !!S && !!S.camera;
const TABS = {draw() {}};                      // livetab.js
const viewerHas = n => !!F.loaded && !F.opening && F.tabs.some(t => t.folder === 'match' + n);
function chooseLive() { F.asked = 0; setFace('scenes'); }
function chooseMatch(n) {
  F.asked = n; F.fresh.delete(n);
  if (!viewerHas(n)) { setFace('bare'); return; }
  const f = F;
  askViewer('select', {folder: 'match' + n}).then(there => {
    if (F !== f || F.asked !== n) return;      // another tab was pressed meanwhile
    setFace(there ? 'viewer' : 'bare'); if (there) focusViewer();
  }).catch(e => { if (e !== GONE) oops(e); else if (F === f && F.asked === n) setFace('bare'); });
}
function focusViewer() { $('viewer').contentWindow.focus(); }

// ---------------------------------------------------------------- how it is read
// What the arguments of the trials, the tests and the measuring say of it. In the published page nothing: each is as analyzer.js or the worker has it.
const GROW = null === '0' ? null : (null || '30,90').split(',').map(Number);      // a match is shown after these seconds of it (analyzer/analyzer.py)
const num = v => Number(v) || 0;
const TUNE = {grow: GROW, workers: num(null), still: num(null), stall: num(null), finish: num(null), loadidle: num(null), pause: false ? num(null) : undefined,
              find: null || '', look: null || '', lookjob: num(null), lead: false ? num(null) : undefined,
              hw: null || '', drop: null !== '0', collect: null === '1', wrap: null || '', prof: num(null), flushGrace: num(null), reuse: null !== '0',
              early: null !== '0', far: null !== '0', lazy: null !== '0', la: false ? num(null) : undefined, soft: null !== '0'};
// S: the video that is there. job: the finder, then the analyzer (null: a kept result). finished: true, 'lost' (the button goes on with it), 'again' (it begins anew). state, got: match -> how far it is ({is, sec}, see WORDS), its result
let S = null;
const pace = () => S && S.job && !S.finished ? S.job.status.pace : 'normal';
const noMatch = () => !!(S && S.job && S.matches && !S.matches.length);
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// ---------------------------------------------------------------- the video and the scenes, before a match is read to the end
// As soon as the matches are found, the chosen file itself plays in #fv from a match's start; while a match is read, your own
// deaths, kills and SP uses come in one by one (the `event` messages) as buttons that play from a little before. They are marked 仮
// until the match is finished, when events.csv's own take their place. The page has two faces: this one and the viewer.
// The viewer comes up by itself only when the person has touched nothing here; otherwise a button offers it, and what is
// playing goes on. Nothing in this part may stop the reading: every entry from the workers goes through safe().
const SCENE_WORD = {self_death: 'デス', kill: 'キル', special_used: 'SP発動'};
const oops = e => console.log('scenes: ' + (e && e.stack || e));
const safe = fn => (...a) => { try { return fn(...a); } catch (e) { oops(e); } };
const fv = $('fv');
const vOff = () => S && S.matches && S.matches[0] && S.matches[0].offset || 0;      // where <video> is, against the times of the analysis, which keeps its own
let F = null;                // of the run: starts, scenes {i: {list, fixed}}, face, touched, cur, next (the viewer that waits)
const sceneKey = x => `${x.kind}|${x.t}`;
const shownNow = fn => requestAnimationFrame(() => requestAnimationFrame(fn));      // after the browser has drawn it
const mark = name => { if (TRIAL.marks[name] == null) { TRIAL.marks[name] = Math.round((now() - TRIAL.t0) / 10) / 100; } };
// How far a match is (S.state): {is: 'reading' | 'finishing' | 'cut-finishing' | CUT | FAILED | READY}, with sec while it is shown as far as it
// is read; none: waiting. The page goes by `is`; WORDS are only what is shown. One in which the decoder was given up is shown as far as it was read.
const CUT = 'cut', FAILED = 'failed', READY = 'ready', CUT_SAY = '途中までしか解析できませんでした';
const WORDS = {waiting: '待機中', reading: '解析中', finishing: '最終処理中', 'cut-finishing': '途中まで (最終処理中)', [CUT]: '途中まで', [FAILED]: '解析失敗', [READY]: '完了', over: '速報', playing: '試合中', '待機中': '待機中', '中止': '中止'};      // from over on: LIVE only
const stateOf = r => ({is: r.error ? FAILED : r.partial ? CUT : READY});
const stateWords = ({is, sec}) => WORDS[is] + (sec ? ` (${clock(sec)} まで表示)` : '');
const OLD_STATES = {'途中まで': CUT, '解析失敗': FAILED, '完了': READY};      // a result kept by an earlier page has the words themselves
const keptStates = state => Object.fromEntries(Object.entries(state).map(([i, x]) => [i, typeof x === 'string' ? {is: OLD_STATES[x]} : x]));
// What could not be read, said under the status: gaps and unfinished, as analyzer.status has them
function drawWarn({gaps, unfinished}) {
  const l = unfinished ? ['録画の途中のファイルのようです。録画中の場合は、録画を止めてからもう一度選んでください。'] : [], at = new Set(), end = gaps.find(g => g[1] == null);
  if (end) l.push(end[0] < 60 ? `${Math.round(end[0])} 秒までしか解析できませんでした` : `${Math.floor(end[0] / 60)} 分までしか解析できませんでした`);
  const sp = [];                                       // the places, joined where they touch (the decoder breaks again at the next frame of the same damage)
  for (const r of gaps.filter(g => g !== end).sort((a, b) => a[0] - b[0])) { const e = sp[sp.length - 1]; if (e && r[0] <= e[1] + 3) e[1] = Math.max(e[1], r[1]); else sp.push([r[0], r[1]]); }
  for (const r of sp.slice(0, 3)) at.add(clock(r[0]) + (clock(r[1]) === clock(r[0]) ? '' : '〜' + clock(r[1])));
  if (at.size) l.push(`一部解析できませんでした (${[...at].join('、')}${sp.length > 3 ? ' 他' : ''})`);
  $('warn').textContent = l.join('\n');
}
function resetFirst() {
  F = {starts: null, video: false, scenes: {}, face: 'scenes', touched: false, cur: null, next: null, have: null, got: {}, loaded: false, wait: null, log: [], tabs: [], reel: false, asked: 0, fresh: new Set()};      // tabs, reel: as the viewer told them. asked: the match whose tab was pressed last. fresh: those not looked at yet
  TRIAL.marks = {}; TRIAL.scenes = F.log;
  fv.pause(); fv.removeAttribute('src'); fv.load(); fv.hidden = true;
  delete document.body.dataset.face; $('matches').textContent = ''; $('swap').hidden = true; $('first').classList.remove('play');
}
// The video is there as soon as it is chosen, standing at its beginning; it goes to the start of match 1 when that is known, if the
// person has not touched it. Where the browser cannot play it, it goes away again (the error below) and the reading goes on.
const showVideo = safe(() => {
  const f = F;
  F.video = true; fv.hidden = false; fv.controls = true; $('first').classList.add('play');
  fv.addEventListener('loadeddata', () => shownNow(() => { if (F === f) mark('video'); }), {once: true});
  fv.src = videoURL;
});
const gotStarts = safe(starts => {
  if (!starts.length || !videoURL || F.dead) return;
  F.starts = starts;
  const f = F, go = () => { if (F !== f || F.touched) return; fv.addEventListener('seeked', () => shownNow(() => { if (F === f) mark('start'); }), {once: true}); fv.currentTime = Math.max(0, starts[0] + vOff()); };
  if (fv.readyState >= 1) go(); else fv.addEventListener('loadedmetadata', go, {once: true});
  renderMatches();
});
const noVideo = why => { if (!fv.getAttribute('src')) return; TRIAL.fvError = why; fv.hidden = true; fv.controls = false; $('first').classList.remove('play'); if (F) { F.starts = null; F.video = false; F.dead = true; } renderMatches(); };
fv.addEventListener('error', () => noVideo(fv.error && fv.error.message));
fv.addEventListener('loadedmetadata', () => { if (!fv.videoWidth) noVideo('no picture'); });      // only its sound can be played: it would stay black
for (const t of ['pointerdown', 'keydown', 'play']) fv.addEventListener(t, () => { if (F && !fv.srcObject) F.touched = true; });      // srcObject: the picture of the camera (LIVE)
// A click on the video starts or stops it only a moment later: the viewer may be over it by then, and it would play unseen.
fv.addEventListener('play', () => { if (F && F.face === 'viewer') fv.pause(); });
const gotScene = safe(x => {
  F.log.push(Object.assign({at: (now() - S.t0) / 1000}, x));
  const g = F.scenes[x.i] = F.scenes[x.i] || {list: [], fixed: false};
  if (g.fixed || g.list.some(y => sceneKey(y) === sceneKey(x))) return;
  g.list.push(x); g.list.sort((p, q) => p.t - q.t);
  renderMatches();
  if (!F.touched && F.log.length === 1 && rows[x.i]) $('matches').scrollTop = rows[x.i].el.offsetTop - $('matches').offsetTop;
});
// the match is finished: the scenes of events.csv (null: not known, they stay as they are)
const fixScenes = safe((i, list) => {
  if (!i || !list) return;
  if (F.cur && F.cur.i === i) {            // the one being looked at stays marked if it only moved a little
    const near = list.filter(x => x.kind === F.cur.kind && Math.abs(x.t - F.cur.t) < 2).sort((p, q) => Math.abs(p.t - F.cur.t) - Math.abs(q.t - F.cur.t))[0];
    F.cur = near ? Object.assign({i}, near) : F.cur.kind === 'start' ? F.cur : null;
  }
  F.scenes[i] = {list: list.slice(), fixed: true};
});
function playFrom(x) {
  F.touched = true; F.cur = x;
  if (F.face !== 'scenes') setFace('scenes');
  fv.currentTime = Math.max(0, x.w0 + vOff()); const p = fv.play(); if (p) p.catch(() => {});
  renderMatches();
}
function setFace(face) {
  F.face = face;
  const sc = face === 'scenes';
  if (face !== 'viewer') tellViewer('pause'); else fv.pause();
  if (camera()) LIVE.picture(LIVE.stream); else if (!sc && fv.srcObject) LIVE.picture(null);
  if (camera()) document.body.dataset.face = sc ? 'live' : face;
  $('viewer').hidden = face !== 'viewer'; $('viewer').classList.toggle('load', camera() && face !== 'viewer' && !!GUEST.url);      // of a camera it stays as large as it was, unseen: it goes on drawing
  fv.hidden = !sc || !F.video; $('first').classList.toggle('play', sc && !!F.video);
  if (face === 'viewer' && document.activeElement === document.body) focusViewer();      // J, K and Space work at once
  renderMatches();
}
// A new viewer: up at once when nothing here has been touched, else behind a button. The one that is already open is not loaded
// again: the matches are changed inside it, as viewer/live.js does, so the match, the place in the video and the list stay.
// F.got: the matches there are views of: match number -> {data, weapons, pictures (analyzer.d.ts MatchView), final, grow}. Not final: shown before its last
// step, or while it is still being read (grow: the seconds of it that are in); a finished one is never put back to that.
const offerViewer = safe(({match, final, view}) => {
  const old = F.got[match];
  if (view.data == null || old && old.final && old.data.live !== 'stopped') return;      // stopped: it is read once more
  F.got[match] = {data: JSON.parse(view.data), weapons: view.weapons, pictures: view.pictures, final, grow: !view.over && view.sec || 0};
  F.next = {};
  if (camera() || F.face === 'viewer' || !F.touched) takeViewer(); else renderMatches();
});
// What the viewer shows: the frame (the `frame` message) with the matches in it, in their order, and what they need of weapons and pictures, each once.
// Not all: the finished matches only.
const sharedOf = l => ({weapons: [...new Set(l.flatMap(i => F.got[i].weapons))].map(t => JSON.parse(t)), stage_pictures: Object.assign({}, ...l.map(i => F.got[i].pictures))});
function viewerData(all) {
  const l = inViewer().filter(i => all || F.got[i].final);
  return {...S.frame, latest: latest(), ...(S.camera && {now: matchesNow()}), matches: l.map(i => F.got[i].data), ...sharedOf(l)};
}
// the number of the last match of the camera, shown or not; 0 for a chosen video, and for saved matches that are only looked at
const latest = () => S && S.camera ? S.matches.length : 0;
// what the tabs of its matches say besides what was read of them: when each began (at, ms; none where it is not known), how far its reading is (says)
const matchesNow = () => Object.fromEntries(S.matches.map(({at, says}, k) => [k + 1, {at, says}]));
const inViewer = () => Object.keys(F.got).map(Number).sort((p, q) => p - q);
const again = ms => { if (!F.wait) F.wait = setTimeout(safe(() => { F.wait = null; if (camera() || F.face === 'viewer') takeViewer(); }), ms); };
function takeViewer() {
  const n = F.next;
  if (!F.have && n) {                      // the first: its page is loaded behind this one, with every match that is there by then (openViewer)
    F.have = n; F.opening = {touched: F.touched}; showViewer(viewerData(true), videoFile, true); renderMatches(); return;
  }
  if (F.opening) return;
  if (!camera() && F.face !== 'viewer') setFace('viewer');
  if (!n) return;
  if (GUEST.dead) notPut('its script does not run', n);
  else if (!F.loaded) again(300);
  else if (!F.putting) put(n).catch(oops);             // one at a time: what came meanwhile goes in after it
  renderMatches();
}
async function put(n) {
  const f = F; let ok = false, err = null;
  f.putting = true;
  try { ok = await putMatches(); } catch (e) { err = e; }
  f.putting = false;
  if (F !== f || err === GONE) return;
  if (err) notPut(err, f.next || n);
  else if (!ok) again(1000);               // a correction is open in it: later
  else {
    if (f.next === n) f.next = null;
    f.have = n; f.reloaded = false; TRIAL.viewers++;
    if (f.next && (camera() || f.face === 'viewer')) takeViewer();
  }
  renderMatches();
}
// The matches could not be put into the open viewer. Its page is made and loaded again, and all of them are put into it once more; when that
// fails too it is said.
function notPut(e, n) {
  console.log('viewer not changed in place: ' + (e && e.stack || e));
  if (F.reloaded) { F.next = null; F.have = n; $('err').textContent = S.live ? NOT_ALL_LIVE + (e && e.message || e) : NOT_ALL; F.notAll = true; $('reload').hidden = !!S.live; return; }
  if (saving()) { const f = F; F.next = n; endSaving(false).then(() => { if (F === f) again(0); }); return; }      // not from under what is being saved
  F.reloaded = true; F.next = n; F.have = n; F.loaded = false; showViewer(viewerData(true), videoFile, camera() && F.face !== 'viewer'); again(300);
}
const NOT_ALL = '一部の試合を表示できませんでした。ページを再読み込みして、もう一度動画を選んでください。';
const NOT_ALL_LIVE = '一部の試合を表示できませんでした。原因: ';      // no word of loading it again: what is only in this page would be lost
// reading: for the viewer's ダイジェスト and ピックアップ (viewer/clips.js), which wait until everything they choose from is there
// true: they are in it. viewer/match.js swapMatches keeps the match, the place in the video, the playing clip, the chosen event and the list
function putMatches() {
  tellReading();
  const l = inViewer();
  return askViewer('matches', {matches: l.map(i => Object.assign({}, F.got[i].data, {unread: !F.got[i].final})), ...sharedOf(l)});
}
function tellReading() { tellViewer('reading', {n: S && !S.finished ? Math.max(S.matches ? S.matches.length : 0, 1) : 0, latest: latest(), ...(S && S.camera && {now: matchesNow()})}); }
const nothingMore = safe(() => { if (F && F.loaded) tellReading(); });
// The first viewer has been loaded behind the page: it comes up when its video shows a picture (or after a moment without one), so that nothing
// is seen black or half drawn. A person who began to use the video meanwhile is not interrupted: the button offers it.
async function openViewer() {
  const f = F, o = F.opening, n = F.next || F.have; let ok = false, err = null;
  try { ok = await putMatches(); } catch (e) { err = e; }
  if (F !== f || err === GONE) return;
  if (!ok) f.next = f.next || f.have; else if (f.next === n) f.next = null;      // not put: takeViewer() below
  if (camera()) { f.opening = null; mark('viewer'); if (f.next) takeViewer(); if (f.face === 'bare' && viewerHas(f.asked)) chooseMatch(f.asked); renderMatches(); return; }      // it stays behind
  try { await askViewer('reveal'); } catch (e) { err = e; }
  if (F !== f || err === GONE) return;
  f.opening = null;
  if (f.touched !== o.touched) { renderMatches(); return; }
  setFace('viewer'); shownNow(() => mark('viewer'));
  if (f.next) takeViewer();
}
// the viewer said hello
function viewerIn() {
  if (F && F.have) F.loaded = true;
  if (F && F.opening) { openViewer().catch(oops); return; }
  if (TRIAL.t0 != null && !$('viewer').hidden) shownNow(() => mark('viewer'));
}
// the viewer says nothing: it is loaded again, and then that is said (takeViewer, notPut)
function viewerDead() {
  if (!F || !F.have) return;
  const o = F.opening; F.opening = null; F.next = F.next || F.have;
  if (camera() || F.face === 'viewer' || o && F.touched === o.touched) takeViewer(); else renderMatches();
}
function drawSwap() {
  const have = F ? inViewer() : [], b = $('swap');
  b.hidden = camera() || !have.length || F.face !== 'scenes' || !!F.opening;
  if (!b.hidden) b.textContent = have.length === S.matches.length && !have.some(i => F.got[i].grow) ? '結果を見る' : `試合 ${have.join('・')} の結果を見る${have.every(i => F.got[i].grow) ? ' (途中まで)' : ''}`;
}
$('swap').onclick = () => takeViewer();
$('reload').onclick = () => location.reload();

let rows = {};
function renderMatches() {
  const box = $('matches');
  if (!S || !S.matches) { box.textContent = ''; rows = {}; return; }
  S.matches.forEach((m, k) => {
    const i = k + 1;
    if (!rows[i] || rows[i].el.parentNode !== box) {
      const el = document.createElement('div'), head = document.createElement('button'), sc = document.createElement('div');
      el.className = 'm'; head.className = 'hd'; head.disabled = true; sc.className = 'sc'; el.append(head, sc);
      for (const t of ['b', 'span', 'span']) head.append(document.createElement(t)); head.lastElementChild.className = 'st'; box.append(el); rows[i] = {el, head, sc, sig: ''};
    }
    const r = rows[i]; let st = S.state[i] || {is: 'waiting'};
    if (TRIAL.error || S.finished === 'lost') st = ['waiting', 'reading', 'finishing'].includes(st.is) ? null : st.is === 'cut-finishing' ? {is: CUT} : st;      // stopped: nothing is being read or waited for
    [`試合 ${i}`, `${clock(m.start)}〜${m.end == null ? '' : clock(m.end)}`, st ? stateWords(st) : ''].forEach((x, n) => { if (r.head.children[n].textContent !== x) r.head.children[n].textContent = x; });
    r.el.classList.toggle('ng', !!st && [FAILED, CUT, 'cut-finishing'].includes(st.is));      // these are said beside the open viewer, too
    safe(drawScenes)(i, r);
  });
  safe(drawSwap)(); TABS.draw();
}
function drawScenes(i, r) {
  const g = F && F.scenes[i], on = F && F.starts && !(F.face === 'viewer' && F.got[i]);      // in the viewer's own list by then
  const begin = {i, kind: 'start', t: -1, w0: on ? F.starts[i - 1] : 0};      // the line of the match itself goes to its start
  r.head.disabled = !on; r.head.onclick = on ? safe(() => playFrom(begin)) : null;
  const list = !on ? [] : (g ? g.list : []).map(x => ({i, kind: x.kind, t: x.t, w0: x.w0, label: `${SCENE_WORD[x.kind]} ${x.clock || clock(x.t)}`}));
  const temp = on && g && !g.fixed && g.list.length, want = list.map(sceneKey), sig = JSON.stringify([list.map(x => [sceneKey(x), x.label]), temp]);
  if (r.sig !== sig) {                     // only what changed: a button being pressed stays the same element
    r.sig = sig;
    for (const b of [...r.sc.children]) if (!want.includes(b.dataset.k)) b.remove();
    let at = r.sc.firstChild;
    for (const x of list) {
      if (at && at.dataset.k === sceneKey(x)) { at = at.nextSibling; continue; }
      const b = document.createElement('button'); b.dataset.k = sceneKey(x); b.textContent = x.label; b.onclick = safe(() => playFrom(x));
      r.sc.insertBefore(b, at);
      shownNow(() => mark('scene'));
    }
    r.sc.classList.toggle('temp', !!temp);
  }
  const cur = F && F.cur && F.cur.i === i && F.face === 'scenes' ? sceneKey(F.cur) : '';
  r.head.classList.toggle('on', cur === sceneKey(begin));
  for (const b of r.sc.children) if (b.dataset.k) b.classList.toggle('on', b.dataset.k === cur);
}
// ---------------------------------------------------------------- time left and the bar
// All of it from job.status, which is only read here: every second, and when something comes.
function leftWords(sec) {
  if (sec <= 5) return '数秒';
  const by = sec > 30 ? 10 : 5, n = Math.ceil(sec / by) * by;
  return n < 60 ? `約 ${n} 秒` : `約 ${Math.max(1, Math.round(sec / 60))} 分`;
}
function update() {
  if (!S || S.finished || !S.job) return;
  const st = S.job.status, t = (now() - S.t0) / 1000, stuck = st.pace === 'stuck', wait = st.step === 'waiting';
  drawWarn(st);
  S.still = wait || stuck || st.pace === 'still';
  if (stuck && !S.stalledSent) { S.stalledSent = true; sendBench('stalled'); }
  // one wording for a match's read, its finishing and its drawing: how many of the matches are done
  const msg = {loading: st.pace === 'slow' ? '準備中 (通信に時間がかかっています)' : '準備中', finding: '試合を探索中', waiting: '再試行中', finishing: '最終処理中',
               reading: `解析中 (${Object.values(S.state).filter(x => x.is === READY || x.is === CUT).length}/${S.matches ? S.matches.length : 0})`}[st.step];
  $('msg').textContent = stuck ? '処理が止まっています。しばらく待っても進まなければ、ページを再読み込みしてください。'      // where it stopped is in the note
                               : msg + (null === '1' ? `　［${st.step}　${Math.round(st.done * 100)} %　${Math.round(t)} 秒］` : '');
  $('status').classList.toggle('over', stuck);
  $('reload').hidden = !(stuck || F && F.notAll && !(S && S.live));
  if (wait) { $('eta').textContent = ''; S.endAt = null; return; }      // it begins anew then
  // no new picture for a while: the estimate means nothing (it would stay the same while the bar crept on), and the bar stays where it was
  if (S.still) { $('eta').textContent = '計算中'; return; }
  const seen = S.firstViewable != null, left = seen ? st.secondsLeft : st.secondsToView, what = seen ? '解析完了まで' : '試合の表示まで';
  if (left != null) S.endAt = S.endAt == null ? t + left : S.endAt + 0.35 * (t + left - S.endAt);      // smoothed as the time it ends, not the time left
  $('eta').textContent = S.endAt == null ? `${what} 計算中` : `${what} ${leftWords(S.endAt - t)}`;
}
setInterval(update, 1000);
// The bar: its first half is the time until something can be looked at, the second half the rest. (So it is not the share of the work
// that is done; the words give the time.) It never goes back, and creeps on when the estimate grows; it stands only when no frame comes.
function drawBar() {
  if (!S || S.finished || !S.job) return;
  const t = (now() - S.t0) / 1000, f = S.firstViewable, half = f == null ? 0 : 0.5, from = f ?? 0, end = half + 0.5;
  if (!S.still) {
    const left = S.endAt != null ? Math.max(1, S.endAt - t) : f == null ? 20 : 120;
    const want = half + 0.5 * (t - from) / Math.max(1, t - from + left);
    S.bar = Math.max(S.bar + (end - S.bar) * 0.001, Math.min(want, S.bar + 0.02));
  }
  $('bar').value = S.bar;
}
setInterval(drawBar, 250);

// ---------------------------------------------------------------- bench record (one line per run; kept in TRIAL.bench; the trial server also gets it by POST to bench, which web/site/build.sh removes: the published page sends nothing)
const r1 = x => Math.round(x * 10) / 10;
function benchRecord(result, extra) {
  const R = S.job.measured(), i = R.info || {}, end = (now() - S.t0) / 1000, st = R.stages;
  const rec = {v: 2, started: R.started, result, ua: navigator.userAgent, cores: navigator.hardwareConcurrency, device_gb: navigator.deviceMemory ?? null,
               file: {name: S.file.name, bytes: S.file.size, sec: i.count ? r1(i.count / i.fps) : null, frames: i.count || null, fps: i.fps || null,
                      width: i.width || null, height: i.height || null, codec: i.codec || null, kind: i.kind || null},
               opts: {dp: S.opts.death_places, hw: TUNE.hw, drop: TUNE.drop, wrap: TUNE.wrap}, s: {}, fps: {}, matches: [], total_s: r1(end), last_stage: R.step, last_pos: Math.max(0, ...R.workers.map(w => w.pos))};
  // per worker: its stages in order; a stage lasts until the next one it reported
  const byW = {};
  for (const x of st) (byW[x.w] = byW[x.w] || []).push(x);
  const per = [];
  for (const k of Object.keys(byW)) {
    const arr = byW[k], w = {w: Number(k), load_s: null, scan_s: 0, read_s: 0, matches: []};
    arr.forEach((x, j) => {
      const d = (j + 1 < arr.length ? arr[j + 1].t : end) - x.t;
      if (x.stage === 'scan') w.scan_s = r1(w.scan_s + d);
      else if (x.stage === 'read') {
        const mt = S.matches && S.matches[x.i - 1], o = {i: x.i, w: Number(k), len_s: mt ? r1(mt.end - mt.start) : null, read: r1(d), post: null, screens: null, viewer: null};
        for (let q = j + 1; q < arr.length && arr[q].i === x.i; q++) o[arr[q].stage] = r1((o[arr[q].stage] || 0) + (q + 1 < arr.length ? arr[q + 1].t : end) - arr[q].t);       // a step may come twice
        rec.matches.push(o); w.matches.push(x.i);
      }
    });
    const first = arr.findIndex(x => x.stage === 'read');
    if (first >= 0) {                     // from its first match to the idle after its last one
      let lastRead = first; arr.forEach((x, j) => { if (x.stage === 'read') lastRead = j; });
      const idle = arr.find((x, j) => j > lastRead && x.stage === 'idle');
      w.read_s = r1((idle ? idle.t : end) - arr[first].t);
    }
    const ww = R.workers.find(x => x.k === w.w);
    if (ww && ww.startMs != null) w.load_s = r1(ww.startMs / 1000);
    per.push(w);
  }
  rec.matches.sort((a, b) => a.i - b.i);
  const mk = R.marks;
  if (mk.areaAt != null) rec.s.load = r1(mk.areaAt);
  const ra = R.workers.filter(x => x.readyAt != null).map(x => x.readyAt); if (ra.length) rec.s.ready_all = r1(Math.max(...ra));
  if (mk.scanAt != null) rec.s.area = r1(mk.scanAt - mk.areaAt);
  if (mk.readAt != null && mk.scanAt != null) { rec.s.scan = r1(mk.readAt - mk.scanAt); rec.fps.scan = rec.s.scan > 0 ? r1(i.count / rec.s.scan) : null; rec.s.find_matches = r1(mk.readAt - mk.areaAt); }
  rec.list = {quick: !!R.lazy, check: R.check || null, checked: mk.checked ?? null, again: R.whole};
  rec.first_viewable_s = S.firstViewable; rec.warm_s = R.warm_s ?? null; rec.stops = R.stops;
  rec.find = R.find || null;
  rec.workers = Object.assign({}, R.limits, {used_scan: R.usedScan, used_read: R.usedRead, scan_parts: R.parts || 0, per_worker: per});
  const Ts = R.Ts || [];
  const sum = f => Ts.reduce((a, T) => a + (f(T) || 0), 0);
  rec.mem = {js_heap_mb: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) : null,
             wasm_heap_mb: Ts.length ? Math.round(sum(T => T.wasm_heap_mb)) : null, wasm_heap_each_mb: Ts.map(T => Math.round(T.wasm_heap_mb || 0))};
  if (Ts.length) rec.work = {decode_wait_s: r1(sum(T => T.src.waitMs) / 1000), read_file_s: r1(sum(T => T.src.dataMs) / 1000), feed_decoder_s: r1(sum(T => T.src.decodeMs) / 1000), flush_timeouts: sum(T => T.src.flushTimeouts)};
  Object.assign(rec, extra || {});
  return rec;
}
function sendBench(result, extra) {
  try {
    if (!S || !S.job) return;
    const body = JSON.stringify(benchRecord(result, extra));
    TRIAL.bench = JSON.parse(body);
  } catch (e) { console.log('bench failed', e); }
}

// ---------------------------------------------------------------- run
// The workers are there when the person is about to choose: the button pressed, or a file dragged over the page. Not while another video is being
// read (it keeps its cores and memory).
function warmUp() { if (null !== '0' && !(S && !S.finished)) Analysis.warmUp(TUNE); }
// nothing more comes: the bar and the time left go away, and the words for matches still to come
function over() { $('status').classList.add('over'); $('eta').textContent = ''; }
// Nothing more will be read: a match that is there only in part stays, as 解析失敗 (viewer/match.js), and the open viewer stops waiting for the rest of it
const settle = safe(() => {
  const l = Object.values(F.got).filter(g => g.grow && g.data.live !== 'stopped');
  for (const g of l) g.data.live = 'failed';
  if (l.length && F.have) { F.next = {}; if (F.face === 'viewer') takeViewer(); }
});
const STOPPED = 'ページを再読み込みして、もう一度動画を選んでください。';
// kind, say: of the `end` (analyzer.d.ts). What it says of the reason is in the console and in the lines of 「ご意見・ご感想」
/** @param {any} s @param {{kind: string, say?: string}} end @param {string} text */
function failed(s, {kind, say}, text) {
  const net = kind === 'network';
  s.finished = true; TRIAL.error = text;
  sendBench('error', {error: String(text).split('\n').filter(l => l.trim() && !/^\s+at /.test(l)).slice(-3).join(' | ').slice(0, 400)});
  $('msg').textContent = say ? 'この動画は解析できません' : net ? '読み込みに失敗しました' : 'エラーで止まりました';
  $('err').textContent = say || (net ? '通信環境を確認して、ページを再読み込みしてください。' : STOPPED);
  $('reload').hidden = !!say;      // say: it is the video that cannot be read; another one is chosen without loading the page again
  // nothing was begun with the video under the words (no scene to play from, no viewer): it is not left there with its ▶
  if (!F.touched && !F.have && !Object.values(F.scenes).some(g => g.list.length)) { fv.pause(); fv.hidden = true; $('first').classList.remove('play'); F.video = false; }
  over(); settle(); renderMatches(); nothingMore();
}

const NOT_KIND = ['この形式には対応していません。OBS の「ファイル」→「録画の再多重化」で mp4 に変換すると使える場合があります。', 'mp4・mkv・mov の動画を選んでください'];
let TURN = 0;      // the videos that were chosen: while one waits for the saving to stop, another may be
// force: also when its result is kept. resumed: the button was pressed after the decoder was lost
async function start(file, force, resumed) {
  if (!file || S && S.live) return;      // live: the matches of the camera, and their videos, would be gone
  if (!/\.(mp4|m4v|mov|mkv)$/i.test(file.name) && !/^video\/(mp4|quicktime|x-matroska|matroska)$/.test(file.type)) {
    TRIAL.badKind = (/\.(flv|ts|m2ts|mts|avi|wmv|webm)$/i.exec(file.name) || [0, 'other'])[1].toLowerCase();
    // under what is there (why the reading stopped): that is not written over
    const said = /\.(flv|ts|m2ts|mts|avi|wmv|webm)$/i.test(file.name) || /^video\//.test(file.type) ? NOT_KIND[0] : NOT_KIND[1];
    const before = $('err').textContent.split('\n').filter(l => !NOT_KIND.includes(l)).join('\n'), now_ = before ? before + '\n' + said : said;
    $('err').textContent = now_;
    if (S && !S.finished) setTimeout(() => { if ($('err').textContent === now_ && !TRIAL.error) $('err').textContent = before; }, 8000);      // the other video goes on being read
    return;
  }
  // the video that is being read, chosen again (force: the page's own restarts): what has been read is not thrown away unasked
  // (kept: every match is saved already, and it is shown from there: nothing is lost)
  const anew = !force && S && S.job && !S.kept && (!S.finished || S.finished === 'lost') && pickOf(file) === S.picked, cut = saving();
  if (cut ? !confirm(`動画の保存をやめて、${force || anew ? '最初から解析し直しますか？' : '別の動画を開きますか？'}`) : anew && !confirm('この動画は解析中です。最初から解析し直しますか？')) return;
  const turn = ++TURN;
  if (cut) {
    if (S && S.job) S.job.stop();
    await Promise.race([endSaving(true), new Promise(ok => setTimeout(ok, 5000))]);      // a slow disk does not hold up the next video for ever
    if (turn !== TURN) return;
  }
  drawWarn({gaps: [], unfinished: false});
  $('err').textContent = ''; $('again').hidden = true; $('resume').hidden = true; $('reload').hidden = true; $('status').hidden = false; $('status').classList.remove('over'); $('choose').textContent = '選び直す';
  if (videoURL) URL.revokeObjectURL(videoURL);
  videoURL = URL.createObjectURL(file);
  videoFile = file;
  // the last video ends here, before anything of it is cleared: what still came of it would go to this one, and be saved without the rest
  if (S && S.job) S.job.stop();
  S = null;
  TRIAL.t0 = now(); resetFirst();
  const f = F, key = await keyOf(file), fixes_of = await fixesOf(key, file);
  await sweep(key);
  if (F !== f) return;      // yet another was chosen meanwhile
  await hold(key, {name: file.name});
  if (F !== f) return;
  if (!force && KEEP) {
    let saved = null; try { saved = await DB.get(key); } catch (e) {}
    if (saved && !fresh(saved)) { saved = null; try { await DB.del(key); } catch (e) {} }
    if (F !== f) return;
    if (saved && saved.done) {
      saved.data = {...saved.data, video_name: file.name, fixes_of};
      $('msg').textContent = '前回の結果'; $('eta').textContent = ''; $('bar').value = 1;
      $('again').hidden = false; $('reread').onclick = () => start(file, true);
      drawWarn(saved);
      S = {job: null, matches: saved.matches, state: keptStates(saved.state), finished: true}; chosen();
      F.face = 'viewer'; renderMatches(); showViewer(saved.data, file);
      TRIAL.done = true; TRIAL.fromSaved = true;
      return;
    }
  }
  const opts = {death_places: $('dp').checked, tune: TUNE};
  const s = S = {t0: now(), key, picked: pickOf(file), fixes_of, file, opts, job: Analysis.findMatches(file, opts), matches: null, list: null, state: {}, got: {}, frame: null, matchError: null, finished: false, resumed: !!resumed, kept: false,
                 firstViewable: null, endAt: null, bar: 0, still: false, stalledSent: false};
  Object.assign(TRIAL, {t0: s.t0, done: false, error: null, T: null, files: null, fvError: null, badKind: null, viewers: 0, fromSaved: false, bench: null, cfSamples: null});
  chosen();
  tellViewer('pause');      // hidden, it would go on sounding
  $('viewer').hidden = true; $('viewer').classList.remove('load'); showVideo(); renderMatches(); update();
  s.job.matches.then(m => gotMatches(s, m), m => ended(s, m)).catch(e => broken(s, e));
}
// something of the page itself went wrong on the way
function broken(s, e) { if (S !== s || s.finished) return; const text = Analysis.errorText(e); console.log('stopped: ' + text); s.job.stop(); failed(s, {kind: 'other'}, text); }

// The camera's part looks whether a video was chosen when #status comes up (camera.js aside), and at that time S is still empty: said again
function chosen() { $('status').hidden = true; $('status').hidden = false; }

async function gotMatches(s, matches) {
  if (S !== s) return;
  drawWarn(s.job.status);
  const only = Number(null) || 0;     // bench only (?only=3): one worker reads this match alone, nothing else
  TRIAL.cfSamples = s.job.measured().cfSamples; s.matches = matches;
  if (null === 'find') {           // bench only: the matches found, nothing read
    if (matches.length) TRIAL.T = await s.job.workerStats();
    TRIAL.found = JSON.stringify(matches); s.finished = true; TRIAL.done = true; sendBench('done', {matches_found: matches.length}); s.job.stop(); return;
  }
  if (!matches.length) {
    s.finished = true; $('msg').textContent = s.job.status.partial ? CUT_SAY : '試合が見つかりませんでした'; over(); TRIAL.done = true; sendBench('done', {matches_found: 0}); return;
  }
  gotStarts(matches.map(m => m.clock_at)); renderMatches(); if (F.starts) shownNow(() => mark('list'));
  s.list = only ? [matches[only - 1]] : matches;
  read(s);
}
// have what is not finished read: at first, and again when the button is pressed after the decoder was lost
function read(s) {
  const job = s.job = Analysis.createAnalyzer(s.file, s.list.filter(m => !s.got[m.n]), s.opts);
  const on = (type, f) => job.subscribe([type], m => { if (S === s) f(s, m); });      // (another video may have been chosen)
  if (!s.frame) on('frame', (s, m) => { s.frame = {...JSON.parse(m.data), fixes_of: s.fixes_of}; });
  on('begin', (s, m) => { s.state[m.match] = {is: 'reading'}; renderMatches(); update(); });
  on('event', (_s, m) => { if (m.scene) gotScene({i: m.match, ...m.scene}); });
  on('done', (s, m) => {
    s.got[m.match] = m.result; s.state[m.match] = stateOf(m.result); s.matchError = s.matchError || m.result.error;
    if (m.result.error) { save(s); renderMatches(); update(); }      // else its last view comes next
  });
  on('view', (s, m) => {
    const {sec, partial, scenes, data} = m.view;
    if (m.final) fixScenes(m.match, scenes); else s.state[m.match] = sec ? {is: 'reading', sec} : {is: partial ? 'cut-finishing' : 'finishing'};
    if (s.firstViewable == null && data != null) { s.firstViewable = r1((now() - s.t0) / 1000); s.endAt = null; }
    offerViewer(m); if (m.final) save(s);
    renderMatches(); update();
  });
  on('waiting', s => { unread(s); update(); });
  on('end', ended);
  job.start(); update();
}
// what is not finished is read from its start again: its scenes are void
function unread(s) {
  for (const m of s.matches || []) if (!s.got[m.n]) { delete s.state[m.n]; delete F.scenes[m.n]; }
  s.endAt = null; renderMatches();
}
function save(s) {
  if (!KEEP) return;
  const done = Object.keys(s.got).length === s.matches.length;
  s.saving = DB.put(s.key, {key: s.key, name: s.file.name, data: viewerData(false), matches: s.matches.map(m => s.got[m.n] ? {...JSON.parse(s.got[m.n].entry), offset: m.offset} : m), state: {...s.state}, gaps: s.job.status.gaps, unfinished: s.job.status.unfinished, total: s.matches.length, done, ver: VERSION, savedAt: Date.now(), openedAt: Date.now()})
    .then(() => { s.kept = done; }, e => console.log('save failed', e));
}
function ended(s, m) {
  if (S !== s || m.how === 'stopped') return;
  drawWarn(s.job.status);
  // the end is said when the result is kept: a page reloaded or closed right after it would read the video again. A store that does not answer is not waited for
  if (m.how === 'finished') Promise.race([s.saving, new Promise(ok => setTimeout(ok, 5000))]).then(() => { if (S === s) complete(s); });
  else if (m.how === 'restart') startAgain(s);
  else if (m.kind === 'decoder') lost(s);
  else failed(s, m, s.job.measured().error);
}
// The video is not as its table of key frames said: all of it is read again. Watched in full screen, the viewer is not taken from under the person;
// the reading begins again when they come out of it. What is being saved is not taken away either: it waits for its end, good or bad.
function startAgain(s) {
  s.finished = 'again';
  const turn = TURN, go = () => {
    if (S !== s || TURN !== turn) return;      // another was chosen
    if (document.fullscreenElement) document.addEventListener('fullscreenchange', go, {once: true});
    else if (saving()) endSaving(false).then(go);
    else start(s.file, true);
  };
  go();
}
// The decoder was lost again and again: the finished matches can be looked at; the rest is read when the button is pressed
function lost(s) {
  s.finished = 'lost';
  settle(); over(); nothingMore(); sendBench('lost'); unread(s);
  $('msg').textContent = '途中で動画を読めなくなりました';
  $('err').textContent = s.resumed ? 'Chrome か Edge で開くと、読める場合があります。' : '';
  $('resume').hidden = false;
  $('resume').onclick = () => {
    if (S !== s || s.finished !== 'lost') return;
    $('resume').hidden = true; $('status').classList.remove('over'); $('err').textContent = '';
    s.finished = false; s.resumed = true;
    if (s.list) read(s); else start(s.file, true, true);      // lost before the matches were found: from the start
  };
}
// all the matches have been read: the times, and what is said at the end
function complete(s) {
  const rec = s.job.measured(), {readAt, areaAt} = rec.marks, all = (now() - s.t0) / 1000, err = s.matchError;
  settle();      // a match that could be shown only while it was being read (its reading failed later)
  TRIAL.T = rec.T; if (TUNE.collect) TRIAL.files = Object.assign(Analysis.resultFiles(s.matches, s.got), rec.files);      // rec.files: what the workers of the last analyzer wrote more, as the sums of the pictures
  s.finished = true; TRIAL.done = true;
  sendBench('done');
  console.log(`試合を探す ${Math.round(readAt - areaAt)} 秒　読む ${Math.round(all - readAt)} 秒　計 ${Math.round(all)} 秒`);
  $('msg').textContent = Object.values(s.state).every(x => x.is === FAILED) ? '解析に失敗しました' : s.job.status.partial ? CUT_SAY : '解析完了'; over();
  $('bar').value = 1;
  if (err) {
    const gone = /Not(Readable|Found)Error/.test(err);      // the file cannot be read any more: another choice, not a reload
    $('err').textContent = gone ? '動画を読み込めなくなりました。録画中の場合は、録画を止めてからもう一度選んでください。' : '解析に失敗した試合があります。ページを再読み込みしてやり直すと、直る場合があります。';
    if (!gone) $('reload').hidden = false;
  }
  listSaved(); mark('all'); nothingMore();
}

// ---------------------------------------------------------------- matches that come one by one, from a camera (camera.js)
// There is no recording and no one job that reads it: camera.js says what is there. What is kept of the matches (S), the viewer and its videos are the
// ones above. match: 1, 2, .. as they came.
const LIVE = {
  begin(saved = false) {                   // again after end(): it goes on with the matches that are there. saved: they come from the folder, not the camera
    if (S) { S.finished = false; if (!saved && !S.camera) { S.camera = true; setFace('scenes'); } tellReading(); renderMatches(); return; }
    TRIAL.t0 = now(); resetFirst();
    S = {t0: TRIAL.t0, live: true, camera: !saved, job: null, matches: [], state: {}, got: {}, frame: null, finished: false, firstViewable: null};
    $('err').textContent = ''; $('status').hidden = false; $('bar').hidden = true; $('eta').textContent = '';
    if (!saved) setFace('scenes');
  },
  stream: null,
  picture(stream) {                        // what the camera shows, while its tab is on show
    LIVE.stream = stream;
    if (F.face !== 'scenes') stream = null;
    if (fv.srcObject !== stream) fv.srcObject = stream;
    fv.controls = false; F.video = !!stream; fv.hidden = !stream; $('first').classList.toggle('play', !!stream);
    if (stream) fv.play().catch(() => {});
  },
  add(m) { S.matches.push(m); if (camera()) F.fresh.add(S.matches.length); if (F.have) tellReading(); TABS.draw(); return S.matches.length; },
  say(match, is) { S.state[match] = {is: is === '解析中' ? 'reading' : is}; renderMatches(); },      // FAILED, or camera.js's own word for 'reading'
  times(match, m) { Object.assign(S.matches[match - 1], m); renderMatches(); },
  doing(match, says, share = 0) {                     // how far its reading is, in words: in the viewer, for as long as what it has of the match is not all of it (match.ts)
    const m = S.matches[match - 1]; if (!m || m.says === says) return;
    m.says = says; m.share = share; if (F.have) tellReading(); TABS.draw();
  },
  show(match, {frame, view, file, final = true, is = ''}) {      // it is read, or (final: false) this much of it. file: its video, or null. is: said of it in place of that
    S.frame = S.frame || {...JSON.parse(frame), video_name: 'カメラ'}; S.state[match] = is ? {is} : final ? {is: view.partial ? CUT : READY} : view.sec ? {is: 'reading', sec: view.sec} : {is: 'finishing'};
    if (S.firstViewable == null) S.firstViewable = r1((now() - S.t0) / 1000);
    const given = giveVideo('match' + match, file); offerViewer({match, final, view}); renderMatches(); return given;
  },
  video(match, file) { return giveVideo('match' + match, file); },      // of one that is on show
  end() { S.finished = true; LIVE.picture(null); renderMatches(); nothingMore(); },
};
// The way to the camera on the published page: web/site/build.sh (CAMERA=1) puts this in app.js in place of ?camera, which only a test build has.
// Until the button is pressed nothing of the camera is fetched, and no camera is asked for. Not shown to a browser that cannot do it.
if (window.MediaStreamTrackProcessor && window.VideoEncoder && window.showDirectoryPicker && navigator.mediaDevices && navigator.locks && !(/** @type {any} */ (navigator)).userAgentData?.mobile) {
  document.head.insertAdjacentHTML('beforeend', '<style>#pick[hidden] ~ #camEntry, body:has(#status:not([hidden])) #camEntry { display: none; }</style>');
  $('pick').insertAdjacentHTML('afterend', '<button class="btn" id="camEntry">配信を解析</button>');
  $('camEntry').onclick = async () => {
    $('camEntry').disabled = true;
    try { await import('./camera.js?v=4b33d828f4'); } catch (e) { console.log(e); $('err').textContent = 'ページの準備ができていません。ページを再読み込みしてください。'; $('reload').hidden = false; return; }
    $('camEntry').remove(); if (!S) $('camAsk').click();      // S: a video was chosen meanwhile
  };
}

// ---------------------------------------------------------------- 「ご意見・ご感想」: a form in a new tab, with a few lines on how the run went
// The lines are made when the link is pressed (for the viewer's: every 500 ms, tellFeedback) and only put in the address of the form: the person sees them there and sends them, or
// not. Never in them: the file's name, a path, anything that was read from the video.
// 0.1.0: the first one given out. A fix adds one to the last number, something new or changed to the middle one. build.sh adds the mark of the files.
const VERSION = '0.2.1 (4b33d828f4)';
const FORM = 'https://docs.google.com/forms/d/e/1FAIpQLScIEF0uRMYSOmHIEkOswvrOj1VxBQrlaLvVTR5zwuVwNUmPZA/viewform?usp=pp_url&entry.203854894=';
// the last writing of the viewer (viewer/export.js: window.agcExport), in one or two lines; none when nothing was written
function exportLines() {
  const x = GUEST.export; if (!x) return [];
  const name = videoFile && videoFile.name || '';
  const WORD = {run: 'running', done: 'done', error: 'error', cancel: 'stopped'}, at = x.state === 'done' ? '' : ` at ${Math.floor((x.p || 0) * 100)}%`;
  const sec = x.state === 'run' ? (Date.now() - x.t0) / 1000 : x.sec, again = [x.soft && 'soft', x.hardDec && 'hardDec', x.refit && `refit ${x.refit}`, !!x.encFallback && 'encFallback'].filter(Boolean);
  return [`Export: ${WORD[x.state] || x.state}${at}, ${x.mode === 'share' ? 'share' : x.mode === 'orig' ? 'original' : '-'}, ${Math.round(sec)}s` + (x.why ? ', ' + Analysis.shortError(x.why, name).slice(0, 80) : ''),
          `Export codecs: enc ${x.enc || '-'}, dec ${x.dec || '-'}; again ${again.join(' ') || 'none'}`];
}
const probeWord = r => !r.frame ? 'none' : r.form == null ? 'null' : !r.copy ? 'nocopy ' + r.form : 'ok ' + r.form;
const probeLine = () => 'Probe: ' + (typeof VideoDecoder === 'undefined' ? 'no VideoDecoder' : TRIAL.probe ? `soft ${probeWord(TRIAL.probe.soft)}, any ${probeWord(TRIAL.probe.any)}` : 'pending');
function runNote() {
  const out = ['Version: ' + VERSION], s = S, k = TRIAL.marks || {}, sec = x => x == null ? '-' : `${Math.round(x)}s`;
  if (!s && LAST) return ('Status: Crash (last run)\n' + LAST.replace('\nStatus: ', '\nBefore: ')).slice(0, 800);
  if (!s) { out.push('Status: ' + (!CAN ? 'Unsupported browser' : TRIAL.badKind ? 'Unsupported file' : 'Ready'));
    if (!CAN) out.push('Reason: ' + (TRIAL.form ? `${TRIAL.form} frames` : typeof VideoDecoder === 'undefined' ? 'no VideoDecoder' : TRIAL.probeBad ? 'no decoder' : 'no JSPI')); else if (TRIAL.badKind) out.push('Reason: ' + TRIAL.badKind); }
  else if (!s.job) out.push(s.live ? `Status: Camera (${s.matches.length})` : 'Status: Saved result');
  else {
    out.push('Status: ' + (TRIAL.error || s.finished === 'lost' ? 'Stop' : noMatch() ? 'No match' : s.finished ? 'Done' : pace() === 'stuck' ? 'Stuck' : 'Running'));
    out.push(`Time: video ${sec(k.video)}, scene ${sec(k.scene)}, viewer ${sec(k.viewer ?? s.firstViewable)}, all ${sec(k.all)}` + (s.finished ? '' : `, now ${sec((now() - s.t0) / 1000)}`));
    if (TRIAL.fvError) out.push('Playback: failed');
    if (s.matches && s.matches.length) { const bad = Object.values(s.state).filter(x => x.is === FAILED).length; out.push(`Matches: ${s.matches.length}` + (bad ? ` (${bad} failed)` : '')); }
    const unread = Object.values(s.got || {}).map(r => r.signsError).filter(Boolean);
    if (unread.length) out.push(`被弾・インク不足: ${unread.length} 試合で読めなかった（${unread[0]}）`);
    out.push(s.job.report());
  }
  const last = '\n' + [probeLine(), ...exportLines(), `Cores: ${navigator.hardwareConcurrency || '?'}`, `Memory: ${navigator.deviceMemory ? navigator.deviceMemory + ' GB' : '?'}`,
                       'Browser: ' + navigator.userAgent.replace(/^Mozilla\/5\.0 |AppleWebKit\/\S+ \(KHTML, like Gecko\) /g, '')].join('\n').slice(0, 799);
  return out.join('\n').slice(0, 800 - last.length) + last;      // 800 letters in all: the last lines of the report give way
}
const noteHref = () => { let n = ''; try { n = runNote(); } catch (x) { n = 'Version: ' + VERSION; } return FORM + encodeURIComponent(n); };
for (const t of ['pointerdown', 'keydown', 'click', 'auxclick'])
  document.addEventListener(t, (/** @type {any} */ e) => { const a = e.target.closest && e.target.closest('#fb'); if (a) a.href = noteHref(); }, true);
// A tab that dies (no memory left) can say nothing: while reading, the same lines are kept for this tab only (sessionStorage), and taken away
// when the reading ends or the page is left in the usual way. Still there when the page opens: it died, and the lines can be sent then.
// A duplicated tab gets a copy of the note while the page that wrote it is still there. That page holds a lock of its name (KEPT_BY), which goes
// with it, also when it crashes: where the lock is held, nothing died.
const KEPT = 'agc-note', KEPT_BY = 'agc-page', PAGE = 'agc-page-' + Math.random().toString(36).slice(2);
let LAST = null, LAST_BY = null, HELD = false;
function holdPage() { if (HELD || !navigator.locks) return; HELD = true; navigator.locks.request(PAGE, () => new Promise(() => {})).catch(() => { HELD = false; }); }
try { LAST = sessionStorage.getItem(KEPT); LAST_BY = sessionStorage.getItem(KEPT_BY); sessionStorage.removeItem(KEPT); } catch (e) { /* storage off */ }
if (LAST) (async () => {
  if (LAST_BY && navigator.locks) try {
    const held = async () => (await navigator.locks.query()).held.some(l => l.name === LAST_BY);
    // asked twice: a page that is only just going away may still hold it
    if (await held()) { await new Promise(ok => setTimeout(ok, 1000)); if (await held()) { LAST = null; return; } }
  } catch (e) { console.log('locks: ' + e); }
  if (!S && !$('err').textContent) $('err').textContent = '前回は途中でページが落ちたようです。もう一度動画を選んでください。';
})();
const dropNote = () => { try { sessionStorage.removeItem(KEPT); } catch (e) { /* storage off */ } };
// The screen is kept on while a video is read and while the viewer writes a file, and let go when they end. A tab that is hidden loses it by itself;
// when it is shown again it is asked for again (here, every 500 ms, and when the tab is shown). Where there is no wake lock, nothing is done.
let LOCK = null, LOCKING = false, LOCK_TRY = 0;
function keepAwake(want) {
  if (!want) { if (LOCK) { const l = LOCK; LOCK = null; l.release().catch(() => {}); } return; }
  if (LOCK || LOCKING || !navigator.wakeLock || document.visibilityState !== 'visible' || now() - LOCK_TRY < 5000 && LOCK_TRY) return;
  LOCKING = true; LOCK_TRY = now();
  navigator.wakeLock.request('screen').then(l => { LOCKING = false; LOCK_TRY = 0; LOCK = l; l.addEventListener('release', () => { if (LOCK === l) LOCK = null; }); }, () => { LOCKING = false; });
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') LOCK_TRY = 0; });
let keptAt = 0;
setInterval(() => {
  const none = noMatch();      // a video with no match in it is not an error
  const ex = GUEST.export, bad = !CAN || !!TRIAL.error || !!(ex && ex.state === 'error') || (!S && !!(LAST || TRIAL.badKind)) || !!(S && ((none && S.job.status.partial) || pace() === 'stuck' || Object.values(S.state).some(x => x.is === FAILED)));
  $('fb').classList.toggle('bad', bad); $('fb').classList.toggle('big', bad || !!(S && S.finished && !none));
  const say = bad ? '文句を言う' : 'ご意見・ご感想';
  if ($('fb').textContent !== say) $('fb').textContent = say;
  safe(tellFeedback)();
  keepAwake(!!(S && (S.job || S.live) && !S.finished) || !!(ex && ex.state === 'run'));
  if (!S || !S.job || S.finished) { if (keptAt) { keptAt = 0; dropNote(); } }
  else if (!keptAt || now() - keptAt > 3000) { keptAt = now(); holdPage(); try { sessionStorage.setItem(KEPT_BY, PAGE); sessionStorage.setItem(KEPT, runNote()); } catch (e) { /* storage off, or nothing to say yet */ } }
}, 500);
addEventListener('pagehide', dropNote);
addEventListener('beforeunload', e => { if (S && S.job && !S.finished || saving()) e.preventDefault(); });      // while reading or saving, the browser asks first: leaving throws it all away

// What reading cannot do without: the video decoder of the page, Python waiting for it (JSPI), and pictures in a form
// Python takes (worker.js formOf: planes, or 4 bytes a pixel as Firefox 162 gives them). Said when the page opens, not after a video was chosen. The last is asked of a small picture
// (Analysis.probeDecoder: in software, and as the browser likes). Neither gives one that can be taken: the browser cannot read a video. A picture in another
// form is a no, too. The result goes in the lines of the form (probeLine), in the browsers that are turned away as well.
let CAN = typeof VideoDecoder !== 'undefined' && typeof VideoFrame !== 'undefined' && 'Suspending' in WebAssembly;
const SAY_NOT = 'このブラウザには対応していません。PC 版の最新の Chrome か Edge で開いてください。', SAY_NOREAD = 'このブラウザでは動画を読めません。Chrome か Edge で開いてください。';
function cannot(say = SAY_NOT) { CAN = false; Analysis.coolDown(); $('err').textContent = say; $('pick').hidden = true; }
async function probeDecoder() {
  const t0 = now(), {soft, any} = await Analysis.probeDecoder();
  TRIAL.probe = {soft, any}; TRIAL.probeMs = Math.round(now() - t0);
  const good = [soft, any].filter(r => r.frame && r.form != null && r.copy);
  if (S || !CAN) return;                              // a video was chosen already, or the page said no before: the lines say the rest
  if (!good.length && [soft, any].some(r => r.frame)) { TRIAL.probeBad = true; cannot(SAY_NOREAD); }      // frames came, none of use (Vivaldi: format null). No frame in 1 s may be a slow start: left to the reader, the lines say it
  else if (!good.some(r => /^(I420|NV12|BGR[XA]|RGB[XA])$/.test(r.form))) { TRIAL.form = good[0].form; console.log('frames come as ' + good[0].form); cannot(); }
}
if (!CAN) cannot();
else if (null !== '0') Analysis.fetchAhead();
if (typeof VideoDecoder !== 'undefined' && typeof EncodedVideoChunk !== 'undefined') probeDecoder();
$('file').addEventListener('click', () => { $('file').value = ''; warmUp(); });      // emptied: the same file chosen again is a change, too
$('choose').onclick = () => $('file').click();
// all of the dotted box (there before a video is chosen), not only the button in it
$('pick').addEventListener('click', e => { if ($('status').hidden && !e.target.closest('button, input, label')) $('file').click(); });
$('file').onchange = e => start(e.target.files[0]);
const pick = $('pick');
document.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) warmUp(); });
for (const t of ['dragenter', 'dragover']) document.addEventListener(t, e => { e.preventDefault(); pick.classList.add('over'); });
for (const t of ['dragleave', 'drop']) document.addEventListener(t, e => { e.preventDefault(); pick.classList.remove('over'); });
document.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f && CAN) start(f); });
listSaved();
