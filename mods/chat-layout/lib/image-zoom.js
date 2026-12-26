import { buildPythonCandidates } from './py-transport.js';

export const MIN_ZOOM = 0.15;
export const MAX_ZOOM = 8;
export const ZOOM_STEP = 1.25;
export const DEFAULT_NATURAL = { w: 1200, h: 800 };

export const IMG_SIZE_PY = [
  'import struct,sys',
  'p=sys.argv[1]',
  'def sz(f):',
  ' h=f.read(32)',
  ' if h.startswith(b"\\x89PNG\\r\\n\\x1a\\n") and len(h)>=24: return struct.unpack(">II",h[16:24])',
  ' if h[:6] in (b"GIF87a",b"GIF89a") and len(h)>=10: return struct.unpack("<HH",h[6:10])',
  ' if h[:4]==b"RIFF" and h[8:12]==b"WEBP" and len(h)>=30:',
  '  ck=h[12:16]',
  '  if ck==b"VP8X": return (1+int.from_bytes(h[24:27],"little"),1+int.from_bytes(h[27:30],"little"))',
  '  if ck==b"VP8L":',
  '   b=int.from_bytes(h[21:25],"little"); return ((b&0x3fff)+1,((b>>14)&0x3fff)+1)',
  '  if ck==b"VP8 ": return (struct.unpack("<H",h[26:28])[0]&0x3fff,struct.unpack("<H",h[28:30])[0]&0x3fff)',
  ' if h[:2]==b"\\xff\\xd8":',
  '  f.seek(2)',
  '  while True:',
  '   b=f.read(1)',
  '   if not b: break',
  '   while b!=b"\\xff":',
  '    b=f.read(1)',
  '    if not b: return None',
  '   while b==b"\\xff":',
  '    b=f.read(1)',
  '    if not b: return None',
  '   m=b[0]',
  '   if m in (0xD8,0xD9): continue',
  '   lb=f.read(2)',
  '   if len(lb)<2: break',
  '   ln=struct.unpack(">H",lb)[0]',
  '   if m in (0xC0,0xC1,0xC2,0xC3,0xC5,0xC6,0xC7,0xC9,0xCA,0xCB,0xCD,0xCE,0xCF):',
  '    d=f.read(5)',
  '    if len(d)<5: break',
  '    hh,ww=struct.unpack(">HH",d[1:5]); return (ww,hh)',
  '   f.seek(ln-2,1)',
  ' return None',
  'try:',
  ' with open(p,"rb") as fp: r=sz(fp)',
  ' if r and r[0]>0 and r[1]>0: sys.stdout.write("%d %d"%r)',
  'except Exception: pass',
].join('\n');

export const parseSvgSize = (text) => {
  const head = String(text || '').slice(0, 2000);
  const vb = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(head);
  const w = Number(/\swidth="([\d.]+)(?:px)?"/.exec(head)?.[1] ?? vb?.[1]);
  const h = Number(/\sheight="([\d.]+)(?:px)?"/.exec(head)?.[1] ?? vb?.[2]);
  return w > 0 && h > 0 ? { w, h } : null;
};

export const parseSizeLine = (text) => {
  const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(String(text || ''));
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return w > 0 && h > 0 ? { w, h } : null;
};

export const eventLocalPoint = (e, scale = 1) => {
  const k = scale > 0 && Number.isFinite(scale) ? scale : 1;
  if (e?.local_position) return { x: e.local_position.x / k, y: e.local_position.y / k };
  if (e?.bounds && e?.position) return { x: (e.position.x - e.bounds.x) / k, y: (e.position.y - e.bounds.y) / k };
  return { x: (e?.position?.x || 0) / k, y: (e?.position?.y || 0) / k };
};

export const windowPointMinusOrigin = (pos, origin, scale = 1) => {
  const k = scale > 0 && Number.isFinite(scale) ? scale : 1;
  return { x: (pos?.x || 0) / k - (origin?.x || 0), y: (pos?.y || 0) / k - (origin?.y || 0) };
};

export class ImageZoomController {
  constructor({ wantW = 1040, wantH = 740, natural = null, uiScale = 1 } = {}) {
    this.natural = natural && natural.w > 0 && natural.h > 0 ? { w: natural.w, h: natural.h } : { ...DEFAULT_NATURAL };
    this.framePt = { w: Math.max(100, wantW - 24), h: Math.max(100, wantH - 80), measured: false };
    this.uiScale = uiScale > 0 && Number.isFinite(uiScale) ? uiScale : 1;
    this.fit = true;
    this.z = 1;
    this.x = 0;
    this.y = 0;
    this.drag = null;
    this.dragOrigin = null;
    this.refit();
  }

  get frame() {
    return { w: this.framePt.w / this.uiScale, h: this.framePt.h / this.uiScale, measured: this.framePt.measured };
  }

  syncUiScale(scale) {
    const k = scale > 0 && Number.isFinite(scale) ? scale : 1;
    if (k === this.uiScale) return false;
    this.uiScale = k;
    if (this.fit) this.refit();
    else this.clamp();
    return true;
  }

  setFramePt(w, h) {
    if (!(w > 0 && h > 0)) return false;
    if (this.framePt.measured && Math.abs(w - this.framePt.w) < 0.5 && Math.abs(h - this.framePt.h) < 0.5) return false;
    this.framePt = { w, h, measured: true };
    if (this.fit) this.refit();
    else this.clamp();
    return true;
  }

  setNatural(w, h) {
    if (!(w > 0 && h > 0)) return false;
    this.natural = { w, h };
    if (this.fit) this.refit();
    else this.clamp();
    return true;
  }

  fitScale() {
    return Math.max(0.05, Math.min(this.frame.w / this.natural.w, this.frame.h / this.natural.h, 3));
  }

  limits() {
    return [Math.min(MIN_ZOOM, this.fitScale()), MAX_ZOOM];
  }

  clamp() {
    const W = this.natural.w * this.z;
    const H = this.natural.h * this.z;
    const f = this.frame;
    this.x = W <= f.w ? (f.w - W) / 2 : Math.min(0, Math.max(f.w - W, this.x));
    this.y = H <= f.h ? (f.h - H) / 2 : Math.min(0, Math.max(f.h - H, this.y));
  }

  refit() {
    this.fit = true;
    this.z = this.fitScale();
    this.clamp();
  }

  zoomTo(z, px = this.frame.w / 2, py = this.frame.h / 2) {
    const [lo, hi] = this.limits();
    const nextZ = Math.min(hi, Math.max(lo, z));
    const ix = (px - this.x) / this.z;
    const iy = (py - this.y) / this.z;
    this.z = nextZ;
    this.x = px - ix * nextZ;
    this.y = py - iy * nextZ;
    this.fit = false;
    this.clamp();
  }

  wheelZoom(dy, px = this.frame.w / 2, py = this.frame.h / 2) {
    if (!Number.isFinite(dy) || dy === 0) return false;
    const factor = Math.min(1.8, Math.max(0.55, Math.exp(dy * 0.009)));
    this.zoomTo(this.z * factor, px, py);
    return true;
  }

  toggleDoubleClick(px = this.frame.w / 2, py = this.frame.h / 2) {
    if (!this.fit && this.z > this.fitScale() * 1.15) this.refit();
    else this.zoomTo(Math.max(1, this.fitScale() * 2), px, py);
  }

  dragStart(px, py, origin = null) {
    this.drag = { px, py, x: this.x, y: this.y };
    this.dragOrigin = origin;
  }

  dragMove(px, py) {
    if (!this.drag) return false;
    this.x = this.drag.x + px - this.drag.px;
    this.y = this.drag.y + py - this.drag.py;
    this.clamp();
    return true;
  }

  dragEnd() {
    if (!this.drag) return false;
    this.drag = null;
    this.dragOrigin = null;
    return true;
  }

  handleKey(k) {
    if (k === '+' || k === '=') this.zoomTo(this.z * ZOOM_STEP);
    else if (k === '-' || k === '_') this.zoomTo(this.z / ZOOM_STEP);
    else if (k === '0') this.refit();
    else if (k === '1') this.zoomTo(1);
    else return false;
    return true;
  }

  layoutRect() {
    return {
      x: Math.round(this.x),
      y: Math.round(this.y),
      w: Math.max(1, Math.round(this.natural.w * this.z)),
      h: Math.max(1, Math.round(this.natural.h * this.z)),
      pct: Math.round(this.z * 100),
    };
  }
}

export const initImageViewer = (view, cx, propsObj, deps) => {
  view.imgZoom = new ImageZoomController({ wantW: 1040, wantH: 740 });
  view.viewerFocus = cx.focus_handle();
  if (deps.checking()) return;
  cx.timer.after(30, (cx) => {
    view.viewerFocus?.focus?.();
    cx.notify();
  });
  const rel = String(propsObj?.rel || '');
  if (!rel) return;
  const abs = `${deps.appHome().replace(/[\\/]+$/, '')}/${rel}`;
  cx.spawn(async (cx) => {
    let sz = null;
    if (/\.svg$/i.test(rel)) {
      sz = parseSvgSize(await deps.readTextFile(abs).catch(() => null));
    } else {
      for (const [py, pre] of buildPythonCandidates(null, deps.appHome?.() || '')) {
        const res = await deps.exec(py, [...pre, '-B', '-c', IMG_SIZE_PY, abs], { timeout: 5000 }).catch(() => null);
        if (res?.code === 0) {
          sz = parseSizeLine(res.stdout);
          if (sz) break;
        }
      }
    }
    if (sz && view.imgZoom.setNatural(sz.w, sz.h)) cx.notify();
  });
};
