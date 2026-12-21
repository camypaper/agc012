// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The page: pick a video, run worker.js, show the stage / time left / matches, and the viewer in an iframe.
// Results are kept in IndexedDB (by file name, size and date) so the same video shows at once next time.
'use strict';
const $ = id => document.getElementById(id);
const now = () => performance.now();
const params = new URLSearchParams(location.search);
if (params.get('dp') === '1') $('dp').checked = true;

// what the measuring driver reads (drive.py)
window.TRIAL = {stages: [], T: null, files: null, error: null, done: false, viewers: 0, t0: null, marks: {}, scenes: []};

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
const keyOf = f => `${f.name}|${f.size}|${f.lastModified}`;
const hashKey = s => { let h1 = 0x811c9dc5, h2 = 0x01000193; for (const c of s) { h1 = Math.imul(h1 ^ c.charCodeAt(0), 16777619); h2 = Math.imul(h2 + c.charCodeAt(0), 2246822519); }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(2); };

const KEEP = params.get('saved') !== '0';      // results kept in this browser: on (?saved=0 stops it). The list of them on the first screen: only with ?saved=1
const KEEP_MS = 3 * 60 * 60 * 1000;      // a kept result is used for 3 hours, and only by the same VERSION (build.sh puts the mark of the files in it)
const fresh = r => !!r && r.ver === VERSION && Date.now() - r.savedAt <= KEEP_MS && Date.now() - r.savedAt > -60000;
async function listSaved() {
  if (!KEEP) return;
  let all = [];
  try { all = await DB.all(); } catch (e) { return; }
  for (const r of all.filter(r => !fresh(r))) { try { await DB.del(r.key); } catch (e) {} }      // too old, or of another version: gone
  if (params.get('saved') !== '1') return;
  const box = $('saved'); box.textContent = '';
  all = all.filter(r => r.done && fresh(r)).sort((a, b) => b.savedAt - a.savedAt);
  if (!all.length) return;
  const h = document.createElement('div'); h.textContent = '前回の結果'; box.append(h);
  for (const r of all) {
    const d = document.createElement('div');
    d.textContent = `${r.name} (${new Date(r.savedAt).toLocaleString('ja-JP')}、${r.total} 試合)`;
    const b = document.createElement('button'); b.textContent = '動画なしで見る';
    b.onclick = () => { if (F) { F.have = null; F.loaded = false; setFace('viewer'); } showViewer(r.html, ''); };
    const x = document.createElement('button'); x.textContent = '消す';
    x.onclick = async () => { await DB.del(r.key); listSaved(); };
    d.append(b, x); box.append(d);
  }
}

// ---------------------------------------------------------------- viewer
let videoURL = null, viewerURL = null;
function showViewer(html, vurl, behind = false) {       // behind: it is loaded unseen, and openViewer() brings it up
  if (viewerURL) URL.revokeObjectURL(viewerURL);
  // the viewer asks its <video> for the times of the analysis: where the file's own times are shifted, its currentTime is put right in the page
  const off = vurl ? vOff() : 0, shim = Math.abs(off) < 0.0005 ? '' : `<script>(function(o){var p=HTMLMediaElement.prototype,c=Object.getOwnPropertyDescriptor(p,'currentTime');Object.defineProperty(p,'currentTime',{configurable:true,get:function(){return c.get.call(this)-o},set:function(x){c.set.call(this,x+o)}})})(${off})</script>`;
  viewerURL = URL.createObjectURL(new Blob([html.replace('<head>', '<head>' + shim + '<style>footer{display:none}</style>').split('__TRIAL_VIDEO_URL__').join(vurl || '')], {type: 'text/html'}));
  const f = $('viewer'); f.classList.toggle('load', behind); f.hidden = behind; f.src = viewerURL;
  TRIAL.viewers++;
}

// ---------------------------------------------------------------- how many workers
// Every worker is its own Pyodide (about 0.4 GB of memory, 3-4 s to start) with one Python thread and its own decoder.
// The count is the smallest of these, and at least 1:
//   cores: one worker per 3 cores (a worker's Python takes one, its decoder and the page about as much again; the rest is left to the PC's own use)
//   memory: one worker per 2 GB of the device's memory when the browser tells it (navigator.deviceMemory; unknown: no limit from this)
//   CAP: 4, and 6 from 16 cores on (39 min of 1080p60, 7 matches, on 16 cores, all in software: 4: 401 s, 6: 342 s; with the unused frames left out 6: 280 s, 8: 283 s)
//   file: one per 3 minutes of recording (the shortest match is 3 minutes: more could never be used)
// and, once the matches are found, no more than there are matches. ?workers=N sets it by hand (bench).
const CORES_PER_WORKER = 3, GB_PER_WORKER = 2, SCAN_PART_SEC = 60;
function workerLimits() {
  const cores = navigator.hardwareConcurrency || 2, mem = navigator.deviceMemory || null, forced = Number(params.get('workers')) || 0;
  const byCores = Math.max(1, Math.floor(cores / CORES_PER_WORKER)), byMem = mem ? Math.max(1, Math.floor(mem / GB_PER_WORKER)) : null;
  const top = cores >= 16 ? 6 : 4, cap = Math.min(top, cores >= 16 ? top : byCores, byMem || top);
  return {cores, mem, forced, by_cores: byCores, by_mem: byMem, cap, spawn: Math.min(forced, 8) || cap};
}
// the matches shared out so that every worker has about the same length of recording to read (the longest first, each to the one with
// the least so far); each worker reads its own from the shortest, so that something can be looked at as early as possible
function share(matches, nw) {
  const loads = Array.from({length: nw}, () => 0), mine = Array.from({length: nw}, () => []);
  const order = matches.map((m, k) => k + 1).sort((a, b) => (matches[b - 1].end - matches[b - 1].start) - (matches[a - 1].end - matches[a - 1].start));
  for (const i of order) { const k = loads.indexOf(Math.min(...loads)); mine[k].push(i); loads[k] += matches[i - 1].end - matches[i - 1].start; }
  return mine.map(l => l.sort((a, b) => (matches[a - 1].end - matches[a - 1].start) - (matches[b - 1].end - matches[b - 1].start)));
}

// ---------------------------------------------------------------- time left
// PRIOR: s of work per s of match, only for sharing the matches out (shareAhead).
const PRIOR = {off: 0.62, on: 1.1};
let S = null;
const STILL_SEC = Number(params.get('still')) || 15;      // no new frame for this long: no time left is shown, the bar stops
const STALL_SEC = Number(params.get('stall')) || 30;      // ... for this long: say it has stopped
const WATCHED = ['area', 'scan', 'read'];                 // the steps that take a new frame every moment
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// ---------------------------------------------------------------- the video and the scenes, before a match is read to the end
// As soon as the matches are found, the chosen file itself plays in #fv from a match's start; while a match is read, your own
// deaths, kills and SP uses come in one by one (trial_glue.emit) as buttons that play from a little before. They are marked 仮
// until the match is finished, when events.csv's own take their place. The page has two faces: this one and the viewer.
// The viewer comes up by itself only when the person has touched nothing here; otherwise a button offers it, and what is
// playing goes on. Nothing in this part may stop the reading: every entry from the workers goes through safe().
const SCENE_WORD = {self_death: 'デス', kill: 'キル', special_used: 'SP発動'};
const GROW = params.get('grow') === '0' ? null : (params.get('grow') || '30,90').split(',').map(Number);      // a match is shown after these seconds of it (grow_glue.py)
const safe = fn => (...a) => { try { return fn(...a); } catch (e) { console.log('scenes: ' + (e && e.stack || e)); } };
const fv = $('fv');
const vOff = () => (S && S.vOff) || 0;      // where <video> is, against the times of the analysis (demux.js vOff); the analysis keeps its own times
let F = null;                // of the run: starts, scenes {i: {list, fixed}}, face, touched, cur, next (the viewer that waits)
const sceneKey = x => `${x.kind}|${x.t}`;
const shownNow = fn => requestAnimationFrame(() => requestAnimationFrame(fn));      // after the browser has drawn it
const mark = name => { if (TRIAL.marks[name] == null) { TRIAL.marks[name] = Math.round((now() - TRIAL.t0) / 10) / 100; } };
// What is said of match i. stops: {match: the frames at which the decoder was given up in it (trial_glue.stops_say), 0: while the matches
// were looked for}. Such a match is shown as far as it was read.
const CUT = '途中まで', FAILED = '解析失敗', READY = '完了', CUT_SAY = '途中までしか解析できませんでした';
// What could not be read, said under the status: places the decoder could not get through ('lost'), a file that ends in a damaged place ('short')
const WARN = {lost: [], short: null};
function drawWarn() {
  const l = [], at = new Set();
  if (WARN.short != null) l.push(WARN.short < 60 ? `${Math.round(WARN.short)} 秒までしか解析できませんでした` : `${Math.floor(WARN.short / 60)} 分までしか解析できませんでした`);
  const sp = [];                                       // the places, joined where they touch (the decoder breaks again at the next frame of the same damage)
  for (const r of WARN.lost.slice().sort((a, b) => a[0] - b[0])) { const e = sp[sp.length - 1]; if (e && r[0] <= e[1] + 3) e[1] = Math.max(e[1], r[1]); else sp.push([r[0], r[1]]); }
  for (const r of sp.slice(0, 3)) at.add(clock(r[0]) + (clock(r[1]) === clock(r[0]) ? '' : '〜' + clock(r[1])));
  if (at.size) l.push(`一部解析できませんでした (${[...at].join('、')}${sp.length > 3 ? ' 他' : ''})`);
  $('warn').textContent = l.join('\n');
}
const isCut = (stops, i) => !!(stops && stops[i] && stops[i].length);
const stateOf = (error, stops, i) => error ? FAILED : isCut(stops, i) ? CUT : READY;
function resetFirst() {
  F = {starts: null, video: false, scenes: {}, face: 'scenes', touched: false, cur: null, next: null, have: null, got: {}, loaded: false, wait: null, log: []};
  TRIAL.marks = {}; TRIAL.scenes = F.log;
  fv.pause(); fv.removeAttribute('src'); fv.load(); fv.hidden = true;
  $('matches').textContent = ''; $('swap').hidden = true; $('first').classList.remove('play');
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
  if (F.starts) { F.starts = starts; renderMatches(); return; }       // the first match was known before the others
  F.starts = starts;
  const f = F, go = () => { if (F !== f || F.touched) return; fv.addEventListener('seeked', () => shownNow(() => { if (F === f) mark('start'); }), {once: true}); fv.currentTime = Math.max(0, starts[0] + vOff()); };
  if (fv.readyState >= 1) go(); else fv.addEventListener('loadedmetadata', go, {once: true});
  renderMatches();
});
const noVideo = why => { if (!fv.getAttribute('src')) return; TRIAL.fvError = why; fv.hidden = true; fv.controls = false; $('first').classList.remove('play'); if (F) { F.starts = null; F.video = false; F.dead = true; } renderMatches(); };
fv.addEventListener('error', () => noVideo(fv.error && fv.error.message));
fv.addEventListener('loadedmetadata', () => { if (!fv.videoWidth) noVideo('no picture'); });      // only its sound can be played: it would stay black
for (const t of ['pointerdown', 'keydown', 'play']) fv.addEventListener(t, () => { if (F) F.touched = true; });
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
function viewerVideo() { try { return $('viewer').contentDocument.getElementById('v'); } catch (e) { return null; } }
function setFace(face) {
  F.face = face;
  const sc = face === 'scenes';
  if (sc) { const v = viewerVideo(); if (v) v.pause(); } else fv.pause();
  $('viewer').hidden = sc; if (!sc) $('viewer').classList.remove('load'); fv.hidden = !sc || !F.video; $('first').classList.toggle('play', sc && !!F.video);
  if (!sc && document.activeElement === document.body) $('viewer').contentWindow.focus();      // J, K and Space work at once
  renderMatches();
}
// A new viewer: up at once when nothing here has been touched, else behind a button. The one that is already open is not loaded
// again: the matches are changed inside it, as viewer/live.js does, so the match, the place in the video and the list stay.
// Each worker's viewer holds the matches it knows of; F.got is all of them together: match number -> {data, final}. early: the
// number of a match that is shown before its last step (0: none), or while it is still being read (grow: the seconds of it that are in);
// a finished one is never put back to that.
const offerViewer = safe((html, m) => {
  let changed = false;
  for (const x of m.data.matches) {
    const i = Number(x.folder.replace(/\D+/g, '')), final = i !== m.early, old = F.got[i];
    if (old && old.final) continue;              // one worker reads a match, so what it sends later holds more of it
    F.got[i] = {data: x, final, grow: final ? 0 : m.grow || 0}; changed = true;
  }
  if (!changed) return;
  F.next = {html, weapons: m.data.weapons, n: m.data.matches.length};
  if (F.face === 'viewer' || !F.touched) takeViewer(); else renderMatches();
});
const inViewer = () => Object.keys(F.got).map(Number).sort((p, q) => p - q);
const IN_VIEWER = `(d => swapMatches(d, () => 0))`;      // viewer/match.js: it keeps the match, the place in the video, the playing clip, the chosen event and the list. A window open: false
const again = ms => { if (!F.wait) F.wait = setTimeout(safe(() => { F.wait = null; if (F.face === 'viewer') takeViewer(); }), ms); };
function takeViewer() {
  const n = F.next;
  if (!F.have && n) {                      // the first: its page is loaded behind this one, with every match that is there by then (openViewer)
    F.have = n; F.opening = {touched: F.touched}; showViewer(n.html, videoURL, true); renderMatches(); return;
  }
  if (F.opening) return;
  if (F.face !== 'viewer') setFace('viewer');
  if (!n) return;
  if (!F.loaded) again(300);
  else {
    let ok = false;
    try {
      ok = putMatches(n);
      if (ok) { F.next = null; F.have = n; TRIAL.viewers++; } else again(1000);       // a correction is open in it: later
    } catch (e) { console.log('viewer not changed in place: ' + e); F.next = null; F.have = n; F.loaded = false; showViewer(n.html, videoURL); }
  }
  renderMatches();
}
// reading: for the viewer's ダイジェスト and ピックアップ (viewer/clips.js), which wait until everything they choose from is there
function putMatches(n) {
  const w = $('viewer').contentWindow, d = {matches: inViewer().map(i => Object.assign({}, F.got[i].data, {unread: !F.got[i].final})), weapons: n.weapons};
  tellReading();
  return w.eval(IN_VIEWER)(w.JSON.parse(JSON.stringify(d)));
}
function tellReading() { $('viewer').contentWindow.eval(`(n => { DATA.reading = n; drawStepper(); })`)(S && !S.finished ? Math.max(S.n || 0, 1) : 0); }
const nothingMore = safe(() => { if (F && F.loaded) tellReading(); });
// The first viewer has been loaded behind the page: it comes up when its video shows a picture (or after a moment without one), so that nothing
// is seen black or half drawn. A person who began to use the video meanwhile is not interrupted: the button offers it.
function openViewer() {
  const f = F, o = F.opening, t = now(), w = viewerVideo();
  safe(() => { putMatches(F.next || F.have); F.next = null; })();
  const look = safe(() => {
    if (F !== f) return;
    if (w && !w.error && (w.readyState < 2 || w.seeking) && now() - t < 1500) { setTimeout(look, 30); return; }
    F.opening = null;
    if (F.touched !== o.touched) { renderMatches(); return; }
    safe(() => {      // its frames are where the empty ones were (index.html .sk): only what is in them comes up
      const d = $('viewer').contentDocument, c = d.createElement('style');
      c.textContent = '@keyframes up{from{opacity:0}} #reelbox,#tabs,.file,#strip,#tl,#lanebtns,.evclip,#evlist{animation:up .4s ease-out}'; d.head.append(c); setTimeout(() => c.remove(), 600);
    })();
    setFace('viewer'); shownNow(() => mark('viewer'));
    if (F.next) takeViewer();
  });
  look();
}
function drawSwap() {
  const have = F ? inViewer() : [], b = $('swap');
  b.hidden = !have.length || F.face !== 'scenes' || !!F.opening;
  if (!b.hidden) b.textContent = have.length === S.matches.length && !have.some(i => F.got[i].grow) ? '結果を見る' : `試合 ${have.join('・')} の結果を見る${have.every(i => F.got[i].grow) ? ' (途中まで)' : ''}`;
}
$('swap').onclick = () => takeViewer();
$('viewer').addEventListener('load', safe(() => {
  const d = $('viewer').contentDocument; if (!d || !d.getElementById('tl')) return;
  if (F && F.have) F.loaded = true;
  if (F && F.opening) { openViewer(); return; }
  if (TRIAL.t0 != null && !$('viewer').hidden) shownNow(() => mark('viewer'));
}));

let rows = {};
function renderMatches() {
  const box = $('matches');
  if (!S || !S.matches) { box.textContent = ''; rows = {}; return; }
  S.matches.forEach((m, k) => {
    const i = k + 1;
    if (!rows[i] || rows[i].el.parentNode !== box) {
      const el = document.createElement('div'), head = document.createElement('button'), sc = document.createElement('div');
      el.className = 'm'; head.className = 'hd'; head.disabled = true; sc.className = 'sc'; el.append(head, sc);
      for (const t of ['b', 'span', 'span']) head.append(document.createElement(t)); head.lastChild.className = 'st'; box.append(el); rows[i] = {el, head, sc, sig: ''};
    }
    const r = rows[i], got = S.state[i] || '待機中', state = !TRIAL.error ? got : /^(待機中|解析中|最終処理中)/.test(got) ? '' : got.replace(' (最終処理中)', '');      // stopped: nothing is being read or waited for
    [`試合 ${i}`, `${clock(m.start)}〜${m.end == null ? '' : clock(m.end)}`, state].forEach((x, n) => { if (r.head.children[n].textContent !== x) r.head.children[n].textContent = x; });
    r.el.classList.toggle('ng', /^(解析失敗|途中まで)/.test(state));      // these are said beside the open viewer, too
    safe(drawScenes)(i, r);
  });
  safe(drawSwap)();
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
// The words say only what is expected from how fast this PC has read: in this run, and before that in its last runs (a few numbers
// kept in localStorage). With neither, no time is said. The work is counted in "s of match": reading a match costs its length and
// START more, spread over its first RAMP seconds (its colours, weapons and icons are found there); what comes after the reading
// costs REST of the reading per s, until one match has been through it.
const START = 25, RAMP = 30, REST = 0.75, VIEW = 7, FIRST_REST = 0.35;      // VIEW: one view while reading. FIRST_REST: the part of the rest before a match is shown
const units = p => p + START * Math.min(1, p / RAMP);
const matchLen = i => { const m = S.matches[i - 1]; return m.end != null ? m.end - m.start : Math.min(330, S.count / S.fps - m.start); };
const SPEED = {
  key: 'splat-trial-speed', mem: null,
  load() { try { this.mem = JSON.parse(localStorage.getItem(this.key)); } catch (e) { this.mem = null; } },
  keep(o) { try { this.mem = Object.assign({}, this.mem, o); localStorage.setItem(this.key, JSON.stringify(this.mem)); } catch (e) { /* storage off */ } },
  last() { const m = this.mem; return m && m[S.dp ? 'dp' : 'no'] || null; },
  into(w) { return Math.max(0, Math.min(matchLen(w.cur.i), (w.cur.pos - w.cur.n0) / S.fps)); },      // s of match read
  readDone(w, i) {
    if (!w.cur || w.cur.i !== i || w.cur.readEnd != null) return;
    w.cur.readEnd = now(); const p = this.into(w); if (p > RAMP) { S.sp.u += units(p); S.sp.s += (now() - w.cur.at) / 1000; }
  },
  matchDone(w, i) {
    if (!w.cur || w.cur.i !== i || w.cur.readEnd == null) return;
    S.sp.len += matchLen(i); S.sp.rest += (now() - w.cur.readEnd) / 1000;
    const r = this.now(); if (r) this.keep({[S.dp ? 'dp' : 'no']: {read: r.read, rest: r.rest}});
  },
  // s per unit of reading, s of the rest per s of match; null: nothing is known of this PC yet
  now() {
    let {u, s} = S.sp; const m = this.last();
    for (const w of S.workers) if (w.stage === 'read' && w.cur && w.cur.readEnd == null) { const p = this.into(w); if (p >= 3) { u += units(p); s += (now() - w.cur.at) / 1000; } }
    if (m) { u += 30; s += 30 * m.read; }
    if (!u) return null;
    const read = s / u, q = m ? m.rest : read * REST * (S.dp ? 2 : 1), n = 150;
    return {read, rest: (S.sp.rest + n * q) / (S.sp.len + n)};
  },
};
SPEED.load();
// s of work left for one worker: what is left of the match it is on, and the matches queued behind it
function workerLeft(w, r) {
  let s = 0;
  w.queue.forEach((i, k) => {
    const len = matchLen(i), c = k === 0 && w.cur && w.cur.i === i ? w.cur : null;
    if (c && c.readEnd != null) s += Math.max(3, len * r.rest - (now() - c.readEnd) / 1000);
    else s += (units(len) - (c ? units(SPEED.into(w)) : 0)) * r.read + len * r.rest;
  });
  return s;
}
function scanLeft() {
  const el = (now() - S.scanAt) / 1000;
  let f = 0;
  if (S.parts.length) f = S.parts.reduce((a, p) => a + (p.done ? p.i1 - p.i0 : Math.max(0, Math.min(p.i1 - p.i0, p.w.pos - p.i0))), 0) / Math.max(1, S.count);
  else if (S.cf) f = S.cf.done / Math.max(1, S.cf.total);
  return f > 0.03 ? el / f * (1 - f) : null;
}
// until something can be looked at: the first view of whichever worker gets there first
function firstLeft(r) {
  const g = GROW ? GROW[0] : 0, l = [];
  for (const w of S.workers) {
    const c = w.cur; if (!c || !S.matches || !S.matches[c.i - 1] || w.queue[0] !== c.i) continue;
    const len = matchLen(c.i), after = len * r.rest * FIRST_REST;
    if (c.readEnd != null) { l.push(Math.max(1, after - (now() - c.readEnd) / 1000)); continue; }
    const p = SPEED.into(w), lead = Math.max(0, ((F.starts && F.starts[c.i - 1]) ?? S.matches[c.i - 1].start) - S.matches[c.i - 1].start);
    if (g && p < lead + g + 5) l.push(Math.max(0, units(lead + g) - units(p)) * r.read + VIEW * r.read);
    else l.push((units(len) - units(p)) * r.read + after);
  }
  if (l.length) return Math.min(...l);
  const el = S.phase === 'load' ? 0 : (now() - S.scanAt) / 1000, load = S.workers.some(w => w.readyAt != null) ? 0 : Math.max(0.5, (S.run.warm_s ? 0.5 : (SPEED.mem && SPEED.mem.load) || 5) - (now() - S.t0) / 1000);
  const look = S.ahead && !S.ahead.on ? scanLeft() ?? 10 : Math.max(1, 22 * r.read - el);
  return load + look + (g ? units(g + 6) + VIEW : units(200)) * r.read + (g ? 0 : 200 * r.rest * FIRST_REST);
}
// until everything is there. Before the matches are known: how much of the recording is match, by the looks so far
function allLeft(r) {
  const ws = S.workers;
  if (S.phase === 'read') return Math.max(2, ...ws.map(w => workerLeft(w, r))) + 1;
  if (S.phase === 'collect') return 1;
  const len = S.count / S.fps * (S.looks.n >= 8 ? S.looks.hit / S.looks.n : 0.9), left = scanLeft() ?? 10, n = Math.max(1, ws.length);
  const work = units(330) / 330 * len * r.read + len * r.rest, done = ws.reduce((a, w) => a + (w.cur ? (now() - w.cur.at) / 1000 : 0), 0);
  return Math.max(left, (work - done + (n - 1) * left) / n);
}
function leftWords(sec) {
  if (sec <= 5) return '数秒';
  const by = sec > 30 ? 10 : 5, n = Math.ceil(sec / by) * by;
  return n < 60 ? `約 ${n} 秒` : `約 ${Math.max(1, Math.round(sec / 60))} 分`;
}
// Loading (Pyodide, numpy, opencv, py.zip) is given up when nothing more has come in for 5 min, in any worker that is not ready. Not sooner: on a slow
// line (4 Mbps) the big files come one after another, and what is waited for here can be on its way to another worker or to fetchAhead.
// Worker 2 and up wait for the first to walk through the file (S.diskAt); while others still read, one that is missing stops nobody.
// A request that failed while no other is open: what waits for it may wait for ever (Pyodide's own wasm), so that is given up after 20 s.
const LOAD_IDLE = Number(params.get('loadidle')) || 300, LOAD_FAILED = 20, LOAD_SLOW = 25;
function loadStalled() {
  const ws = S.workers || [];
  if (S.phase !== 'load' && ws.some(w => w.busy)) return false;
  return ws.some(w => !w.T && (now() - Math.max(w.lp.at, S.diskAt ?? w.lp.at)) / 1000 > (w.lp.failed > 0 && !w.lp.open ? Math.min(LOAD_FAILED, LOAD_IDLE) : LOAD_IDLE));
}
function update() {
  if (!S || S.finished) return;
  if (loadStalled()) { fail('load stalled', null, null, true); return; }
  const t = (now() - S.t0) / 1000, ws = S.workers || [], ph = S.phase;
  let msg = '', st = ph, pos = S.pos || 0;
  if (ph === 'load') msg = t > LOAD_SLOW && ws[0] && !ws[0].T && ws[0].lp.open > 0 ? '準備中 (通信に時間がかかっています)' : '準備中';
  else if (ph === 'area' || ph === 'scan') {
    msg = S.ahead && S.ahead.read ? '試合 1 を解析中 (他の試合を探索中)' : '試合を探索中';
    if (ws[0]) pos = ws[0].pos;
  } else if (ph === 'read') {
    const now_ = ws.filter(w => w.cur && w.queue.length && w.queue[0] === w.cur.i);
    const inRead = now_.filter(w => w.stage === 'read'), inPost = now_.filter(w => w.stage === 'post' || w.stage === 'screens');
    // one wording for a match's read, its finishing and its drawing: how many of the matches are done
    if (now_.length) { msg = `解析中 (${Object.values(S.state).filter(x => x === READY || x === CUT).length}/${S.n})`; st = inRead.length ? 'read' : inPost.length ? inPost[0].stage : 'viewer'; }
    else msg = '最終処理中';
    const moving = ws.filter(w => w.busy).sort((a, b) => b.posAt - a.posAt)[0];
    if (moving) pos = moving.pos;
  } else if (ph === 'collect') msg = '最終処理中';
  // frames are the sign of life while the page is looking for matches or reading one: when the position has not moved for a
  // while, the estimate means nothing (it would stay the same while the bar crept on), so freeze the bar and say so.
  // With several workers it is the one that has been still the longest that counts.
  let still = 0, stale = null;
  for (const w of ws) if (w.busy && WATCHED.includes(w.stage)) { const x = (now() - w.posAt) / 1000; if (x > still) { still = x; stale = w; } }
  const idle = still > STILL_SEC, stuck = still > STALL_SEC;
  S.pos = pos; S.still = idle;
  let line = msg + (params.get('debug') === '1' ? `　［${st}　${pos} / ${S.count || 0} コマ　${Math.round(t)} 秒］` : '');
  S.stuck = stuck ? {stage: stale.stage, pos: stale.pos || 0, state: stale.state, sec: Math.round(still)} : null;
  if (stuck) S.run.stuck = S.stuck;
  if (stuck && !S.run.stalledSent) { S.run.stalledSent = true; sendBench('stalled'); }
  if (stuck) line = '処理が止まっています。しばらく待っても進まなければ、ページを再読み込みしてください。';      // where it stopped is in the note
  $('msg').textContent = line;
  $('status').classList.toggle('over', stuck);
  if (idle) { $('eta').textContent = '計算中'; return; }           // the bar stays where it was
  const first = S.run.firstViewable, r = SPEED.now(), what = first == null ? '試合の表示まで' : '解析完了まで';
  const left = r ? (first == null ? firstLeft(r) : allLeft(r)) : NaN;
  if (isFinite(left)) S.endAt = S.endAt == null ? t + left : S.endAt + 0.35 * (t + left - S.endAt);      // smoothed as the time it ends, not the time left
  $('eta').textContent = S.endAt == null ? `${what} 計算中` : `${what} ${leftWords(S.endAt - t)}`;
}
setInterval(update, 1000);
// The bar: its first half is the time until something can be looked at, the second half the rest. (So it is not the share of the work
// that is done; the words give the time.) It never goes back, and creeps on when the estimate grows; it stands only when no frame comes.
function drawBar() {
  if (!S || S.finished || !S.run) return;
  const t = (now() - S.t0) / 1000, f = S.run.firstViewable, half = f == null ? 0 : 0.5, from = f ?? 0, end = half + 0.5;
  if (!S.still) {
    const left = S.endAt != null ? Math.max(1, S.endAt - t) : f == null ? 20 : 120;
    const want = half + 0.5 * (t - from) / Math.max(1, t - from + left);
    S.bar = Math.max(S.bar + (end - S.bar) * 0.001, Math.min(want, S.bar + 0.02));
  }
  $('bar').value = S.bar;
}
setInterval(drawBar, 250);

// ---------------------------------------------------------------- bench record (one line per run, to the server that served this page)
const r1 = x => Math.round(x * 10) / 10;
function benchRecord(result, extra) {
  const R = S.run, end = (now() - S.t0) / 1000, st = R.stages;
  const rec = {v: 2, started: R.started, result, ua: navigator.userAgent, cores: navigator.hardwareConcurrency, device_gb: navigator.deviceMemory ?? null,
               file: {name: R.name, bytes: R.bytes, sec: S.count && S.fps ? r1(S.count / S.fps) : null, frames: S.count || null, fps: S.fps || null,
                      width: R.width || null, height: R.height || null, codec: R.codec || null, kind: R.kind || null},
               opts: R.opts, s: {}, fps: {}, matches: [], total_s: r1(end), last_stage: S.phase, last_pos: S.pos || 0};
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
    const ww = S.workers.find(x => x.k === w.w);
    if (ww && ww.T) w.load_s = r1(ww.T.start_ms / 1000);
    per.push(w);
  }
  rec.matches.sort((a, b) => a.i - b.i);
  const mk = R.marks;
  if (mk.areaAt != null) rec.s.load = r1(mk.areaAt);
  const ra = S.workers.filter(x => x.readyAt != null).map(x => x.readyAt); if (ra.length) rec.s.ready_all = r1(Math.max(...ra));
  if (mk.scanAt != null) rec.s.area = r1(mk.scanAt - mk.areaAt);
  if (mk.readAt != null && mk.scanAt != null) { rec.s.scan = r1(mk.readAt - mk.scanAt); rec.fps.scan = rec.s.scan > 0 ? r1(S.count / rec.s.scan) : null; rec.s.find_matches = r1(mk.readAt - mk.areaAt); }
  rec.list = {quick: !!S.lazy, check: R.check || null, checked: mk.checked ?? null, again: !!S.listed};
  rec.first_viewable_s = R.firstViewable; rec.warm_s = R.warm_s ?? null; rec.stops = S.stops;
  rec.find = R.find || null; rec.read_ahead = !!(S.ahead && S.ahead.read); rec.read_again = R.readAgain || 0;
  rec.seek = S.seek || null;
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
    if (!S || !S.run) return;
    const body = JSON.stringify(benchRecord(result, extra));
    TRIAL.bench = JSON.parse(body);
  } catch (e) { console.log('bench failed', e); }
}

// ---------------------------------------------------------------- run
let workers = [];
let reqSeq = 0;
// ask worker w to run trial_glue.name(*args); the answer comes back as its result
function ask(w, name, args) {
  return new Promise(ok => { const req = ++reqSeq; w.pending.set(req, ok); w.busy = name !== '_stats' && name !== 'find'; w.posAt = now(); w.w.postMessage({type: 'call', req, name, args}); });
}
// Pyodide's files are fetched when the page opens (only fetched: they are in the browser's cache when a worker asks). The workers
// start when the person is about to choose: the button pressed, or a file dragged over the page. Not while another video is being
// read (it keeps its cores and memory). Not used after a while: they are let go, and start() makes its own as before.
const WARM_KEEP_MS = 5 * 60 * 1000;
let WARMED = [], warmEnd = null;
async function fetchAhead() {
  const dir = 'pyodide/', get = u => fetch(u, {priority: 'low'}).then(r => r.arrayBuffer());
  try {
    const lock = (await (await fetch(dir + 'pyodide-lock.json')).json()).packages, want = new Set(), add = n => { if (lock[n] && !want.has(n)) { want.add(n); (lock[n].depends || []).forEach(add); } };
    add('numpy'); add('opencv-python');
    await Promise.allSettled(['worker.js?v=e258aa497a', 'demux.js?v=e258aa497a', 'fardecoder.js?v=e258aa497a', 'py.zip?v=e258aa497a', ...['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', ...[...want].map(n => lock[n].file_name)].map(f => dir + f)].map(get));
  } catch (e) { console.log('not fetched ahead: ' + e); }       // the worker fetches them itself
}
function coolDown() { for (const w of WARMED.splice(0)) w.terminate(); clearTimeout(warmEnd); }
function warmUp() {
  if (params.get('warm') === '0' || (S && !S.finished)) return;
  clearTimeout(warmEnd); warmEnd = setTimeout(coolDown, WARM_KEEP_MS);
  if (WARMED.length) return;
  for (let k = 0; k < workerLimits().spawn; k++) {
    const w = new Worker('worker.js?v=e258aa497a', {type: 'module'}), drop = () => { if (WARMED.includes(w)) { WARMED = WARMED.filter(x => x !== w); w.terminate(); } };
    w.onerror = drop; w.onmessage = e => { if (e.data.type === 'error' || (e.data.type === 'loadprog' && e.data.failed)) { console.log('warm: ' + (e.data.text || 'a request failed')); drop(); } };
    w.postMessage({type: 'warm'}); WARMED.push(w);
  }
  TRIAL.warmAt = now();
}
// nothing more comes: the bar and the time left go away, and the words for matches still to come
function over() { $('status').classList.add('over'); $('eta').textContent = ''; }
function stopAll() { for (const w of workers) w.w.terminate(); workers = []; }
// Nothing more will be read: a match that is there only in part stays, as 解析失敗 (viewer/match.js), and the open viewer stops waiting for the rest of it
const settle = safe(() => {
  const l = Object.values(F.got).filter(g => g.grow);
  for (const g of l) g.data.live = 'failed';
  if (l.length && F.have) { F.next = F.next || F.have; if (F.face === 'viewer') takeViewer(); }
});
// text: for the console and the note of 「ご意見・ご感想」. say: the words for the person, where what to do is known (demux.js WORDS).
// net: something of the page itself did not come in
const STOPPED = 'ページを再読み込みして、もう一度動画を選んでください。';
function fail(text, bench, say, net) {
  if (!S || S.finished) return;
  console.log('stopped: ' + text);
  S.finished = true; TRIAL.error = text; S.run.T = null;
  sendBench('error', {error: bench || String(text).split('\n').filter(l => l.trim() && !/^\s+at /.test(l)).slice(-3).join(' | ').slice(0, 400)});
  $('msg').textContent = say ? 'この動画は解析できません' : net ? '読み込みに失敗しました' : 'エラーで止まりました';
  $('err').textContent = say || (net ? '通信環境を確認して、ページを再読み込みしてください。' : STOPPED);
  over(); stopAll(); settle(); renderMatches(); nothingMore();
}

async function start(file, force) {
  if (!file) return;
  if (!/\.(mp4|m4v|mov|mkv)$/i.test(file.name) && !/^video\/(mp4|quicktime|x-matroska|matroska)$/.test(file.type)) {
    TRIAL.badKind = (/\.(flv|ts|m2ts|mts|avi|wmv|webm)$/i.exec(file.name) || [0, 'other'])[1].toLowerCase();
    $('err').textContent = /\.(flv|ts|m2ts|mts|avi|wmv|webm)$/i.test(file.name) || /^video\//.test(file.type) ? 'この形式には対応していません。OBS の「ファイル」→「録画の再多重化」で mp4 に変換すると使える場合があります。' : 'mp4・mkv・mov の動画を選んでください';
    const said = $('err').textContent; if (S && !S.finished) setTimeout(() => { if ($('err').textContent === said && !TRIAL.error) $('err').textContent = ''; }, 8000);      // the other video goes on being read
    return;
  }
  WARN.lost = []; WARN.short = null; drawWarn();
  $('err').textContent = ''; $('again').hidden = true; $('status').hidden = false; $('status').classList.remove('over'); $('choose').textContent = '選び直す';
  if (videoURL) URL.revokeObjectURL(videoURL);
  videoURL = URL.createObjectURL(file);
  window.agcVideoFile = () => file;      // the viewer's export reads the video itself (viewer/export.js)
  const key = keyOf(file);
  TRIAL.t0 = now(); resetFirst();
  if (!force && KEEP) {
    let saved = null; try { saved = await DB.get(key); } catch (e) {}
    if (saved && !fresh(saved)) { saved = null; try { await DB.del(key); } catch (e) {} }
    if (saved && saved.done) {
      $('msg').textContent = '前回の結果'; $('eta').textContent = ''; $('bar').value = 1;
      $('again').hidden = false; $('reread').onclick = () => start(file, true);
      S = {matches: saved.matches, state: {}, finished: true}; saved.matches.forEach((m, k) => S.state[k + 1] = stateOf(m.error, saved.stops, k + 1));
      F.face = 'viewer'; renderMatches(); showViewer(saved.html, videoURL);
      TRIAL.done = true; TRIAL.fromSaved = true;
      return;
    }
  }
  stopAll(); if (CHECK) { CHECK.terminate(); CHECK = null; }
  const dp = $('dp').checked, limits = workerLimits();
  S = {run: {started: new Date().toISOString(), name: file.name, bytes: file.size, stages: [], marks: {}, limits, T: null, Ts: null, firstViewable: null,
             opts: {dp, hw: params.get('hw') || '', drop: params.get('drop') !== '0', wrap: params.get('wrap') || ''}},
       t0: now(), phase: 'load', scanAt: now(), cf: null, dec: '', pos: 0, count: 0, dp, sp: {u: 0, s: 0, len: 0, rest: 0}, endAt: null, bar: 0, still: false, looks: {n: 0, hit: 0}, matches: null, state: {}, stops: {}, fps: 30, workers: [], parts: [], shown: 0};
  S.listed = force === 'list';
  TRIAL.t0 = S.t0; TRIAL.stages = []; TRIAL.done = false; TRIAL.error = null; TRIAL.fvError = null; TRIAL.decoder = TRIAL.badKind = null; TRIAL.viewers = 0; TRIAL.fromSaved = false; TRIAL.bench = null; TRIAL.cfSamples = null;
  const old = viewerVideo(); if (old) old.pause();      // hidden, it would go on sounding
  $('viewer').hidden = true; $('viewer').classList.remove('load'); showVideo(); renderMatches(); update();
  const R = S.run, since = () => (now() - S.t0) / 1000;
  let videoSeen = null; const videoP = new Promise(ok => videoSeen = ok);
  const opts = {name: file.name, key: hashKey(key), death_places: dp, hw: params.get('hw') || '', drop: params.get('drop') !== '0', collect: params.get('collect') === '1',
                wrap: params.get('wrap') || '', prof: Number(params.get('prof')) || 0, flushGrace: Number(params.get('grace')) || 0, reuse: params.get('reuse') !== '0', early: params.get('early') !== '0',
                far: params.get('far') !== '0', grow: GROW, lazy: params.get('lazy') !== '0' && force !== 'list', la: params.has('la') ? Number(params.get('la')) : undefined};
  for (let k = 0; k < limits.spawn; k++) {
    const ready = WARMED.shift(); if (ready) R.warm_s = r1((now() - TRIAL.warmAt) / 1000);
    const w = {k, lp: {key: '', at: now(), open: 0}, w: ready || new Worker('worker.js?v=e258aa497a', {type: 'module'}), pending: new Map(), busy: false, stage: 'load', pos: 0, posAt: now(), state: '', grabs: 0, queue: [], cur: null, T: null};
    w.readyP = new Promise(ok => w.ready = ok);
    workers.push(w); S.workers.push(w);
    w.w.onerror = e => fail(String(e.message || e), 'worker ' + k + ': ' + String(e.message || e).slice(0, 380));
    w.w.onmessage = async (ev) => {
      const m = ev.data;
      if (S.finished && m.type !== 'result') return;
      if (m.type === 'log') { if (/^decoder: no picture/.test(m.text)) TRIAL.decoder = m.text.slice(31, 131); console.log(m.err ? '[py:err]' : '[py]', `[w${k}]`, m.text); return; }
      if (m.type === 'loadprog') { const key = m.bytes + '|' + m.step + '|' + m.failed; if (key !== w.lp.key) w.lp = {key, at: now(), open: m.open, failed: m.failed}; else { w.lp.open = m.open; w.lp.failed = m.failed; } return; }
      if (m.type === 'disk') { if (m.n !== S.disk) { S.disk = m.n; S.diskAt = now(); } return; }
      if (m.type === 'pos') { w.grabs = m.grabs || w.grabs; if (m.pos !== w.pos) w.posAt = now(); w.pos = m.pos; w.state = m.state || ''; if (w.stage === 'read' && w.cur && !m.aside && now() - w.cur.at > 1200) w.cur.pos = m.pos; return; }
      if (m.type === 'video') { if (!S.count) { S.fps = m.fps; S.count = m.count; S.vOff = m.vOff || 0; WARN.short = m.short ?? null; drawWarn(); Object.assign(R, {width: m.width, height: m.height, codec: m.codec, kind: m.kind}); videoSeen(); } return; }
      if (m.type === 'ready') { w.T = m.T; w.readyAt = since(); if (!R.warm_s) SPEED.keep({load: w.readyAt}); w.ready(); return; }
      if (m.type === 'stage') {
        TRIAL.stages.push({stage: m.stage, i: m.i, w: k, t: since()});
        R.stages.push({stage: m.stage, i: m.i, w: k, t: since(), grabs: m.grabs || 0});
        w.stage = m.stage; w.posAt = now(); if (m.pos != null) w.pos = m.pos; w.state = '';
        if (m.stage === 'read') { w.cur = {i: m.i, at: now(), n0: m.n0, n1: m.n1, pos: m.n0, readEnd: null}; S.n = m.n; S.state[m.i] = '解析中'; renderMatches(); }
        if (m.stage === 'post') SPEED.readDone(w, m.i);
        update(); return;
      }
      if (m.type === 'starts') { gotStarts(m.starts); return; }
      if (m.type === 'frames') { for (const o of workers) if (o !== w) o.w.postMessage(m); return; }      // the frames of a mkv or fragmented mp4, found by the first worker
      if (m.type === 'lazy') { S.lazy = m; return; }
      if (m.type === 'uneven') { wholeList(file, m.why); return; }
      if (m.type === 'lost') { WARN.lost.push([m.t0, m.t1]); drawWarn(); return; }      // a damaged place the decoder could not get through (worker.js lose)
      if (m.type === 'stop') { if (m.at.length || m.i) S.stops[m.i] = m.at; return; }      // (the area and the scan both say 0)
      if (m.type === 'again') { safe(() => { F.scenes[m.i] = {list: [], fixed: false}; R.readAgain = (R.readAgain || 0) + 1; renderMatches(); })(); return; }
      if (m.type === 'scene') { gotScene(m.scene); return; }
      if (m.type === 'matchdone') {              // a match is finished: its files go to the other workers, for their viewers
        for (const o of workers) if (o !== w) o.w.postMessage({type: 'peer', i: m.i, entry: m.entry, files: m.files});
        return;
      }
      if (m.type === 'viewer') {
        w.queue = w.queue.filter(i => i !== m.done);
        if (m.done) SPEED.matchDone(w, m.done);
        if (m.done) S.state[m.done] = stateOf(m.error, S.stops, m.done);
        if (m.error && !R.matchError) R.matchError = errorKind(m.error);
        fixScenes(m.done, m.scenes);
        if (m.early) S.state[m.early] = m.grow ? `解析中 (${clock(m.grow)} まで表示)` : isCut(S.stops, m.early) ? CUT + ' (最終処理中)' : '最終処理中';
        if (R.firstViewable == null && m.data.matches.length) { R.firstViewable = Math.round((now() - S.t0) / 100) / 10; S.endAt = null; }
        offerViewer(m.html, m); checkList(file);
        // viewers come from different workers: keep one only when it holds more of the finished matches than the one kept
        if (KEEP && m.covered.length > S.shown) {
          S.shown = m.covered.length;
          const done = m.covered.length === m.total;
          try { await DB.put(key, {key, name: file.name, html: m.html, matches: m.matches, stops: S.stops, total: m.total, done, ver: VERSION, savedAt: Date.now()}); } catch (e) { console.log('save failed', e); }
        }
        renderMatches(); update(); return;
      }
      if (m.type === 'result') { const f = w.pending.get(m.req); w.pending.delete(m.req); w.busy = false; w.posAt = now(); if (f) f(m.value); return; }
      if (m.type === 'error') fail(m.text, null, m.say, m.net);
    };
    w.w.postMessage({type: 'start', id: k, file, opts});
  }
  try {
    await orchestrate(file, opts, limits, videoP);
  } catch (e) { fail(String(e && e.stack || e)); }
}

// A mkv was begun from its table of key frames alone. The whole list of frames is made in the background once something can be seen; it says
// the same, or the recording is read again with the whole list (what comes out is what the whole list gives, in every case).
let CHECK = null;
function wholeList(file, why) { if (CHECK) { CHECK.terminate(); CHECK = null; } if (!S || S.finished === 'again') return; console.log('the frames are not as the table of key frames says (' + why + '): read again with the whole list'); S.finished = 'again'; start(file, 'list'); }
function checkList(file) {
  if (!S || !S.lazy || S.checked) return; const s = S;
  S.checked = new Promise(ok => {
    CHECK = new Worker('check.js?v=e258aa497a', {type: 'module'});
    CHECK.onmessage = e => { if (s !== S) return; CHECK.terminate(); CHECK = null; s.run.check = e.data; s.run.marks.checked = (now() - s.t0) / 1000; if (e.data.ok) ok(); else wholeList(file, e.data.why); };
    CHECK.onerror = e => { console.log('the list could not be checked: ' + e.message); ok(); };
    CHECK.postMessage({file, count: s.lazy.count, fps: s.lazy.fps, keys: s.lazy.keys});
  });
}

async function orchestrate(file, opts, limits, videoP) {
  const R = S.run, since = () => (now() - S.t0) / 1000, ws = workers;
  await videoP;
  // the workers this recording can use: one per 3 minutes of it, and no more than the limit
  const sec = S.count / S.fps, need = Math.max(1, Math.min(limits.spawn, Math.ceil(sec / 180)));
  while (ws.length > need) { const w = ws.pop(); w.w.terminate(); S.workers.pop(); }
  R.usedScan = ws.length;
  await ws[0].readyP;
  // where the game picture is (the first worker; the others are still starting up, or wait for it)
  R.marks.areaAt = since(); S.phase = 'area'; S.scanAt = now();
  const area = await ask(ws[0], 'detect_area', []);
  // with two workers or more, the first one reads the first match as soon as its start is known; the others go on looking (startAhead)
  const only = Number(params.get('only')) || 0;     // bench only (?only=3): one worker reads this match alone, nothing else
  S.ahead = {on: ws.length >= 2 && !only && params.get('ahead') !== '0' && params.get('stop') !== 'find', worker: ws[0], area};
  // the scan, in parts of at least a minute as in the product (scan_clock_parts), one part to a worker
  const fps = S.fps, n = S.count, step = Math.max(1, Math.round(fps));
  const parts = Math.min(ws.length, Math.floor(sec / SCAN_PART_SEC));
  R.marks.scanAt = since(); S.phase = 'scan'; S.scanAt = now(); R.parts = parts;
  let samples = null;
  // the coarse find first (looks every 5 s, reads once a second around the starts: scripts/coarsefind.py), the old scan when it cannot be used
  R.find = null;
  if (params.get('find') !== 'old') {
    try { R.find = await coarseFind(ws, area); } catch (e) { console.log('coarse find failed: ' + e); R.find = null; }
    if (R.find && R.find.ok) samples = null;
  }
  const coarse = !!(R.find && R.find.ok);
  if (!coarse && parts >= 2 && !S.ahead.read) {
    const cuts = []; for (let k = 0; k < parts; k++) cuts.push(Math.round(n / parts * k / step) * step); cuts.push(n);
    S.parts = []; for (let k = 0; k < parts; k++) S.parts.push({w: ws[k], i0: cuts[k], i1: cuts[k + 1], done: false});
    const found = await Promise.all(S.parts.map(async p => { await p.w.readyP; const r = await ask(p.w, 'scan_part', [p.i0, p.i1, area]); p.done = true; return r; }));
    if (found.every(f => f !== 'null')) samples = found;
    else { console.log('a part of the scan did not hold its frames: the whole recording is scanned in one go'); S.parts = []; }
  }
  if (!coarse && !samples) { const w = S.ahead.read ? ws[1] : ws[0]; await w.readyP; S.parts = [{w, i0: 0, i1: n, done: false}]; samples = [await ask(w, 'scan_whole', [area])]; S.parts[0].done = true; }
  const baseJson = await ask(coarse ? R.find.planner : S.ahead.read ? ws[1] : ws[0], 'find', [coarse ? 'coarse' : samples]), matches = JSON.parse(baseJson);      // baseJson goes on as it is (6.0 stays 6.0)
  R.marks.readAt = since();
  if (params.get('stop') === 'find') {           // bench only: the matches found, nothing read
    const a0 = await ask(ws[0], '_stats', [false]); TRIAL.T = a0.T;
    TRIAL.found = baseJson; S.phase = 'found'; S.finished = true; TRIAL.done = true; sendBench('done', {matches_found: matches.length}); stopAll(); return;
  }
  if (!matches.length) {
    S.phase = 'nomatch'; $('msg').textContent = isCut(S.stops, 0) ? CUT_SAY : '試合が見つかりませんでした'; over(); S.finished = true; TRIAL.done = true; sendBench('done', {matches_found: 0}); stopAll(); return;
  }
  S.matches = matches; S.n = matches.length; renderMatches(); if (F.starts) shownNow(() => mark('list'));
  // the workers that will read: no more than there are matches
  while (ws.length > (only ? 1 : matches.length)) { const w = ws.pop(); w.w.terminate(); S.workers.pop(); }
  R.usedRead = ws.length;
  await Promise.all(ws.map(w => w.readyP));
  const first = S.ahead.read ? ws[0] : null;
  const mine = only ? [[only]] : first ? shareAhead(matches, ws.length) : share(matches, ws.length);
  S.phase = 'read';
  ws.forEach((w, k) => { w.queue = mine[k].slice(); if (w !== first) w.cur = null; });
  if (first) {
    if (first.cur) first.cur.n1 = matches[0].end * fps;
    first.w.postMessage({type: 'plan', plan: JSON.stringify({base: baseJson, numbers: mine[0]})});
  }
  await Promise.all(ws.map((w, k) => w === first ? S.ahead.read : ask(w, 'read_matches', [JSON.stringify(mine[k]), baseJson, area])));
  // the last viewer may have been built before the last files had come in, and matches.json of the first worker lacks the
  // matches the others read last: build once more from the first worker, now that every file is in (0.3 s)
  await ask(ws[0], 'build', [0]);
  S.phase = 'collect';
  checkList(file); await S.checked;
  settle();      // a match that could be shown only while it was being read (its reading failed later)
  const answers = await Promise.all(ws.map(w => ask(w, '_stats', [opts.collect])));
  R.Ts = answers.map(a => a.T);
  const files = {};
  for (const a of answers.slice().reverse()) if (a.files) Object.assign(files, a.files);     // the first worker's last: it holds the final matches.json
  const T0 = answers[0].T;
  R.T = TRIAL.T = Object.assign({}, T0, {workers: answers.map((a, k) => Object.assign({}, a.T, {start: ws[k].T}))});
  TRIAL.files = opts.collect ? files : null;
  const sec2 = since(), mk = R.marks;
  S.finished = true; TRIAL.done = true; S.phase = 'done'; S.stuck = null;
  sendBench('done');
  console.log(`試合を探す ${Math.round(mk.readAt - mk.areaAt)} 秒　読む ${Math.round(sec2 - mk.readAt)} 秒　計 ${Math.round(sec2)} 秒`);
  $('msg').textContent = isCut(S.stops, 0) ? CUT_SAY : '解析完了'; over();
  $('eta').textContent = ''; $('bar').value = 1;
  if (S.matches && S.matches.length && Object.values(S.state).every(x => x === FAILED)) $('msg').textContent = '解析に失敗しました';
  if (R.matchError) $('err').textContent = /Not(Readable|Found)Error/.test(R.matchError) ? '動画を読み込めなくなりました。録画中の場合は、録画を止めてからもう一度選んでください。' : '解析に失敗した試合があります。ページを再読み込みしてやり直すと、直る場合があります。';
  listSaved(); mark('all'); nothingMore();
  stopAll();
}

// ---------------------------------------------------------------- coarse find
// The plan runs in the first worker (trial_glue.cf_step: coarsefind.find as it is). When it needs frames, they are read by all
// the workers: the jobs wait in one queue and each worker takes the next when it is free (one that is still starting joins
// when it is ready). The answers go back to the first worker, and the plan goes on. A job that cannot have its frame at its
// time ('null') sends the whole recording to the old scan.
const LOOKS_PER_JOB = Number(params.get('lookjob')) || 8, PIECE_SEC = 30;
// The looks from the start of the recording hold a clock: that is where match 1 is. The first worker leaves the looking to the others,
// reads once a second around it (the plan wants those too) and goes on to read the match (trial_glue.first_match, read_ahead).
function seeAhead(jobs, out) {
  const A = S.ahead, looks = [];
  for (let k = 0; k < jobs.length && out[k]; k++) for (const x of out[k].res) { looks.push(x); if (x[1] != null) { A.looks = looks; return; } }
}
async function startAhead() {
  const A = S.ahead, w = A.worker;
  const r = JSON.parse(await ask(w, 'first_match', [JSON.stringify(A.looks), A.area]));
  A.fine = r.fine;
  if (!r.m || S.finished) return;
  if (params.get('ahead') === 'again') r.m.start += 1;       // test only: the plan will say another start, so the match is read again
  S.matches = [Object.assign({}, r.m, {end: null})]; w.queue = [1];
  gotStarts([r.at]);
  A.read = ask(w, 'read_ahead', [JSON.stringify(r.m), A.area]);
}
// the matches shared out when match 1 is being read already by the first worker: the shortest of the others to the second, the rest as share()
function shareAhead(matches, nw) {
  const len = i => matches[i - 1].end - matches[i - 1].start, mine = Array.from({length: nw}, () => []), loads = mine.map(() => 0);
  const give = (k, i) => { mine[k].push(i); loads[k] += len(i); };
  const cur = S.workers[0].cur;
  give(0, 1); if (cur) loads[0] = Math.max(0, loads[0] - (now() - cur.at) / 1000 / PRIOR[S.dp ? 'on' : 'off']);
  const rest = matches.map((m, k) => k + 1).slice(1).sort((a, b) => len(a) - len(b));
  if (rest.length && nw > 1) give(1, rest.shift());
  for (const i of rest.reverse()) give(loads.indexOf(Math.min(...loads)), i);
  return mine.map((l, k) => k ? l.sort((a, b) => len(a) - len(b)) : [1].concat(l.slice(1).sort((a, b) => len(a) - len(b))));
}
// ?seek=0: as before. ?seek=only: test only (the jobs in order do not decide the first match, so the bet is all there is).
const SEEK = params.get('seek') === '0' ? 0 : params.get('seek') === 'only' ? 'only' : 1;
// A bet that match 1 is the first place with a clock, made only when the jobs in order have looked at the first SEEK_AFTER seconds of the recording
// and found no clock (a recording with a long lobby: a normal one has its match 1 before that, and then nothing here runs), and the recording is
// SEEK_REST more seconds at least. The first worker then looks every SEEK_SEC (a look of the plan, one frame each), going on from there. At the first
// clock c seen at t, the clock came on about (300 - c) s before (or (180 - c) when that is not where it was). The looks between the last one without a clock
// and this one are bisected for the place where the clock comes on, and match 1 is read from there (first_match is given the looks there: three before, the one
// with no clock, the one with; the same kind of looks as the jobs in order give). Whichever comes first, this or the jobs in order, decides.
// Not decided within SEEK_MAX looks of the bisecting, nothing on the way, or an error: the first worker goes back to its jobs. A bet that is wrong is caught by take_plan.
const SEEK_AFTER = 180, SEEK_REST = 240, SEEK_SEC = 60, SEEK_MAX = 8, SEEK_BEFORE = 3;
function seekDue(jobs, out) {         // the jobs in order have covered SEEK_AFTER seconds (their first looks, none of them with a clock)
  if (!SEEK || S.seek || S.ahead.looks || !S.ahead.on || !jobs.length || jobs[0].name !== 'cf_look') return 0;
  let k = 0; while (k < jobs.length && out[k]) k++;
  if (!k || jobs[k - 1].arg[jobs[k - 1].arg.length - 1] / S.fps < SEEK_AFTER) return 0;
  return k < jobs.length && S.count / S.fps >= SEEK_AFTER + SEEK_REST ? k : 0;
}
async function seekFirst(w, jobs, out, done, area) {
  const A = S.ahead, frames = jobs.flatMap(j => j.arg), fps = S.fps, sk = S.seek = {looks: 0, out: 'none', t0: r1((now() - S.t0) / 1000), after: 0}, got = {};
  const at = new Map(frames.map((f, i) => [f, i]));
  for (let k = 0; k < done; k++) for (const x of out[k].res) got[at.get(x[0])] = x;       // what the jobs in order have seen (no clock in it)
  const k0 = Object.keys(got).length;
  sk.after = r1(frames[k0 - 1] / fps);
  const gap = (frames[frames.length - 1] - frames[0]) / (frames.length - 1) / fps, stride = Math.max(2, Math.round(SEEK_SEC / gap));
  const look = async list => {
    list = list.filter(i => !got[i]);
    if (!list.length) return !A.looks;
    if (A.looks || S.finished) return false;
    const r = await ask(w, 'cf_look', [list.map(i => frames[i]), area]);
    if (r === 'null') return false;
    const res = JSON.parse(r).res; list.forEach((i, k) => { got[i] = res[k]; }); sk.looks += list.length;
    return !A.looks;
  };
  let hi = -1, lo = -1, prev = k0 - 1;
  for (let k = k0 + stride - 1; prev < frames.length - 1; k += stride) {
    const i = Math.min(k, frames.length - 1);
    if (!await look([i])) { sk.out = A.looks ? 'lost' : 'null'; return; }
    if (got[i][1] != null) { hi = i; lo = prev; break; }
    prev = i;
  }
  if (hi < 1) { sk.out = 'noclock'; return; }
  sk.hit = r1(frames[hi] / fps); sk.c = got[hi][1];
  let probes = 0;
  const t = frames[hi] / fps, c = got[hi][1];
  let s0 = t - (300 - c); if (c <= 180 && s0 < frames[lo] / fps) s0 = t - (180 - c);
  let guess = -1; for (let i = lo + 1; i < hi; i++) if (frames[i] / fps <= s0) guess = i;
  while (hi - lo > 1) {
    if (probes >= SEEK_MAX) { sk.out = 'undecided'; return; }
    let p = (lo + hi) >> 1;
    if (probes === 0 && guess > lo) p = guess; else if (probes === 1 && guess > lo && got[guess] && got[guess][1] == null && guess + 1 < hi) p = guess + 1;
    if (!await look([p])) { sk.out = A.looks ? 'lost' : 'null'; return; }
    probes++;
    if (got[p][1] != null) hi = p; else lo = p;
  }
  sk.probes = probes; sk.at = r1(frames[hi] / fps);
  const pre = []; for (let i = Math.max(0, lo - SEEK_BEFORE); i < lo; i++) pre.push(i);
  if (!await look(pre)) { sk.out = A.looks ? 'lost' : 'null'; return; }
  if (A.looks) { sk.out = 'lost'; return; }
  A.looks = pre.concat([lo, hi]).map(i => got[i]);
  sk.out = 'won'; sk.won_s = r1((now() - S.t0) / 1000);
}
async function runJobs(ws, jobs, area) {
  const out = new Array(jobs.length); let next = 0, off = false;       // off: one job could not have its frame, the others are not needed
  S.cf = {done: 0, total: jobs.length};
  await Promise.all(ws.map(async w => {
    await w.readyP;
    while (!off && next < jobs.length && !(S.ahead.looks && w === S.ahead.worker && !S.ahead.begun)) {
      if (w === S.ahead.worker && SEEK) {       // the bet (seekFirst), once the jobs in order have not found a clock in the first SEEK_AFTER seconds
        const d = seekDue(jobs, out);
        if (d) { try { await seekFirst(w, jobs, out, d, area); } catch (e) { console.log('seek failed: ' + e); if (S.seek) S.seek.out = 'error'; } continue; }
      }
      const k = next++, j = jobs[k];
      const r = await ask(w, j.name, [j.arg, area]);
      if (r === 'null') off = true;
      out[k] = r === 'null' ? null : Object.assign(JSON.parse(r), {w: w.k});
      S.cf.done++;
      if (j.name === 'cf_look' && out[k]) for (const x of out[k].res) { S.looks.n++; if (x[1] != null) S.looks.hit++; }
      if (S.ahead.on && !S.ahead.looks && j.name === 'cf_look' && out[k] && SEEK !== 'only') seeAhead(jobs, out);
    }
    if (S.ahead.looks && w === S.ahead.worker && !S.ahead.begun) { S.ahead.begun = true; S.ahead.start = startAhead(); }
  }));
  if (S.ahead.start) await S.ahead.start;
  return out;
}
async function coarseFind(ws, area) {
  const lead = params.has('lead') ? Number(params.get('lead')) : -1;
  const P = S.ahead.on ? ws[1] : ws[0]; await P.readyP;       // the plan is made there
  const t0 = now(), begin = await ask(P, 'cf_begin', [lead, params.get('look') === 'seek']);
  if (begin === 'null') return {ok: false, why: 'short'};
  const F = Object.assign({ok: false, rounds: [], plan_s: 0}, JSON.parse(begin));
  const fps = S.fps, piece = Math.round(PIECE_SEC * fps);
  let answers = {};
  while (true) {
    const tp = now(), r = JSON.parse(await ask(P, 'cf_step', [JSON.stringify(answers)]));
    F.plan_s += (now() - tp) / 1000;
    if (r.info) {
      Object.assign(F, r.info, {ok: true, wall_s: r1((now() - t0) / 1000)}); F.plan_s = Math.round(F.plan_s * 100) / 100;
      TRIAL.cfSamples = JSON.stringify(r.samples);
      Object.defineProperty(F, 'planner', {value: P, enumerable: false});       // it holds the samples; not for the record
      return F;
    }
    const jobs = [];
    if (r.need === 'look') for (let k = 0; k < r.frames.length; k += LOOKS_PER_JOB) jobs.push({name: 'cf_look', arg: r.frames.slice(k, k + LOOKS_PER_JOB)});
    else for (const [i0, i1] of r.spans) for (let a = i0; a <= i1; a += piece) jobs.push({name: 'cf_read', arg: [[a, Math.min(a + piece - 1, i1)]]});
    const tw = now(), got = await runJobs(ws.filter(w => !(S.ahead.read && w === S.ahead.worker)), jobs, area);
    const rd = {need: r.need, jobs: jobs.length, items: r.need === 'look' ? r.frames.length : r.spans.length, wall_s: r1((now() - tw) / 1000),
                work_s: 0, chunks: 0, resets: 0, grabs: 0, frames: 0, by_worker: {}};
    if (got.some(x => !x)) { F.why = 'frame time'; F.rounds.push(rd); return F; }
    answers = {[r.need === 'look' ? 'looks' : 'fine']: got.flatMap(x => x.res)};
    if (S.ahead.fine) { answers.fine = (answers.fine || []).concat(S.ahead.fine); S.ahead.fine = null; }
    for (const x of got) { rd.work_s += x.sec; rd.chunks += x.chunks; rd.resets += x.resets; rd.grabs += x.grabs; rd.frames += x.res.length;
                           rd.by_worker[x.w] = Math.round(((rd.by_worker[x.w] || 0) + x.sec) * 100) / 100; }
    rd.work_s = Math.round(rd.work_s * 100) / 100;
    F.rounds.push(rd);
  }
}

// ---------------------------------------------------------------- 「ご意見・ご感想」: a form in a new tab, with a few lines on how the run went
// The lines are made when the link is pressed and only put in the address of the form: the person sees them there and sends them, or
// not. Never in them: the file's name, a path, anything that was read from the video.
// 0.1.0: the first one given out. A fix adds one to the last number, something new or changed to the middle one. build.sh adds the mark of the files.
const VERSION = '0.1.0 (e258aa497a)';
const FORM = 'https://docs.google.com/forms/d/e/1FAIpQLScIEF0uRMYSOmHIEkOswvrOj1VxBQrlaLvVTR5zwuVwNUmPZA/viewform?usp=pp_url&entry.203854894=';
const STEP_WORD = {load: 'load', area: 'find screen', scan: 'find matches', find: 'find matches', read: 'read match', post: 'finish match', screens: 'stage and rule', viewer: 'make viewer', collect: 'collect', idle: 'wait'};
// what kind of error: its type, and the few words of others' that say why. Nothing else of the text.
function errorKind(text) {
  const t = String(text || ''), more = /\b(?:Not(?:Readable|Found)Error|EncodingError|OperationError|QuotaExceededError)\b|Insufficient memory|out of memory|MemoryError/i.exec(t), type = (/^(?:[A-Za-z_.]{1,50}(?:Error|Exception)|(?:cv2\.)?error)(?=:|$)/.exec(t) || ['?'])[0];
  return type + (more && more[0] !== type ? ` (${more[0]})` : '');
}
// the last line of an error: without the file's name (nor any word of it), paths (to the end of the line: a folder can have spaces),
// addresses, whatever stands in quotes and whatever is not plain ASCII (our errors are; names may not be)
const without = (t, x) => { const q = x.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&'); return t.replace(new RegExp(x.length > 2 ? q : `(?<![A-Za-z0-9])${q}(?![A-Za-z0-9])`, 'gi'), '…'); };      // a short word only where it stands alone
function shortError(text, name) {
  let t = String(text || '').split('\n').map(l => l.trim()).filter(l => l && !/^at /.test(l)).pop() || '';
  const stem = (name || '').replace(/\.[^.]*$/, '');
  for (const n of [name, stem]) if (n) for (const x of [n, encodeURI(n), encodeURIComponent(n)]) t = without(t, x);
  t = t.replace(/(^|[^A-Za-z])["'`「].*$/, '$1…').replace(/[a-z]+:\/\/\S+/gi, '…').replace(/(?:\b[A-Za-z]:[\\/]|\\\\|(^|[\s("'=])\/).*$/, '$1…').replace(/[\\/][^\s:,)]+/g, '…').replace(/\S+\.(?:mp4|m4v|mkv|mov)\b/gi, '…');
  for (const x of stem.split(/[^\p{L}\p{N}]+/u)) if (x) t = without(t, x);
  return t.replace(/[^\x20-\x7e…]+/g, '…').replace(/…(?:[\s_-]*…)+/g, '…').slice(0, 160);
}
function runNote() {
  const out = ['Version: ' + VERSION], s = S, R = s && s.run, k = TRIAL.marks || {}, sec = x => x == null ? '-' : `${Math.round(x)}s`;
  if (!s && LAST) return ('Status: Crash (last run)\n' + LAST.replace('\nStatus: ', '\nBefore: ')).slice(0, 800);
  if (!s) { out.push('Status: ' + (!CAN ? 'Unsupported browser' : TRIAL.badKind ? 'Unsupported file' : 'Ready'));
    if (!CAN) out.push('Reason: ' + (TRIAL.form ? `${TRIAL.form} frames` : typeof VideoDecoder === 'undefined' ? 'no VideoDecoder' : 'no JSPI')); else if (TRIAL.badKind) out.push('Reason: ' + TRIAL.badKind); }
  else if (!R) out.push('Status: Saved result');
  else {
    const w = (s.workers || []).filter(x => x.stage !== 'idle').map(x => STEP_WORD[x.stage] || x.stage), at = [...new Set(w)].join(', ') || STEP_WORD[s.phase] || s.phase;
    out.push('Status: ' + (TRIAL.error ? 'Stop' : s.phase === 'nomatch' ? 'No match' : s.finished ? 'Done' : s.stuck ? 'Stuck' : 'Running'));
    if (TRIAL.error || !s.finished) out.push('Step: ' + at);
    if (TRIAL.error) { out.push('Error: ' + shortError(TRIAL.error, R.name)); const why = errorKind(TRIAL.error.split('\n').filter(l => l.trim() && !/^\s*at /.test(l)).pop()); if (why.includes('(')) out.push('Error type: ' + why); }
    if (R.matchError) out.push('Match error: ' + R.matchError);
    if (R.stuck) out.push(`Stuck at: ${STEP_WORD[R.stuck.stage] || R.stuck.stage}, frame ${R.stuck.pos}, ${R.stuck.sec}s${R.stuck.state ? ', ' + R.stuck.state : ''}`);
    const slow = (s.workers || []).filter(w => !w.T); if (slow.length && s.phase !== 'done') out.push('Loading: ' + slow.map(w => `worker ${w.k + 1} ${w.lp.key || '-'}`).join(', '));
    out.push(`Time: video ${sec(k.video)}, scene ${sec(k.scene)}, viewer ${sec(k.viewer ?? R.firstViewable)}, all ${sec(k.all)}` + (s.finished ? '' : `, now ${sec((now() - s.t0) / 1000)}`));
    if (s.count) out.push(`Video: ${clock(s.count / s.fps)}, ${R.width}x${R.height}, ${Math.round(s.fps * 100) / 100} fps, ${R.codec || '?'}${R.kind ? ', ' + R.kind : ''}`);
    if (R.bytes) out.push(`Size: ${(R.bytes / 1e9).toFixed(1)} GB`);
    if (TRIAL.fvError) out.push('Playback: failed');
    if (s.matches) { const bad = Object.values(s.state).filter(x => x === FAILED).length; out.push(`Matches: ${s.matches.length}` + (bad ? ` (${bad} failed)` : '')); }
    const cut = Object.keys(s.stops || {}).filter(i => isCut(s.stops, i)).map(i => `${i === '0' ? 'search' : 'match ' + i} at frame ${s.stops[i][0]}`);
    if (cut.length) out.push('Cut off: ' + cut.join(', '));
    if (TRIAL.decoder) out.push('Decoder: ' + TRIAL.decoder);
    out.push(`Workers: ${R.usedRead || R.usedScan || R.limits.spawn}`);
  }
  out.push(`Cores: ${navigator.hardwareConcurrency || '?'}`, `Memory: ${navigator.deviceMemory ? navigator.deviceMemory + ' GB' : '?'}`, 'Browser: ' + navigator.userAgent.replace(/^Mozilla\/5\.0 |AppleWebKit\/\S+ \(KHTML, like Gecko\) /g, ''));
  return out.join('\n').slice(0, 800);
}
// The viewer in the iframe has a link of its own (#fb, no note in its address): the same is put there. Listened for on its document,
// so it holds when the matches are changed inside it; each page that is loaded into the iframe gets it.
function noteLink(doc) {
  for (const t of ['pointerdown', 'keydown', 'click', 'auxclick'])
    doc.addEventListener(t, e => {
      const a = e.target.closest && e.target.closest('#fb'); if (!a) return;
      let n = ''; try { n = runNote(); } catch (x) { n = 'Version: ' + VERSION; } a.href = FORM + encodeURIComponent(n);
    }, true);
}
noteLink(document);
$('viewer').addEventListener('load', () => { const d = $('viewer').contentDocument; if (d) { noteLink(d); chooseIn(d); } });
// The open viewer covers the page: its 「選び直す」 chooses a video to read, and one can be dropped on it, as on the page.
function chooseIn(doc) {
  doc.addEventListener('click', e => { if (e.target.closest && e.target.closest('#pickVideo')) { e.preventDefault(); e.stopPropagation(); $('file').click(); } }, true);
  doc.addEventListener('dragover', e => e.preventDefault());
  doc.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && CAN) start(f); });
}
// A tab that dies (no memory left) can say nothing: while reading, the same lines are kept for this tab only (sessionStorage), and taken away
// when the reading ends or the page is left in the usual way. Still there when the page opens: it died, and the lines can be sent then.
const KEPT = 'agc-note';
let LAST = null;
try { LAST = sessionStorage.getItem(KEPT); sessionStorage.removeItem(KEPT); } catch (e) { /* storage off */ }
if (LAST) $('err').textContent = '前回は途中でページが落ちたようです。もう一度動画を選んでください。';
const dropNote = () => { try { sessionStorage.removeItem(KEPT); } catch (e) { /* storage off */ } };
let keptAt = 0;
setInterval(() => {
  const none = !!S && S.phase === 'nomatch';      // a video with no match in it is not an error
  const bad = !CAN || !!TRIAL.error || (!S && !!(LAST || TRIAL.badKind)) || !!(S && ((none && isCut(S.stops, 0)) || S.stuck || Object.values(S.state || {}).includes(FAILED)));
  $('fb').classList.toggle('bad', bad); $('fb').classList.toggle('big', bad || !!(S && S.finished && !none));
  const say = bad ? '文句を言う' : 'ご意見・ご感想';
  safe(() => { const a = $('viewer').contentDocument, b = a && a.getElementById('fb'); if (b) { if (b.textContent !== say) b.textContent = say; b.style.cssText = bad ? 'background:#d3293a;border-color:#d3293a;color:#fff;font-weight:700' : ''; } })();
  if ($('fb').textContent !== say) $('fb').textContent = say;
  if (!S || !S.run || S.finished) { if (keptAt) { keptAt = 0; dropNote(); } }
  else if (!keptAt || now() - keptAt > 3000) { keptAt = now(); try { sessionStorage.setItem(KEPT, runNote()); } catch (e) { /* storage off, or nothing to say yet */ } }
}, 500);
addEventListener('pagehide', dropNote);
addEventListener('beforeunload', e => { if (S && S.run && !S.finished) e.preventDefault(); });      // while reading, the browser asks first: leaving throws it all away

// What reading cannot do without: the video decoder of the page, Python waiting for it (JSPI), and pictures as I420 or NV12 (Firefox 162 gives
// BGRX). Said when the page opens, not after a video was chosen. The last is asked of one small gray H.264 picture; only a picture that comes
// out in another form is a no (no picture, or one with no form, says little about the real video: worker.js pickDecoder looks at that one).
let CAN = typeof VideoDecoder !== 'undefined' && typeof VideoFrame !== 'undefined' && 'Suspending' in WebAssembly;
function cannot() { CAN = false; coolDown(); $('err').textContent = 'このブラウザには対応していません。PC 版の最新の Chrome か Edge で開いてください。'; $('pick').hidden = true; }
async function onePicture() {
  const data = Uint8Array.from(atob('AAAAAWdNQA3cFB+wEQAAAwABAAADADwPFCuAAAAAAWjuDyyAAAABZYiEBL/+963fgTaBWu6Vzi0y6uUND1R9pSmeLZIAGQFi9RBFUhvHPKgScAAAqAUmywEJlNeLCSczgQ=='), c => c.charCodeAt(0));
  let form = null;
  const d = new VideoDecoder({output: f => { form = f.format; f.close(); }, error: () => {}});
  try { d.configure({codec: 'avc1.4d400d', codedWidth: 320, codedHeight: 240}); d.decode(new EncodedVideoChunk({type: 'key', timestamp: 0, data})); await d.flush(); d.close(); } catch (e) {}
  return form;
}
if (!CAN) cannot();
else {
  if (params.get('warm') !== '0') fetchAhead();
  onePicture().then(form => { TRIAL.form = form; if (form && form !== 'I420' && form !== 'NV12' && !S) { console.log('frames come as ' + form); cannot(); } });
}
$('file').addEventListener('click', () => { $('file').value = ''; warmUp(); });      // emptied: the same file chosen again is a change, too
$('choose').onclick = () => $('file').click();
$('file').onchange = e => start(e.target.files[0]);
const pick = $('pick');
document.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) warmUp(); });
for (const t of ['dragenter', 'dragover']) document.addEventListener(t, e => { e.preventDefault(); pick.classList.add('over'); });
for (const t of ['dragleave', 'drop']) document.addEventListener(t, e => { e.preventDefault(); pick.classList.remove('over'); });
document.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f && CAN) start(f); });
listSaved();
