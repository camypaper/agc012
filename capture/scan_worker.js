// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// 1 秒に 1 枚のコマから時計を読み、試合の区切りを決める。読むのは製品の関数（/site/py.zip）、区切りは segment.py。
// ?site=: 解析のファイルのあるフォルダ
const SITE = new URL(new URLSearchParams(self.location.search).get('site') || '/site/', self.location.href).href;
let PY = null, step = null;
const N = {n: 0, ms: 0, clocks: 0};
const ready = (async () => {
  const {startPython} = await import(SITE + 'startpython.js?v=4b33d828f4'), py = await startPython();
  const got = await fetch(new URL('segment.py?v=4b33d828f4', self.location.href)); if (!got.ok) throw new Error('segment.py: ' + got.status);
  py.FS.writeFile('/app/segment.py', new Uint8Array(await got.arrayBuffer()));
  py.runPython(`
import json
import cv2, numpy as np, trial_glue as TG, hudlib as H, splat_reader as SR, matchread as MA, segment
CFG = SR.load_config(MA.CONFIG); DIG = H.DigitReader(MA.DIGITS)
SEG, THUMBS, AREA = None, [], CFG.get('game_area')
SEEN = AREA            # where the last clock was read: without one, the match screen is looked for there
def begin(after, n, lost, early):
    global SEG
    SEG = segment.Segments(MA.find_matches, after, n, lost, early)
def told(events):
    """early: with the beginning of a match goes what its reading needs to know (analyzer.d.ts MatchRange, the times as here), and with its clip the area as it is by then."""
    for e in events if SEG.early else []:
        if e['what'] == 'begin':
            m = MA.prepare(MA.find_matches(SEG.reads, SEG.now), SEG.reads)[0]
            e['range'] = {k: m[k] for k in ('start', 'first_clock', 'box_share', 'length', 'rule')}
        if e['what'] in ('begin', 'clip'):
            e['area'] = CFG.get('game_area') or AREA
    return events
def screen(g, near):
    """The match screen without its clock, by the reader's own rule (in_match_hud). Its 3 s without the screen are HOLE here (near), as for the clock."""
    hsv = cv2.cvtColor(H.to_ref(g), cv2.COLOR_BGR2HSV)
    if not H.gauge_read(hsv, CFG['gauge'])[2]: return False
    sc = CFG.get('count_read_scale', 1)
    big = hsv if sc == 1 else H.Resized(g, H.REF_W * sc, H.REF_H * sc, cv2.COLOR_BGR2HSV)
    counts = [DIG.read(big, CFG['count_' + side], 'count', scale=sc) for side in ('ally', 'enemy')]
    both = all(d and len(d) <= 3 for d in counts)
    return bool(SR.in_match_hud(0.0, None, both, True, both and 'signal' in CFG and H.signal_word(g, CFG['signal'])[1], True, False, 0.0 if near else None))
def frame(t, fmt, buf, w, h):
    """One look: the clock as matchread.scan_clock reads it, the overtime and the black bars as live.Scan sees them."""
    global AREA, SEEN
    a = np.asarray(buf.to_py(), np.uint8)
    fr = a.reshape(h, w, 4)[..., :3].copy() if fmt == 'BGRA' else TG.to_bgr(fmt, a, w, h)
    if not CFG.get('game_area') and (not THUMBS or t - THUMBS[-1][0] >= 10):
        THUMBS.append((t, fr)); del THUMBS[:-8]
        AREA = H.find_game_area([f for _, f in THUMBS])
    for area in ([AREA, None] if AREA else [None]):
        g = H.rectify(fr, area); clock, box = MA.read_clock(g, CFG, DIG)
        if clock is not None: SEEN = area; break
    before = SEG.reads[-1][1] if SEG.reads else None
    over = clock is None and before is not None and before <= 1 and 'signal' in CFG and bool(H.signal_word(g, CFG['signal'])[1])
    return json.dumps(dict(events=told(SEG.add(t, clock, box, over, lambda near: screen(H.rectify(fr, SEEN), near))), clock=clock, over=over))
def quiet(t): return json.dumps(dict(clock=None, events=told(SEG.add(t))))
def finish(): return json.dumps(dict(clock=None, events=told(SEG.finish())))
`);
  PY = py; step = n => py.globals.get(n);
})();
ready.then(() => postMessage({ready: true}), e => postMessage({error: '時計の読み取り: ' + (e && e.stack || e)}));
let chain = ready;
onmessage = ({data: m}) => { chain = chain.then(() => {
  let r = null; const t = performance.now();
  if (m.begin) step('begin')(m.after, m.n || 0, !!m.lost, !!m.early);
  else if (m.frame) { const f = m.frame; try { r = step('frame')(f.t, f.fmt, f.buf, f.w, f.h); } finally { postMessage({read: true}); } N.n++; N.ms += performance.now() - t; }
  else if (m.gap) step('SEG').gap(...m.gap);
  else if (m.quiet != null) r = step('quiet')(m.quiet);
  else if (m.finish) r = step('finish')();
  if (r) { const o = JSON.parse(r); N.heap = Math.round(PY._module.HEAPU8.length / 1048576); if (o.clock != null) N.clocks++; postMessage({...o, scan: {...N}}); }
  if (m.finish) postMessage({finished: true});
}).catch(e => postMessage({error: '時計の読み取り: ' + (e && e.stack || e)})); };
