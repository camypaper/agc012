// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// A match of the camera (camera.js) that is read while it is still being played: its frames go to the reader as they come (grow_video.js), so that when it
// is over most of the reading is done. What it is part of goes on as without it: the match is cut out, written and shown by camera.js, and if anything
// is not as it was thought at the beginning, this reading is thrown away and the match is read from its file, as ever.
//
// It holds nothing of the receiver's memory: until the match is cut out its frames are there anyway, then the clip holds them (pool.js follow), and once
// that is given back they are in the file, at the same places.
//
//   const ahead = readAhead({ send, free, base, log, ended, over, back, part, dropped, late, slow });      send(m): a message to the receiver. free(): nothing else is being read.
//     ended(e): the match of begin e seems to be over. over(e, { frame, view }): it is read so far; again, once it is known who won. back(): it goes on after all. part(e, { frame, view }): it is given up, and this much of it was read. dropped(): the frames that were not
//     recorded so far. late(): those of them that were not because the PC could not keep up. slow(): it is given up, for that reason
//   ahead.begin(e)          a match is on (segment.py begin). It is read as soon as free()
//   ahead.go()              something else was read to its end
//   ahead.grown(m), ahead.bytes(m)      the receiver's answers
//   ahead.clip(e, mem, file)            a match is cut out: the reading of it, or null when there is none that fits. file: a promise of its video
//     .result(some)         as camera.js read(): { frame, view }. It fails when the reading did
//     .job, .share()        what reads it; how much of its frames was read, 0 to 1
//     .stop()               it is not wanted any more
//   ahead.drop(why)         the match it reads will not come (any more)
//   ahead.tick()            now and then: a reading that does not end, or does not keep up, is given up, and what was read of it is shown (part)
import { GrowingVideo } from './grow_video.js?v=4b33d828f4';

const LONG = 1000;                         // s: more than a match and what is around it can last (segment.py LONGEST). Its real end is told later
const OVER = 8;                            // s without the HUD: it seems to be over. In 12 matches it was gone for 3.0 s at most while they went on
// It is given up when it is LATE s behind for SLOW s on end: then it would not be ready before the match is cut out, and only takes from the PC what the
// recording needs. It begins 38 s behind; where it kept up later that was made good within 7 to 32 s, and it was never more than 1.4 s behind after that.
// Where it did not, it stayed at about 32 s, and frames were lost: one that is lost is reason enough.
const LATE = 10, SLOW = 60;
const LAST = 20;                           // s it then has to make a view of what it read: about 3 s for a whole match
let made = 0;

export function readAhead({ send, free, base, log, ended = _e => {}, over = (_e, _x) => {}, back = () => {}, part = (_e, _x) => {}, dropped = () => 0, late = () => 0, slow = () => {} }) {
  /** @type {any} */ let X = null;         // the reading. e: its begin. t0: the receiver's time of its first frame. over: nothing more is wanted of it
  /** @type {any} */ let waits = null;     // the begin of a match that cannot be read yet

  function close(x, why) {
    if (x.over) return;
    x.over = true; if (why) log('ahead dropped', why);
    if (x.job) x.job.stop();
    for (const { no } of x.asked.values()) no(new Error('it was dropped'));
    x.asked.clear(); x.no(new Error(why || 'it is over'));
    if (X === x) { X = null; send({ leave: true }); }
  }
  function begin(e) {
    if (X && !X.clipped) close(X, 'another one began');
    waits = e; go();
  }
  function go() {
    if (!waits || X || !free()) return;
    const x = X = /** @type {any} */ ({ e: waits, t0: 0, video: null, job: null, file: null, size: 0, clipped: false, over: false, asked: new Map(), id: 0, ends: [], frame: '', last: null, some: null, limit: Infinity, fps: 0, shown: false, lost: dropped(), lost0: late(), late: 0, why: '', leave: 0 });
    x.done = new Promise((ok, no) => { x.ok = ok; x.no = no; }); x.done.catch(() => {});      // it may fail before anybody asks
    waits = null; send({ follow: { t0: x.e.t0 } });
  }
  function grown(m) {
    const x = X; if (!x || x.clipped) return;
    if (!m) { close(x, 'its first frames are not there'); return; }
    if (x.video) { give(x, m.frames); return; }
    if (!m.head) return;                   // of the one before
    start(x, m).catch(e => close(x, String(e)));
  }
  const give = (x, frames) => { x.video.add(frames); for (const f of frames) x.ends.push(f.offset + f.size); };
  async function start(x, { t0, head, frames }) {
    const name = head.codec.startsWith('avc') ? 'H.264' : 'AV1', { range: r, first_t, area } = x.e, at = t => Math.max(0, Math.round((t - t0) * 10) / 10);
    x.t0 = t0; x.fps = head.fps; x.video = new GrowingVideo(`ahead${++made}`, { ...head, name, even: false }, (a, b) => read(x, a, b));
    give(x, frames);
    const match = { n: 1, ...r, start: at(r.start), end: at(r.start) + LONG, clock_at: first_t - t0, seen_until: null, last_clock: r.first_clock, area, offset: 0 };
    const job = x.job = Analysis.createAnalyzer(x.video, [match], { kill_marks: false, maps: false, workers: 1, base, tune: { over: OVER } });      // as read.js analyse
    let view = null;
    job.subscribe(['frame', 'view', 'over', 'back', 'event', 'end'], m => {
      if (x.over) return;
      if (m.type === 'frame') x.frame = m.data;
      else if (m.type === 'event') { if (m.event.kind === 'match_end' || m.event.kind === 'result') log('ahead', m.event.kind, t0 + m.event.video_sec); }      // when an earlier end could be told: only noted so far
      else if (m.type === 'over') { if (!x.clipped) ended(x.e); }
      else if (m.type === 'back') { x.shown = false; x.late = 0; log('ahead', 'back'); if (!x.clipped) back(); }
      else if (m.type === 'view') { if (x.why && !m.view.over && !x.clipped) { if (m.view.data != null) part(x.e, { frame: x.frame, view: m.view }); close(x, x.why); } else if (m.final) view = m.view; else if (m.view.data != null) { x.last = m.view; if (m.view.over) { x.shown = true; log('ahead', 'over', t0 + match.clock_at + m.view.sec); if (!x.clipped) over(x.e, { frame: x.frame, view: m.view }); } if (x.some && x.frame) x.some({ frame: x.frame, view: m.view }); } }
      else if (m.how === 'finished' && x.clipped && view && view.data != null) { x.ok({ frame: x.frame, view }); close(x, ''); }
      else close(x, `${m.how} ${m.kind || ''} ${m.reason || ''}`);
    });
    log('ahead', t0, { frames: frames.length, fps: head.fps }); job.start();
  }
  // where the video is now
  async function read(x, a, b) {
    if (x.over) throw new Error('it was dropped');
    if (x.file) { if (a >= x.size) throw new Error('past the end'); return x.file.slice(a, b).arrayBuffer(); }
    return new Promise((ok, no) => { const id = `${made}-${++x.id}`; x.asked.set(id, { ok, no }); send({ early: { id, a, b } }); });
  }
  function bytes({ id, bytes: got }) {
    const x = X, q = x && x.asked.get(id); if (!q) return;
    x.asked.delete(id); if (got) q.ok(got); else q.no(new Error('its frames are gone'));
  }
  // With what was read of it, when it is not on show yet
  function giveUp(x, why) {
    if (!x.job || x.shown) { close(x, why); return; }
    x.why = why; x.leave = performance.now() + LAST * 1000; x.job.soFar();
  }
  // Not once it is shown as over (all that counts is read), and not when it is cut out (what it was in the way of is over)
  function keepsUp(x) {
    if (x.clipped) return;
    if (x.why) { if (x.shown || performance.now() > x.leave) close(x, x.why); return; }
    if (dropped() > x.lost) { if (late() > x.lost0) slow(); giveUp(x, 'frames were not recorded'); return; }
    if (!x.job || x.shown) return;
    const { pos } = x.job.measured().workers[0] || {}, behind = (x.ends.length - (pos || 0)) / x.fps;
    if (behind < LATE) x.late = 0;
    else if (!x.late) x.late = performance.now();
    else if (performance.now() - x.late > SLOW * 1000) { slow(); giveUp(x, `it is ${Math.round(behind)} s behind`); }
  }
  function clip(e, mem, file) {
    waits = null;
    const x = X; if (!x) return null;
    const same = x.video && mem && mem.ahead && x.e.t0 === e.t0 && x.e.first_t === e.first_t && String(x.e.area) === String(e.area);
    if (!same) { close(x, `the clip is another: ${JSON.stringify([x.e.t0, e.t0, x.e.first_t, e.first_t, x.e.area, e.area, !!(mem && mem.ahead)])}`); return null; }
    x.clipped = true; x.size = x.ends[mem.times.length - 1]; x.limit = performance.now() + Math.max(600, 3 * (mem.end - mem.start)) * 1000;
    x.video.end((mem.times[mem.times.length - 1] - mem.times[0]) / 1e6);
    file.then(f => { x.file = f.video; }, () => close(x, 'no video'));
    return { result(some) { x.some = some; if (x.last && x.frame) some({ frame: x.frame, view: x.last }); return x.done; },
      stop() { close(x, 'it was stopped'); }, job: x.job, share() { const { pos = 0 } = x.job && x.job.measured().workers[0] || {}; return Math.min(1, pos / mem.times.length); } };
  }
  return { begin, go, grown, bytes, clip, drop(why) { waits = null; if (X && !X.clipped) close(X, why); },
    tick() { if (X && performance.now() > X.limit) close(X, 'it does not end'); if (X) keepsUp(X); }, get job() { return X && X.job; } };
}
