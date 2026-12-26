// agc012b - Copyright (c) 2026 camypaper - see LICENSE
// The two choices of colours (theme.js) behind the gear at the top of the page: a button with a small picture of what is chosen, and over it the list, a row with a picture for each.
// Chosen: Look.choose(), and a 'change' event on #looks (app.js tells the viewer).
'use strict';
(() => {
const box = /** @type {HTMLElement} */ (document.getElementById('looks'));
const rect = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ w, /** @type {number} */ h, /** @type {unknown} */ c, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"${more}/>`;
const picture = (/** @type {number} */ w, /** @type {any} */ c, /** @type {string} */ inside) => `<svg width="${w}" height="24" viewBox="0 0 ${w} 24" aria-hidden="true">${rect(.5, .5, w - 1, 23, c.bg, ` rx="4" stroke="${c.muted}"`)}${inside}</svg>`;
// a theme: its background with the bar over it, a panel, what is chosen and what is pressed
function themePicture(/** @type {any} */ t) {
  const c = t.colours;
  return picture(44, c, `<path d="M1 9V4.5Q1 1 4.5 1H39.5Q43 1 43 4.5V9Z" fill="${c.bar}"/>${rect(5, 3.5, 13, 3, c.accent, ' rx="1.5"')}${rect(5, 12, 20, 8, c.panel, ` rx="2" stroke="${c.line}"`)}${rect(29, 12, 10, 8, c.pu, ' rx="2"')}`);
}
// the colours of the timeline, as they come out on the theme: who has more players (ours up, theirs down), and a row of each team. The ink of the match: always several pairs, or it would look like one of the others
function linePicture(/** @type {any} */ line) {
  const theme = Look.THEMES.find((/** @type {any} */ t) => t.id === Look.now.theme), c = theme.colours;
  const pairs = line.hues ? [Look.hues] : [[220, 28], [305, 88], [165, 345]];
  const w = 60 / pairs.length;
  let s = '';
  pairs.forEach((/** @type {number[]} */ pair, /** @type {number} */ k) => {
    const teams = Look.drawn(line, theme, pair), [ours, theirs] = teams.map((/** @type {any} */ c) => c.edge ? `${c.fill}" stroke-width=".8" stroke="${c.edge}` : c.fill), x = 4 + k * w, u = w / 10;
    s += `<path d="M${x} 8.5v-3h${u}v-3h${2 * u}v2h${u}v4z" fill="${ours}"/><path d="M${x + 4.5 * u} 8.5v3h${u}v3h${2.5 * u}v-2h${u}v-4z" fill="${theirs}"/>`
      + rect(x, 14.6, 6 * u, 3, ours) + rect(x + 6.8 * u, 14.6, 2.4 * u, 3, ours) + rect(x, 19.6, 2.4 * u, 1.6, theirs) + rect(x + 3.2 * u, 19.6, 6 * u, 1.6, theirs);
  });
  return picture(68, c, s + rect(4, 8.25, 60, .5, c.muted));
}
const CHECK = '<svg class="check" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5L6.5 12L13 4.5"/></svg>';

/** @param {string} id @param {string} name @param {'theme' | 'line'} what @param {any[]} list @param {(x: any) => string} pictureOf */
function choice(id, name, what, list, pictureOf) {
  box.insertAdjacentHTML('beforeend', `<span class="name" id="${id}Name">${name}</span><div class="choice"><button type="button" id="${id}" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}List" aria-labelledby="${id}Name"></button><div class="list" id="${id}List" role="listbox" aria-labelledby="${id}Name" hidden></div></div>`);
  const button = /** @type {HTMLElement} */ (document.getElementById(id)), rows = /** @type {HTMLElement} */ (document.getElementById(id + 'List'));
  let at = 0;      // the row that Enter takes
  const chosen = () => list.findIndex(x => x.id === Look.now[what]);
  const mark = (/** @type {number} */ i) => { at = Math.max(0, Math.min(list.length - 1, i)); [...rows.children].forEach((r, k) => r.classList.toggle('at', k === at)); button.setAttribute('aria-activedescendant', `${id}-${list[at].id}`); };
  function open(/** @type {boolean} */ on) {
    if (on === !rows.hidden) return;
    rows.hidden = !on; button.setAttribute('aria-expanded', String(on));
    if (on) mark(chosen()); else button.removeAttribute('aria-activedescendant');
  }
  function take(/** @type {number} */ i) {
    open(false); if (i === chosen()) return;
    Look.choose({ ...Look.now, [what]: list[i].id }); draw(); box.dispatchEvent(new Event('change'));
  }
  button.onclick = () => { button.focus(); open(!!rows.hidden); };      // Safari does not focus a button that is pressed
  button.onblur = () => open(false);       // pressed elsewhere, also in the viewer; Tab
  button.onkeydown = e => {
    const shut = rows.hidden, step = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (step != null) { if (shut) open(true); else mark(step); }
    else if (!shut && (e.key === 'Enter' || e.key === ' ')) take(at);
    else if (!shut && e.key === 'Escape') open(false);
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  const rowOf = (/** @type {Event} */ e) => [...rows.children].findIndex(r => r.contains(/** @type {Node} */ (e.target)));
  rows.onpointerdown = rows.onmousedown = e => e.preventDefault();      // the button keeps the focus
  rows.onpointermove = e => { const i = rowOf(e); if (i >= 0 && i !== at) mark(i); };
  rows.onclick = e => { const i = rowOf(e); if (i >= 0) take(i); };
  return () => {
    const now = chosen();
    button.innerHTML = `${pictureOf(list[now])}<span>${list[now].name}</span>`;
    rows.innerHTML = list.map((x, i) => `<div role="option" id="${id}-${x.id}" aria-selected="${i === now}">${CHECK}${pictureOf(x)}<span>${x.name}</span></div>`).join('');
    if (!rows.hidden) mark(at);
  };
}
const both = [choice('lookTheme', 'テーマ', 'theme', Look.THEMES, themePicture), choice('lookLine', 'タイムライン', 'line', Look.LINES, linePicture)];
function draw() { for (const f of both) f(); }
draw();
const gear = /** @type {HTMLElement} */ (document.getElementById('gear')), go = /** @type {HTMLElement} */ (document.getElementById('gearGo'));
const show = (/** @type {boolean} */ on) => { box.hidden = !on; go.setAttribute('aria-expanded', String(on)); };
go.onclick = () => show(!!box.hidden);
gear.onkeydown = e => { if (e.key !== 'Escape' || box.hidden) return; show(false); go.focus(); e.stopPropagation(); };
document.addEventListener('pointerdown', e => { if (!gear.contains(/** @type {Node} */ (e.target))) show(false); });
window.addEventListener('blur', () => { if (document.activeElement instanceof HTMLIFrameElement) show(false); });      // pressed in the viewer
})();
