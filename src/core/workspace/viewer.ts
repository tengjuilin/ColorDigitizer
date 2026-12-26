import type { Handle, Point, ViewerApi, ViewerCallbacks, ViewSettings } from '@/shared/types/index.ts';
import { isFormField, isPressable } from '@/shared/utils/typing.ts';
import { pointerEnd } from './pointer-end.ts';

// Zoomable, pannable canvas view of the source image with an overlay layer,
// draggable handles and a pixel loupe.
//
// Interaction: wheel zooms around the cursor; dragging empty space pans
// (left drag, middle drag, or space + drag); a click without movement is
// reported via onClick; dragging a handle reported by hitTest moves it.
// While wantsDrag() is true, a left drag on empty space is reported through
// onDragStart/onDragMove/onDragEnd instead of panning (drawing tools).

const DRAG_THRESHOLD = 4;
// The zoom and crosshair without Settings (cb.view): a 4× zoom 200 px across, 1 px lines.
const VIEW: ViewSettings = { zoom: 4, zoomSize: 200, zoomCrosshair: true, crosshairWidth: 1 };

interface PointerState {
  id: number;
  sx: number;
  sy: number;
  start: Point;
  ox: number;
  oy: number;
  moved: boolean;
  handle: Handle | null | undefined;
  draw: boolean;
  panOnly: boolean;
  shift: boolean;
  alt: boolean;
}

export class Viewer implements ViewerApi {
  container: HTMLElement;
  cb: ViewerCallbacks;
  canvas: HTMLCanvasElement;
  loupe: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  source: HTMLCanvasElement | null;
  scale: number;
  ox: number;
  oy: number;
  pointer: PointerState | null;
  hover: { sx: number; sy: number; img: Point } | null;
  crosshair: boolean;
  spaceDown: boolean;
  dirty: boolean;
  fitted?: boolean;

  constructor(container: HTMLElement, callbacks: ViewerCallbacks) {
    this.container = container;
    this.cb = callbacks; // {onClick, hitTest, onHandleDrag, onHandleDrop, onHover, drawOverlay, wantsLoupe, handlePoint, wantsDrag, onDragStart, onDragMove, onDragEnd}
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'viewer-canvas';
    this.loupe = document.createElement('canvas');
    this.loupe.className = 'viewer-loupe';
    // Insert first so overlays already in the container (empty state, drop hint) stay on top.
    container.prepend(this.canvas, this.loupe);
    this.ctx = this.canvas.getContext('2d')!;
    this.source = null;
    this.scale = 1;
    this.ox = 0;
    this.oy = 0;
    this.pointer = null;
    this.hover = null;
    this.crosshair = false; // full-canvas guide lines through the pointer
    this.spaceDown = false;
    this.dirty = false;

    new ResizeObserver(() => this.resize()).observe(container);
    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onPointerUp(e));
    // A cancelled pointer (touch taken over by the browser, capture lost) ends a
    // drag like a release; lostpointercapture also follows every pointerup, when
    // this.pointer is already null.
    this.canvas.addEventListener('pointercancel', (e) => this.onPointerCancel(e));
    this.canvas.addEventListener('lostpointercapture', (e) => this.onPointerCancel(e));
    this.canvas.addEventListener('pointerleave', (e) => {
      if (this.heldByOther(e)) return;
      this.hover = null;
      this.cb.onHover?.(null);
      this.requestDraw();
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // What the mouse clicked last, until the focus moves on. (:focus-visible does not tell: Chrome turns it on
    // with the first key pressed.) A click made with a key has no detail.
    let clicked: Node | null = null;
    window.addEventListener('focusin', () => (clicked = null), true);
    window.addEventListener('click', (e) => (clicked = e.detail > 0 ? (e.target as Node) : null), true);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Space' || isFormField(e.target) || document.querySelector('dialog[open]')) return;
      // Space presses the button that has the focus. But a clicked button keeps the focus too, so right after
      // Place grid, with the pointer already on the figure, Space pans instead of pressing it again.
      const byMouse = !!clicked && !!this.hover && (e.target as Node).contains(clicked);
      if (isPressable(e.target) && !this.spaceDown && !byMouse) return;
      this.spaceDown = true;
      this.canvas.classList.add('grab');
      e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        this.canvas.classList.remove('grab');
      }
    });
  }

  setSource(canvas: HTMLCanvasElement, { keepView = false }: { keepView?: boolean } = {}) {
    this.source = canvas;
    if (!keepView) this.fit();
    this.requestDraw();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const { clientWidth: w, clientHeight: h } = this.container;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    if (!this.fitted && this.source) this.fit();
    this.draw();
  }

  fit() {
    if (!this.source) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;
    const pad = 16;
    this.scale = Math.min((w - 2 * pad) / this.source.width, (h - 2 * pad) / this.source.height);
    this.ox = (w - this.source.width * this.scale) / 2;
    this.oy = (h - this.source.height * this.scale) / 2;
    this.fitted = true;
    this.requestDraw();
  }

  zoomBy(factor: number, sx?: number, sy?: number) {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    sx ??= w / 2;
    sy ??= h / 2;
    const next = Math.min(64, Math.max(0.02, this.scale * factor));
    const f = next / this.scale;
    this.ox = sx - (sx - this.ox) * f;
    this.oy = sy - (sy - this.oy) * f;
    this.scale = next;
    this.requestDraw();
  }

  // Focus the view on an image-space rectangle.
  zoomTo(x0: number, y0: number, x1: number, y1: number) {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const pad = 40;
    this.scale = Math.min(64, (w - 2 * pad) / Math.max(1, x1 - x0), (h - 2 * pad) / Math.max(1, y1 - y0));
    this.ox = w / 2 - ((x0 + x1) / 2) * this.scale;
    this.oy = h / 2 - ((y0 + y1) / 2) * this.scale;
    this.requestDraw();
  }

  toImage(sx: number, sy: number): Point {
    return { x: (sx - this.ox) / this.scale, y: (sy - this.oy) / this.scale };
  }

  toScreen(p: Point): Point {
    return { x: p.x * this.scale + this.ox, y: p.y * this.scale + this.oy };
  }

  eventPoint(e: MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  }

  onWheel(e: WheelEvent) {
    e.preventDefault();
    const { sx, sy } = this.eventPoint(e);
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
      const unit = e.deltaMode === 1 ? 16 : 1;
      this.zoomBy(Math.exp((-e.deltaY * unit) / (e.ctrlKey ? 100 : 400)), sx, sy);
    } else {
      this.ox -= e.deltaX;
      this.requestDraw();
    }
  }

  // Whether another pointer is down and owns the gesture: a second finger must not replace the first one's drag,
  // which would then never end (app.drag stays set and the results wait for it). The capture tells that the
  // first pointer is still down, so one whose release was lost cannot lock the viewer.
  heldByOther(e: PointerEvent): boolean {
    const p = this.pointer;
    return !!p && p.id !== e.pointerId && this.canvas.hasPointerCapture(p.id);
  }

  onPointerDown(e: PointerEvent) {
    if (!this.source || this.heldByOther(e)) return;
    const { sx, sy } = this.eventPoint(e);
    const img = this.toImage(sx, sy);
    const panOnly = e.button === 1 || this.spaceDown;
    if (e.button === 2) return;
    const handle = panOnly ? null : this.cb.hitTest?.(img, 8 / this.scale);
    const draw = !panOnly && !handle && e.button === 0 && !!this.cb.wantsDrag?.();
    this.pointer = {
      id: e.pointerId,
      sx,
      sy,
      start: img,
      ox: this.ox,
      oy: this.oy,
      moved: false,
      handle,
      draw,
      panOnly,
      shift: e.shiftKey,
      alt: e.altKey,
    };
    this.canvas.setPointerCapture(e.pointerId);
    if (handle) this.canvas.classList.add('dragging');
  }

  onPointerMove(e: PointerEvent) {
    if (!this.source || this.heldByOther(e)) return;
    const { sx, sy } = this.eventPoint(e);
    const img = this.toImage(sx, sy);
    this.hover = { sx, sy, img };
    const p = this.pointer;
    // A plain hover changes the picture only through the crosshair and the
    // loupe (shown in modes, whose previews follow the pointer too); the
    // overlay asks for its own draw when the hovered cell or trace changes.
    let redraw = this.crosshair || !!this.cb.wantsLoupe?.();
    if (p && p.id === e.pointerId) {
      redraw = true;
      if (!p.moved && Math.hypot(sx - p.sx, sy - p.sy) > DRAG_THRESHOLD) {
        p.moved = true;
        if (p.draw) this.cb.onDragStart?.(p.start, e);
      }
      if (p.moved) {
        if (p.draw) {
          this.cb.onDragMove?.(img, e);
        } else if (p.handle) {
          this.cb.onHandleDrag?.(p.handle, img, e);
        } else {
          this.ox = p.ox + (sx - p.sx);
          this.oy = p.oy + (sy - p.sy);
          this.canvas.classList.add('grabbing');
        }
      }
    } else {
      const handle = this.cb.hitTest?.(img, 8 / this.scale);
      this.canvas.classList.toggle('over-handle', !!handle);
    }
    this.cb.onHover?.(img);
    if (redraw) this.requestDraw();
  }

  onPointerUp(e: PointerEvent) {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.pointer = null;
    this.canvas.classList.remove('grabbing', 'dragging');
    const { sx, sy } = this.eventPoint(e);
    this.endGesture(p, pointerEnd(p, { button: e.button }), this.toImage(sx, sy), e);
  }

  onPointerCancel(e: PointerEvent) {
    const p = this.pointer;
    if (!p || p.id !== e.pointerId) return;
    this.pointer = null;
    this.canvas.classList.remove('grabbing', 'dragging');
    // A cancel event's coordinates may be 0, 0: end at the last hovered point.
    this.endGesture(p, pointerEnd(p, { cancelled: true }), this.hover?.img ?? p.start, e);
  }

  endGesture(p: PointerState, end: ReturnType<typeof pointerEnd>, img: Point, e: PointerEvent) {
    if (end === 'drawEnd') this.cb.onDragEnd?.(img, e);
    else if (end === 'handleDrop') this.cb.onHandleDrop?.(p.handle!);
    else if (end === 'click') this.cb.onClick?.(img, e);
    this.requestDraw();
  }

  requestDraw() {
    if (this.dirty) return;
    this.dirty = true;
    requestAnimationFrame(() => {
      this.dirty = false;
      this.draw();
    });
  }

  draw() {
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.source) {
      this.loupe.style.display = 'none';
      return;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = this.scale < 2;
    ctx.drawImage(this.source, this.ox, this.oy, this.source.width * this.scale, this.source.height * this.scale);
    this.cb.drawOverlay?.(ctx, this);
    this.drawCrosshair(ctx);
    this.drawLoupe();
  }

  /** The zoom and crosshair settings, read at draw time so a change in Settings shows at the next move. */
  view(): ViewSettings {
    return this.cb.view?.() ?? VIEW;
  }

  // Screen-space lines across the whole canvas: black with a white border,
  // so they stay visible on any figure colour. Odd widths sit on half pixels to stay crisp.
  drawCrosshair(ctx: CanvasRenderingContext2D) {
    if (!this.crosshair || !this.hover) return;
    const lw = this.view().crosshairWidth;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const half = (lw % 2) / 2;
    const x = Math.round(this.hover.sx) + half;
    const y = Math.round(this.hover.sy) + half;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.lineWidth = lw + 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.lineWidth = lw;
    ctx.strokeStyle = '#000';
    ctx.stroke();
    ctx.restore();
  }

  drawLoupe() {
    const { zoom, zoomSize: size, zoomCrosshair, crosshairWidth } = this.view();
    const show = this.hover && (this.pointer?.handle || this.cb.wantsLoupe?.()) && this.scale < zoom;
    if (!show) {
      this.loupe.style.display = 'none';
      return;
    }
    const { sx, sy } = this.hover!;
    // While dragging a handle, magnify where the handle actually is: snapping
    // (axis lock, ticks projected onto the bar) can move it off the pointer, and
    // a bar grabbed beside its line keeps that offset, which is many page
    // pixels when zoomed out.
    const img =
      (this.pointer?.handle && this.pointer.moved && this.cb.handlePoint?.(this.pointer.handle, this.hover!.img)) ||
      this.hover!.img;
    // Drawn at the screen's pixel density (crisp on HiDPI), in CSS px through the transform.
    const dpr = window.devicePixelRatio || 1;
    const px = Math.round(size * dpr);
    if (this.loupe.width !== px) {
      this.loupe.width = this.loupe.height = px;
      this.loupe.style.width = this.loupe.style.height = `${size}px`;
    }
    const lc = this.loupe.getContext('2d')!;
    lc.setTransform(dpr, 0, 0, dpr, 0, 0);
    const half = size / 2;
    lc.imageSmoothingEnabled = false;
    lc.fillStyle = '#808080';
    lc.fillRect(0, 0, size, size);
    const srcSize = size / zoom;
    lc.drawImage(this.source!, img.x - srcSize / 2, img.y - srcSize / 2, srcSize, srcSize, 0, 0, size, size);
    if (zoomCrosshair) {
      lc.strokeStyle = 'rgba(0,0,0,0.8)';
      lc.lineWidth = crosshairWidth + 2;
      lc.beginPath();
      lc.moveTo(half, 0);
      lc.lineTo(half, size);
      lc.moveTo(0, half);
      lc.lineTo(size, half);
      lc.stroke();
      lc.strokeStyle = 'rgba(255,255,255,0.95)';
      lc.lineWidth = crosshairWidth;
      lc.stroke();
    }
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    let lx = sx + 24;
    let ly = sy + 24;
    if (lx + size > w) lx = sx - 24 - size;
    if (ly + size > h) ly = sy - 24 - size;
    this.loupe.style.display = 'block';
    this.loupe.style.transform = `translate(${Math.round(lx)}px, ${Math.round(ly)}px)`;
  }
}
