// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// What the page shows of the camera (camera.js): the tabs, the first of them (LIVE_TAB) with the picture, and beside it the sound, the buttons and the settings (camera.js #camSettings), and what stands in place of the viewer
// for a match it has nothing of yet. What the tabs of the matches say, and which is on show, the viewer tells (app.js FROM_VIEWER.tabs); here it is only drawn.
//
//   liveTab(camera)      once. camera: { R, now(), stoppable(n), stopReading(n), canReadAgain(n), readAgain(n), realtime(on), stop() }
//   drawLive()           something of it changed
// The sound is heard here only: the track that goes into the videos (sound.js) is read a second time by an AudioContext, and never touched.
const LIVE_TAB = 'ゲーム画面';             // the name of that tab for who cannot see its picture: it is not written on it
import { listen } from './listen.js?v=8489b5a36d';
/** @type {any} */ let C = null;
const SILENT = 10;                         // s of nothing at all on the track, not even noise: no sound comes
const BARS = 20, FLOOR = -54;              // the meter: dB of its first bar
const SOUND = { track: null, ctx: null, out: null, held: false, heard: 0, bars: -1 };      // out: listen.js. held: 長押しで聞く is pressed
const STOP = 2;                            // s 長押しで停止 is to be held
let drawn = '', letGo = [];                // letGo: of each button that is held (holding), what lets it go

// the picture on its tab: a monitor, crossed out when it was stopped, and with a ! in it when nothing comes or the picture stands
const pic = (inside, cut = '') => `url('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 17 15" fill="none" stroke="%23000" stroke-width="2" stroke-linecap="round">${cut && `<mask id="m"><path fill="%23fff" stroke="none" d="M0 0H17V15H0z"/><path stroke-width="5.6" d="${cut}"/></mask>`}<g${cut && ' mask="url(%23m)"'}><rect x="1" y="1" width="15" height="10" rx="1.5"/><path d="M5 14H12"/></g>${inside}</svg>')`;
const PICS = { on: pic(''), off: pic('<path d="M2 1L15 14"/>', 'M2 1L15 14'), none: pic('<path d="M8.5 3.6V5.6M8.5 8.4V8.41"/>') };

document.head.insertAdjacentHTML('beforeend', `<style>
  #tabs { display: none; flex: none; align-items: center; position: relative; padding-right: var(--gear); background: var(--bar); border-bottom: 1px solid var(--bar-panel); }
  [data-face] #tabs { display: flex; } #tabs .logo { flex: none; margin: 0 6px 0 14px; }
  #tabList { flex: 1 1 0; min-width: 0; display: flex; gap: 4px; padding: 6px 10px 0 4px; overflow-x: auto; scrollbar-width: none; scroll-padding: 0 24px 0 168px; }
  #tabs.more::after { content: ''; position: absolute; inset: 0 var(--gear) 0 auto; width: 36px; background: linear-gradient(90deg, transparent, var(--bar-deep) 80%); pointer-events: none; }
  #tabs button { position: relative; flex: none; display: flex; flex-direction: column; justify-content: center; min-width: 108px; max-width: 280px; min-height: 48px; padding: 3px 20px 5px 14px; border: 0; border-radius: 8px 8px 0 0; background: var(--bar-panel); color: var(--bar-muted); text-align: left; line-height: 1.35; cursor: pointer; }
  #tabs button:hover { color: var(--bar-text); }
  #tabs button > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }
  #tabs b { display: block; } #tabs small { font-size: 13px; min-height: 1.35em; }
  #tabs button[data-n="0"] { position: sticky; left: 0; z-index: 1; box-shadow: 0 0 0 4px var(--bar); flex-direction: row; align-items: center; justify-content: flex-start; padding: 3px 10px 5px 14px; }
  #tabs button[data-n="0"] b { flex: none; display: flex; align-items: center; } #tabs button[data-n="0"] small { flex: none; width: 6.4em; font-size: 14px; }      /* as wide as 試合中 12:34: the tab does not move */
  #tabs button[data-n="0"] b::before { content: ''; display: inline-block; width: 29px; height: 26px; background: currentColor; mask: var(--pic) center / contain no-repeat; }
  #tabs button[data-n="0"] b::after { content: ''; display: inline-block; width: 9px; height: 9px; margin: 0 8px; border-radius: 50%; }
  #tabs button.on b::after { background: var(--rec); } #tabs button.on[aria-selected="true"] b::after { background: var(--red); box-shadow: 0 0 0 2px var(--rec-ring); }
  #tabs small span { margin-right: 6px; opacity: .72; }
  #tabs button[aria-selected="true"] { background: var(--tab-on); color: var(--tab-on-text); }
  #tabs button.reel[aria-selected="true"] { background: var(--bar-deep); color: var(--accent); }
  #tabs button:focus-visible { outline-offset: -3px; } #tabs button[aria-selected="true"]:focus-visible { outline-color: var(--bar); }
  #tabs button.fresh::after { content: ''; position: absolute; top: 6px; right: 6px; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); }
  #tabs i { position: absolute; left: 0; bottom: 0; height: 3px; background: var(--accent); }
  /* ご意見・ご感想 stands where the bar of a video has it, beside the gear; where the page is narrow the tabs need the room, and it stays in the line at the bottom */
  @media (min-width: 761px) {
    [data-face] { --gear: 176px; }
    [data-face] #fb { position: fixed; z-index: 7; top: 9px; right: 54px; --line: var(--bar-line); --muted: var(--bar-muted); --panel: var(--bar-panel); --text: var(--bar-text); }
    [data-face] #fb:not(.bad) { color: var(--text); }
  }
  #live, #liveBare { display: none; }
  [data-face="live"] #first#first { order: 0; flex: 1 1 0; min-height: 0; overflow: auto; border: 0; padding: 12px 14px; display: grid; gap: 10px 16px; align-content: start; align-items: start;
    grid-template: "video side" auto "last side" auto / minmax(0, calc((100vh - 190px) * 16 / 9)) minmax(260px, 1fr); }
  [data-face]:not([data-face="live"]) #first#first, [data-face] #matches#matches, [data-face] .sk { display: none; }
  [data-face="live"] #fv#fv { grid-area: video; display: block !important; width: 100%; height: auto; aspect-ratio: 16 / 9; }
  #liveSays, #liveGone, #liveStands, #liveSide, #liveLast { display: none; }
  [data-face="live"] #liveSays { grid-area: video; justify-self: start; z-index: 1; display: block; margin: 10px; padding: 3px 10px; border-radius: 6px; background: var(--plate); color: var(--plate-text); font-weight: 700; font-variant-numeric: tabular-nums; }
  [data-face="live"] #liveGone { grid-area: video; place-self: stretch; display: grid; place-content: center; padding: 16px; border-radius: 6px; background: var(--plate2); color: var(--plate-text); text-align: center; font-weight: 700; } #liveGone span, #liveStands span { display: inline-block; }
  [data-face="live"] #liveStands { grid-area: video; place-self: center; z-index: 1; display: block; margin: 10px; padding: 10px 18px; border-radius: 6px; background: var(--plate2); color: var(--plate-text); text-align: center; font-weight: 700; }
  [data-face="live"] #liveLast { grid-area: last; display: flex; align-items: center; gap: 6px 14px; flex-wrap: wrap; min-height: 44px; padding: 6px 12px; border-radius: 8px; background: var(--panel); }
  #liveLast span { flex: 1 1 0; min-width: 9em; }
  [data-face="live"] #liveSide { grid-area: side; align-self: stretch; display: flex; flex-direction: column; gap: 14px; }
  #liveMeter { display: flex; align-items: end; gap: 3px; height: 22px; } #liveMeter i { flex: 1; height: 18px; border-radius: 2px; background: var(--raise); } #liveMeter i.on { background: var(--meter); } #liveMeter i:nth-child(n + 17) { height: 22px; } #liveMeter i:nth-child(17) { margin-left: 3px; } #liveMeter i.on:nth-child(n + 17) { background: var(--meter-loud); }
  #liveMeter.off { opacity: .4; }
  #liveSound { display: grid; gap: 8px; } #camera #liveSound { display: none; }
  .hold:not([hidden]) { display: flex; } .hold { position: relative; overflow: hidden; align-items: center; justify-content: center; gap: 8px; min-height: 36px; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; touch-action: none; }
  .hold > * { position: relative; pointer-events: none; } #liveHear path + path { opacity: .3; } #liveHear path.on { opacity: 1; }
  #camStop.held { border-color: var(--red); } #liveHear.held { border-color: var(--hear); background: var(--hear); color: #fff; }
  .hold .says { display: grid; text-align: center; } .hold .says > * { grid-area: 1 / 1; } .hold:not(.held) .says > :nth-child(2), .hold.held .says > :first-child:not(:last-child) { visibility: hidden; }
  #camStop::after { content: '長押しで停止'; position: absolute; inset: 0; display: grid; place-content: center; background: var(--red); color: #fff; clip-path: inset(0 100% 0 0); transition: clip-path .12s; } #camStop.held::after { clip-path: inset(0); transition: clip-path var(--full) linear; }
  /* the edge of the red */
  #camStop::before { content: ''; position: absolute; z-index: 1; inset: 0 auto 0 0; width: 2px; background: var(--text); opacity: 0; } #camStop.held::before { left: calc(100% - 2px); opacity: 1; transition: left var(--full) linear; }
  #liveSoundSays { color: var(--muted); font-size: 13px; } #liveSoundSays:empty { display: none; } #liveSoundSays.bad { color: var(--warn); }
  [data-face="bare"] #liveBare { flex: 1 1 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; font-size: 16px; font-weight: 700; }
  #liveMatch { display: flex; align-items: center; gap: 10px; } #liveMatch .btn { padding: 0 10px; } [data-face="live"] #liveMatch, [data-face="bare"] #liveMatch { display: none; }
  @media (max-width: 760px) {
    #tabs .logo { height: 13px; margin: 0 3px 0 8px; } #tabs button { max-width: 210px; }
    [data-face="live"] #first#first { padding: 8px; gap: 8px; grid-template: "video" auto "last" auto "side" auto / minmax(0, 1fr); }
    #liveSide { gap: 8px !important; } #liveSide #camGo { padding-top: 28px; }
  }
</style>`);
document.body.insertAdjacentHTML('afterbegin', `<nav id="tabs"><div id="tabList" role="tablist" aria-label="${LIVE_TAB}と試合"></div></nav>`);
$('tabs').prepend(document.querySelector('h1 .logo').cloneNode(true));      // the one of the head is not on show beside the tabs
$('fv').insertAdjacentHTML('afterend', `<div id="liveGone" role="status" hidden><div><span>映像が届いていません。</span><span>カメラの接続を確認してください</span></div></div><div id="liveStands" role="status" hidden><span>映像が止まっています。</span><span>OBS を確認してください</span></div><div id="liveSays"></div>
<div id="liveLast" hidden><span></span><button class="btn">前の試合を見る</button></div>
<div id="liveSide"></div>`);
$('viewer').insertAdjacentHTML('beforebegin', '<div id="liveBare"><span></span><button class="btn"></button></div>');
$('status').insertAdjacentHTML('afterend', '<div id="liveMatch" hidden><span></span><button class="btn"></button></div>');
const put = (el, text) => { if (el.textContent !== text) el.textContent = text; };

export function liveTab(camera) {
  C = camera;
  $('camSound').insertAdjacentHTML('afterend', `<div id="liveSound"><div id="liveMeter" aria-hidden="true">${'<i></i>'.repeat(BARS)}</div>
  <button class="btn" id="liveHear" disabled><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 9.5V14.5H5L9 18V6L5 9.5Z"/><path d="M12.5 9.5Q14.5 12 12.5 14.5"/><path d="M15.7 7Q19.7 12 15.7 17"/><path d="M19 4.5Q25 12 19 19.5"/></svg><span class="says"><span>長押しで聞く</span><span>再生中</span></span></button><span id="liveSoundSays" role="status"></span></div>`);
  $('tabList').onclick = e => { const b = e.target.closest('button'); if (!b) return; const n = Number(b.dataset.n); if (n) chooseMatch(n); else chooseLive(); };
  $('tabList').onscroll = more; addEventListener('resize', inSight);
  $('liveLast').lastElementChild.onclick = () => chooseMatch(S.matches.length);
  $('liveFast').onchange = () => C.realtime($('liveFast').checked);
  holding($('liveHear'), hold);
  $('camStop').style.setProperty('--full', STOP + 's'); holding($('camStop'), () => {}, STOP, () => C.stop());
  const off = () => letGo.forEach(f => f());
  addEventListener('blur', off); addEventListener('pagehide', off); document.addEventListener('visibilitychange', off);
  // a page that was opened by itself may make no sound, and measures none, until something in it is pressed
  addEventListener('pointerdown', () => { if (SOUND.ctx && SOUND.ctx.state === 'suspended') SOUND.ctx.resume().catch(() => {}); }, true);
  setInterval(measure, 100);
  TABS.draw = drawLive;
}

// A button that works while it is held, by a pointer on it or a key. on(true / false): it is held, it is not any more. done(): it was held for `full` seconds. What stands in its place then is not pressed by the same finger or key
function holding(b, on, full = 0, done = null) {
  let timer = 0, held = false; const key = e => e.key === ' ' || e.key === 'Enter';
  const start = () => { if (held || b.disabled) return; held = true; b.classList.add('held'); on(true); if (done) timer = setTimeout(() => { end(); if (!b.hidden) { spent(); done(); } }, full * 1000); };
  const end = () => { if (!held) return; held = false; clearTimeout(timer); b.classList.remove('held'); on(false); };
  b.classList.add('hold'); letGo.push(end);
  b.onpointerdown = e => { if (e.button) return; b.setPointerCapture(e.pointerId); start(); };
  b.onpointermove = e => { const r = b.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) end(); };
  b.onpointerup = b.onpointercancel = b.onlostpointercapture = b.onblur = end;
  b.onkeydown = e => { if (!key(e)) return; e.preventDefault(); if (!e.repeat) start(); };
  b.onkeyup = e => { if (key(e)) { e.preventDefault(); end(); } };
  b.oncontextmenu = e => e.preventDefault();
}
// until what is pressed now is let go, no button is pressed and no key works
function spent() {
  const no = e => { e.preventDefault(); e.stopImmediatePropagation(); }, over = e => (e.type !== 'blur' || e.target === window) && setTimeout(() => { for (const t of ['click', 'keydown']) removeEventListener(t, no, true); for (const t of UP) removeEventListener(t, over, true); }, 50);
  const UP = ['pointerup', 'pointercancel', 'keyup', 'blur'];
  for (const t of ['click', 'keydown']) addEventListener(t, no, true); for (const t of UP) addEventListener(t, over, true);
}

export function drawLive() {
  if (!C) return;
  const { R } = C, now = C.now();
  $('liveFast').checked = R.realtime;
  put($('liveNote'), R.tooSlow ? 'PC の処理が追いつかないため、リアルタイム解析をオフにしました' : R.later ? '次の試合から' : ''); $('liveNote').classList.toggle('bad', R.tooSlow);
  if (!F || !document.body.dataset.face) return;
  if (SOUND.track !== R.sound) hear(R.sound);
  drawTabs(now);
  put($('liveSays'), now.says); $('liveSays').hidden = now.gone || now.stands; $('liveGone').hidden = !now.gone; $('liveStands').hidden = !now.stands;
  drawLast(); drawMatch(); if (F.face !== 'scenes') letGo.forEach(f => f());
}
const tabOf = n => F.tabs.find(t => t.folder === 'match' + n);
// of a match: [what it is, when it began, the rest]. First one the viewer has nothing of
const stateOf = n => { const m = S.matches[n - 1], st = S.state[n]; return m.says || st && stateWords(st) || '解析中'; };
function wordsOf(n) {
  const t = tabOf(n); if (t) return [t.name, t.at, [t.says, t.count].filter(Boolean).join(' ')];
  const { at } = S.matches[n - 1], d = at == null ? null : new Date(at);
  return [stateOf(n), d ? `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` : '', ''];
}
function drawTabs(now) {
  const onShow = F.face === 'viewer' ? (F.tabs.find(t => t.selected) || { folder: '' }).folder : F.face === 'bare' ? 'match' + F.asked : '';
  if (F.face === 'viewer') F.fresh.delete(Number(onShow.slice(5)));
  const list = [{ n: 0, words: ['', '', now.says], pic: now.gone || now.stands ? 'none' : now.on ? 'on' : 'off', on: F.face === 'scenes', live: now.on && !now.gone && !now.stands, fresh: false, reel: false, share: 0 }];
  for (let n = S.matches.length; n; n--) list.push({ n, words: wordsOf(n), pic: '', on: onShow === 'match' + n, live: false, fresh: F.fresh.has(n), reel: F.reel, share: S.matches[n - 1].says ? S.matches[n - 1].share : 0 });
  const sig = JSON.stringify(list); if (sig === drawn) return; drawn = sig;
  const box = $('tabList'), was = box.querySelector('[aria-selected="true"]'), count = box.children.length, had = new Map([...box.children].map(b => [b.dataset.n, b]));
  list.forEach((x, k) => {
    let b = had.get(String(x.n)); had.delete(String(x.n));
    if (!b) { b = document.createElement('button'); b.dataset.n = x.n; b.setAttribute('role', 'tab'); b.append(document.createElement('b'), document.createElement('small'), document.createElement('i')); }      // one that is being pressed stays the same element
    if (box.children[k] !== b) box.insertBefore(b, box.children[k] || null);
    const [name, at, rest] = x.words, time = document.createElement('span'); time.textContent = at;
    put(b.children[0], name); b.children[1].replaceChildren(...(at ? [time] : []), at && rest ? ' ' + rest : rest || (at ? '' : '時刻不明')); b.children[2].style.width = `${Math.round((x.share || 0) * 100)}%`;
    b.setAttribute('aria-selected', String(x.on)); b.setAttribute('aria-label', x.n ? x.words.filter(Boolean).join(' ') + (x.fresh ? ' 未確認' : '') : `${LIVE_TAB} ${rest}`); if (x.pic) b.style.setProperty('--pic', PICS[x.pic]);
    b.classList.toggle('on', !!x.live); b.classList.toggle('fresh', !!x.fresh); b.classList.toggle('reel', !!x.reel);
  });
  for (const b of had.values()) b.remove();
  if (box.children.length !== count || box.querySelector('[aria-selected="true"]') !== was) inSight(); else more();
}
function inSight() { const b = $('tabList').querySelector('[aria-selected="true"]'); if (b) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); more(); }
function more() { const l = $('tabList'); $('tabs').classList.toggle('more', l.scrollLeft + l.clientWidth < l.scrollWidth - 4); }
// the match before, under the picture
function drawLast() {
  const n = S.matches.length; $('liveLast').hidden = !n; if (!n) return;
  const t = tabOf(n), won = t && /^(.*) (WIN|LOSE)$/.exec(t.name), says = S.matches[n - 1].says;
  put($('liveLast').firstElementChild, won ? `${won[2]} ${won[1]}` : t ? [t.name, says || (t.live ? t.says : '')].filter(Boolean).join(' ') : stateOf(n));
}
// of the match on show: its reading can be stopped, and begun again. Where there is nothing else to show of it, in the middle
function drawMatch() {
  const n = F.face === 'bare' ? F.asked : F.face === 'viewer' ? Number(((F.tabs.find(t => t.selected) || {}).folder || '').slice(5)) : 0;
  const halted = !!n && C.R.halted.has(n), stop = !!n && C.stoppable(n), again = halted && C.canReadAgain(n);
  for (const el of [$('liveBare'), $('liveMatch')]) {
    const [text, button] = el.children;
    put(text, !n ? '' : halted ? '解析を中止しました' : el.id === 'liveBare' ? stateOf(n) : ''); put(button, halted ? 'もう一度解析' : '解析を中止'); button.hidden = !(stop || again);
    button.onclick = () => (halted ? C.readAgain(n) : C.stopReading(n));
  }
  $('liveMatch').hidden = !(halted || stop);
}

// ---------------------------------------------------------------- the sound
function hear(track) {
  letGo.forEach(f => f()); if (SOUND.ctx) SOUND.ctx.close().catch(() => {});
  Object.assign(SOUND, { track, ctx: null, out: null, heard: performance.now() });
  if (!track) return;
  try { const ctx = SOUND.ctx = new AudioContext(); SOUND.out = listen(ctx, ctx.createMediaStreamSource(new MediaStream([track]))); }
  catch (e) { console.log('the sound is not heard here: ' + e); if (SOUND.ctx) SOUND.ctx.close().catch(() => {}); SOUND.ctx = SOUND.out = null; }
}
function hold(on) {
  if (SOUND.held === on || on && !SOUND.out) return;
  SOUND.held = on;
  if (on && SOUND.ctx.state === 'suspended') SOUND.ctx.resume().catch(() => {});
  if (SOUND.out) { if (on) SOUND.out.press(); else SOUND.out.release(); }
  waves();
}
// on the button: one more, the louder it has become
const WAVES = [0, .25, .6];
function waves() { const at = SOUND.held && SOUND.out ? SOUND.out.level() : -1; [...$('liveHear').querySelectorAll('path + path')].forEach((x, k) => x.classList.toggle('on', at >= WAVES[k])); }
function measure() {
  waves();
  const { out, ctx, track } = SOUND;
  if (!document.body.dataset.face || F.face !== 'scenes' || document.hidden) { SOUND.heard = performance.now(); if (out) out.forget(); return; }
  const runs = !!out && ctx.state === 'running', top = runs ? out.measure() : 0;
  if (top > 0 || !runs) SOUND.heard = performance.now();
  const st = C.R.stats.sound, none = track ? !!(st && st.quiet > 5) || performance.now() - SOUND.heard > SILENT * 1000 : C.R.phase === 'on' && !!$('camSound').value;
  put($('liveSoundSays'), none ? 'ゲーム音声が入っていません' : out && !runs ? 'クリックすると音量を表示します' : ''); $('liveSoundSays').classList.toggle('bad', none);
  $('liveMeter').classList.toggle('off', !runs); $('liveHear').disabled = !out;
  const bars = top ? Math.max(0, Math.min(BARS, Math.ceil((20 * Math.log10(top) - FLOOR) / -FLOOR * BARS))) : 0;
  if (bars !== SOUND.bars) { SOUND.bars = bars; [...$('liveMeter').children].forEach((x, k) => x.classList.toggle('on', k < bars)); }
}
