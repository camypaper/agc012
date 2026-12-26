// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// What a video holds, for whoever shows it or keeps it: the matches in it (findMatches), and what is read of them (createAnalyzer).
// What can be called and what comes out is in analyzer.d.ts, and only that is promised; how it goes, and why it is cut this way, in docs/how-it-works.md.
// Outside of this file nothing knows of the workers, their steps or how far each is; in it, nothing knows of the page.
'use strict';
/** @import {End, GameEvent, MatchRange, MatchResult, Message, Of, Options, Probe, Scene, Status, Type, Video} from './analyzer' */
const Analysis = (() => {
const now = () => performance.now(), secs = (/** @type {number} */ at) => (now() - at) / 1000, r1 = (/** @type {number} */ x) => Math.round(x * 10) / 10;
// an error as text, with its name and words: Firefox's stack is without them (worker.js has the same)
const errorText = (/** @type {{name?: string, message?: string, stack?: string}} */ e) => {
  const t = String(e && e.stack || e), m = e && e.message;
  return m && !t.includes(m) ? `${/^[\w.]*(Error|Exception):/.test(m) ? '' : `${e.name}: `}${m}\n${t}` : t;
};

// ---------------------------------------------------------------- the types of what is inside (what is given out: analyzer.d.ts). CI checks them (tsconfig.json)
/**
 * @typedef {{grow?: number[], early?: boolean, lazy?: boolean, soft?: boolean, workers?: number, pause?: number, stall?: number, still?: number, finish?: number, loadidle?: number, collect?: boolean, find?: string, lead?: number, look?: string, lookjob?: number}} Tune
 * @typedef {{fps: number, count: number, vOff: number, width: number, height: number, codec: string, kind: string}} Info
 * @typedef {{count: number, fps: number, keys: number[]}} Lazy
 * @typedef {{m: MatchRange, at: number, n0: number, pos: number, readEnd: number | null}} Current      the match a worker is on
 * @typedef {{k: number, w: Worker, T: {start_ms?: number} | null, pending: Map<number, (value: unknown) => void>, busy: boolean, lp: {key: string, at: number, open: number, failed?: number}, stage: string, pos: number, posAt: number, saidAt: number, state: string, queue: MatchRange[], cur: Current | null, done: Told['done'] | null, readyP: Promise<void>, ready: () => void, readyAt?: number}} Member
 * @typedef {{file: Video, rec: Rec, job: Task | null, dead: boolean, ws: Member[], at: number, warm: boolean, heardAt: number, disk: number | null, diskAt: number | null, seen: Promise<void>, videoSeen: () => void}} Crew
 * @typedef {{need: string, jobs: number, items: number, wall_s: number, work_s: number, chunks: number, resets: number, grabs: number, frames: number, by_worker: Record<number, number>}} Round
 * @typedef {{ok: boolean, why?: string, rounds?: Round[], plan_s?: number, wall_s?: number}} Coarse      how the coarse find went
 * @typedef {{sec: number, chunks: number, resets: number, grabs: number, res: unknown[], w: number}} Looked
 * @typedef {{T: object, files: Record<string, string> | null}} Answer      of _stats
 * @typedef {{t0: number, started: string, info: Info | null, lazy: Lazy | null, checked: boolean, short: number | null, unfinished: boolean, lost: [number, number][], stops: Record<string, number[]>, stages: {stage: string, i?: number, w: number, t: number, grabs: number}[], marks: {areaAt?: number, scanAt?: number, readAt?: number, checked?: number},
 *   limits: ReturnType<typeof workerLimits> | null, find: Coarse | null, parts: number, gpuLost: {why: string, pos: number | null, at: number, done: number[]}[] | null, usedScan: number | null, usedRead: number | null, warm_s: number | null, stuck: {stage: string, pos: number, state: string, sec: number} | null,
 *   error: string | null, matchError: string | null, decoder: string | null, check: {ok: boolean, why?: string} | null, Ts: object[] | null, T: object | null, files: Record<string, string> | null, ws: Member[], sp: {u: number, s: number, len: number, rest: number}, cfSamples?: string}} Run      what the last job was like
 * @typedef {Run & {losses: number, row: number, cap: number, ready: boolean, whole: boolean}} Rec
 * @typedef {{at: number, count: number, parts: {w: Member, i0: number, i1: number, done: boolean}[], jobs: {done: number, total: number} | null}} Scan
 * @typedef {{file: Video, asked: Options, base: string, tune: Tune, rec: Rec, work: (j: Task) => Promise<void>, ended: (m: End, found?: MatchRange[]) => void, c: Crew | null, timer: number | null, wait: number | null, over: boolean, step: Status['step'], at: number, endAt: number | null, done: number, status: Status,
 *   scan?: Scan | null, matches?: MatchRange[], read?: Set<number>, subs?: [readonly Type[], (m: Message) => void][], out?: Message[], telling?: boolean, started?: boolean, viewed?: boolean, framed?: boolean, checked?: Promise<void> | null, checker?: Worker | null}} Task      a job: a finder or an analyzer
 * @typedef {{begin: {match: number, n0: number}, step: {match: number, step: string}, event: {match: number, event: GameEvent, scene?: Scene}, done: {match: number, error?: string, signs_error?: string, entry: string, files: Record<string, string>, stops: number[]},
 *   view: {match: number, final: boolean, data: string | null, weapons: string[], pictures: Record<string, string>, sec?: number, over?: boolean, scenes?: Scene[], stops?: number[]}, over: {match: number}, back: {match: number}}} Told      what trial_glue.send gives, by its type
 * @typedef {{log: {text: string, err?: boolean}, loadprog: {bytes: number, step: string, failed: number, open: number}, disk: {n: number}, pos: {pos: number, state?: string, aside?: boolean}, video: Info & {short?: number | null, unfinished?: boolean}, ready: {T: {start_ms: number}},
 *   stage: {stage: string, i?: number, pos?: number, grabs?: number}, frames: object, lazy: Lazy, lost: {t0: number, t1: number}, stop: {at: number[]}, message: {message: {type: keyof Told, match: number}, pos?: number, grabs?: number}, result: {req: number, value: unknown},
 *   uneven: {why: string}, gpulost: {why: string, pos?: number}, error: {text: string, say?: string, net?: boolean, gpu?: boolean}}} Posts      what worker.js posts, by its type
 * @typedef {{read: number, rest: number}} Speed      s per unit of reading, s of the rest per s of match
 * @typedef {{load?: number, dp?: Speed, no?: Speed}} Speeds
 */

// ---------------------------------------------------------------- how many workers
// Every worker is its own Pyodide (about 0.4 GB of memory, 3-4 s to start) with one Python thread and its own decoder.
// The count is the smallest of these, and at least 1:
//   cores: one worker per 3 cores (a worker's Python takes one, its decoder and the page about as much again; the rest is left to the PC's own use)
//   memory: one worker per 2 GB of the device's memory when the browser tells it (navigator.deviceMemory)
//   CAP: 4, and 6 from 16 cores on (39 min of 1080p60, 7 matches, on 16 cores, all in software: 4: 401 s, 6: 342 s; with the unused frames left out 6: 280 s, 8: 283 s); 3 where the browser does not tell its memory (Firefox: 3 workers took 3.3 GB)
//   file: one per 3 minutes of recording (the shortest match is 3 minutes: more could never be used)
// and, once the matches are found, no more than there are matches. forced (?workers=N) sets it by hand (bench).
const CORES_PER_WORKER = 3, GB_PER_WORKER = 2, SCAN_PART_SEC = 60;
/** @param {number} [forced] */
function workerLimits(forced) {
  const cores = navigator.hardwareConcurrency || 2, mem = /** @type {Navigator & {deviceMemory?: number}} */ (navigator).deviceMemory || null;
  const byCores = Math.max(1, Math.floor(cores / CORES_PER_WORKER)), byMem = mem ? Math.max(1, Math.floor(mem / GB_PER_WORKER)) : null;
  const top = !mem ? 3 : cores >= 16 ? 6 : 4, cap = Math.min(top, cores >= 16 ? top : byCores, byMem || top);
  return {cores, mem, forced: forced || 0, by_cores: byCores, by_mem: byMem, cap, spawn: Math.min(forced || 0, 8) || cap};
}
const grows = (/** @type {Video} */ file) => 'grows' in file;      // still being recorded: how fast it is read says nothing of this PC
const lengthOf = (/** @type {MatchRange} */ m) => m.end - m.start;
// the matches shared out so that every worker has about the same length of recording to read (the longest first, each to the one with
// the least so far); each worker reads its own from the shortest, so that something can be looked at as early as possible
/** @param {MatchRange[]} matches @param {number} nw */
function share(matches, nw) {
  const loads = Array.from({length: nw}, () => 0), mine = Array.from({length: nw}, () => /** @type {MatchRange[]} */ ([]));
  for (const m of matches.slice().sort((a, b) => lengthOf(b) - lengthOf(a))) { const k = loads.indexOf(Math.min(...loads)); mine[k].push(m); loads[k] += lengthOf(m); }
  return mine.map(l => l.sort((a, b) => lengthOf(a) - lengthOf(b)));
}

// ---------------------------------------------------------------- what is known of a video
// It outlives a job, for as long as the File is there. First what the next job has to know, or it would run into the same thing again:
//   losses: how often the decoder was lost, row: of them without a match finished in between, cap: how many workers may still read (0: as many as there are),
//   ready: a worker could read it at least once, whole: its table of key frames is not right, the list of all its frames is to be made.
// Then what the last run was like, for report() and the measuring.
/** @type {WeakMap<Video, Rec>} */
const RECS = new WeakMap();
/** @returns {Run} */
const newRun = () => ({t0: now(), started: new Date().toISOString(), info: null, lazy: null, checked: false, short: null, unfinished: false, lost: [], stops: {}, stages: [], marks: {}, limits: null, find: null, parts: 0, gpuLost: null,
  usedScan: null, usedRead: null, warm_s: null, stuck: null, error: null, matchError: null, decoder: null, check: null, Ts: null, T: null, files: null, ws: [], sp: {u: 0, s: 0, len: 0, rest: 0}});
/** @param {Video} file */
function recOf(file) {
  let rec = RECS.get(file);
  if (!rec) RECS.set(file, rec = Object.assign({losses: 0, row: 0, cap: 0, ready: false, whole: false}, newRun()));
  return rec;
}

// ---------------------------------------------------------------- before a video is chosen
// Pyodide's files are fetched when the page opens (only fetched: they are in the browser's cache when a worker asks). The workers
// start when the person is about to choose. Not used after a while: they are let go, and a job makes its own.
const WARM_KEEP_MS = 5 * 60 * 1000;
const AHEAD = ['worker.js?v=8489b5a36d', 'demux.js?v=8489b5a36d', 'fardecoder.js?v=8489b5a36d', 'grow_video.js?v=8489b5a36d', 'startpython.js?v=8489b5a36d', 'py.zip?v=8489b5a36d'];    // build.sh: worker.js and every file it leads to
const PYV = '?v=3230a7bd51';      // build.sh: the mark ?v=.. of the Pyodide files (not of the .whl: their names carry the version)
/** @type {Worker[]} */
let WARMED = [];
/** @type {number | null} */
let warmEnd = null;
let warmAt = 0;
async function fetchAhead() {
  const dir = 'pyodide/', get = (/** @type {string} */ u) => fetch(u, {priority: 'low'}).then(r => r.arrayBuffer());      // the same URLs as pyodide.mjs reads, so that these fetches are the ones it uses
  try {
    const lock = (await (await fetch(dir + 'pyodide-lock.json' + PYV)).json()).packages, want = new Set(), add = (/** @type {string} */ n) => { if (lock[n] && !want.has(n)) { want.add(n); (lock[n].depends || []).forEach(add); } };
    add('numpy'); add('opencv-python');
    await Promise.allSettled([...AHEAD, ...['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', ...[...want].map(n => lock[n].file_name)].map(f => dir + f + (f.endsWith('.whl') ? '' : PYV))].map(get));
  } catch (e) { console.log('not fetched ahead: ' + e); }       // the worker fetches them itself
}
function coolDown() { for (const w of WARMED.splice(0)) w.terminate(); clearTimeout(warmEnd); }
/** @param {Tune} [tune] */
function warmUp(tune) {
  clearTimeout(warmEnd); warmEnd = setTimeout(coolDown, WARM_KEEP_MS);
  if (WARMED.length) return;
  for (let k = 0; k < workerLimits(tune && tune.workers).spawn; k++) {
    const w = new Worker('worker.js?v=8489b5a36d', {type: 'module'}), drop = () => { if (WARMED.includes(w)) { WARMED = WARMED.filter(x => x !== w); w.terminate(); } };
    w.onerror = drop; w.onmessage = e => { if (e.data.type === 'error' || (e.data.type === 'loadprog' && e.data.failed)) { console.log('warm: ' + (e.data.text || 'a request failed')); drop(); } };
    w.postMessage({type: 'warm'}); WARMED.push(w);
  }
  warmAt = now();
}

// ---------------------------------------------------------------- the workers of a video (a crew)
// A crew works for one job at a time (c.job). The finder's is kept for a moment when it is done (HELD), with all it has loaded: an analyzer of the
// same File takes it over. That only saves time: an analyzer that finds none makes its own.
const HOLD_MS = 30 * 1000;
/** @type {{c: Crew, from: Task, timer: number} | null} */
let HELD = null;            // from: the finder's job
function letGo() { if (HELD) { const c = HELD.c; clearTimeout(HELD.timer); HELD = null; dismiss(c); } }
/** @param {Crew} c @param {Task} from */
function hold(c, from) { letGo(); c.job = null; HELD = {c, from, timer: setTimeout(letGo, HOLD_MS)}; }
/** @param {Video} file */
function takeHeld(file) {
  if (!HELD || HELD.c.file !== file) { letGo(); return null; }
  const c = HELD.c; clearTimeout(HELD.timer); HELD = null; return c;
}
/** @param {Crew} c */
function dismiss(c) { c.dead = true; for (const w of c.ws) w.w.terminate(); }
/** @param {Crew} c @param {number} n */
function keep(c, n) { while (c.ws.length > n) c.ws.pop().w.terminate(); }       // the first n of them
/** @param {Video} file @param {object} opts @param {number} n @param {string} base */
function crewOf(file, opts, n, base) {
  const c = /** @type {Crew} */ ({file, rec: recOf(file), job: null, dead: false, ws: [], at: now(), warm: false, heardAt: now(), disk: null, diskAt: null});
  c.seen = new Promise(ok => c.videoSeen = ok);
  for (let k = 0; k < n; k++) {
    const ready = WARMED.shift(); if (ready) { c.warm = true; c.rec.warm_s = r1(secs(warmAt)); }
    const w = /** @type {Member} */ ({k, w: ready || new Worker(base + 'worker.js?v=8489b5a36d', {type: 'module'}), T: null, pending: new Map(), busy: false, lp: {key: '', at: now(), open: 0}, stage: 'load', pos: 0, posAt: now(), saidAt: now(), state: '', queue: [], cur: null, done: null});
    w.readyP = new Promise(ok => w.ready = ok);
    c.ws.push(w);
    // an error event with no message before the worker said anything of its work: its script (or one it imports) was not fetched
    w.w.onerror = e => { if (!c.dead) trouble(c, j => fail(j, String(e.message || 'the worker did not load'), !e.message && w.stage === 'load' ? 'network' : 'other')); };
    w.w.onmessage = ev => {
      if (c.dead) return;
      c.heardAt = w.saidAt = now();
      /** @type {(c: Crew, w: Member, m: object) => void} */ (HEAR[/** @type {keyof Posts} */ (ev.data.type)])(c, w, ev.data);
      if (c.job && ev.data.type !== 'log') look(c.job);
    };
    if (grows(file)) { const port = file.connect(); w.w.postMessage({type: 'start', id: k, port, opts}, [port]); }
    else w.w.postMessage({type: 'start', id: k, file, opts});
  }
  c.rec.ws = c.ws;
  return c;
}
/** @type {Promise<never>} */
const never = new Promise(() => {});
// ask worker w to run trial_glue.name(*args); the answer comes back as its result, or never, when the crew is gone
let reqSeq = 0;
/** @template [T=string] @param {Crew} c @param {Member} w @param {string} name @param {unknown[]} args @returns {Promise<T>} */
function ask(c, w, name, args) {
  if (c.dead) return never;
  return new Promise(ok => { const req = ++reqSeq; w.pending.set(req, ok); w.busy = name !== '_stats' && name !== 'find'; w.posAt = now(); w.w.postMessage({type: 'call', req, name, args}); });
}
// something that ends the work of a crew. While nobody has it, it is only let go: whoever takes up the video makes another, and hears of it there
/** @param {Crew} c @param {(j: Task) => void} what */
function trouble(c, what) { if (c.job) what(c.job); else letGo(); }
/** @param {Crew} c @param {Member} w @param {string} stage @param {number | undefined} i @param {{pos?: number, grabs?: number}} at */
function stageOf(c, w, stage, i, at) {
  c.rec.stages.push({stage, i, w: w.k, t: secs(c.rec.t0), grabs: at.grabs || 0});
  w.stage = stage; w.posAt = now(); if (at.pos != null) w.pos = at.pos; w.state = '';
}
/** @type {{[K in keyof Posts]: (c: Crew, w: Member, m: Posts[K]) => void}} */
const HEAR = {      // worker.js post
  log(c, w, m) { if (/^decoder: no picture/.test(m.text)) c.rec.decoder = m.text.slice(31, 131); console.log(m.err ? '[py:err]' : '[py]', `[w${w.k}]`, m.text); },
  loadprog(_c, w, m) { const key = m.bytes + '|' + m.step + '|' + m.failed; if (key !== w.lp.key) w.lp = {key, at: now(), open: m.open, failed: m.failed}; else { w.lp.open = m.open; w.lp.failed = m.failed; } },
  disk(c, _w, m) { if (m.n !== c.disk) { c.disk = m.n; c.diskAt = now(); } },
  pos(_c, w, m) { if (m.pos !== w.pos) w.posAt = now(); w.pos = m.pos; w.state = m.state || ''; if (w.stage === 'read' && w.cur && !m.aside && now() - w.cur.at > 1200) w.cur.pos = m.pos; },
  video(c, _w, m) { if (!c.rec.info) { c.rec.info = {fps: m.fps, count: m.count, vOff: m.vOff || 0, width: m.width, height: m.height, codec: m.codec, kind: m.kind}; c.rec.short = m.short ?? null; c.rec.unfinished = !!m.unfinished; } c.videoSeen(); },
  ready(c, w, m) { c.rec.ready = true; w.T = m.T; w.readyAt = secs(c.rec.t0); if (!c.warm) keepSpeed({load: secs(c.at)}); w.ready(); },
  stage(c, w, m) { stageOf(c, w, m.stage, m.i, m); },
  frames(c, w, m) { for (const o of c.ws) if (o !== w) o.w.postMessage(m); },      // the frames of a mkv or fragmented mp4, found by the first worker
  lazy(c, _w, m) { c.rec.lazy = m; },
  lost(c, _w, m) { c.rec.lost.push([m.t0, m.t1]); },      // a damaged place the decoder could not get through (worker.js lose)
  stop(c, _w, m) { if (m.at.length) c.rec.stops[0] = m.at; },      // (the area and the scan both say it)
  message(c, w, m) { if (c.job) /** @type {(j: Task, w: Member, m: object, step: (name: string) => void) => void} */ (READ[m.message.type])(c.job, w, m.message, name => stageOf(c, w, name, m.message.match, m)); },
  result(_c, w, m) { const f = w.pending.get(m.req); w.pending.delete(m.req); w.busy = false; w.posAt = now(); if (f) f(m.value); },
  uneven(c, _w, m) { trouble(c, j => uneven(j, m.why)); },
  gpulost(c, _w, m) { trouble(c, j => decoderLost(j, m)); },
  error(c, _w, m) {      // gpu: no decoder gave a picture (worker.js pickDecoder); one did before, here or in the probe
    trouble(c, j => m.gpu && (c.rec.losses || PROBE && PROBE.any.copy) ? decoderLost(j, m) : fail(j, m.text, m.say ? 'video' : m.net ? 'network' : 'other', m.say));
  },
};

// ---------------------------------------------------------------- a job: what a finder and an analyzer have in common
// It runs (work) until it ends. When the decoder is lost it waits a little and works again, with another crew.
const GROW = [30, 90];      // a match is shown after these seconds of it (analyzer/analyzer.py)
const hashKey = (/** @type {string} */ s) => { let h1 = 0x811c9dc5, h2 = 0x01000193; for (const c of s) { h1 = Math.imul(h1 ^ c.charCodeAt(0), 16777619); h2 = Math.imul(h2 + c.charCodeAt(0), 2246822519); }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(2); };
/** @type {WeakMap<object, Task>} */
const JOBS = new WeakMap();      // what is given out -> its job
/** @param {Video} file @param {Options | undefined} options @param {Task['work']} work @param {Task['ended']} ended @returns {Task} */
function newJob(file, options, work, ended) {
  const {tune, workers, base = '', ...asked} = options || {};
  return {file, asked, base, tune: Object.assign({grow: GROW, early: true, lazy: true}, workers && {workers}, tune), rec: recOf(file), work, ended, c: null, timer: null, wait: null, over: false,
          step: 'loading', at: now(), endAt: null, done: 0, status: Object.freeze({step: 'loading', done: 0, secondsToView: null, secondsLeft: null, pace: 'normal', gaps: [], unfinished: false, partial: false})};
}
/** @template {object} T @param {Task} j @param {T} more */
function outside(j, more) {
  const o = /** @type {T & import('./analyzer').Job} */ (Object.freeze(Object.defineProperty({stop: () => stop(j), report: () => report(j), measured: () => measured(j), ...more}, 'status', {get: () => j.status, enumerable: true})));
  JOBS.set(o, j); return o;
}
// What the measuring takes of a run (app.js benchRecord and TRIAL, the page that collects matches), as it is when asked for. Not to be changed
/** @param {Task} j */
function measured(j) {
  const {started, info, limits, usedScan, usedRead, parts, stages, marks, check, whole, warm_s, stops, find, cfSamples = null, error, T, Ts, files} = j.rec;
  return {started, step: j.step, info, limits, usedScan, usedRead, parts, stages, marks, lazy: !!j.rec.lazy, check, whole, warm_s, stops, find, cfSamples, error, T, Ts, files,
          workers: j.rec.ws.map(w => ({k: w.k, pos: w.pos, readyAt: w.readyAt, startMs: w.T && w.T.start_ms}))};
}
// bench only (?stop=find): the first worker's times, from the finder that found matches
async function workerStats(/** @type {Task} */ j) { const c = j.c; return (await /** @type {Promise<Answer>} */ (ask(c, c.ws[0], '_stats', [false]))).T; }
/** @param {Task} j @param {number} n */
function crewFor(j, n) {
  const {rec, tune, file} = j;
  // soft: software gives frames with no picture here (the probe): the worker does not count on it (worker.js GPU_ONLY)
  /** @type {Record<string, unknown>} */
  const opts = {...tune, ...j.asked, name: file.name, key: hashKey(`${file.name}|${file.size}|${/** @type {Video & {lastModified?: number}} */ (file).lastModified}`), lazy: tune.lazy && !rec.whole,
                soft: tune.soft !== false && !(PROBE && PROBE.soft.frame && !PROBE.soft.copy), retry: rec.losses};
  if (rec.losses) opts.la = 0;      // after a lost decoder: no more decoders than needed
  return crewOf(file, opts, Math.max(1, Math.min(rec.cap || Infinity, n)), j.base);
}
/** @param {Task} j */
async function run(j) {
  j.step = 'loading'; j.at = now();
  if (!j.timer) j.timer = setInterval(() => look(j), 500);
  try { await j.work(j); } catch (e) { fail(j, errorText(e), 'other'); }
}
/** @param {Task} j @param {End} m @param {MatchRange[]} [result] */
function end(j, m, result) {
  if (j.over) return;
  j.over = true; j.endAt = now(); clearInterval(j.timer); clearTimeout(j.wait);
  if (j.checker) j.checker.terminate();
  if (j.c && j.c.job === j) dismiss(j.c);
  const all = m.how === 'finished' ? 0 : null;
  j.status = Object.freeze({...j.status, step: 'ended', done: all === 0 ? 1 : j.done, secondsToView: all, secondsLeft: all, pace: 'normal', ...missing(j.rec)});
  j.ended(m, result);
}
/** @param {Task} j */
function stop(j) { if (j.over && HELD && HELD.from === j) letGo(); end(j, {how: 'stopped'}); }
/** @param {Task} j @param {string} text @param {End['kind']} kind @param {string} [say] */
function fail(j, text, kind, say) {
  if (j.over) return;
  console.log('stopped: ' + text); j.rec.error = text;
  end(j, {how: 'failed', kind, reason: shortError(text, j.file.name), ...(say && {say})});
}
// The graphics card's decoder stopped for this page (worker.js gpuGone; only where there is no software decoder to go to). All the workers are
// let go, because the number cannot be brought down while their decoders are open, and after a while fewer of them read what is not finished.
// Three times with no match finished in between: the job ends, and what goes on with the video later starts from a new count.
/** @param {Task} j @param {{why?: string, text?: string, say?: string, pos?: number}} m */
function decoderLost(j, m) {
  const {rec, c} = j, why = m.why || m.text;
  rec.losses++; rec.row++;
  (rec.gpuLost = rec.gpuLost || []).push({why, pos: m.pos ?? null, at: secs(rec.t0), done: [...(j.read || [])]});
  console.log(`decoder lost (${rec.losses}): ${why}`);
  rec.cap = rec.losses === 1 ? Math.min(c.ws.length, 2) : 1;
  dismiss(c);
  if (rec.row >= 3) { rec.row = 0; if (rec.ready) end(j, {how: 'failed', kind: 'decoder', reason: shortError(why, j.file.name)}); else fail(j, why, m.say ? 'video' : 'other', m.say); return; }
  j.step = 'waiting';
  j.wait = setTimeout(() => run(j), (j.tune.pause ?? (rec.losses === 1 ? 3 : 10)) * 1000);
  look(j); emit(j, {type: 'waiting', reason: shortError(why, j.file.name)});
}
// A mkv was begun from its table of key frames alone, and the table is not right: it is read with the list of all its frames (what comes out is what
// that gives, in every case). The matches themselves may be others then, so an analyzer can only end.
/** @param {Task} j @param {string} why */
function uneven(j, why) {
  console.log('the frames are not as the table of key frames says (' + why + '): read again with the whole list');
  j.rec.whole = true;
  if (j.matches) { end(j, {how: 'restart'}); return; }
  dismiss(j.c); Object.assign(j.rec, newRun()); run(j);
}

// ---------------------------------------------------------------- how it goes
const STILL_SEC = 15, STALL_SEC = 30;                     // no new frame for this long: nothing can be said of the time left; .. for this long: it has stopped
const WATCHED = ['area', 'scan', 'read'];                 // the steps that take a new frame every moment
const FINISH_SEC = 180;                                   // no such step is under way (the last steps) and no worker says anything for this long: stopped too
// Loading (Pyodide, numpy, opencv, py.zip) is given up when nothing more has come in for 5 min, in any worker that is not ready. Not sooner: on a slow
// line (4 Mbps) the big files come one after another, and what is waited for here can be on its way to another worker or to fetchAhead.
// Worker 2 and up wait for the first to walk through the file (c.diskAt); while others still read, one that is missing stops nobody.
// A request that failed while no other is open: what waits for it may wait for ever (Pyodide's own wasm), so that is given up after 20 s.
const LOAD_IDLE = 300, LOAD_FAILED = 20, LOAD_SLOW = 25;
/** @param {Task} j @param {Crew} c */
function loadStalled(j, c) {
  if (j.step !== 'loading' && c.ws.some(w => w.busy)) return false;
  const idle = j.tune.loadidle || LOAD_IDLE;
  return c.ws.some(w => !w.T && secs(Math.max(w.lp.at, c.diskAt ?? w.lp.at)) > (w.lp.failed > 0 && !w.lp.open ? Math.min(LOAD_FAILED, idle) : idle));
}
/** @type {(rec: Rec) => Pick<Status, 'gaps' | 'unfinished' | 'partial'>} */
const missing = rec => ({gaps: [...rec.lost, ...(rec.short == null ? [] : /** @type {Status['gaps']} */ ([[rec.short, null]]))], unfinished: rec.unfinished, partial: !!(rec.stops[0] && rec.stops[0].length)});
// Every half second and after what a worker said: is it still moving, and how long will it take. The page only reads the answer.
/** @param {Task} j */
function look(j) {
  if (j.over) return;
  const {rec, tune} = j, c = j.c && !j.c.dead ? j.c : null;
  /** @type {Status['pace']} */
  let pace = 'normal';
  if (c) {
    if (loadStalled(j, c)) { fail(j, 'load stalled', 'network'); return; }
    // Frames are the sign of life while matches are looked for or read. With several workers it is the one that has been still the longest that
    // counts. Where none is watched (the last steps), only silence tells.
    let still = 0, stale = null, watched = false;
    for (const w of c.ws) if (w.busy && WATCHED.includes(w.stage)) { watched = true; if (w.state === 'waiting for the video') w.posAt = now(); const x = secs(w.posAt); if (x > still) { still = x; stale = w; } }
    const silent = !watched && j.step !== 'loading' ? secs(c.heardAt) : 0, first = c.ws[0];
    if (still > (tune.stall || STALL_SEC)) { pace = 'stuck'; rec.stuck = {stage: stale.stage, pos: stale.pos || 0, state: stale.state, sec: Math.round(still)}; }
    else if (silent > (tune.finish || FINISH_SEC)) { pace = 'stuck'; rec.stuck = {stage: j.step, pos: 0, state: '', sec: Math.round(silent)}; }
    else if (still > (tune.still || STILL_SEC)) pace = 'still';
    else if (j.step === 'loading' && secs(j.at) > LOAD_SLOW && first && !first.T && first.lp.open > 0) pace = 'slow';
  }
  const moving = c && (pace === 'normal' || pace === 'slow'), r = moving && !grows(j.file) ? speedNow(j, c) : null;
  if (c && j.matches) j.done = Math.max(j.done, readSoFar(j, c));
  j.status = Object.freeze({step: j.step, done: j.done, secondsToView: j.viewed ? 0 : r && firstLeft(j, c, r), secondsLeft: r && allLeft(j, c, r), pace, ...missing(rec)});
}

// ---------------------------------------------------------------- time left
// It is said only from how fast this PC has read: in this run, and before that in its last runs (a few numbers
// kept in localStorage: SPEED). With neither, no time is said. The work is counted in "s of match": reading a match costs its length and
// START more, spread over its first RAMP seconds (its colours, weapons and icons are found there); what comes after the reading
// costs REST of the reading per s, until one match has been through it.
const START = 25, RAMP = 30, REST = 0.75, VIEW = 7, FIRST_REST = 0.35;      // VIEW: one view while reading. FIRST_REST: the part of the rest before a match is shown
const units = (/** @type {number} */ p) => p + START * Math.min(1, p / RAMP);
const SPEED_KEY = 'splat-trial-speed', speedOf = (/** @type {Task} */ j) => j.asked.death_places ? 'dp' : 'no';
/** @type {Speeds | null} */
let SPEED = null;
try { SPEED = JSON.parse(localStorage.getItem(SPEED_KEY)); } catch (e) { /* storage off */ }
/** @param {Speeds} o */
function keepSpeed(o) {
  SPEED = Object.assign({}, SPEED, o);
  try { localStorage.setItem(SPEED_KEY, JSON.stringify(SPEED)); } catch (e) { /* storage off */ }
}
const into = (/** @type {Task} */ j, /** @type {Member} */ w) => Math.max(0, Math.min(lengthOf(w.cur.m), (w.cur.pos - w.cur.n0) / j.rec.info.fps));      // s of match read
/** @param {Task} j @param {Member} w */
function readDone(j, w) {
  if (!w.cur || w.cur.readEnd != null) return;
  w.cur.readEnd = now(); const p = into(j, w); if (p > RAMP) { j.rec.sp.u += units(p); j.rec.sp.s += secs(w.cur.at); }
}
/** @param {Task} j @param {Member} w */
function matchDone(j, w) {
  if (!w.cur || w.cur.readEnd == null || grows(j.file)) return;
  j.rec.sp.len += lengthOf(w.cur.m); j.rec.sp.rest += secs(w.cur.readEnd);
  const r = speedNow(j, j.c); if (r) keepSpeed({[speedOf(j)]: {read: r.read, rest: r.rest}});
}
/** s per unit of reading, s of the rest per s of match; null: nothing is known of this PC yet. @param {Task} j @param {Crew} c */
function speedNow(j, c) {
  const sp = j.rec.sp, m = SPEED && SPEED[speedOf(j)] || null; let {u, s} = sp;
  for (const w of c.ws) if (w.stage === 'read' && w.cur && w.cur.readEnd == null) { const p = into(j, w); if (p >= 3) { u += units(p); s += secs(w.cur.at); } }
  if (m) { u += 30; s += 30 * m.read; }
  if (!u) return null;
  const read = s / u, q = m ? m.rest : read * REST * (j.asked.death_places ? 2 : 1), n = 150;
  return {read, rest: (sp.rest + n * q) / (sp.len + n)};
}
const reading = (/** @type {Member} */ w) => w.cur && w.queue[0] === w.cur.m;
// what is left of the looking for matches, by how much of it is done. null: too little to tell
/** @param {Scan} scan */
function scanLeft({at, count, parts, jobs}) {
  const f = parts.length ? parts.reduce((s, p) => s + (p.done ? p.i1 - p.i0 : Math.max(0, Math.min(p.i1 - p.i0, p.w.pos - p.i0))), 0) / count : jobs ? jobs.done / Math.max(1, jobs.total) : 0;
  return f > 0.03 ? secs(at) / f * (1 - f) : null;
}
// until something can be looked at: the first view of whichever worker gets there first. While nobody reads yet: what is left of the
// loading (as long as it took the last time) and of the looking for matches, and then the beginning of a match like any other
const LOAD_SEC = 5, LOAD_WARM = 0.5, FIND_SEC = 10;      // s, where nothing better is known
/** @param {Task} j @param {Crew} c @param {Speed} r */
function firstLeft(j, c, r) {
  const g = j.tune.grow ? j.tune.grow[0] : 0;
  const l = c.ws.filter(reading).map(w => {
    const {m, readEnd} = w.cur, len = lengthOf(m), after = len * r.rest * FIRST_REST;
    if (readEnd != null) return Math.max(1, after - secs(readEnd));
    const p = into(j, w), lead = Math.max(0, m.clock_at - m.start);
    return g && p < lead + g + 5 ? Math.max(0, units(lead + g) - units(p)) * r.read + VIEW * r.read : (units(len) - units(p)) * r.read + after;
  });
  if (l.length) return Math.min(...l);
  if (j.step === 'finishing') return null;
  const load = c.ws.some(w => w.T) ? 0 : Math.max(0.5, (c.warm ? LOAD_WARM : SPEED && SPEED.load || LOAD_SEC) - secs(c.at)), scan = j.matches ? 0 : j.scan && scanLeft(j.scan) || FIND_SEC;
  return load + scan + (g ? units(g + 6) + VIEW : units(200)) * r.read + (g ? 0 : 200 * r.rest * FIRST_REST);
}
// until everything is there: the worker with the most left, of the match it is on and of those queued behind it
/** @param {Task} j @param {Crew} c @param {Speed} r */
function allLeft(j, c, r) {
  if (j.step === 'finishing') return 1;
  if (j.step !== 'reading') return null;
  return Math.max(2, ...c.ws.map(w => w.queue.reduce((s, m) => {
    const len = lengthOf(m), on = reading(w) && w.cur.m === m;
    if (on && w.cur.readEnd != null) return s + Math.max(3, len * r.rest - secs(w.cur.readEnd));
    return s + (units(len) - (on ? units(into(j, w)) : 0)) * r.read + len * r.rest;
  }, 0))) + 1;
}
/** @param {Task} j @param {Crew} c */
function readSoFar(j, c) {
  const all = j.matches.reduce((s, m) => s + lengthOf(m), 0);
  return all ? Math.min(1, (j.matches.reduce((s, m) => s + (j.read.has(m.n) ? lengthOf(m) : 0), 0) + c.ws.reduce((s, w) => s + (reading(w) ? into(j, w) : 0), 0)) / all) : 0;
}

// ---------------------------------------------------------------- looking for the matches
/** @param {Video} file @param {Options} [options] */
function findMatches(file, options) {
  /** @type {(found: MatchRange[]) => void} */ let ok;
  /** @type {(end: End) => void} */ let no;
  const matches = /** @type {Promise<MatchRange[]>} */ (new Promise((a, b) => { ok = a; no = b; }));
  matches.catch(() => {});      // that it was stopped need not be looked at
  letGo();
  const j = newJob(file, options, find, (m, found) => { if (m.how === 'finished') ok(found); else no(m); });
  Object.assign(j.rec, newRun());
  run(j);
  return outside(j, {matches, workerStats: () => workerStats(j)});
}
/** @param {Task} j */
async function find(j) {
  const {rec, tune} = j, limits = rec.limits = workerLimits(tune.workers), c = j.c = crewFor(j, limits.spawn), ws = c.ws, since = () => secs(rec.t0);
  c.job = j; j.scan = null; look(j);
  await c.seen;
  // the workers this recording can use: one per 3 minutes of it, and no more than the limit
  const n = rec.info.count, fps = rec.info.fps, sec = n / fps;
  keep(c, Math.max(1, Math.min(limits.spawn, Math.ceil(sec / 180))));
  rec.usedScan = ws.length;
  await ws[0].readyP;
  // where the game picture is (the first worker; the others are still starting up, or wait for it)
  rec.marks.areaAt = since(); j.step = 'finding'; const scan = j.scan = /** @type {Scan} */ ({at: now(), count: n, parts: [], jobs: null});      // for the time left (scanLeft)
  const area = await ask(c, ws[0], 'detect_area', []);
  // the scan, in parts of at least a minute as in the product (scan_clock_parts), one part to a worker
  const step = Math.max(1, Math.round(fps)), parts = Math.min(ws.length, Math.floor(sec / SCAN_PART_SEC));
  rec.marks.scanAt = since(); rec.parts = parts; scan.at = now();
  /** @type {'coarse' | string[] | null} */
  let samples = null;
  // the coarse find first (looks every 5 s, reads once a second around the starts: analyzer/coarsefind.py), the old scan when it cannot be used
  if (tune.find !== 'old') try { rec.find = await coarseFind(j, c, area); } catch (e) { console.log('coarse find failed: ' + e); }
  if (rec.find && rec.find.ok) samples = 'coarse';
  else if (parts >= 2) {
    const cuts = /** @type {number[]} */ ([]); for (let k = 0; k < parts; k++) cuts.push(Math.round(n / parts * k / step) * step); cuts.push(n);
    scan.parts = ws.slice(0, parts).map((w, k) => ({w, i0: cuts[k], i1: cuts[k + 1], done: false}));
    const found = await Promise.all(scan.parts.map(async p => { await p.w.readyP; const r = await ask(c, p.w, 'scan_part', [p.i0, p.i1, area]); p.done = true; return r; }));
    if (found.every(f => f !== 'null')) samples = found;
    else console.log('a part of the scan did not hold its frames: the whole recording is scanned in one go');
  }
  if (!samples) { const p = {w: ws[0], i0: 0, i1: n, done: false}; scan.parts = [p]; samples = [await ask(c, ws[0], 'scan_whole', [area])]; p.done = true; }
  const found = /** @type {Omit<MatchRange, 'n' | 'area' | 'offset'>[]} */ (JSON.parse(await ask(c, ws[0], 'find', [samples]))), offset = rec.info.vOff;
  rec.marks.readAt = since();
  if (j.over) return;
  if (found.length) hold(c, j);      // nothing to read: nobody will take it over
  end(j, {how: 'finished'}, found.map((m, k) => ({n: k + 1, ...m, area: JSON.parse(area), offset})));
}
// The plan runs in the first worker (trial_glue.cf_step: coarsefind.find as it is). When it needs frames, they are read by all
// the workers: the jobs wait in one queue and each worker takes the next when it is free (one that is still starting joins
// when it is ready). The answers go back to the first worker, and the plan goes on. A job that cannot have its frame at its
// time ('null') sends the whole recording to the old scan.
const LOOKS_PER_JOB = 8, PIECE_SEC = 30;
/** @param {Crew} c @param {{name: string, arg: unknown}[]} jobs @param {string} area @param {Scan} scan */
async function runJobs(c, jobs, area, scan) {
  const out = /** @type {Looked[]} */ (new Array(jobs.length)), count = scan.jobs = {done: 0, total: jobs.length}; let next = 0, off = false;       // off: one job could not have its frame, the others are not needed
  await Promise.all(c.ws.map(async w => {
    await w.readyP;
    while (!off && next < jobs.length) {
      const k = next++, r = await ask(c, w, jobs[k].name, [jobs[k].arg, area]);
      count.done++; if (r === 'null') off = true;
      out[k] = r === 'null' ? null : Object.assign(JSON.parse(r), {w: w.k});
    }
  }));
  return out;
}
/** @param {Task} j @param {Crew} c @param {string} area @returns {Promise<Coarse>} */
async function coarseFind(j, c, area) {
  const {rec, tune} = j, P = c.ws[0], per = tune.lookjob || LOOKS_PER_JOB;       // P: the plan is made there
  const t0 = now(), begin = await ask(c, P, 'cf_begin', [tune.lead ?? -1, tune.look === 'seek']);
  if (begin === 'null') return {ok: false, why: 'short'};
  const F = /** @type {Coarse} */ (Object.assign({ok: false, rounds: [], plan_s: 0}, JSON.parse(begin))), piece = Math.round(PIECE_SEC * rec.info.fps);
  let answers = {};
  while (true) {
    const tp = now(), r = JSON.parse(await ask(c, P, 'cf_step', [JSON.stringify(answers)]));
    F.plan_s += secs(tp);
    if (r.off) { F.why = r.off; return F; }       // the plan cannot go on: the old scan
    if (r.info) { rec.cfSamples = JSON.stringify(r.samples); return Object.assign(F, r.info, {ok: true, wall_s: r1(secs(t0)), plan_s: Math.round(F.plan_s * 100) / 100}); }
    const jobs = [];
    if (r.need === 'look') for (let k = 0; k < r.frames.length; k += per) jobs.push({name: 'cf_look', arg: r.frames.slice(k, k + per)});
    else for (const [i0, i1] of r.spans) for (let a = i0; a <= i1; a += piece) jobs.push({name: 'cf_read', arg: [[a, Math.min(a + piece - 1, i1)]]});
    const tw = now(), got = await runJobs(c, jobs, area, j.scan);
    /** @type {Round} */
    const rd = {need: r.need, jobs: jobs.length, items: r.need === 'look' ? r.frames.length : r.spans.length, wall_s: r1(secs(tw)),
                work_s: 0, chunks: 0, resets: 0, grabs: 0, frames: 0, by_worker: {}};
    if (got.some(x => !x)) { F.why = 'frame time'; F.rounds.push(rd); return F; }
    answers = {[r.need === 'look' ? 'looks' : 'fine']: got.flatMap(x => x.res)};
    for (const x of got) { rd.work_s += x.sec; rd.chunks += x.chunks; rd.resets += x.resets; rd.grabs += x.grabs; rd.frames += x.res.length;
                           rd.by_worker[x.w] = Math.round(((rd.by_worker[x.w] || 0) + x.sec) * 100) / 100; }
    rd.work_s = Math.round(rd.work_s * 100) / 100;
    F.rounds.push(rd);
  }
}

// ---------------------------------------------------------------- reading them
const TYPES = ['frame', 'begin', 'event', 'view', 'over', 'back', 'done', 'waiting', 'end'];
/** @param {Video} file @param {readonly MatchRange[]} matches @param {Options} [options] */
function createAnalyzer(file, matches, options) {
  const j = newJob(file, options, read, m => emit(j, {type: 'end', ...m}));
  // read: the numbers of the finished ones. subs: [types, take]. out: what is on its way to them
  Object.assign(j, {matches: matches.slice(), read: new Set(), subs: [], out: [], telling: false, started: false, viewed: false, framed: false, checked: null, checker: null});
  return outside(j, {
    /** @template {Type} T @param {readonly T[]} types @param {(m: Of<T>) => void} take */
    subscribe(types, take) {
      if (j.started) throw new Error('subscribe before start');
      for (const t of types) if (!TYPES.includes(t)) throw new Error('no such message: ' + t);
      j.subs.push([types.slice(), take]);
    },
    start() {
      if (j.started) throw new Error('started already');
      j.started = true;
      if (j.over) return;
      if (!j.matches.length) end(j, {how: 'finished'}); else run(j);
    },
    soFar() { if (j.c) for (const w of j.c.ws) w.w.postMessage({type: 'soFar'}); },
  });
}
// One message after another: what a receiver sets off (stop()) comes after what is already on its way. So `done` and its view are
// never torn apart, and nothing comes after `end`: when it is put here, the job is over, and nothing is put here any more.
/** @param {Task} j @param {Message[]} messages */
function emit(j, ...messages) {
  if (!j.subs) return;      // a finder: nobody can listen
  j.out.push(...messages);
  if (j.telling) return;
  j.telling = true;
  for (let m; (m = j.out.shift());) for (const [types, take] of j.subs) if (types.includes(m.type)) try { take(m); } catch (e) { console.log(`a receiver of '${m.type}' failed: ` + errorText(e)); }
  j.telling = false;
}
const wants = (/** @type {Task} */ j, /** @type {Type} */ type) => j.subs.some(([types]) => types.includes(type));
/** @param {Task} j */
async function read(j) {
  const {rec, tune} = j, rest = j.matches.filter(m => !j.read.has(m.n));
  rec.limits = rec.limits || workerLimits(tune.workers);
  const c = j.c = takeHeld(j.file) || crewFor(j, Math.min(rec.limits.spawn, rest.length)), ws = c.ws;
  c.job = j; keep(c, Math.max(1, rest.length)); rec.usedRead = ws.length;
  share(rest, ws.length).forEach((l, k) => { ws[k].queue = l; ws[k].cur = null; });
  if (!ws.every(w => w.T)) { look(j); await Promise.all(ws.map(w => w.readyP)); }      // those of the finder are ready: nothing is loading
  j.step = 'reading'; look(j);
  if (wants(j, 'frame') && !j.framed) { const data = await ask(c, ws[0], 'frame', []); j.framed = true; emit(j, {type: 'frame', data}); }
  await Promise.all(ws.map(w => ask(c, w, 'read_matches', [JSON.stringify(w.queue), JSON.stringify({...j.asked, view: wants(j, 'view')})])));
  j.step = 'finishing';
  checkList(j); await j.checked;
  /** @type {Answer[]} */
  const answers = await Promise.all(ws.map(w => /** @type {Promise<Answer>} */ (ask(c, w, '_stats', [!!tune.collect]))));      // for the measuring
  rec.Ts = answers.map(a => a.T); rec.T = Object.assign({}, rec.Ts[0], {workers: answers.map((a, k) => Object.assign({}, a.T, {start: ws[k].T}))});
  rec.files = Object.assign({}, ...answers.map(a => a.files));
  end(j, {how: 'finished'});
}
// what a worker says of the matches while it reads them: the messages of analyzer/analyzer.py, with what trial_glue.send puts in
/** @type {{[K in keyof Told]: (j: Task, w: Member, m: Told[K], step: (name: string) => void) => void}} */
const READ = {
  begin(j, w, m, step) {
    step('read'); delete j.rec.stops[m.match];
    w.cur = {m: j.matches.find(x => x.n === m.match), at: now(), n0: m.n0, pos: m.n0, readEnd: null};
    emit(j, {type: 'begin', match: m.match});
  },
  step(j, w, m, step) { step(m.step); if (m.step === 'post') readDone(j, w); },
  event(j, _w, m) { emit(j, {type: 'event', match: m.match, event: m.event, ...(m.scene && {scene: m.scene})}); },
  over(j, _w, m) { emit(j, {type: 'over', match: m.match}); },
  back(j, _w, m) { emit(j, {type: 'back', match: m.match}); },
  done(j, w, m, step) { if (m.error || !wants(j, 'view')) finished(j, w, m, null, step); else w.done = m; },      // a match is not finished without its view, which follows
  view(j, w, m, step) {
    if (m.final) { const d = w.done; w.done = null; finished(j, w, d, m, step); return; }
    if (m.stops) j.rec.stops[m.match] = m.stops;
    emit(j, viewOf(j, m)); checkList(j);
  },
};
const isCut = (/** @type {Rec} */ rec, /** @type {number | string} */ i) => !!(rec.stops[i] && rec.stops[i].length);
/** @param {Task} j @param {Told['view']} told @returns {Message} */
function viewOf(j, {match, final, data, weapons, pictures, sec, over, scenes}) {
  if (data != null) j.viewed = true;
  return {type: 'view', match, final, view: {data, weapons, pictures, sec: sec ?? null, scenes: scenes ?? null, partial: isCut(j.rec, match), ...(over && {over})}};
}
/** @param {Task} j @param {Member} w @param {Told['done']} m @param {Told['view'] | null} view @param {(name: string) => void} step */
function finished(j, w, m, view, step) {
  const i = m.match, rec = j.rec;
  step('viewer'); rec.row = 0; rec.stops[i] = m.stops; j.read.add(i);
  matchDone(j, w); w.queue = w.queue.filter(x => x.n !== i);
  const error = m.error && errorKind(m.error), signsError = m.signs_error && shortError(m.signs_error, j.file.name).slice(0, 80);
  if (error && !rec.matchError) rec.matchError = error;
  emit(j, {type: 'done', match: i, result: {...(error && {error}), ...(signsError && {signsError}), partial: isCut(rec, i), entry: m.entry, files: m.files}}, ...(view ? [viewOf(j, view)] : []));
  checkList(j);
}
// The whole list of the frames of a mkv that was begun from its table of key frames is made in the background, once something can be seen. It says
// the same as the table, or all is read again (uneven): `finished` does not come before that is known.
/** @param {Task} j */
function checkList(j) {
  const {rec} = j; if (j.over || !rec.lazy || rec.checked || j.checked) return;
  j.checked = new Promise(ok => {
    const k = j.checker = new Worker(j.base + 'check.js?v=8489b5a36d', {type: 'module'});
    k.onmessage = e => { if (j.over) return; k.terminate(); rec.check = e.data; rec.marks.checked = secs(rec.t0); if (e.data.ok) { rec.checked = true; ok(); } else uneven(j, e.data.why); };
    k.onerror = e => { console.log('the list could not be checked: ' + e.message); ok(); };
    k.postMessage({file: j.file, count: rec.lazy.count, fps: rec.lazy.fps, keys: rec.lazy.keys});
  });
}

// matches.json (every match; one that was not read, as it was found) and the files of each match, as the program on the PC writes them
/** @param {readonly MatchRange[]} matches @param {Record<number, MatchResult>} results */
function resultFiles(matches, results) {
  const plain = (/** @type {string} */ t) => t.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const entry = (/** @type {MatchRange} */ {n, clock_at, seen_until, area, offset, ...m}) => results[n] ? results[n].entry : JSON.stringify(m, null, 1);
  /** @type {Record<string, string>} */
  const files = {'matches.json': '[\n ' + matches.map(m => entry(m).replace(/\n/g, '\n ')).join(',\n ') + '\n]'};
  for (const g of Object.values(results)) for (const [k, t] of Object.entries(g.files)) files[k] = plain(t);
  return files;
}

// ---------------------------------------------------------------- the lines for a report
// Made from what is known when they are asked for; nothing is written down for them on the way. Never in them: the file's name, a path, anything
// that was read from the video.
/** @type {Record<string, string>} */
const STEP_WORD = {load: 'load', area: 'find screen', scan: 'find matches', find: 'find matches', read: 'read match', post: 'finish match', screens: 'stage and rule', viewer: 'make viewer', idle: 'wait',
                   loading: 'load', finding: 'find matches', reading: 'read match', finishing: 'collect', waiting: 'wait'};
// what kind of error: its type, and the few words of others' that say why. Nothing else of the text.
/** @param {string} text */
function errorKind(text) {
  const t = String(text || ''), more = /\b(?:Not(?:Readable|Found)Error|EncodingError|OperationError|QuotaExceededError)\b|Insufficient memory|out of memory|MemoryError/i.exec(t), type = (/^(?:[A-Za-z_.]{1,50}(?:Error|Exception)|(?:cv2\.)?error)(?=:|$)/.exec(t) || ['?'])[0];
  return type + (more && more[0] !== type ? ` (${more[0]})` : '');
}
// a line of a stack, not of an error's words: `at f (url:1:2)` (Chromium); `f@url:1:2`, `@url:wasm-function[5]:0x1f`, `@debugger eval code:1:938` (Firefox)
const isStackLine = (/** @type {string} */ l) => /^at |@(?:[a-z][a-z+.-]*:\/\/|blob:|debugger eval code).*(?::\d+:\d+|:0x[0-9a-f]+)$/.test(l.trim());
// the last line of an error: without the file's name (nor any word of it), paths (to the end of the line: a folder can have spaces),
// addresses, whatever stands in quotes and whatever is not plain ASCII (our errors are; names may not be)
const without = (/** @type {string} */ t, /** @type {string} */ x) => { const q = x.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&'); return t.replace(new RegExp(x.length > 2 ? q : `(?<![A-Za-z0-9])${q}(?![A-Za-z0-9])`, 'gi'), '…'); };      // a short word only where it stands alone
/** @param {string} text @param {string} [name] */
function shortError(text, name) {
  let t = String(text || '').split('\n').map(l => l.trim()).filter(l => l && !isStackLine(l)).pop() || '';
  const stem = (name || '').replace(/\.[^.]*$/, '');
  for (const n of [name, stem]) if (n) for (const x of [n, encodeURI(n), encodeURIComponent(n)]) t = without(t, x);
  t = t.replace(/(^|[^A-Za-z])["'`「].*$/, '$1…').replace(/[a-z]+:\/\/\S+/gi, '…').replace(/(?:\b[A-Za-z]:[\\/]|\\\\|(^|[\s("'=])\/).*$/, '$1…').replace(/[\\/][^\s:,)]+/g, '…').replace(/\S+\.(?:mp4|m4v|mkv|mov)\b/gi, '…');
  for (const x of stem.split(/[^\p{L}\p{N}]+/u)) if (x) t = without(t, x);
  return t.replace(/[^\x20-\x7e…]+/g, '…').replace(/…(?:[\s_-]*…)+/g, '…').slice(0, 160);
}
/** @param {Task} j */
function report(j) {
  const {rec, file} = j, l = [], ws = j.c ? j.c.ws : [], i = rec.info, going = !j.over || rec.error, word = (/** @type {string} */ x) => STEP_WORD[x] || x;
  if (going) l.push('Step: ' + ([...new Set(ws.filter(w => w.stage !== 'idle').map(w => word(w.stage)))].join(', ') || word(j.step)));
  if (rec.error) { l.push('Error: ' + shortError(rec.error, file.name)); const why = errorKind(rec.error.split('\n').filter(x => x.trim() && !isStackLine(x)).pop()); if (why.includes('(')) l.push('Error type: ' + why); }
  if (rec.matchError) l.push('Match error: ' + rec.matchError);
  if (rec.losses) l.push('GPU lost: ' + rec.losses);
  if (rec.stuck) l.push(`Stuck at: ${word(rec.stuck.stage)}, frame ${rec.stuck.pos}, ${rec.stuck.sec}s${rec.stuck.state ? ', ' + rec.stuck.state : ''}`);
  const slow = ws.filter(w => !w.T); if (slow.length) l.push('Loading: ' + slow.map(w => `worker ${w.k + 1} ${w.lp.key || '-'}`).join(', '));
  if (i) l.push(`Video: ${Math.floor(i.count / i.fps / 60)}:${String(Math.floor(i.count / i.fps % 60)).padStart(2, '0')}, ${i.width}x${i.height}, ${Math.round(i.fps * 100) / 100} fps, ${i.codec || '?'}${i.kind ? ', ' + i.kind : ''}`);
  if (file.size) l.push(`Size: ${(file.size / 1e9).toFixed(1)} GB`);
  const cut = Object.keys(rec.stops).filter(k => isCut(rec, k)).map(k => `${k === '0' ? 'search' : 'match ' + k} at frame ${rec.stops[k][0]}`);
  if (cut.length) l.push('Cut off: ' + cut.join(', '));
  if (rec.decoder) l.push('Decoder: ' + rec.decoder);
  if (ws.length) l.push('Workers: ' + ws.length);
  // the last that each of them said, and how long ago
  if (going) for (const w of ws) l.push(`w${w.k + 1}: ${word(w.stage)}${reading(w) ? ' ' + w.cur.m.n : ''}, frame ${w.pos}${w.state ? ', ' + w.state : ''}, ${Math.round(((j.endAt ?? now()) - w.saidAt) / 1000)}s ago`);
  return l.join('\n');
}

// ---------------------------------------------------------------- can this browser read a video at all
// Asked of one small gray H.264 picture, decoded twice: with 'prefer-software' (what the reading and the writing ask for first) and with no
// hardwareAcceleration given (what they fall back to). Each: does a picture come out within PROBE_MS, with a format, and does copyTo take it.
const PROBE_MS = 1000;
/** @type {{soft: Probe, any: Probe} | null} */
let PROBE = null;
/** @type {Promise<{soft: Probe, any: Probe}> | null} */
let probing = null;
// 1280x720, not smaller: below a height of 360 Chromium tries the software decoder first (media/filters/decoder_selector.cc), so a small picture
// says nothing of the decoder a recording gets. Vivaldi was turned away for that (its software H.264 gives format null, its GPU decoder NV12).
const PROBE_DATA = 'AAAAAWdNQB/aAUAW7ARAAAADAEAAAA8DxgyoAAAAAWjvDyyAAAABZYiECf/+9bF8f8eLOgyLuGXJMmutiLibQDAAAAMAAAMAAAMAAAMBE3t+KZ3rtm26gAAAAwAAPYAARwAAbQABOQAEfAAO4ABCAAFkAAjgAC+AAXgACIAARAAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwAAAwABAQ==';
/** @param {{hardwareAcceleration?: HardwareAcceleration}} how */
async function tryDecoder(how) {
  /** @type {Probe} */
  const r = {frame: false, form: null, copy: false};
  /** @type {VideoFrame | null} */
  let held = null;
  /** @type {VideoDecoder | null} */
  let d = null;
  let over = false;
  try {
    d = new VideoDecoder({output: f => { if (!held && !over) held = f; else f.close(); }, error: () => {}});
    d.configure({codec: 'avc1.4d401f', codedWidth: 1280, codedHeight: 720, ...how});
    d.decode(new EncodedVideoChunk({type: 'key', timestamp: 0, data: Uint8Array.from(atob(PROBE_DATA), c => c.charCodeAt(0))}));
    await Promise.race([d.flush().catch(() => {}), new Promise(ok => setTimeout(ok, PROBE_MS))]);
    over = true;
    if (held) { r.frame = true; r.form = held.format; try { await held.copyTo(new Uint8Array(held.allocationSize())); r.copy = true; } catch (e) { /* no */ } }
  } catch (e) { /* r says it */ }
  over = true; if (held) held.close();
  try { if (d) d.close(); } catch (e) { /* already */ }
  return r;
}
function probeDecoder() {
  return probing = probing || Promise.all([tryDecoder({hardwareAcceleration: 'prefer-software'}), tryDecoder({})]).then(([soft, any]) => PROBE = {soft, any});
}

return /** @satisfies {typeof import('./analyzer') & Record<string, unknown>} */ ({findMatches, createAnalyzer, resultFiles, fetchAhead, warmUp, coolDown, probeDecoder,
        inside: (/** @type {object} */ job) => JOBS.get(job), ask, workerLimits, errorKind, errorText, shortError, hashKey});      // for the tests and checks (inside, ask), the page's own report, and the old name of what was kept (app.js fixesOf): not promised
})();
