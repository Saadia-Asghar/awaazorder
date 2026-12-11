// Hand-drawn SVG / CSS chart builders. No dependencies.
// Every interactive mark is a real link or button, so keyboard and screen readers get the same data as hover and tap.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const RING = 46, CIRC = 2 * Math.PI * RING;

/** Donut whose segments are links. segments: [{ key, label, value, href, active }] */
export function donut(segments, { center = '', label = '' } = {}) {
  const live = segments.filter(s => s.value > 0);
  const total = live.reduce((n, s) => n + s.value, 0);
  const gap = live.length > 1 ? 3 : 0;
  let offset = 0;
  const arcs = live.map(s => {
    const len = s.value / total * CIRC;
    const dash = Math.max(len - gap, 1).toFixed(2);
    const arc = `<a href="${esc(s.href)}" class="arc seg-${esc(s.key)}${s.active ? ' on' : ''}" data-tip="${esc(s.label)} · ${s.value}" aria-label="${esc(s.label)}: ${s.value}">`
      + `<circle cx="60" cy="60" r="${RING}" style="--c:${CIRC.toFixed(2)};stroke-dasharray:${dash} ${CIRC.toFixed(2)};stroke-dashoffset:${(-offset).toFixed(2)}"/></a>`;
    offset += len;
    return arc;
  }).join('');
  return `<svg class="donut" viewBox="0 0 120 120" role="group" aria-label="${esc(label)}"><circle class="ring" cx="60" cy="60" r="${RING}"/>${arcs}`
    + `<text x="60" y="64" class="dn-big">${esc(center)}</text><text x="60" y="80" class="dn-sm">${esc(label)}</text></svg>`;
}

/** Column chart. days: [{ key, label, long, count, value, text }]; each column is a focusable button (class "hit"). */
export function bars(days, { selected, title = 'Chart' } = {}) {
  const top = Math.max(1, ...days.map(d => d.value));
  const cols = days.map((d, i) => {
    const h = d.value ? Math.max(5, d.value / top * 92) : 2;
    const x = i * 24;
    const tip = `${d.long} · ${d.count} order${d.count === 1 ? '' : 's'} · ${d.text}`;
    return `<g class="col${d.key === selected ? ' on' : ''}${d.value ? '' : ' zero'}">`
      + `<rect class="bar" x="${x + 5}" y="${108 - h}" width="14" height="${h}" rx="5" style="--i:${i}"/>`
      + `<text class="xl" x="${x + 12}" y="126">${esc(d.label)}</text>`
      + `<rect class="hit" x="${x}" y="0" width="24" height="132" tabindex="0" role="button" aria-label="${esc(tip)}" data-tip="${esc(tip)}" data-day="${esc(d.key)}"/></g>`;
  }).join('');
  return `<svg class="bars" viewBox="0 0 ${days.length * 24} 132" role="group" aria-label="${esc(title)}">${cols}</svg>`;
}

/** Horizontal bar row. pct is 0-100. Renders a link when href is given. */
export function hbar({ label, sub = '', value, pct, tone = 'coral', href = '', tip = '' }) {
  const open = href ? `a href="${esc(href)}"` : 'div';
  return `<${open} class="hb tone-${tone}"${tip ? ` data-tip="${esc(tip)}"` : ''}>`
    + `<span class="hb-l"><b>${esc(label)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>`
    + `<span class="hb-t"><i style="--w:${Math.max(0, Math.min(100, pct)).toFixed(1)}%"></i></span>`
    + `<span class="hb-v">${value}</span></${href ? 'a' : 'div'}>`;
}

/** Reorder rhythm track: sage fill up to the usual interval (tick), coral beyond it when late. */
export function track(daysSince, interval, max) {
  const pc = v => Math.max(0, Math.min(100, v / max * 100)).toFixed(1);
  const late = daysSince > interval;
  return `<span class="trk"><i class="trk-fill" style="--w:${pc(Math.min(daysSince, interval))}%"></i>`
    + (late ? `<i class="trk-over" style="--l:${pc(interval)}%;--w:${pc(daysSince - interval)}%"></i>` : '')
    + `<i class="trk-tick" style="--l:${pc(interval)}%"></i></span>`;
}

/** One shared tooltip for every [data-tip] element: mouse hover and keyboard focus (touch uses tap, not hover). */
export function initTips() {
  if (initTips.done) return;
  initTips.done = true;
  const tip = document.createElement('div');
  tip.className = 'ctip'; tip.hidden = true; tip.setAttribute('aria-hidden', 'true');
  document.body.append(tip);
  const place = (x, y) => {
    tip.style.left = Math.min(Math.max(8, x - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = Math.max(8, y - tip.offsetHeight - 14) + 'px';
  };
  const show = (el, x, y) => { tip.textContent = el.dataset.tip; tip.hidden = false; place(x, y); };
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch') return;
    const el = e.target.closest?.('[data-tip]'); if (el) show(el, e.clientX, e.clientY);
  });
  document.addEventListener('pointermove', e => { if (!tip.hidden) place(e.clientX, e.clientY); });
  document.addEventListener('pointerout', e => { if (e.target.closest?.('[data-tip]')) tip.hidden = true; });
  document.addEventListener('focusin', e => {
    const el = e.target.closest?.('[data-tip]');
    if (el) { const r = el.getBoundingClientRect(); show(el, r.left + r.width / 2, r.top); }
  });
  document.addEventListener('focusout', () => { tip.hidden = true; });
  window.addEventListener('hashchange', () => { tip.hidden = true; });
}
