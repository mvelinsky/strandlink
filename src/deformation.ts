import type { TerrainType } from './types';

export const DEFORM_CELL = 2; // 2 world px per deformation heightfield cell!

export interface SoilBackdropSampler {
  getTerrainAt(x: number, y: number): TerrainType;
  getMoistureAt(x: number, y: number): number;
  getMaxMudDepthCmAt(x: number, y: number): number;
}

// Stain channel encodings
const STAIN_NONE = 0;
const STAIN_RUBBER = 1;  // Dark rubber skid on asphalt/bridge/rock
const STAIN_MUD = 2;     // Mud carry-out printed onto firm dirt/asphalt
const STAIN_CHURN = 3;   // Rough torn churned soil from high wheelspin
const STAIN_WET = 4;     // Damp water tracks exiting river
const STAIN_BELLY = 5;   // Smoothed skidplate belly-drag smear
const STAIN_TRAIL = 6;   // Compacted smooth desire-path trail

// Directional sunlight vector (top-left sun, consistent with boulders & world shadows)
const SUN_LEN = Math.hypot(-0.64, -0.66, 0.39);
const SUN_X = -0.64 / SUN_LEN;
const SUN_Y = -0.66 / SUN_LEN;
const SUN_Z = 0.39 / SUN_LEN;

/** Fast deterministic per-cell micro-grain hash (-1..+1) for stone/soil texture */
function cellHash(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return (((n ^ (n >>> 16)) >>> 0) / 2147483648) - 1;
}

/**
 * High-Resolution Deformable Terrain Heightfield & Normal-Mapped Relief Renderer:
 * - Stores signed physical height displacement in mm (-550mm rut .. +250mm berm/gravel)
 *   at 2px world resolution across the entire map.
 * - Sweeps continuous oriented wheel capsules (zero dotted beads!) that carve recessed
 *   troughs and conserve soil volume by pushing displaced berms upward on both edges.
 * - Renders ONLY dirty rectangles each frame using real finite-difference normals
 *   (∂h/∂x, ∂h/∂y) dotted with sunlight, plus water-pooling sheen in deep wet ruts,
 *   belly-drag center scrapes, gravel mounds, and mud/water carry-out across seams.
 */
export class DeformationField {
  readonly cols: number;
  readonly rows: number;
  readonly worldW: number;
  readonly worldH: number;

  // Height displacement in mm (negative = carved rut, positive = displaced berm / gravel mound)
  readonly heightMm: Int16Array;
  // Organic gravel mound coverage (0..255)
  readonly gravel: Uint8Array;
  // Surface stain / shear / compaction intensity (0..255)
  readonly stain: Uint8Array;
  readonly stainKind: Uint8Array;

  // Offscreen relief-shaded canvas (drawn stretched 2x onto world canvas)
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;

  private dirtyMinX = Infinity;
  private dirtyMinY = Infinity;
  private dirtyMaxX = -1;
  private dirtyMaxY = -1;

  constructor(worldW: number, worldH: number) {
    this.worldW = worldW;
    this.worldH = worldH;
    this.cols = Math.ceil(worldW / DEFORM_CELL);
    this.rows = Math.ceil(worldH / DEFORM_CELL);
    const total = this.cols * this.rows;

    this.heightMm = new Int16Array(total);
    this.gravel = new Uint8Array(total);
    this.stain = new Uint8Array(total);
    this.stainKind = new Uint8Array(total);

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.cols;
    this.canvas.height = this.rows;
    this.ctx = this.canvas.getContext('2d')!;
  }

  clear() {
    this.heightMm.fill(0);
    this.gravel.fill(0);
    this.stain.fill(0);
    this.stainKind.fill(0);
    this.ctx.clearRect(0, 0, this.cols, this.rows);
    this.resetDirty();
  }

  private resetDirty() {
    this.dirtyMinX = Infinity;
    this.dirtyMinY = Infinity;
    this.dirtyMaxX = -1;
    this.dirtyMaxY = -1;
  }

  private markDirty(cx0: number, cy0: number, cx1: number, cy1: number) {
    const x0 = Math.max(0, cx0);
    const y0 = Math.max(0, cy0);
    const x1 = Math.min(this.cols - 1, cx1);
    const y1 = Math.min(this.rows - 1, cy1);
    if (x0 < this.dirtyMinX) this.dirtyMinX = x0;
    if (y0 < this.dirtyMinY) this.dirtyMinY = y0;
    if (x1 > this.dirtyMaxX) this.dirtyMaxX = x1;
    if (y1 > this.dirtyMaxY) this.dirtyMaxY = y1;
  }

  /** Land a flung clump: tiny raised fleck + soft mud/churn tint. Persistent, zero per-frame cost. */
  depositFleck(wx: number, wy: number, radiusCells: number, lift: number, kind: number) {
    const ccx = Math.floor(wx / DEFORM_CELL);
    const ccy = Math.floor(wy / DEFORM_CELL);
    const r = Math.max(0.6, radiusCells);
    const ri = Math.ceil(r);
    for (let oy = -ri; oy <= ri; oy++) {
      for (let ox = -ri; ox <= ri; ox++) {
        const cx = ccx + ox;
        const cy = ccy + oy;
        if (cx < 1 || cy < 1 || cx >= this.cols - 1 || cy >= this.rows - 1) continue;
        const f = 1 - Math.hypot(ox, oy) / (r + 0.5);
        if (f <= 0) continue;
        const i = cy * this.cols + cx;
        this.heightMm[i] = Math.max(-32000, Math.min(32000, this.heightMm[i] + Math.round(lift * f)));
        this.stain[i] = Math.min(255, this.stain[i] + Math.round(110 * f));
        this.stainKind[i] = kind;
      }
    }
    this.markDirty(ccx - ri - 1, ccy - ri - 1, ccx + ri + 1, ccy + ri + 1);
  }

  /** Bilinear physical rut depth (cm >= 0) directly from the carved heightfield! */
  getRutDepthCm(wx: number, wy: number): number {
    const gx = wx / DEFORM_CELL - 0.5;
    const gy = wy / DEFORM_CELL - 0.5;
    const x0 = Math.max(0, Math.min(this.cols - 1, Math.floor(gx)));
    const y0 = Math.max(0, Math.min(this.rows - 1, Math.floor(gy)));
    const x1 = Math.min(this.cols - 1, x0 + 1);
    const y1 = Math.min(this.rows - 1, y0 + 1);
    const fx = Math.max(0, Math.min(1, gx - x0));
    const fy = Math.max(0, Math.min(1, gy - y0));

    const h00 = Math.max(0, -this.heightMm[y0 * this.cols + x0]);
    const h10 = Math.max(0, -this.heightMm[y0 * this.cols + x1]);
    const h01 = Math.max(0, -this.heightMm[y1 * this.cols + x0]);
    const h11 = Math.max(0, -this.heightMm[y1 * this.cols + x1]);

    const top = h00 + (h10 - h00) * fx;
    const bot = h01 + (h11 - h01) * fx;
    return (top + (bot - top) * fy) * 0.1; // mm -> cm
  }

  /** Bilinear organic gravel fill (0..1) directly from the fine gravel field! */
  getGravelFill(wx: number, wy: number): number {
    const gx = wx / DEFORM_CELL - 0.5;
    const gy = wy / DEFORM_CELL - 0.5;
    const x0 = Math.max(0, Math.min(this.cols - 1, Math.floor(gx)));
    const y0 = Math.max(0, Math.min(this.rows - 1, Math.floor(gy)));
    const x1 = Math.min(this.cols - 1, x0 + 1);
    const y1 = Math.min(this.rows - 1, y0 + 1);
    const fx = Math.max(0, Math.min(1, gx - x0));
    const fy = Math.max(0, Math.min(1, gy - y0));

    const g00 = this.gravel[y0 * this.cols + x0];
    const g10 = this.gravel[y0 * this.cols + x1];
    const g01 = this.gravel[y1 * this.cols + x0];
    const g11 = this.gravel[y1 * this.cols + x1];

    const top = g00 + (g10 - g00) * fx;
    const bot = g01 + (g11 - g01) * fx;
    return (top + (bot - top) * fy) / 255;
  }

  /**
   * Sweep a continuous oriented wheel patch from (x0, y0) -> (x1, y1):
   * - Carves recessed tire trough & raises volume-conserving displaced soil berms on both edges!
   * - Low-slip rolling prints subtle chevron lug ripples; high slip tears rough churned gouges.
   * - On rigid surfaces (asphalt/rock/bridge), draws continuous rubber skids & mud/water carry-out!
   */
  carveWheelSegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    tireWidthPx: number,
    terrain: TerrainType,
    maxDepthCm: number,
    wheelSinkCm: number,
    slipMag: number,
    slipSpeed: number,
    normalLoad: number,
    wheelRot: number,
    mudCoat: number,
    wetCoat: number,
    dt: number
  ) {
    if (terrain === 'water') return;

    const dx = x1 - x0;
    const dy = y1 - y0;
    const segLen = Math.hypot(dx, dy);
    const loadF = Math.max(0.4, Math.min(2.2, normalLoad / 85));
    const scrub = Math.max(0, Math.min(1, (slipMag - 0.18) / 0.72));

    // Rigid surfaces: continuous rubber skid streaks OR mud/water carry-out tracks!
    if (terrain === 'road' || terrain === 'bridge' || terrain === 'rock') {
      const hasSkid = scrub >= 0.05 && slipSpeed >= 14;
      const hasMudOut = mudCoat > 0.04 && segLen > 0.25;
      const hasWetOut = !hasMudOut && wetCoat > 0.04 && segLen > 0.25;
      if (!hasSkid && !hasMudOut && !hasWetOut) return;

      const halfW = Math.max(1.8, tireWidthPx * 0.48);
      const steps = Math.max(1, Math.ceil(segLen / 1.5));
      const pad = Math.ceil((halfW + 2) / DEFORM_CELL);

      const minCx = Math.floor((Math.min(x0, x1) - halfW - 2) / DEFORM_CELL);
      const maxCx = Math.ceil((Math.max(x0, x1) + halfW + 2) / DEFORM_CELL);
      const minCy = Math.floor((Math.min(y0, y1) - halfW - 2) / DEFORM_CELL);
      const maxCy = Math.ceil((Math.max(y0, y1) + halfW + 2) / DEFORM_CELL);
      this.markDirty(minCx - 1, minCy - 1, maxCx + 1, maxCy + 1);

      for (let s = 0; s <= steps; s++) {
        const t = steps > 0 ? s / steps : 1;
        const px = x0 + dx * t;
        const py = y0 + dy * t;
        const ccx = Math.floor(px / DEFORM_CELL);
        const ccy = Math.floor(py / DEFORM_CELL);

        for (let oy = -pad; oy <= pad; oy++) {
          const cy = ccy + oy;
          if (cy < 0 || cy >= this.rows) continue;
          const wy = (cy + 0.5) * DEFORM_CELL;
          for (let ox = -pad; ox <= pad; ox++) {
            const cx = ccx + ox;
            if (cx < 0 || cx >= this.cols) continue;
            const wx = (cx + 0.5) * DEFORM_CELL;
            const dist = Math.hypot(wx - px, wy - py);
            if (dist > halfW) continue;
            const edge = 1 - (dist / halfW) * (dist / halfW);
            const idx = cy * this.cols + cx;

            if (hasSkid) {
              const target = Math.min(235, Math.round(edge * scrub * loadF * 210));
              if (target > this.stain[idx] || this.stainKind[idx] !== STAIN_RUBBER) {
                this.stainKind[idx] = STAIN_RUBBER;
                this.stain[idx] = Math.min(240, Math.max(this.stain[idx], target));
              }
            } else if (hasMudOut) {
              // Subtle tread lug modulation on carried-out mud tracks!
              const lug = 0.72 + 0.28 * Math.sin(wheelRot * 6 + t * segLen * 0.65);
              const target = Math.min(210, Math.round(edge * mudCoat * lug * 195));
              if (target > this.stain[idx] || this.stainKind[idx] === STAIN_NONE) {
                this.stainKind[idx] = STAIN_MUD;
                this.stain[idx] = Math.max(this.stain[idx], target);
              }
            } else if (hasWetOut) {
              const target = Math.min(165, Math.round(edge * wetCoat * 145));
              if (target > this.stain[idx] && this.stainKind[idx] === STAIN_NONE) {
                this.stainKind[idx] = STAIN_WET;
                this.stain[idx] = target;
              }
            }
          }
        }
      }
      return;
    }

    // Gravel roadbed: subtle tire impression + scattered dust scuffs
    if (terrain === 'gravel') {
      if (scrub < 0.08 && wheelSinkCm < 2) return;
      const halfW = Math.max(2.0, tireWidthPx * 0.5);
      const steps = Math.max(1, Math.ceil(segLen / 1.8));
      const pad = Math.ceil((halfW + 3) / DEFORM_CELL);
      const minCx = Math.floor((Math.min(x0, x1) - halfW - 3) / DEFORM_CELL);
      const maxCx = Math.ceil((Math.max(x0, x1) + halfW + 3) / DEFORM_CELL);
      const minCy = Math.floor((Math.min(y0, y1) - halfW - 3) / DEFORM_CELL);
      const maxCy = Math.ceil((Math.max(y0, y1) + halfW + 3) / DEFORM_CELL);
      this.markDirty(minCx - 1, minCy - 1, maxCx + 1, maxCy + 1);

      for (let s = 0; s <= steps; s++) {
        const t = steps > 0 ? s / steps : 1;
        const px = x0 + dx * t;
        const py = y0 + dy * t;
        const ccx = Math.floor(px / DEFORM_CELL);
        const ccy = Math.floor(py / DEFORM_CELL);
        for (let oy = -pad; oy <= pad; oy++) {
          const cy = ccy + oy;
          if (cy < 0 || cy >= this.rows) continue;
          const wy = (cy + 0.5) * DEFORM_CELL;
          for (let ox = -pad; ox <= pad; ox++) {
            const cx = ccx + ox;
            if (cx < 0 || cx >= this.cols) continue;
            const wx = (cx + 0.5) * DEFORM_CELL;
            const dist = Math.hypot(wx - px, wy - py);
            if (dist > halfW + 1.5) continue;
            const idx = cy * this.cols + cx;
            if (dist <= halfW) {
              const targetMm = -Math.round((1 - (dist / halfW) * 0.6) * (18 + scrub * 28));
              if (this.heightMm[idx] > targetMm) {
                this.heightMm[idx] += Math.round((targetMm - this.heightMm[idx]) * 0.35);
              }
            }
          }
        }
      }
      return;
    }

    // === DEFORMABLE NATURAL EARTH (DIRT / SAND / MUD) ===
    // Calculate continuous swept capsule geometry & perpendicular direction
    const dirX = segLen > 0.05 ? dx / segLen : 1;
    const dirY = segLen > 0.05 ? dy / segLen : 0;
    const perpX = -dirY;
    const perpY = dirX;

    // Tire width widens slightly as tire sinks deeper or spins violently
    const halfW = Math.max(2.1, tireWidthPx * 0.52 + Math.min(1.6, wheelSinkCm * 0.035) + scrub * 0.55);
    const bermOuter = halfW * 2.15;
    const maxDepthMm = Math.round(maxDepthCm * 10);

    // Physical target rut depth (mm) driven directly by live wheel sinkage + spin excavation!
    const spinDigMm = Math.max(0, slipSpeed - 12) * 3.2 * dt;
    const targetTroughMm = Math.min(maxDepthMm, Math.round(wheelSinkCm * 9.6 + spinDigMm));

    // Even shallow dry dirt rolling leaves a subtle compacted twin-track relief!
    const effectiveDepthMm = Math.max(
      terrain === 'dirt' ? 14 : 22,
      targetTroughMm
    );

    const steps = Math.max(1, Math.ceil(segLen / 1.4));
    const pad = Math.ceil((bermOuter + 2) / DEFORM_CELL);
    const minCx = Math.floor((Math.min(x0, x1) - bermOuter - 2) / DEFORM_CELL);
    const maxCx = Math.ceil((Math.max(x0, x1) + bermOuter + 2) / DEFORM_CELL);
    const minCy = Math.floor((Math.min(y0, y1) - bermOuter - 2) / DEFORM_CELL);
    const maxCy = Math.ceil((Math.max(y0, y1) + bermOuter + 2) / DEFORM_CELL);
    this.markDirty(minCx - 2, minCy - 2, maxCx + 2, maxCy + 2);

    // Sculpt rate: faster in soft mud / when digging, gentler on firm dry dirt
    const sculptLerp = Math.min(0.85, 0.24 + (wheelSinkCm / 38) * 0.42 + scrub * 0.28);
    // Berm height scales with how deep the tire is actually displacing soil
    const maxBermMm = Math.min(135, Math.round(effectiveDepthMm * 0.36 + scrub * 28));

    for (let s = 0; s <= steps; s++) {
      const t = steps > 0 ? s / steps : 1;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      const ccx = Math.floor(px / DEFORM_CELL);
      const ccy = Math.floor(py / DEFORM_CELL);

      // Subtle chevron lug modulation when rolling cleanly vs torn roughness when spinning!
      const alongPhase = wheelRot * 6.5 + t * segLen * 0.55;
      const lugRipple = scrub < 0.32 ? Math.sin(alongPhase) * (1 - scrub * 2.5) * 9 : 0;

      for (let oy = -pad; oy <= pad; oy++) {
        const cy = ccy + oy;
        if (cy < 1 || cy >= this.rows - 1) continue;
        const wy = (cy + 0.5) * DEFORM_CELL;

        for (let ox = -pad; ox <= pad; ox++) {
          const cx = ccx + ox;
          if (cx < 1 || cx >= this.cols - 1) continue;
          const wx = (cx + 0.5) * DEFORM_CELL;

          const relX = wx - px;
          const relY = wy - py;
          // Project onto tire frame when moving, radial when stationary spinning
          const distAlong = segLen > 0.15 ? Math.abs(relX * dirX + relY * dirY) : Math.hypot(relX, relY);
          if (distAlong > halfW + 1.2) continue;

          const distLat =
            segLen > 0.15 ? Math.abs(relX * perpX + relY * perpY) : Math.hypot(relX, relY);
          if (distLat > bermOuter) continue;

          const idx = cy * this.cols + cx;
          // Organic gravel fill resists re-carving!
          const gravelResist = 1 - (this.gravel[idx] / 255) * 0.78;
          if (gravelResist < 0.25) continue;

          if (distLat <= halfW) {
            // === INSIDE TIRE TROUGH: press soil downward ===
            const u = distLat / halfW;
            const profile = Math.sqrt(Math.max(0, 1 - u * u * 0.82)); // Rounded tire cross-section!
            const noiseJagged = scrub > 0.3 ? cellHash(cx, cy) * scrub * 26 : 0;
            const goalH = -Math.min(
              maxDepthMm,
              Math.round((effectiveDepthMm * profile + lugRipple + noiseJagged) * gravelResist)
            );
            const curH = this.heightMm[idx];
            if (curH > goalH) {
              this.heightMm[idx] = Math.round(curH + (goalH - curH) * sculptLerp);
            } else if (spinDigMm > 0.5 && curH > -maxDepthMm) {
              this.heightMm[idx] = Math.max(-maxDepthMm, Math.round(curH - spinDigMm * profile * 0.45));
            }

            // Stamp churned rough texture on spinning, or mud carry-out on dry dirt, or desire-path compaction!
            if (scrub > 0.32) {
              const targetStain = Math.min(245, Math.round((0.45 + scrub * 0.55) * 225 * profile));
              this.stainKind[idx] = STAIN_CHURN;
              this.stain[idx] = Math.max(this.stain[idx], targetStain);
            } else if (mudCoat > 0.15 && terrain === 'dirt') {
              const targetStain = Math.min(200, Math.round(mudCoat * 185 * profile));
              if (targetStain > this.stain[idx]) {
                this.stainKind[idx] = STAIN_MUD;
                this.stain[idx] = targetStain;
              }
            } else if (terrain === 'dirt' && wheelSinkCm < 7 && scrub < 0.22) {
              const nextTrail = Math.min(180, this.stain[idx] + Math.round(14 * loadF * profile));
              if (this.stainKind[idx] === STAIN_NONE || this.stainKind[idx] === STAIN_TRAIL) {
                this.stainKind[idx] = STAIN_TRAIL;
                this.stain[idx] = nextTrail;
              }
            }
          } else if (effectiveDepthMm > 32) {
            // === OUTER SHOULDER BERMS: displaced earth squeezed upward! ===
            const bU = (distLat - halfW) / (bermOuter - halfW); // 0 at tire wall -> 1 at outer toe
            const bermBell = Math.sin(bU * Math.PI); // Smooth raised ridge peaking right next to trough!
            const microVar = 0.85 + 0.25 * cellHash(cx, cy);
            const goalBerm = Math.round(maxBermMm * bermBell * microVar * gravelResist);
            const curH = this.heightMm[idx];
            // Only raise berm where it isn't already a deeper carved rut (crossing ruts reshapes cleanly!)
            if (curH > -45 && curH < goalBerm) {
              this.heightMm[idx] = Math.round(curH + (goalBerm - curH) * (sculptLerp * 0.58));
            }
          }
        }
      }
    }
  }

  /**
   * Chassis Belly-Drag Center Scrape:
   * Planes off raised soil ridges between left & right tracks and leaves a glossy
   * smoothed skidplate drag smear down the center of the vehicle path!
   */
  carveBellySegment(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    bellyHalfW: number,
    bellyPenCm: number,
    terrain: TerrainType
  ) {
    if (terrain === 'water' || terrain === 'road' || terrain === 'bridge' || terrain === 'rock') return;
    if (bellyPenCm < 0.4) return;

    const dx = x1 - x0;
    const dy = y1 - y0;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 0.15) return;

    const dirX = dx / segLen;
    const dirY = dy / segLen;
    const perpX = -dirY;
    const perpY = dirX;

    const steps = Math.max(1, Math.ceil(segLen / 2.0));
    const pad = Math.ceil((bellyHalfW + 2) / DEFORM_CELL);
    const minCx = Math.floor((Math.min(x0, x1) - bellyHalfW - 2) / DEFORM_CELL);
    const maxCx = Math.ceil((Math.max(x0, x1) + bellyHalfW + 2) / DEFORM_CELL);
    const minCy = Math.floor((Math.min(y0, y1) - bellyHalfW - 2) / DEFORM_CELL);
    const maxCy = Math.ceil((Math.max(y0, y1) + bellyHalfW + 2) / DEFORM_CELL);
    this.markDirty(minCx - 1, minCy - 1, maxCx + 1, maxCy + 1);

    const targetPlaneMm = -Math.min(180, Math.round(bellyPenCm * 8.5));
    const smearStrength = Math.min(220, Math.round(70 + bellyPenCm * 14));

    for (let s = 0; s <= steps; s++) {
      const t = steps > 0 ? s / steps : 1;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      const ccx = Math.floor(px / DEFORM_CELL);
      const ccy = Math.floor(py / DEFORM_CELL);

      for (let oy = -pad; oy <= pad; oy++) {
        const cy = ccy + oy;
        if (cy < 1 || cy >= this.rows - 1) continue;
        const wy = (cy + 0.5) * DEFORM_CELL;
        for (let ox = -pad; ox <= pad; ox++) {
          const cx = ccx + ox;
          if (cx < 1 || cx >= this.cols - 1) continue;
          const wx = (cx + 0.5) * DEFORM_CELL;
          const relX = wx - px;
          const relY = wy - py;
          if (Math.abs(relX * dirX + relY * dirY) > 3.5) continue;
          const distLat = Math.abs(relX * perpX + relY * perpY);
          if (distLat > bellyHalfW) continue;

          const idx = cy * this.cols + cx;
          // Plane off high center mud ridges down to skidplate depth
          if (this.heightMm[idx] > targetPlaneMm) {
            this.heightMm[idx] = Math.round(
              this.heightMm[idx] + (targetPlaneMm - this.heightMm[idx]) * 0.45
            );
          }
          // Glossy smoothed scrape center smear
          if (this.stainKind[idx] !== STAIN_CHURN) {
            this.stainKind[idx] = STAIN_BELLY;
            this.stain[idx] = Math.max(this.stain[idx], smearStrength);
          }
        }
      }
    }
  }

  /**
   * Front Grader Blade / Compactor Roller physically levels carved ruts & berms back flat!
   */
  levelBladePatch(x: number, y: number, angle: number, bladeHalfW: number, strength = 0.24) {
    const fwdX = Math.cos(angle);
    const fwdY = Math.sin(angle);
    const perpX = -fwdY;
    const perpY = fwdX;
    const pad = Math.ceil((bladeHalfW + 4) / DEFORM_CELL);
    const ccx = Math.floor(x / DEFORM_CELL);
    const ccy = Math.floor(y / DEFORM_CELL);
    this.markDirty(ccx - pad - 1, ccy - pad - 1, ccx + pad + 1, ccy + pad + 1);

    for (let oy = -pad; oy <= pad; oy++) {
      const cy = ccy + oy;
      if (cy < 1 || cy >= this.rows - 1) continue;
      const wy = (cy + 0.5) * DEFORM_CELL;
      for (let ox = -pad; ox <= pad; ox++) {
        const cx = ccx + ox;
        if (cx < 1 || cx >= this.cols - 1) continue;
        const wx = (cx + 0.5) * DEFORM_CELL;
        const relX = wx - x;
        const relY = wy - y;
        if (Math.abs(relX * fwdX + relY * fwdY) > 4.5) continue;
        if (Math.abs(relX * perpX + relY * perpY) > bladeHalfW) continue;

        const idx = cy * this.cols + cx;
        this.heightMm[idx] = Math.round(this.heightMm[idx] * (1 - strength));
        if (this.stainKind[idx] === STAIN_CHURN || this.stainKind[idx] === STAIN_BELLY) {
          this.stain[idx] = Math.round(this.stain[idx] * (1 - strength * 0.8));
        }
      }
    }
  }

  /**
   * Organic Gravel Mound Dump:
   * Physically fills deep carved ruts and raises a sunlit, bumpy crushed-rock mound!
   */
  dumpGravelMound(x: number, y: number, radiusPx: number) {
    const pad = Math.ceil((radiusPx + 4) / DEFORM_CELL);
    const ccx = Math.floor(x / DEFORM_CELL);
    const ccy = Math.floor(y / DEFORM_CELL);
    this.markDirty(ccx - pad - 2, ccy - pad - 2, ccx + pad + 2, ccy + pad + 2);

    for (let oy = -pad; oy <= pad; oy++) {
      const cy = ccy + oy;
      if (cy < 1 || cy >= this.rows - 1) continue;
      const wy = (cy + 0.5) * DEFORM_CELL;
      for (let ox = -pad; ox <= pad; ox++) {
        const cx = ccx + ox;
        if (cx < 1 || cx >= this.cols - 1) continue;
        const wx = (cx + 0.5) * DEFORM_CELL;
        const d = Math.hypot(wx - x, wy - y);
        const ang = Math.atan2(wy - y, wx - x);
        const localRadius =
          radiusPx *
          (0.84 +
            0.12 * Math.sin(ang * 3 + x * 0.07) +
            0.08 * Math.cos(ang * 5 - y * 0.09));
        if (d > localRadius) continue;

        // Irregular organic pile outline
        const grain = cellHash(cx, cy);
        const u = d / localRadius;
        const falloff = Math.max(0, 1 - u * u);
        const idx = cy * this.cols + cx;

        const addGravel = Math.round((falloff * 245 + grain * 28) * Math.min(1, (1 - u) * 2.2));
        this.gravel[idx] = Math.min(255, Math.max(this.gravel[idx], addGravel));

        // Physically fill deep negative ruts AND crown a subtle bumpy stone mound (+50..+85mm)
        const targetH = Math.round(falloff * 78 + grain * 18);
        const curH = this.heightMm[idx];
        if (curH < targetH) {
          this.heightMm[idx] = Math.round(curH + (targetH - curH) * Math.min(1, 0.55 + falloff * 0.45));
        }
        // Clear dark mud churn underneath freshly dumped aggregate
        if (this.stainKind[idx] === STAIN_CHURN || this.stainKind[idx] === STAIN_BELLY) {
          this.stain[idx] = Math.round(this.stain[idx] * (1 - falloff * 0.9));
        }
      }
    }
  }

  /**
   * Re-shade ONLY the dirty bounding box using real finite-difference surface normals
   * dotted with top-left sunlight, plus AO troughs, sunlit berms, standing water sheen
   * in deep wet ruts, and multi-tone crushed gravel mounds!
   */
  flush(backdrop: SoilBackdropSampler) {
    if (this.dirtyMaxX < this.dirtyMinX || this.dirtyMaxY < this.dirtyMinY) return;

    const x0 = Math.max(1, this.dirtyMinX);
    const y0 = Math.max(1, this.dirtyMinY);
    const x1 = Math.min(this.cols - 2, this.dirtyMaxX);
    const y1 = Math.min(this.rows - 2, this.dirtyMaxY);
    const rw = x1 - x0 + 1;
    const rh = y1 - y0 + 1;
    if (rw <= 0 || rh <= 0) {
      this.resetDirty();
      return;
    }

    const img = this.ctx.createImageData(rw, rh);
    const data = img.data;
    const cols = this.cols;
    const hArr = this.heightMm;
    const gArr = this.gravel;
    const sArr = this.stain;
    const skArr = this.stainKind;

    for (let cy = y0; cy <= y1; cy++) {
      const wy = (cy + 0.5) * DEFORM_CELL;
      const rowOff = cy * cols;
      const outRow = (cy - y0) * rw;

      for (let cx = x0; cx <= x1; cx++) {
        const idx = rowOff + cx;
        const h = hArr[idx];
        const g = gArr[idx];
        const st = sArr[idx];
        const sk = skArr[idx];

        const hL = hArr[idx - 1];
        const hR = hArr[idx + 1];
        const hU = hArr[idx - cols];
        const hD = hArr[idx + cols];
        const dhx = (hR - hL) * 0.5;
        const dhy = (hD - hU) * 0.5;
        const hasRelief = h !== 0 || dhx !== 0 || dhy !== 0;

        if (!hasRelief && g === 0 && st === 0) continue;

        const wx = (cx + 0.5) * DEFORM_CELL;
        const pIdx = (outRow + (cx - x0)) * 4;

        // Compute real surface normal N = normalize(-dhx, -dhy, reliefScale)
        const nz = 42;
        const nLen = Math.hypot(dhx, dhy, nz);
        const nx = -dhx / nLen;
        const ny = -dhy / nLen;
        const nzv = nz / nLen;
        const dot = nx * SUN_X + ny * SUN_Y + nzv * SUN_Z;
        // Relative illumination vs flat ground (SUN_Z): >0 sunlit face, <0 shadowed wall
        const shade = dot - SUN_Z;

        // 1. Organic Gravel Mound (lit multi-tone crushed stone!)
        if (g > 12) {
          const grain = cellHash(cx, cy);
          const baseStone = 142 + grain * 30;
          const lit = 1 + shade * 0.95;
          const rr = Math.max(30, Math.min(235, Math.round(baseStone * lit)));
          const gg = Math.max(32, Math.min(238, Math.round((baseStone + 4) * lit)));
          const bb = Math.max(36, Math.min(242, Math.round((baseStone + 9) * lit)));
          data[pIdx] = rr;
          data[pIdx + 1] = gg;
          data[pIdx + 2] = bb;
          data[pIdx + 3] = Math.min(242, Math.round(g * 0.94));
          continue;
        }

        const t = backdrop.getTerrainAt(wx, wy);

        // 2. Rigid surface marks (Rubber skids, Mud carry-out, Wet river carry-out)
        if (t === 'road' || t === 'bridge' || t === 'rock') {
          if (st <= 2) continue;
          if (sk === STAIN_RUBBER) {
            data[pIdx] = 10;
            data[pIdx + 1] = 12;
            data[pIdx + 2] = 15;
            data[pIdx + 3] = Math.min(180, Math.round(st * 0.72));
          } else if (sk === STAIN_MUD) {
            const grain = cellHash(cx, cy) * 10;
            data[pIdx] = Math.round(58 + grain);
            data[pIdx + 1] = Math.round(45 + grain * 0.8);
            data[pIdx + 2] = Math.round(31 + grain * 0.6);
            data[pIdx + 3] = Math.min(185, Math.round(st * 0.82));
          } else if (sk === STAIN_WET) {
            data[pIdx] = 18;
            data[pIdx + 1] = 28;
            data[pIdx + 2] = 36;
            data[pIdx + 3] = Math.min(125, Math.round(st * 0.65));
          }
          continue;
        }

        // 3. Natural Deformable Earth Relief (Dirt / Sand / Mud / Gravel)
        const grain = cellHash(cx, cy);
        let baseR = 64;
        let baseG = 58;
        let baseB = 46;
        if (t === 'mud') {
          baseR = 44;
          baseG = 34;
          baseB = 24;
        } else if (t === 'sand') {
          baseR = 114;
          baseG = 98;
          baseB = 67;
        } else if (t === 'gravel') {
          baseR = 108;
          baseG = 112;
          baseB = 116;
        }

        // Compacted desire-path trail on dry dirt: slightly warmer, flattened earth
        if (sk === STAIN_TRAIL && h > -35) {
          const tf = st / 255;
          baseR = Math.round(baseR + tf * 22);
          baseG = Math.round(baseG + tf * 14);
          baseB = Math.round(baseB + tf * 4);
        } else if (sk === STAIN_MUD) {
          // Mud carried onto dry dirt darkens the track into rich brown mud
          const mf = (st / 255) * 0.75;
          baseR = Math.round(baseR * (1 - mf) + 46 * mf);
          baseG = Math.round(baseG * (1 - mf) + 35 * mf);
          baseB = Math.round(baseB * (1 - mf) + 24 * mf);
        }

        // Ambient occlusion in recessed troughs + sunlit warm highlights on raised berms!
        const depthNorm = Math.max(0, Math.min(1, -h / 240));
        const bermNorm = Math.max(0, Math.min(1, h / 90));
        // Soften shallow surface disturbance: relief contrast ramps up with actual depth/slope
        const dist = Math.min(1, Math.abs(h) / 140 + Math.hypot(dhx, dhy) / 90);
        const prom = 0.08 + 0.92 * dist * dist * (3 - 2 * dist);
        const ao = 1 - depthNorm * 0.56 * prom + bermNorm * 0.26 * prom;
        const slopeLight = 1 + shade * 1.45 * prom; // Directional lighting, gentle when shallow
        const roughGrain = sk === STAIN_CHURN ? grain * 15 : grain * 5;

        let rr = Math.round(baseR * ao * slopeLight + roughGrain);
        let gg = Math.round(baseG * ao * slopeLight + roughGrain * 0.9);
        let bb = Math.round(baseB * ao * slopeLight + roughGrain * 0.8);

        // Belly-drag smoothed sheen down center ridge
        if (sk === STAIN_BELLY) {
          const bf = (st / 255) * 0.35;
          rr = Math.round(rr * (1 - bf) + 64 * bf);
          gg = Math.round(gg * (1 - bf) + 56 * bf);
          bb = Math.round(bb * (1 - bf) + 48 * bf);
        }

        // Water seepage & cool sky reflection inside deep wet mud ruts (>14cm deep)!
        if (h < -140 && t !== 'sand') {
          const moist = backdrop.getMoistureAt(wx, wy);
          if (moist > 0.48) {
            const puddle = Math.min(1, (-h - 140) / 170) * Math.min(1, (moist - 0.48) / 0.32);
            // Glossy dark wet reflection with subtle cool sky glint along the deepest centerline
            const glint = Math.max(0, 0.35 + shade * 1.6) * puddle;
            rr = Math.round(rr * (1 - puddle * 0.45) + 32 * puddle * 0.45 + glint * 34);
            gg = Math.round(gg * (1 - puddle * 0.45) + 48 * puddle * 0.45 + glint * 54);
            bb = Math.round(bb * (1 - puddle * 0.45) + 58 * puddle * 0.45 + glint * 72);
          }
        }

        // Alpha blends seamlessly into underlying base terrain wherever deformation exists
        const reliefMag = Math.min(1, (Math.abs(h) / 55) + (Math.hypot(dhx, dhy) / 38));
        const stainMag = st / 255;
        const alphaFrac = Math.min(0.92, Math.max(reliefMag * 0.88 * (0.3 + 0.7 * prom), stainMag * 0.5));

        data[pIdx] = Math.max(8, Math.min(235, rr));
        data[pIdx + 1] = Math.max(8, Math.min(235, gg));
        data[pIdx + 2] = Math.max(8, Math.min(235, bb));
        data[pIdx + 3] = Math.round(alphaFrac * 255);
      }
    }

    this.ctx.putImageData(img, x0, y0);
    this.resetDirty();
  }
}
