// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The colours of both pages: this page, and the viewer (web/viewer/viewerpage.py puts this file into it). To change a colour, change it here and nowhere else.
// Runs in the head, before the style: the first picture has the chosen colours already.
'use strict';
(() => {
/** @typedef {Record<string, string | number>} Colours */
// bar*: the bar at the top  pu*: what is pressed, and progress  hear: a switch, playing  accent: what is chosen, and the 012 of the logo  tab-on: the tab that is open  rec: receiving; rec-ring: its ring there
// red: stop, errors  warn: warnings, and too loud  meter, meter-loud: the volume  band, band-self: how strong the band of a player is, and of oneself  ink: of the faint areas  halo: around marks and words on the timeline, halo-map: on the map  plate: on the video  plot: behind the timeline (none: the panel)  carry-l: the lightness of who has the Rainmaker
// track: the empty part of a progress bar, pu-ink: what is pressed, as words and ticks, field, field-line: what a choice is made in, and its frame. 'initial': the var() in the style falls back to line, pu, raise and line
// team: the colours of the teams. s: saturation, l and blue (of blues and purples): the lightness to start from, fill and text: the least contrast to the background, spread: how much more for dark hues, apart: the contrast between the two teams
const DARK = {
  bg: '#24222a', panel: '#2f2c37', raise: '#3c3846', near: '#474253', line: '#4d4859', text: '#f0eef3', muted: '#b5afbf', self: '#faf6fd', even: 'rgb(200,195,206)',
  ink: '255 255 255', halo: 'rgba(16,10,22,.85)', 'halo-map': '#000', tip: '#000d', 'tip-text': '#f0ebf4', 'carry-l': 82,
  accent: '#fffc9f', 'on-accent': '#3b1247', lamp: '#0006', 'hl-wash': '#fffc9f26', 'hl-glow': '#fffc9f90', logo: '#fff',
  bar: '#6f2c82', 'bar-panel': '#561f66', 'bar-raise': '#8a44a0', 'bar-line': '#9d54b6', 'bar-text': '#f0ebf4', 'bar-muted': '#e8d6ee', 'bar-deep': '#3b1247', 'bar-lamp': '#0006',
  'tab-on': '#f0ebf4', 'tab-on-text': '#1b1622', rec: '#ff6a6f', 'rec-ring': '#0000',
  pu: '#ec89fe', 'pu-text': '#1b1622', 'pu-edge': '#fffc9f', hear: '#9d54b6', meter: '#fffc9f', 'meter-loud': '#ffad5c', band: .26, 'band-self': .42,
  warn: '#ffad5c', 'warn-bar': '#ffc58a', red: '#d3293a', 'red-text': '#ff9d94', 'red-bar': '#ffb3ab',
  plate: '#1b1622cc', plate2: '#1b1622e6', 'plate-text': '#f0ebf4', 'video-muted': '#b0a5bc',
  track: 'initial', 'pu-ink': 'initial', field: 'initial', 'field-line': 'initial',
};
const DARK_TEAM = { s: 85, l: 62, blue: 70, fill: 4.1, text: 4.6, spread: 0, apart: 1.8 };
const LIGHT = { ...DARK, ink: '0 0 0', halo: 'rgba(255,255,255,.9)', 'halo-map': '#fff', tip: '#fffffff5', 'carry-l': 30, band: .4, 'band-self': .56 };
const LIGHT_TEAM = { s: 96, l: 55, blue: 55, fill: 4.1, text: 4.6, spread: 3.5, apart: 2.4 };
// name: what the page says. id: what is kept in the browser; it stays when the name changes
// edged: the bands and lines of the timeline are in vivid colours with an edge around them (edged() below)
/** @type {{ id: string, name: string, light?: boolean, edged?: boolean, team: typeof DARK_TEAM, colours: Colours }[]} */
const THEMES = [
  { id: 'base', name: '夜空', team: DARK_TEAM, colours: { ...DARK, pu: '#a259b8', 'pu-text': '#ffffff', 'pu-ink': '#fffc9f', track: '#16141b', 'warn-bar': '#ffe2b8', 'red-bar': '#ffe3df' } },
  { id: 'day', name: '青空', light: true, edged: true, team: LIGHT_TEAM, colours: { ...LIGHT,
    bg: '#e3f0fd', panel: '#ffffff', raise: '#d3e5f8', near: '#bcd6f0', line: '#c5d6ea', text: '#14233f', muted: '#495a74', self: '#0d182c', even: 'rgb(80,96,122)', 'tip-text': '#14233f', field: '#ffffff', 'field-line': '#7088a6', track: '#d3e5f8',
    accent: '#ffd43b', 'on-accent': '#14233f', lamp: '#14233f', 'hl-wash': '#14233fdd', 'hl-glow': '#ffd43b90',
    bar: '#1767d2', 'bar-panel': '#104da0', 'bar-raise': '#3d88ee', 'bar-line': '#93c0f8', 'bar-text': '#ffffff', 'bar-muted': '#edf5ff', 'bar-deep': '#14233f',
    'tab-on': '#ffffff', 'tab-on-text': '#14233f', rec: '#ffb0b0',
    pu: '#1767d2', 'pu-text': '#ffffff', 'pu-edge': '#14233f', 'pu-ink': '#155cbc', hear: '#1767d2', meter: '#1767d2', 'meter-loud': '#c25400',
    warn: '#8f3c00', 'warn-bar': '#fff0d6', 'red-text': '#a01024', 'red-bar': '#ffe9e6',
    plate: '#12161ccc', plate2: '#12161ce6', 'plate-text': '#f2f5f9', 'video-muted': '#a9b2be' } },
  { id: 'white', name: '薄桜', light: true, edged: true, team: LIGHT_TEAM, colours: { ...LIGHT,
    bg: '#ffffff', panel: '#f6f6f7', raise: '#ebebed', near: '#dcdce0', line: '#cbcbd1', text: '#222126', muted: '#5a5962', self: '#141318', even: 'rgb(100,98,108)', 'tip-text': '#222126',
    accent: '#980f7d', 'on-accent': '#ffffff', lamp: '#fdeef8', 'hl-wash': '#f9d9ef', 'hl-glow': '#980f7d50', logo: '#2d1a28',
    bar: '#f8e7f1', 'bar-panel': '#eed1e3', 'bar-raise': '#e6bdd7', 'bar-line': '#a85a8e', 'bar-text': '#2d1a28', 'bar-muted': '#3e2637', 'bar-deep': '#ffffff', 'bar-lamp': '#ffffff',
    'tab-on': '#980f7d', 'tab-on-text': '#ffffff', rec: '#d3293a', 'rec-ring': '#ffffff',
    pu: '#980f7d', 'pu-text': '#ffffff', 'pu-edge': '#4d063f', hear: '#980f7d', meter: '#980f7d', 'meter-loud': '#d45f00',
    warn: '#a04400', 'warn-bar': '#8f3c00', 'red-text': '#b0152a', 'red-bar': '#a01024',
    plate: '#14161acc', plate2: '#14161ae6', 'plate-text': '#f6f6f7', 'video-muted': '#adb1b8' } },
  { id: 'black', name: '新月', team: DARK_TEAM, colours: { ...DARK,
    bg: '#000000', panel: '#111214', raise: '#1f2023', near: '#313338', line: '#3b3d42', text: '#f5f6f7', muted: '#b0b3b8', self: '#ffffff', even: 'rgb(192,196,202)', halo: 'rgba(0,0,0,.88)', 'tip-text': '#f5f6f7',
    accent: '#86e3ff', 'on-accent': '#00242f', 'hl-wash': '#86e3ff26', 'hl-glow': '#86e3ff90',
    bar: '#0b0b0d', 'bar-panel': '#1d1e21', 'bar-raise': '#2f3136', 'bar-line': '#4c4f55', 'bar-text': '#f5f6f7', 'bar-muted': '#c3c6cb', 'bar-deep': '#000000',
    'tab-on': '#f5f6f7', 'tab-on-text': '#0b0b0d',
    pu: '#4fcdf2', 'pu-text': '#00242f', 'pu-edge': '#ffffff', hear: '#0b7896', meter: '#86e3ff',
    plate: '#14161acc', plate2: '#14161ae6', 'plate-text': '#f5f6f7', 'video-muted': '#adb1b8' } },
  { id: 'board', name: '蛍火', team: { ...DARK_TEAM, fill: 4.3 }, colours: { ...DARK,
    bg: '#0c2821', panel: '#12352c', raise: '#1a4439', near: '#245144', line: '#335f50', text: '#f3f1e4', muted: '#bccdc0', self: '#fffdf0', even: 'rgb(196,208,196)', halo: 'rgba(4,22,17,.88)',
    'on-accent': '#0f2f27',
    bar: '#0a211b', 'bar-panel': '#1a4438', 'bar-raise': '#28594a', 'bar-line': '#4f8370', 'bar-text': '#f3f1e4', 'bar-muted': '#c9d8cb', 'bar-deep': '#04120e',
    'tab-on': '#f3f1e4', 'tab-on-text': '#0f2f27',
    plot: '#10221c', track: '#335f50',
    pu: '#fffc9f', 'pu-text': '#0f2f27', 'pu-edge': '#ffffff', hear: '#2f7a64',
    plate: '#0a211bcc', plate2: '#0a211be6', 'plate-text': '#f3f1e4' } },
];
for (const { colours } of THEMES) colours.plot ??= colours.panel;
// The colours of the timeline: the hues of our team and of theirs, and those on a light theme where they differ. Without hues: those of the ink in the match
/** @type {{ id: string, name: string, hues?: number[], light?: number[] }[]} */
const LINES = [
  { id: 'ink', name: 'カメレオン' },
  { id: 'py', name: '紫／黄', hues: [270, 48], light: [272, 43] },
  { id: 'bo', name: '青／橙', hues: [220, 28] },
  { id: 'mg', name: '赤紫／黄緑', hues: [305, 88] },
  { id: 'cr', name: '水色／赤', hues: [190, 5] },
];

// ---------------------------------------------------------------- the colours of a team
/** @param {number[]} c */
const lum = c => { const f = c.map(x => (x /= 255) <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
/** @param {number[]} a @param {number[]} b */
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
/** @param {string | number} h */
const rgb = h => [1, 3, 5].map(i => parseInt(String(h).slice(i, i + 2), 16));
/** @param {number} h @param {number} s @param {number} l */
const hsl = (h, s, l) => { s /= 100; l /= 100; const a = s * Math.min(l, 1 - l), f = (/** @type {number} */ n) => { const k = (n + h / 30) % 12; return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }; return [f(0), f(8), f(4)]; };
// The hue stays; only the lightness moves, until the colour stands out enough on both backgrounds
/** @param {number} hue @param {typeof THEMES[0]} theme @param {'fill' | 'text'} part @returns {[number, number, number]} */
function teamColour(hue, theme, part) {
  const { s, l: usual, blue, fill, spread, [part]: least } = theme.team, step = theme.light ? -.5 : .5;
  const want = Math.max(least, fill + spread * Math.max(0, 1 - lum(hsl(hue, 90, 50)) / .6));
  let l = hue >= 200 && hue <= 290 ? blue : usual;
  while (l > 5 && l < 95 && ['bg', 'panel'].some(n => ratio(hsl(hue, s, l), rgb(theme.colours[n])) < want)) l += step;
  return [hue, s, l];
}
const LEAST = 3.7;      // to bg and panel: 3 is left on the rows of the timeline and on what is chosen, which are nearer to the colours
// Ours and theirs as they are filled and drawn: told apart by how light they are too, whatever colours the eye can tell. The one nearer to the background goes nearer (not under LEAST), then the other away from it
/** @param {number[]} hues @param {typeof THEMES[0]} theme */
function pair(hues, theme) {
  const c = hues.map(hue => teamColour(hue, theme, 'fill')), near = theme.light ? .5 : -.5, grounds = ['bg', 'panel'].map(n => rgb(theme.colours[n]));
  const out = (/** @type {number} */ i) => Math.min(...grounds.map(g => ratio(hsl(...c[i]), g))), close = () => ratio(hsl(...c[0]), hsl(...c[1])) < theme.team.apart;
  const light = (/** @type {number} */ i) => lum(hsl(hues[i], 90, 50));
  // as good as the same: the hue that is light by itself is the light one
  const i = Math.abs(out(0) / out(1) - 1) < .1 ? +(theme.light ? light(1) > light(0) : light(1) < light(0)) : +(out(1) <= out(0)), j = 1 - i;
  while (close()) { c[i][2] += near; if (out(i) < LEAST) { c[i][2] -= near; break; } }
  while (close() && c[j][2] > 8 && c[j][2] < 92) c[j][2] -= near;
  return c;
}
/** @param {typeof LINES[0]} line @param {typeof THEMES[0]} theme @param {number[]} ink */
const huesOf = (line, theme, ink) => theme.light && line.light || line.hues || ink;

/** @param {number[]} c */
const text = ([h, s, l]) => `hsl(${h} ${s}% ${l}%)`;
/** What the timeline draws a team with. edge: around the fill, on lines and on who has more players; pale, paleEdge: the time a player is alive; deepEdge: the fill in the row of a player. Without an edge there is only the fill @typedef {{ fill: string, edge?: string, pale?: string, paleEdge?: string, deepEdge?: string }} Drawn */
// The fills are vivid, however near to the background they come: it is the edge, the same hue but darker, that stands out from it, and from the fill
/** @param {number[]} hues @param {typeof THEMES[0]} theme @returns {Drawn[]} */
function edged(hues, theme) {
  const plot = rgb(theme.colours.plot), over = String(theme.colours.ink).split(' ').map((x, i) => +x * .06 + plot[i] * .94);      // the row of who has more players
  const c = hues.map(h => [h, 95, h >= 200 && h <= 290 ? 62 : 50]), at = (/** @type {number[]} */ [h, s, l]) => hsl(h, s, l);
  const up = lum(at(c[0])) >= lum(at(c[1])) ? 0 : 1;
  for (let i = 0; i < 60 && ratio(at(c[0]), at(c[1])) < 1.8; i++) if (i % 2) c[up][2]++; else c[1 - up][2]--;
  const darker = (/** @type {number} */ h, /** @type {number} */ l, /** @type {(x: number[]) => boolean} */ enough) => { while (l > 8 && !enough(hsl(h, 90, l))) l -= .5; return text([h, 90, l]); };
  const seen = (/** @type {number[]} */ x) => ratio(x, plot) >= 3.1 && ratio(x, over) >= 3.1;
  return c.map(([h, s, l]) => { const fill = hsl(h, s, l); return { fill: text([h, s, l]), edge: darker(h, l, x => seen(x) && ratio(x, fill) >= 1.6),
    pale: text([h, 95, 84]), paleEdge: darker(h, 85, seen), deepEdge: darker(h, 85, x => ratio(x, plot) >= 5.5 && ratio(x, fill) >= 2) }; });
}
/** Ours and theirs on the timeline @param {typeof LINES[0]} line @param {typeof THEMES[0]} theme @param {number[]} ink @returns {Drawn[]} */
const drawn = (line, theme, ink) => theme.edged ? edged(line.hues || ink, theme) : pair(huesOf(line, theme, ink), theme).map(c => ({ fill: text(c) }));

// ---------------------------------------------------------------- what was chosen
const KEY = 'agc_look';
/** @type {number[] | null} */
let ink = null;      // the hues of the match that is shown
/** @template {{ id: string }} T @param {T[]} list @param {unknown} id */
const pick = (list, id) => list.find(x => x.id === id) || list[0];
let theme = THEMES[0], line = LINES[0];
function paint() {
  const root = document.documentElement, put = (/** @type {string} */ k, /** @type {unknown} */ x) => root.style.setProperty(k, String(x));
  root.dataset.theme = theme.id; put('color-scheme', theme.light ? 'light' : 'dark');
  for (const [k, x] of Object.entries(theme.colours)) put('--' + k, x);
  if (!ink) return;
  const hues = huesOf(line, theme, ink), of = (/** @type {number[]} */ [h, s, l], more = '') => `hsl(${h} ${s}% ${l}%${more})`;
  pair(hues, theme).forEach((c, i) => { const name = i ? '--enemy' : '--ally'; put(name, of(c)); put(name + '-soft', of(c, ' / .16')); put(name + '-text', of(teamColour(hues[i], theme, 'text'))); });
}
const Look = {
  THEMES, LINES, teamColour, pair, huesOf, drawn, hsl, rgb, ratio,
  get now() { return { theme: theme.id, line: line.id }; },
  /** Shows these; a name that is not known is the first of its list. @param {{ theme?: unknown, line?: unknown } | null} look */
  wear(look) { theme = pick(THEMES, look && look.theme); line = pick(LINES, look && look.line); paint(); },
  /** ... and keeps them for the next time. @param {{ theme?: unknown, line?: unknown }} look */
  choose(look) { Look.wear(look); try { localStorage.setItem(KEY, JSON.stringify(Look.now)); } catch { /* not kept: a browser that keeps nothing */ } },
  /** The hues of the ink in the match that is shown, ours and theirs; null: there is none. @param {number[] | null} hues */
  inks(hues) { ink = hues; paint(); },
  get hues() { return ink; },
  /** ours and theirs on the timeline, of the match that is shown */
  get teams() { return drawn(line, theme, ink || [0, 180]); },
};
globalThis.Look = Look;
if (typeof document === 'undefined') return;      // the tests, in node
/** @returns {{ theme?: unknown, line?: unknown } | null} */
function before() {
  try { if (window.parent !== window && window.parent.Look) return window.parent.Look.now; } catch { /* the page around is somebody else's */ }
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
Look.wear(before());
})();
