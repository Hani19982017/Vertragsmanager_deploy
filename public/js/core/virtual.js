/* Virtualised list — 10,000 rows without stutter: only the visible rows (plus overscan) exist in the DOM. */
export class VirtualList {
  constructor(scroller, opts) {
    this.el = scroller;
    this.rowH = opts.rowHeight || 52;
    this.render = opts.renderRow;     // (item, index) => html string
    this.overscan = opts.overscan || 8;
    this.items = [];
    this.inner = document.createElement('div');
    this.inner.className = 'vlist-inner';
    this.headerH = opts.headerHeight || 0;
    this.el.appendChild(this.inner);
    this._onScroll = () => { if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = null; this.paint(); }); };
    this.el.addEventListener('scroll', this._onScroll, { passive: true });
    this._ro = new ResizeObserver(() => this.paint());
    this._ro.observe(this.el);
  }
  setItems(items) { this.items = items; this.inner.style.height = (items.length * this.rowH) + 'px'; this.last = null; this.paint(); }
  setRowHeight(h) { this.rowH = h; this.setItems(this.items); }
  refresh() { this.last = null; this.paint(); }
  paint() {
    const top = Math.max(0, this.el.scrollTop - this.headerH);
    const h = this.el.clientHeight;
    const first = Math.max(0, Math.floor(top / this.rowH) - this.overscan);
    const last = Math.min(this.items.length, Math.ceil((top + h) / this.rowH) + this.overscan);
    const key = first + ':' + last + ':' + this.items.length;
    if (key === this.last) return;
    this.last = key;
    let s = '';
    for (let i = first; i < last; i++) s += this.render(this.items[i], i).replace('<div class="vrow', '<div style="top:' + (i * this.rowH) + 'px" class="vrow');
    this.inner.innerHTML = s;
  }
  scrollTo(i) { this.el.scrollTop = i * this.rowH; }
  destroy() { this.el.removeEventListener('scroll', this._onScroll); this._ro.disconnect(); }
}
