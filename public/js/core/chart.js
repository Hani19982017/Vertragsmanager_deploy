/* Small SVG charts: stacked bars (renewal pipeline), line, donut. Responsive via viewBox, RTL-aware. */
import { esc } from './dom.js';
import { showTip, hideTip } from './ui.js';
import { fmtNum } from './format.js';

const rtl = () => document.documentElement.dir === 'rtl';
function niceMax(v) {
  if (v <= 4) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/**
 * Stacked columns. data: [{ key, label, sub, values: { s1: n, ... } }]
 * series: [{ key, label, color }]
 */
export function stackedBars(el, data, series, opts) {
  const o = opts || {};
  const W = 760, H = o.height || 250, padL = 34, padR = 8, padT = 18, padB = 34;
  const totals = data.map(d => series.reduce((s, x) => s + (d.values[x.key] || 0), 0));
  const max = niceMax(Math.max(1, ...totals));
  const n = data.length;
  const cw = (W - padL - padR) / n;
  const bw = Math.min(38, cw * 0.56);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const order = rtl() ? data.map((_, i) => n - 1 - i) : data.map((_, i) => i);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(o.label || '')}">`;
  for (let g = 0; g <= 4; g++) {
    const v = max * g / 4, yy = y(v);
    s += `<line class="grid-l" x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}"/>`;
    s += `<text x="${padL - 8}" y="${yy + 4}" text-anchor="end">${fmtNum(v)}</text>`;
  }
  data.forEach((d, i) => {
    const pos = order[i];
    const cx = padL + cw * pos + cw / 2;
    const sel = o.selected && o.selected === d.key;
    const dim = o.selected && o.selected !== d.key;
    s += `<g class="col${sel ? ' sel' : ''}${dim ? ' dim' : ''}" data-i="${i}">`;
    s += `<rect class="hit" x="${cx - cw / 2 + 2}" y="${padT - 6}" width="${cw - 4}" height="${H - padT - padB + 6}" rx="8"/>`;
    let acc = 0;
    const visible = series.filter(x => (d.values[x.key] || 0) > 0);
    visible.forEach((x, k) => {
      const v = d.values[x.key] || 0;
      const y0 = y(acc), y1 = y(acc + v);
      const h = Math.max(0, y0 - y1);
      const top = k === visible.length - 1;
      const r = top ? Math.min(6, h) : 0;
      // rounded top only
      s += top
        ? `<path class="bar" fill="${x.color}" d="M${cx - bw / 2},${y0} V${y1 + r} Q${cx - bw / 2},${y1} ${cx - bw / 2 + r},${y1} H${cx + bw / 2 - r} Q${cx + bw / 2},${y1} ${cx + bw / 2},${y1 + r} V${y0} Z"/>`
        : `<rect class="bar" fill="${x.color}" x="${cx - bw / 2}" y="${y1}" width="${bw}" height="${h}"/>`;
      acc += v;
    });
    if (totals[i] > 0) s += `<text class="lbl-top" x="${cx}" y="${y(totals[i]) - 6}" text-anchor="middle">${totals[i]}</text>`;
    s += `<text x="${cx}" y="${H - padB + 16}" text-anchor="middle">${esc(d.label)}</text>`;
    if (d.sub) s += `<text x="${cx}" y="${H - padB + 29}" text-anchor="middle" style="font-size:10px">${esc(d.sub)}</text>`;
    s += `</g>`;
  });
  s += '</svg>';
  el.innerHTML = s;
  const svg = el.querySelector('svg');
  svg.addEventListener('mousemove', (e) => {
    const g = e.target.closest('g.col');
    if (!g) return hideTip();
    const d = data[+g.dataset.i];
    const rows = series.map(x => `<div class="tr"><span><i style="background:${x.color}"></i>${esc(x.label)}</span><b>${d.values[x.key] || 0}</b></div>`).join('');
    showTip(e, `<b>${esc(d.title || d.label)}</b>${rows}${o.hint ? '<div style="margin-top:6px;opacity:.7">' + esc(o.hint) + '</div>' : ''}`);
  });
  svg.addEventListener('mouseleave', hideTip);
  if (o.onClick) svg.addEventListener('click', (e) => { const g = e.target.closest('g.col'); if (g) { hideTip(); o.onClick(data[+g.dataset.i]); } });
}

/** Line chart with area. points: [{ label, value (0–100 or count), title }] */
export function lineChart(el, points, opts) {
  const o = opts || {};
  const W = 760, H = o.height || 220, padL = 34, padR = 12, padT = 16, padB = 28;
  const vals = points.map(p => (p.value === null || p.value === undefined ? null : p.value));
  const max = o.max || niceMax(Math.max(1, ...vals.filter(v => v !== null)));
  const n = points.length;
  const x = (i) => { const p = padL + (W - padL - padR) * (n === 1 ? 0.5 : i / (n - 1)); return rtl() ? W - p + padL - padR : p; };
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`;
  s += `<defs><linearGradient id="lg-${o.id || 'a'}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${o.color || '#2453f0'}" stop-opacity=".22"/><stop offset="1" stop-color="${o.color || '#2453f0'}" stop-opacity="0"/></linearGradient></defs>`;
  for (let g = 0; g <= 4; g++) {
    const v = max * g / 4;
    s += `<line class="grid-l" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${fmtNum(v)}${o.unit || ''}</text>`;
  }
  const pts = points.map((p, i) => (p.value === null || p.value === undefined ? null : [x(i), y(p.value)]));
  const segs = []; let cur = [];
  pts.forEach(p => { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } });
  if (cur.length) segs.push(cur);
  segs.forEach(sg => {
    const d = sg.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    if (sg.length > 1) s += `<path d="${d} L${sg[sg.length - 1][0]},${H - padB} L${sg[0][0]},${H - padB} Z" fill="url(#lg-${o.id || 'a'})"/>`;
    s += `<path d="${d}" fill="none" stroke="${o.color || '#2453f0'}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
  });
  points.forEach((p, i) => {
    s += `<g class="col" data-i="${i}"><rect class="hit" x="${x(i) - (W / n) / 2}" y="${padT}" width="${W / n}" height="${H - padT - padB}"/>`;
    if (pts[i]) s += `<circle cx="${pts[i][0]}" cy="${pts[i][1]}" r="4" fill="#fff" stroke="${o.color || '#2453f0'}" stroke-width="2.2"/>`;
    s += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">${esc(p.label)}</text></g>`;
  });
  s += '</svg>';
  el.innerHTML = s;
  const svg = el.querySelector('svg');
  svg.addEventListener('mousemove', (e) => {
    const g = e.target.closest('g.col'); if (!g) return hideTip();
    const p = points[+g.dataset.i];
    showTip(e, `<b>${esc(p.title || p.label)}</b><div class="tr"><span>${esc(o.name || '')}</span><b>${p.value === null || p.value === undefined ? '—' : fmtNum(p.value) + (o.unit || '')}</b></div>${p.extra ? '<div style="opacity:.7;margin-top:4px">' + esc(p.extra) + '</div>' : ''}`);
  });
  svg.addEventListener('mouseleave', hideTip);
}

/** Donut. segs: [{ label, value, color }] */
export function donut(el, segs, opts) {
  const o = opts || {};
  const total = segs.reduce((s, x) => s + x.value, 0);
  const R = 70, r = 48, C = 90;
  let a0 = -Math.PI / 2;
  let s = `<svg class="chart" viewBox="0 0 180 180" style="max-width:${o.size || 180}px;margin:0 auto">`;
  if (!total) s += `<circle cx="${C}" cy="${C}" r="${(R + r) / 2}" fill="none" stroke="#eef2f8" stroke-width="${R - r}"/>`;
  segs.forEach((x, i) => {
    if (!x.value) return;
    const a1 = a0 + 2 * Math.PI * x.value / total;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (ang, rad) => [C + rad * Math.cos(ang), C + rad * Math.sin(ang)];
    const [x0, y0] = p(a0, R), [x1, y1] = p(a1 - 0.0001, R), [x2, y2] = p(a1 - 0.0001, r), [x3, y3] = p(a0, r);
    s += `<path class="bar" data-i="${i}" fill="${x.color}" d="M${x0},${y0} A${R},${R} 0 ${large} 1 ${x1},${y1} L${x2},${y2} A${r},${r} 0 ${large} 0 ${x3},${y3} Z"/>`;
    a0 = a1;
  });
  s += `<text x="${C}" y="${C - 2}" text-anchor="middle" style="font-size:24px;font-weight:600;fill:#0b1324">${fmtNum(total)}</text>`;
  s += `<text x="${C}" y="${C + 18}" text-anchor="middle">${esc(o.center || '')}</text></svg>`;
  el.innerHTML = s;
  el.querySelector('svg').addEventListener('mousemove', (e) => {
    const p = e.target.closest('[data-i]'); if (!p) return hideTip();
    const x = segs[+p.dataset.i];
    showTip(e, `<b>${esc(x.label)}</b><div class="tr"><span>${Math.round(x.value / total * 100)} %</span><b>${x.value}</b></div>`);
  });
  el.querySelector('svg').addEventListener('mouseleave', hideTip);
}

export const SECTOR_COLORS = { energy: '#f59e0b', telecom: '#0ea5e9', insurance: '#7c5cff', other: '#a3b1c6' };
