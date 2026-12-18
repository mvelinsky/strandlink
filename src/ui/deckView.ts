import { SoundEngine } from '../audio';
import { Game } from '../game';
import { DeckItem, MaterialType } from '../types';

export interface ShopDragPayload {
  kind: 'contract' | 'material';
  contractId?: string;
  materialType?: MaterialType;
  title: string;
  massKg: number;
  w: number;
  h: number;
  color: string;
}

type HeldSource =
  | { mode: 'move'; id: string; w: number; h: number; title: string; color: string }
  | { mode: 'shop'; payload: ShopDragPayload };

interface IsoMetrics {
  originX: number;
  originY: number;
  tw: number; // half-tile horizontal step
  th: number; // half-tile vertical step
  lh: number; // layer height in px
}

interface Pt {
  x: number;
  y: number;
}

function pointInPoly(px: number, py: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function shadeHex(hex: string, factor: number): string {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
  if (!m) return hex;
  const r = Math.max(0, Math.min(255, Math.round(parseInt(m[1], 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(m[2], 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(m[3], 16) * factor)));
  return `rgb(${r},${g},${b})`;
}

/**
 * True 3D Isometric Cargo Stack Editor:
 * - Renders the rover bed, cab bulkhead, side rails, unlimited Z-stacked crates,
 *   amber 3D tie-down straps, and a floating 3D CG plumb-bob!
 * - Hovering or dragging a crate (from the deck or from the Bunker shop)
 *   automatically snaps the 3D preview box onto the top of whatever stack is underneath.
 */
export class DeckEditorView {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private hintEl: HTMLElement;
  private cssW: number;
  private cssH: number;

  private held: HeldSource | null = null;
  private hoverTarget: { x: number; y: number; z: number; valid: boolean } | null = null;
  private hoverCrateId: string | null = null;
  private dragGhostEl: HTMLDivElement | null = null;
  private onChanged: () => void;

  private readonly onDocMouseMove = (ev: MouseEvent) => this.handlePointerMove(ev);
  private readonly onDocMouseUp = (ev: MouseEvent) => this.handlePointerUp(ev);

  constructor(
    private game: Game,
    private sound: SoundEngine,
    els: {
      layerBarEl?: HTMLElement;
      gridEl: HTMLElement;
      hintEl: HTMLElement;
      compact?: boolean;
    },
    onChanged: () => void
  ) {
    if (els.layerBarEl) els.layerBarEl.innerHTML = '';
    this.hintEl = els.hintEl;
    this.onChanged = onChanged;

    this.cssW = els.compact ? 352 : 420;
    this.cssH = els.compact ? 320 : 370;

    els.gridEl.innerHTML = '';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cargo-iso-canvas';
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    els.gridEl.appendChild(this.canvas);

    this.bindCanvasEvents();
  }

  private bindCanvasEvents() {
    this.canvas.onmousemove = (ev) => {
      if (this.held) return;
      const pt = this.canvasLocalPt(ev);
      const hit = this.pickCrateAt(pt.x, pt.y);
      const nextId = hit?.id ?? null;
      if (nextId !== this.hoverCrateId) {
        this.hoverCrateId = nextId;
        this.canvas.style.cursor = hit
          ? this.game.hasStackedDependents(hit.id)
            ? 'not-allowed'
            : 'grab'
          : 'default';
        this.render();
      }
    };

    this.canvas.onmouseleave = () => {
      if (!this.held && this.hoverCrateId !== null) {
        this.hoverCrateId = null;
        this.render();
      }
    };

    this.canvas.onmousedown = (ev) => {
      if (ev.button !== 0) return;
      const pt = this.canvasLocalPt(ev);

      if (this.held) {
        const snap = this.pickPlacementAt(pt.x, pt.y);
        if (snap) {
          this.hoverTarget = snap;
          this.commitDrop();
        } else {
          this.clearHeld();
          this.render();
        }
        return;
      }

      const hit = this.pickCrateAt(pt.x, pt.y);
      if (!hit) return;
      if (this.game.hasStackedDependents(hit.id)) {
        this.sound.playError();
        this.hintEl.textContent = 'Move the upper crate off this base first!';
        return;
      }

      this.held = {
        mode: 'move',
        id: hit.id,
        w: hit.gridW,
        h: hit.gridH,
        title: hit.title,
        color: hit.color,
      };
      this.createGhost(hit.title, hit.gridW, hit.gridH, hit.color, ev.clientX, ev.clientY);
      this.sound.playPing();
      window.addEventListener('mousemove', this.onDocMouseMove);
      window.addEventListener('mouseup', this.onDocMouseUp);
      this.render();
    };

    this.canvas.oncontextmenu = (ev) => {
      ev.preventDefault();
      const pt = this.canvasLocalPt(ev);
      const hit = this.pickCrateAt(pt.x, pt.y);
      if (!hit) return;
      this.game.toggleDeckStrap(hit.id);
      this.onChanged();
      this.render();
    };
  }

  reset() {
    this.clearHeld();
  }

  clearHeld() {
    this.held = null;
    this.hoverTarget = null;
    this.hoverCrateId = null;
    this.removeGhost();
    window.removeEventListener('mousemove', this.onDocMouseMove);
    window.removeEventListener('mouseup', this.onDocMouseUp);
  }

  hasHeld(): boolean {
    return this.held !== null;
  }

  cancelHeld(): boolean {
    if (!this.held) return false;
    this.clearHeld();
    this.render();
    return true;
  }

  rotateHeld() {
    if (!this.held) return;
    if (this.held.mode === 'move') {
      const tmp = this.held.w;
      this.held.w = this.held.h;
      this.held.h = tmp;
    } else {
      const tmp = this.held.payload.w;
      this.held.payload.w = this.held.payload.h;
      this.held.payload.h = tmp;
    }
    this.updateGhostLabel();
    this.render();
  }

  startShopDrag(payload: ShopDragPayload, clientX: number, clientY: number) {
    this.clearHeld();
    this.held = { mode: 'shop', payload: { ...payload } };
    this.createGhost(payload.title, payload.w, payload.h, payload.color, clientX, clientY);
    window.addEventListener('mousemove', this.onDocMouseMove);
    window.addEventListener('mouseup', this.onDocMouseUp);
    this.render();
  }

  private getHeldDims(): { w: number; h: number; ignoreId?: string; color: string } {
    if (!this.held) return { w: 1, h: 1, color: '#4be1f5' };
    if (this.held.mode === 'move') {
      return { w: this.held.w, h: this.held.h, ignoreId: this.held.id, color: this.held.color };
    }
    return { w: this.held.payload.w, h: this.held.payload.h, color: this.held.payload.color };
  }

  private createGhost(
    title: string,
    w: number,
    h: number,
    color: string,
    clientX: number,
    clientY: number
  ) {
    this.removeGhost();
    const el = document.createElement('div');
    el.className = 'drag-float-ghost';
    el.style.background = color;
    el.textContent = `${title} (${w}×${h})`;
    el.style.left = `${clientX + 12}px`;
    el.style.top = `${clientY + 12}px`;
    document.body.appendChild(el);
    this.dragGhostEl = el;
  }

  private updateGhostLabel() {
    if (!this.dragGhostEl || !this.held) return;
    if (this.held.mode === 'move') {
      this.dragGhostEl.textContent = `${this.held.title} (${this.held.w}×${this.held.h})`;
    } else {
      const p = this.held.payload;
      this.dragGhostEl.textContent = `${p.title} (${p.w}×${p.h})`;
    }
  }

  private removeGhost() {
    if (this.dragGhostEl) {
      this.dragGhostEl.remove();
      this.dragGhostEl = null;
    }
  }

  private canvasLocalPt(ev: MouseEvent): Pt {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((ev.clientX - rect.left) / rect.width) * this.cssW,
      y: ((ev.clientY - rect.top) / rect.height) * this.cssH,
    };
  }

  private getIsoMetrics(): IsoMetrics {
    const cols = this.game.deckCols;
    const rows = this.game.deckRows;
    let maxZ = 1;
    for (const it of this.game.deckItems) {
      if (it.deckX >= 0 && it.deckZ + 1 > maxZ) maxZ = it.deckZ + 1;
    }

    const span = cols + rows;
    const tw = Math.min(34, (this.cssW - 44) / Math.max(4, span));
    const th = tw * 0.54;
    const lh = Math.max(13, Math.min(24, (this.cssH * 0.42) / Math.max(2.5, maxZ + 0.6)));

    // Keep tall stacks centered comfortably inside the canvas
    const originX = this.cssW * 0.5 + ((rows - cols) * tw) * 0.5;
    const baseHeight = span * th;
    const originY = Math.max(
      this.cssH * 0.36,
      this.cssH - baseHeight - 28
    );

    return { originX, originY, tw, th, lh };
  }

  private iso(gx: number, gy: number, gz: number, m: IsoMetrics): Pt {
    return {
      x: m.originX + (gx - gy) * m.tw,
      y: m.originY + (gx + gy) * m.th - gz * m.lh,
    };
  }

  private getBoxPolys(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    m: IsoMetrics,
    inset = 0.04
  ) {
    const x0 = x + inset;
    const y0 = y + inset;
    const x1 = x + w - inset;
    const y1 = y + h - inset;
    const z0 = z;
    const z1 = z + 0.92;

    const top: Pt[] = [
      this.iso(x0, y0, z1, m),
      this.iso(x1, y0, z1, m),
      this.iso(x1, y1, z1, m),
      this.iso(x0, y1, z1, m),
    ];
    // Left-front face (gy = y1, facing +Y rear-left)
    const left: Pt[] = [
      this.iso(x0, y1, z1, m),
      this.iso(x1, y1, z1, m),
      this.iso(x1, y1, z0, m),
      this.iso(x0, y1, z0, m),
    ];
    // Right-front face (gx = x1, facing +X front-right)
    const right: Pt[] = [
      this.iso(x1, y0, z1, m),
      this.iso(x1, y1, z1, m),
      this.iso(x1, y1, z0, m),
      this.iso(x1, y0, z0, m),
    ];
    return { top, left, right };
  }

  private getSortedItems(ignoreId?: string): DeckItem[] {
    return [...this.game.deckItems]
      .filter((it) => it.deckX >= 0 && it.deckY >= 0 && it.id !== ignoreId)
      .sort(
        (a, b) =>
          a.deckZ - b.deckZ ||
          a.deckX + a.deckY - (b.deckX + b.deckY)
      );
  }

  private pickCrateAt(mx: number, my: number): DeckItem | null {
    const m = this.getIsoMetrics();
    const sorted = this.getSortedItems();
    for (let i = sorted.length - 1; i >= 0; i--) {
      const it = sorted[i];
      const polys = this.getBoxPolys(it.deckX, it.deckY, it.deckZ, it.gridW, it.gridH, m);
      if (
        pointInPoly(mx, my, polys.top) ||
        pointInPoly(mx, my, polys.left) ||
        pointInPoly(mx, my, polys.right)
      ) {
        return it;
      }
    }
    return null;
  }

  private getTopHeightAtCell(cx: number, cy: number, ignoreId?: string): number {
    let topZ = 0;
    for (const it of this.game.deckItems) {
      if (it.id === ignoreId || it.deckX < 0) continue;
      if (
        cx >= it.deckX &&
        cx < it.deckX + it.gridW &&
        cy >= it.deckY &&
        cy < it.deckY + it.gridH
      ) {
        if (it.deckZ + 1 > topZ) topZ = it.deckZ + 1;
      }
    }
    return topZ;
  }

  private pickPlacementAt(
    mx: number,
    my: number
  ): { x: number; y: number; z: number; valid: boolean } | null {
    const { w, h, ignoreId } = this.getHeldDims();
    const cols = this.game.deckCols;
    const rows = this.game.deckRows;
    const m = this.getIsoMetrics();

    const candidates: { x: number; y: number; z: number; valid: boolean }[] = [];
    for (let y = 0; y <= rows - h; y++) {
      for (let x = 0; x <= cols - w; x++) {
        let maxUnder = 0;
        for (let cy = y; cy < y + h; cy++) {
          for (let cx = x; cx < x + w; cx++) {
            const hz = this.getTopHeightAtCell(cx, cy, ignoreId);
            if (hz > maxUnder) maxUnder = hz;
          }
        }
        const valid = this.game.canPlaceOnDeck(x, y, maxUnder, w, h, ignoreId);
        candidates.push({ x, y, z: maxUnder, valid });
      }
    }

    // Check highest & front-most footprints first so hovering over a tall stack snaps to its top!
    candidates.sort((a, b) => b.z - a.z || b.x + b.y - (a.x + a.y));
    for (const c of candidates) {
      const topPoly: Pt[] = [
        this.iso(c.x, c.y, c.z, m),
        this.iso(c.x + w, c.y, c.z, m),
        this.iso(c.x + w, c.y + h, c.z, m),
        this.iso(c.x, c.y + h, c.z, m),
      ];
      if (pointInPoly(mx, my, topPoly)) {
        return c;
      }
    }
    return null;
  }

  private handlePointerMove(ev: MouseEvent) {
    if (!this.held) return;
    if (this.dragGhostEl) {
      this.dragGhostEl.style.left = `${ev.clientX + 12}px`;
      this.dragGhostEl.style.top = `${ev.clientY + 12}px`;
    }

    const pt = this.canvasLocalPt(ev);
    const inCanvas =
      pt.x >= 0 && pt.x <= this.cssW && pt.y >= 0 && pt.y <= this.cssH;
    const snap = inCanvas ? this.pickPlacementAt(pt.x, pt.y) : null;
    if (
      snap?.x !== this.hoverTarget?.x ||
      snap?.y !== this.hoverTarget?.y ||
      snap?.z !== this.hoverTarget?.z ||
      snap?.valid !== this.hoverTarget?.valid
    ) {
      this.hoverTarget = snap;
      this.render();
    }
  }

  private handlePointerUp(ev: MouseEvent) {
    if (!this.held) return;
    const pt = this.canvasLocalPt(ev);
    const inCanvas =
      pt.x >= 0 && pt.x <= this.cssW && pt.y >= 0 && pt.y <= this.cssH;
    if (inCanvas) {
      const snap = this.pickPlacementAt(pt.x, pt.y);
      if (snap) {
        this.hoverTarget = snap;
        this.commitDrop();
        return;
      }
    }

    if (this.held.mode === 'shop') {
      this.clearHeld();
      this.render();
    } else {
      // Dropped outside canvas -> cancel drag
      this.clearHeld();
      this.render();
    }
  }

  private commitDrop(): boolean {
    if (!this.held || !this.hoverTarget) return false;
    const { x, y, z, valid } = this.hoverTarget;
    if (!valid) {
      this.sound.playError();
      this.clearHeld();
      this.render();
      return false;
    }

    const { w, h } = this.getHeldDims();
    let ok = false;
    if (this.held.mode === 'move') {
      ok = this.game.moveDeckItem(this.held.id, x, y, z, w, h);
    } else {
      const p = this.held.payload;
      if (p.kind === 'contract' && p.contractId) {
        ok = this.game.acceptContractAt(p.contractId, x, y, z, w, h);
      } else if (p.kind === 'material' && p.materialType) {
        ok = this.game.buyMaterialAt(p.materialType, x, y, z, w, h);
      }
    }

    this.clearHeld();
    if (ok) {
      this.onChanged();
    } else {
      this.sound.playError();
    }
    this.render();
    return ok;
  }

  private fillPoly(poly: Pt[], fill: string, stroke?: string, lineWidth = 1) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(poly[0].x, poly[0].y);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  render() {
    const ctx = this.ctx;
    const cols = this.game.deckCols;
    const rows = this.game.deckRows;
    const m = this.getIsoMetrics();

    ctx.clearRect(0, 0, this.cssW, this.cssH);

    // 1. Steel Truck Bed Floor (Z = 0)
    const bedFloor: Pt[] = [
      this.iso(0, 0, 0, m),
      this.iso(cols, 0, 0, m),
      this.iso(cols, rows, 0, m),
      this.iso(0, rows, 0, m),
    ];
    this.fillPoly(bedFloor, '#18222c', 'rgba(75, 225, 245, 0.35)', 1.5);

    // Grid lines on floor
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let cx = 1; cx < cols; cx++) {
      const p0 = this.iso(cx, 0, 0, m);
      const p1 = this.iso(cx, rows, 0, m);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    for (let cy = 1; cy < rows; cy++) {
      const p0 = this.iso(0, cy, 0, m);
      const p1 = this.iso(cols, cy, 0, m);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }

    // Back side rails (along y=0 nose bulkhead and x=0 left rail) for instant 3D orientation!
    const bulkhead: Pt[] = [
      this.iso(0, 0, 0, m),
      this.iso(cols, 0, 0, m),
      this.iso(cols, 0, 0.55, m),
      this.iso(0, 0, 0.55, m),
    ];
    this.fillPoly(bulkhead, 'rgba(75, 225, 245, 0.16)', 'rgba(75, 225, 245, 0.45)', 1.2);

    const leftRail: Pt[] = [
      this.iso(0, 0, 0, m),
      this.iso(0, rows, 0, m),
      this.iso(0, rows, 0.35, m),
      this.iso(0, 0, 0.35, m),
    ];
    this.fillPoly(leftRail, 'rgba(255, 255, 255, 0.06)', 'rgba(255, 255, 255, 0.2)', 1);

    // Axis orientation labels
    const nosePt = this.iso(cols * 0.5, -0.35, 0.3, m);
    const rearPt = this.iso(cols * 0.5, rows + 0.45, 0, m);
    ctx.font = '700 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(75, 225, 245, 0.78)';
    ctx.fillText('▲ CAB / NOSE', nosePt.x, nosePt.y);
    ctx.fillStyle = 'rgba(138, 164, 184, 0.65)';
    ctx.fillText('▼ REAR', rearPt.x, rearPt.y);

    // 2. Render all 3D Stacked Crates in Painter's Order (Back-to-Front, Bottom-to-Top)
    const ignoreId = this.held?.mode === 'move' ? this.held.id : undefined;
    const sorted = this.getSortedItems(ignoreId);

    for (const item of sorted) {
      const polys = this.getBoxPolys(
        item.deckX,
        item.deckY,
        item.deckZ,
        item.gridW,
        item.gridH,
        m
      );
      const isHovered = this.hoverCrateId === item.id;
      const isLooseTop = item.deckZ > 0 && !item.strapped;
      const strokeCol = isHovered
        ? '#ffffff'
        : isLooseTop
        ? '#ff5a5f'
        : 'rgba(8, 14, 20, 0.85)';

      this.fillPoly(polys.left, shadeHex(item.color, 0.72), strokeCol, isHovered ? 1.6 : 1);
      this.fillPoly(polys.right, shadeHex(item.color, 0.54), strokeCol, isHovered ? 1.6 : 1);
      this.fillPoly(polys.top, shadeHex(item.color, 1.0), strokeCol, isHovered ? 1.6 : 1);

      // Amber 3D tie-down strap ribbons
      if (item.strapped) {
        const mx0 = this.iso(item.deckX + 0.04, item.deckY + item.gridH * 0.5, item.deckZ + 0.92, m);
        const mx1 = this.iso(item.deckX + item.gridW - 0.04, item.deckY + item.gridH * 0.5, item.deckZ + 0.92, m);
        const mxDown = this.iso(item.deckX + item.gridW - 0.04, item.deckY + item.gridH * 0.5, item.deckZ, m);
        ctx.strokeStyle = '#f5a623';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mx0.x, mx0.y);
        ctx.lineTo(mx1.x, mx1.y);
        ctx.lineTo(mxDown.x, mxDown.y);
        ctx.stroke();
      }

      // Crate weight & strap glyph on top face
      const topCenter = this.iso(
        item.deckX + item.gridW * 0.5,
        item.deckY + item.gridH * 0.5,
        item.deckZ + 0.92,
        m
      );
      ctx.font = '800 9px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#081016';
      const label = item.strapped ? `🔒 ${item.massKg}kg` : `${item.massKg}kg`;
      ctx.fillText(label, topCenter.x, topCenter.y + 3);
    }

    // 3. Translucent 3D Ghost Preview Box when dragging/placing
    if (this.held && this.hoverTarget) {
      const { w, h, color } = this.getHeldDims();
      const { x, y, z, valid } = this.hoverTarget;
      const polys = this.getBoxPolys(x, y, z, w, h, m);
      const fill = valid ? 'rgba(75, 225, 245, 0.34)' : 'rgba(255, 90, 95, 0.34)';
      const stroke = valid ? '#4be1f5' : '#ff5a5f';
      this.fillPoly(polys.left, fill, stroke, 1.4);
      this.fillPoly(polys.right, shadeHex(color, 0.45), stroke, 1.4);
      this.fillPoly(polys.top, fill, stroke, 1.8);
    }

    // 4. Live 3D Center-of-Gravity Plumb-Bob (rises with cgZ!)
    const phys = this.game.getCargoPhysics();
    if (phys.totalCargoKg > 0) {
      const cgGx = ((phys.cgLat + 1) * 0.5) * cols;
      const cgGy = ((1 - phys.cgLong) * 0.5) * rows;
      const cgGz = phys.cgZ * 1.1;
      const floorShadow = this.iso(cgGx, cgGy, 0, m);
      const cgBall = this.iso(cgGx, cgGy, cgGz, m);

      ctx.strokeStyle = 'rgba(75, 225, 245, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(floorShadow.x, floorShadow.y);
      ctx.lineTo(cgBall.x, cgBall.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = phys.unstrappedTopCount > 0 ? '#ff5a5f' : '#4be1f5';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cgBall.x, cgBall.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    if (this.held) {
      const dims = this.getHeldDims();
      this.hintEl.textContent = `3D DROP (${dims.w}×${dims.h}) · Hover any stack to snap · [R] Rotate`;
    } else if (this.game.deckItems.length === 0) {
      this.hintEl.textContent = 'Deck empty. Drag contracts or kits onto the 3D truck bed!';
    } else {
      this.hintEl.textContent =
        'Drag crates to stack sky-high · Right-click crate to 🔒 Strap';
    }
  }
}
