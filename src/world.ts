import { Boulder, Bunker, LevelId, PontoonBridge, RoadSite, SalvageCrate, SoilSample, Structure, TerrainType, Vec2 } from './types';

export const TILE_SIZE = 24;
export const MAP_COLS = 180;
export const MAP_ROWS = 135;
export const WORLD_W = MAP_COLS * TILE_SIZE; // 4320
export const WORLD_H = MAP_ROWS * TILE_SIZE; // 3240

// Simple seeded PRNG (Mulberry32)
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fast 2D value noise with smoothstep interpolation
class Noise2D {
  private perm: Uint8Array;
  constructor(seed: number) {
    const rng = createRng(seed);
    this.perm = new Uint8Array(512);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) this.perm[i] = p[i & 255];
  }

  private hash(x: number, y: number): number {
    return this.perm[(this.perm[x & 255] + (y & 255)) & 255] / 255;
  }

  sample(x: number, y: number): number {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);

    const a = this.hash(xi, yi);
    const b = this.hash(xi + 1, yi);
    const c = this.hash(xi, yi + 1);
    const d = this.hash(xi + 1, yi + 1);

    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  fbm(x: number, y: number, octaves = 4): number {
    let val = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      val += this.sample(x * freq, y * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.02;
    }
    return val / norm;
  }
}

export class World {
  elevation: Float32Array;
  moisture: Float32Array;
  terrain: TerrainType[];
  wear: Float32Array;       // 0..1 smooth-rolling soil compaction
  mudDepthCm: Float32Array; // 0..55 cm deformable soil thickness over firm subsoil
  bearingK: Float32Array;   // Soil bearing stiffness (36 soft mud -> 160 dirt -> 900 asphalt)
  rutDepthCm: Float32Array; // Physical excavated rut depth in cm (0..mudDepthCm)
  gravelFill: Float32Array; // 0..1 organic gravel reinforcement dumped onto ruts/mud
  riverFlow: { vx: number; vy: number }[];
  bunkers: Bunker[] = [];
  boulders: Boulder[] = [];
  salvage: SalvageCrate[] = [];
  structures: Structure[] = [];
  bridges: PontoonBridge[] = [];
  roadSites: RoadSite[] = [];

  // Offscreen cached canvases
  readonly worldWidth = WORLD_W;
  readonly worldHeight = WORLD_H;
  levelId: LevelId;
  terrainCanvas: HTMLCanvasElement;
  wearCanvas: HTMLCanvasElement;
  wearCtx: CanvasRenderingContext2D;

  constructor(levelId: LevelId = 'frontier', seed = 4209) {
    this.levelId = levelId;
    const size = MAP_COLS * MAP_ROWS;
    this.elevation = new Float32Array(size);
    this.moisture = new Float32Array(size);
    this.terrain = new Array<TerrainType>(size);
    this.wear = new Float32Array(size);
    this.mudDepthCm = new Float32Array(size);
    this.bearingK = new Float32Array(size);
    this.rutDepthCm = new Float32Array(size);
    this.gravelFill = new Float32Array(size);
    this.riverFlow = new Array(size).fill(null).map(() => ({ vx: 0, vy: 0 }));

    this.terrainCanvas = document.createElement('canvas');
    this.terrainCanvas.width = WORLD_W;
    this.terrainCanvas.height = WORLD_H;

    this.wearCanvas = document.createElement('canvas');
    this.wearCanvas.width = WORLD_W;
    this.wearCanvas.height = WORLD_H;
    this.wearCtx = this.wearCanvas.getContext('2d')!;

    if (levelId === 'proving') {
      this.generateProvingGround();
    } else {
      this.generate(seed);
    }
    this.initContinuousSoilFields();
    this.renderTerrainCache();
  }

  private idx(col: number, row: number): number {
    const c = Math.max(0, Math.min(MAP_COLS - 1, col));
    const r = Math.max(0, Math.min(MAP_ROWS - 1, row));
    return r * MAP_COLS + c;
  }

  private generate(seed: number) {
    const elevNoise = new Noise2D(seed);
    const moistNoise = new Noise2D(seed + 137);
    const rng = createRng(seed + 999);

    // 1. Place 5 bunkers in distinct regions
    this.bunkers = [
      {
        id: 'hub-01',
        code: 'HUB-01',
        name: 'HUB-01 ALPHA',
        x: WORLD_W * 0.44,
        y: WORLD_H * 0.72,
        radius: 64,
        connected: true,
        level: 1,
        deliveriesCompleted: 0,
        signalRadius: 560,
      },
      {
        id: 'outpost-02',
        code: 'OUT-02',
        name: 'OUTPOST-02 REEDFALL',
        x: WORLD_W * 0.77,
        y: WORLD_H * 0.64,
        radius: 56,
        connected: false,
        level: 1,
        deliveriesCompleted: 0,
        signalRadius: 420,
      },
      {
        id: 'outpost-03',
        code: 'OUT-03',
        name: 'OUTPOST-03 MIRE',
        x: WORLD_W * 0.16,
        y: WORLD_H * 0.52,
        radius: 56,
        connected: false,
        level: 1,
        deliveriesCompleted: 0,
        signalRadius: 420,
      },
      {
        id: 'outpost-04',
        code: 'OUT-04',
        name: 'OUTPOST-04 CRATER',
        x: WORLD_W * 0.30,
        y: WORLD_H * 0.18,
        radius: 56,
        connected: false,
        level: 1,
        deliveriesCompleted: 0,
        signalRadius: 440,
      },
      {
        id: 'outpost-05',
        code: 'OUT-05',
        name: 'OUTPOST-05 SPIRE',
        x: WORLD_W * 0.80,
        y: WORLD_H * 0.20,
        radius: 56,
        connected: false,
        level: 1,
        deliveriesCompleted: 0,
        signalRadius: 480,
      },
    ];

    // 2. Generate elevation and moisture fields
    for (let r = 0; r < MAP_ROWS; r++) {
      for (let c = 0; c < MAP_COLS; c++) {
        const i = r * MAP_COLS + c;
        const nx = c / 38;
        const ny = r / 38;
        let e = elevNoise.fbm(nx, ny, 4);
        const m = moistNoise.fbm(nx * 1.15 + 10, ny * 1.15 + 10, 3);

        // Higher terrain toward north-east (Spire) & north-west (Crater)
        const northBias = Math.max(0, 1 - r / (MAP_ROWS * 0.8)) * 0.22;
        e = Math.min(1, Math.max(0, e * 0.82 + northBias));

        // Carve a dramatic meandering river flowing north-to-south around col ~108
        const riverCenterCol =
          106 + Math.sin(r * 0.055) * 14 + Math.cos(r * 0.024) * 9;
        const distToRiver = Math.abs(c - riverCenterCol);

        // Secondary western tributary joining near south
        const tribCenterRow =
          78 + Math.sin(c * 0.06) * 8;
        const distToTrib = c < 65 ? Math.abs(r - tribCenterRow) : 999;

        const isRiver = distToRiver < 3.6 || (distToTrib < 2.5 && c > 8 && c < 60);

        if (isRiver) {
          e = Math.max(0.28, e - 0.08);
          if (distToRiver < 3.6) {
            const slopeX = Math.cos(r * 0.055) * 14 * 0.055 - Math.sin(r * 0.024) * 9 * 0.024;
            const len = Math.hypot(slopeX, 1) || 1;
            this.riverFlow[i] = { vx: (slopeX / len) * 58, vy: (1 / len) * 58 };
          } else {
            this.riverFlow[i] = { vx: 42, vy: 12 };
          }
        }

        // Flatten around bunkers so they sit on clear plateaus
        const wx = (c + 0.5) * TILE_SIZE;
        const wy = (r + 0.5) * TILE_SIZE;
        let nearBunker = false;
        for (const b of this.bunkers) {
          const d = Math.hypot(wx - b.x, wy - b.y);
          if (d < 155) {
            nearBunker = true;
            const t = Math.max(0, 1 - d / 155);
            const targetE = b.id === 'outpost-05' ? 0.68 : 0.45;
            e = e * (1 - t) + targetE * t;
          }
        }

        this.elevation[i] = e;
        this.moisture[i] = m;

        if (nearBunker && this.bunkers.some((b) => Math.hypot(wx - b.x, wy - b.y) < 92)) {
          this.terrain[i] = 'road';
        } else if (isRiver && !nearBunker) {
          this.terrain[i] = 'water';
        } else if (e > 0.78) {
          this.terrain[i] = 'rock';
        } else if (m > 0.60 && e < 0.56) {
          this.terrain[i] = 'mud';
        } else if (m < 0.37 && e < 0.58) {
          this.terrain[i] = 'sand';
        } else {
          this.terrain[i] = 'dirt';
        }
      }
    }

    // Smooth elevation field so riverbanks & terrain transitions are gentle drivable slopes, never vertical 1-tile walls!
    this.smoothElevation(3);

    // 3. Scatter boulders (obstacles + winch grapple points!)
    for (let k = 0; k < 210; k++) {
      const x = 120 + rng() * (WORLD_W - 240);
      const y = 120 + rng() * (WORLD_H - 240);
      if (this.bunkers.some((b) => Math.hypot(x - b.x, y - b.y) < 175)) continue;
      const t = this.getTerrainAt(x, y);
      if (t === 'water' || t === 'road') continue;
      const radius = 12 + rng() * 16;
      this.boulders.push({ x, y, radius });
    }

    // 4. Scatter salvage crates (bonus credits discovered with scanner)
    for (let k = 0; k < 22; k++) {
      const x = 160 + rng() * (WORLD_W - 320);
      const y = 160 + rng() * (WORLD_H - 320);
      if (this.bunkers.some((b) => Math.hypot(x - b.x, y - b.y) < 240)) continue;
      const t = this.getTerrainAt(x, y);
      if (t === 'water' || t === 'rock') continue;
      this.salvage.push({
        id: `salvage-${k}`,
        x,
        y,
        credits: 35 + Math.floor(rng() * 55),
        collected: false,
      });
    }
  }

  /** Purpose-built Driving Proving Ground for testing physics, gears, traction & slopes */
  private generateProvingGround() {
    // 1. Central Test Garage (covers entire proving ground with signal!) + 1 remote pad for contracts
    this.bunkers = [
      {
        id: 'hub-01',
        code: 'TEST-01',
        name: 'TEST-01 GARAGE',
        x: WORLD_W * 0.24,
        y: WORLD_H * 0.56,
        radius: 64,
        connected: true,
        level: 3,
        deliveriesCompleted: 0,
        signalRadius: 5000, // Full-map signal coverage for uninterrupted testing
      },
      {
        id: 'test-north',
        code: 'SUMMIT',
        name: 'HILLCLIMB SUMMIT PAD',
        x: WORLD_W * 0.72,
        y: WORLD_H * 0.22,
        radius: 56,
        connected: true,
        level: 3,
        deliveriesCompleted: 0,
        signalRadius: 1200,
      },
    ];

    for (let r = 0; r < MAP_ROWS; r++) {
      for (let c = 0; c < MAP_COLS; c++) {
        const i = r * MAP_COLS + c;
        let e = 0.42;
        let t: TerrainType = 'dirt';

        // 1) Long High-Speed Asphalt Oval / Drag Straight (cols 30..145, rows 66..112)
        const onSouthStraight = r >= 98 && r <= 107 && c >= 30 && c <= 145;
        const onMidStraight = r >= 68 && r <= 76 && c >= 30 && c <= 145;
        const onWestBend = c >= 28 && c <= 37 && r >= 68 && r <= 107;
        const onEastBend = c >= 138 && c <= 147 && r >= 68 && r <= 107;

        // 2) Parallel Surface Test Lanes inside the oval (rows 80..94)
        const onMudPit = r >= 81 && r <= 86 && c >= 45 && c <= 90;
        const onSandPit = r >= 88 && r <= 94 && c >= 45 && c <= 90;
        const onGravelStrip = r >= 81 && r <= 94 && c >= 94 && c <= 132;

        // 3) Steep Hillclimb Ramp (north-east, rows 20..62, cols 102..145)
        if (r >= 18 && r <= 62 && c >= 100 && c <= 148) {
          const hillT = Math.max(0, Math.min(1, (62 - r) / 40));
          e = 0.42 + hillT * 0.46; // rises smoothly from 0.42 -> 0.88!
          t = c >= 118 && c <= 128 ? 'road' : c < 118 ? 'dirt' : 'rock';
        }

        // 4) North-West Skidpad (giant open asphalt + sand drift circle!)
        const skidDist = Math.hypot(c - 64, r - 38);
        if (skidDist < 19) {
          t = skidDist < 11 ? 'road' : 'sand';
        }

        // 5) River Crossing Channel (west side, cols 12..19, rows 20..115)
        if (c >= 13 && c <= 18 && r >= 18 && r <= 116) {
          t = 'water';
          e = 0.38;
          this.riverFlow[i] = { vx: 0, vy: 62 };
        }

        if (onSouthStraight || onMidStraight || onWestBend || onEastBend) {
          t = 'road';
        } else if (onMudPit) {
          t = 'mud';
          e = 0.415;
        } else if (onSandPit) {
          t = 'sand';
          e = 0.42;
        } else if (onGravelStrip) {
          t = 'gravel';
          e = 0.42;
        }

        // Flatten around garage pads
        const wx = (c + 0.5) * TILE_SIZE;
        const wy = (r + 0.5) * TILE_SIZE;
        for (const b of this.bunkers) {
          if (Math.hypot(wx - b.x, wy - b.y) < 92) {
            t = 'road';
          }
        }

        this.elevation[i] = e;
        this.moisture[i] = t === 'mud' ? 0.85 : t === 'sand' ? 0.2 : 0.5;
        this.terrain[i] = t;
      }
    }

    // Smooth elevation transitions across pits & riverbanks so there are zero invisible gravity steps
    this.smoothElevation(2);

    // Slalom boulders along the southern straight shoulder & winch anchors by mud pit
    for (let k = 0; k < 6; k++) {
      this.boulders.push({
        x: (52 + k * 14) * TILE_SIZE,
        y: (k % 2 === 0 ? 100.5 : 104.5) * TILE_SIZE,
        radius: 14,
      });
    }
    // Winch test boulders along mud pit edge & hillclimb
    this.boulders.push(
      { x: 52 * TILE_SIZE, y: 78 * TILE_SIZE, radius: 15 },
      { x: 70 * TILE_SIZE, y: 78 * TILE_SIZE, radius: 15 },
      { x: 86 * TILE_SIZE, y: 78 * TILE_SIZE, radius: 15 },
      { x: 112 * TILE_SIZE, y: 42 * TILE_SIZE, radius: 16 },
      { x: 132 * TILE_SIZE, y: 34 * TILE_SIZE, radius: 16 }
    );
  }

  /** Populate continuous soil thickness (cm) & bearing stiffness fields with smooth organic gradients */
  private initContinuousSoilFields() {
    for (let i = 0; i < MAP_COLS * MAP_ROWS; i++) {
      const t = this.terrain[i];
      const m = this.moisture[i];
      if (t === 'road' || t === 'bridge' || t === 'rock') {
        this.mudDepthCm[i] = 0;
        this.bearingK[i] = 900;
      } else if (t === 'gravel') {
        this.mudDepthCm[i] = 3;
        this.bearingK[i] = 320;
      } else if (t === 'water') {
        this.mudDepthCm[i] = 14;
        this.bearingK[i] = 110;
      } else if (t === 'mud') {
        // Saturated soft earth: low bearingK (34..46) over deep natural earth (46..54 cm)!
        const bogFrac = Math.max(0, Math.min(1, (m - 0.58) / 0.32));
        this.mudDepthCm[i] = 44 + bogFrac * 12;
        this.bearingK[i] = 46 - bogFrac * 12;
      } else if (t === 'sand') {
        // Deep loose sand (no shallow bedrock!)
        this.mudDepthCm[i] = 36;
        this.bearingK[i] = 88;
      } else {
        // Dirt IS firm earth ("hard mud"): deep continuous soil (~46cm), held up by high bearingK (135..225)!
        const wet = Math.max(0, Math.min(1, (m - 0.35) / 0.30));
        this.mudDepthCm[i] = 44 + wet * 6;
        this.bearingK[i] = 225 - wet * 90;
      }
    }

    // Smooth soil gradients across natural terrain (keep engineered roads/bridges sharp!)
    const tmpDepth = new Float32Array(this.mudDepthCm.length);
    const tmpK = new Float32Array(this.bearingK.length);
    for (let pass = 0; pass < 2; pass++) {
      for (let r = 0; r < MAP_ROWS; r++) {
        for (let c = 0; c < MAP_COLS; c++) {
          const i = r * MAP_COLS + c;
          const t = this.terrain[i];
          if (t === 'road' || t === 'bridge' || t === 'rock' || t === 'water') {
            tmpDepth[i] = this.mudDepthCm[i];
            tmpK[i] = this.bearingK[i];
            continue;
          }
          let sumD = 0;
          let sumK = 0;
          let cnt = 0;
          for (let dr = -1; dr <= 1; dr++) {
            const rr = r + dr;
            if (rr < 0 || rr >= MAP_ROWS) continue;
            for (let dc = -1; dc <= 1; dc++) {
              const cc = c + dc;
              if (cc < 0 || cc >= MAP_COLS) continue;
              const ni = rr * MAP_COLS + cc;
              const nt = this.terrain[ni];
              if (nt === 'road' || nt === 'bridge' || nt === 'water') continue;
              sumD += this.mudDepthCm[ni];
              sumK += this.bearingK[ni];
              cnt++;
            }
          }
          tmpDepth[i] = cnt > 0 ? sumD / cnt : this.mudDepthCm[i];
          tmpK[i] = cnt > 0 ? sumK / cnt : this.bearingK[i];
        }
      }
      this.mudDepthCm.set(tmpDepth);
      this.bearingK.set(tmpK);
    }
  }

  /** Bilinear sampler for any continuous Float32Array field */
  private sampleBilinear(field: Float32Array, x: number, y: number): number {
    const gx = x / TILE_SIZE - 0.5;
    const gy = y / TILE_SIZE - 0.5;
    const c0 = Math.max(0, Math.min(MAP_COLS - 1, Math.floor(gx)));
    const r0 = Math.max(0, Math.min(MAP_ROWS - 1, Math.floor(gy)));
    const c1 = Math.min(MAP_COLS - 1, c0 + 1);
    const r1 = Math.min(MAP_ROWS - 1, r0 + 1);
    const fx = Math.max(0, Math.min(1, gx - c0));
    const fy = Math.max(0, Math.min(1, gy - r0));

    const v00 = field[r0 * MAP_COLS + c0];
    const v10 = field[r0 * MAP_COLS + c1];
    const v01 = field[r1 * MAP_COLS + c0];
    const v11 = field[r1 * MAP_COLS + c1];

    const top = v00 + (v10 - v00) * fx;
    const bot = v01 + (v11 - v01) * fx;
    return top + (bot - top) * fy;
  }

  private renderTerrainCache() {
    const ctx = this.terrainCanvas.getContext('2d')!;
    const img = ctx.createImageData(WORLD_W, WORLD_H);
    const data = img.data;

    // Paint per-pixel colors respecting continuous soil gradients (mudDepthCm, moisture, elevation!)
    for (let r = 0; r < MAP_ROWS; r++) {
      for (let c = 0; c < MAP_COLS; c++) {
        const i = r * MAP_COLS + c;
        const t = this.terrain[i];
        const e = this.elevation[i];

        // Check contour line boundary with right/bottom neighbors
        const contourBand = Math.floor(e * 12);
        const rightBand = c < MAP_COLS - 1 ? Math.floor(this.elevation[i + 1] * 12) : contourBand;
        const downBand = r < MAP_ROWS - 1 ? Math.floor(this.elevation[i + MAP_COLS] * 12) : contourBand;
        const isContour = t !== 'water' && (contourBand !== rightBand || contourBand !== downBand);

        for (let py = 0; py < TILE_SIZE; py++) {
          const wy = r * TILE_SIZE + py;
          for (let px = 0; px < TILE_SIZE; px++) {
            const wx = c * TILE_SIZE + px;
            const pIdx = (wy * WORLD_W + wx) * 4;

            let red = 48;
            let grn = 55;
            let blu = 52;

            if (t === 'water') {
              red = 20;
              grn = 58;
              blu = 78;
            } else if (t === 'road') {
              red = 56;
              grn = 62;
              blu = 69;
            } else if (t === 'gravel') {
              red = 112 + e * 20;
              grn = 117 + e * 20;
              blu = 122 + e * 18;
            } else if (t === 'rock') {
              red = 68 + e * 36;
              grn = 72 + e * 34;
              blu = 76 + e * 32;
            } else {
              // Continuous natural soil gradient: dry firm earth <-> damp loam <-> deep saturated mud (driven by bearingK!)
              const kPx = this.sampleBilinear(this.bearingK, wx, wy);
              const moistPx = this.sampleBilinear(this.moisture, wx, wy);
              const mudT = Math.max(0, Math.min(1, (150 - kPx) / 110));
              const sandT = t === 'sand'
                ? Math.max(0.35, Math.min(1, (0.44 - moistPx) / 0.24))
                : Math.max(0, Math.min(1, (0.39 - moistPx) / 0.16)) * (1 - mudT);

              // Base dirt loam
              const dirtR = 48 + e * 36;
              const dirtG = 56 + e * 32;
              const dirtB = 49 + e * 22;

              // Dry sand ochre
              const sandR = 92 + e * 34;
              const sandG = 81 + e * 28;
              const sandB = 56 + e * 18;

              // Deep saturated mud bog (darker where deeper!)
              const mudR = 40 - mudT * 10 + e * 14;
              const mudG = 35 - mudT * 9 + e * 12;
              const mudB = 29 - mudT * 7 + e * 10;

              red = dirtR * (1 - sandT) + sandR * sandT;
              grn = dirtG * (1 - sandT) + sandG * sandT;
              blu = dirtB * (1 - sandT) + sandB * sandT;

              red = red * (1 - mudT) + mudR * mudT;
              grn = grn * (1 - mudT) + mudG * mudT;
              blu = blu * (1 - mudT) + mudB * mudT;
            }

            // Subtle texture grain
            const grain = (((wx * 13 ^ wy * 29) & 15) - 8) * 0.7;

            let rr = red + grain;
            let gg = grn + grain;
            let bb = blu + grain;

            // Draw sharp topographic contour line on tile edge
            if (
              isContour &&
              ((contourBand !== rightBand && px >= TILE_SIZE - 2) ||
                (contourBand !== downBand && py >= TILE_SIZE - 2))
            ) {
              rr = rr * 0.55 + 95 * 0.45;
              gg = gg * 0.55 + 150 * 0.45;
              bb = bb * 0.55 + 165 * 0.45;
            }

            // Subtle tactical survey grid every 4 tiles
            if ((c % 4 === 0 && px === 0) || (r % 4 === 0 && py === 0)) {
              rr += 5;
              gg += 8;
              bb += 10;
            }

            data[pIdx] = Math.max(0, Math.min(255, rr));
            data[pIdx + 1] = Math.max(0, Math.min(255, gg));
            data[pIdx + 2] = Math.max(0, Math.min(255, bb));
            data[pIdx + 3] = 255;
          }
        }
      }
    }

    ctx.putImageData(img, 0, 0);

    // Draw subtle boulder shadows & rocky shapes onto terrain cache
    for (const b of this.boulders) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.beginPath();
      ctx.ellipse(4, 5, b.radius, b.radius * 0.85, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#535b63';
      ctx.strokeStyle = '#7e8994';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const sides = 7;
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const rad = b.radius * (0.82 + ((s * 37) % 10) * 0.025);
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Paint tactical zone stencils on the Proving Ground map
    if (this.levelId === 'proving') {
      const labels: [string, number, number][] = [
        ['HIGH-SPEED ASPHALT STRAIGHT', 88 * TILE_SIZE, 72.5 * TILE_SIZE],
        ['SLALOM & BRAKING ZONE', 88 * TILE_SIZE, 109.5 * TILE_SIZE],
        ['DEEP MUD PIT', 67 * TILE_SIZE, 84 * TILE_SIZE],
        ['LOOSE SAND STRIP', 67 * TILE_SIZE, 91.5 * TILE_SIZE],
        ['GRAVEL TEST LANE', 113 * TILE_SIZE, 88 * TILE_SIZE],
        ['ASPHALT + SAND SKIDPAD', 64 * TILE_SIZE, 38 * TILE_SIZE],
        ['STEEP HILLCLIMB RAMP ▲', 123 * TILE_SIZE, 46 * TILE_SIZE],
        ['RIVER CROSSING', 15.5 * TILE_SIZE, 64 * TILE_SIZE],
      ];
      ctx.save();
      ctx.font = '800 18px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(230, 245, 255, 0.28)';
      for (const [text, lx, ly] of labels) {
        ctx.fillText(text, lx, ly);
      }
      ctx.restore();
    }
  }

  getTileCoords(x: number, y: number): { col: number; row: number } {
    return {
      col: Math.max(0, Math.min(MAP_COLS - 1, Math.floor(x / TILE_SIZE))),
      row: Math.max(0, Math.min(MAP_ROWS - 1, Math.floor(y / TILE_SIZE))),
    };
  }

  getRoadSiteAt(x: number, y: number): RoadSite | null {
    for (const site of this.roadSites) {
      if (this.isPointInRoadSite(x, y, site, 2)) return site;
    }
    return null;
  }

  getTerrainAt(x: number, y: number): TerrainType {
    const { col, row } = this.getTileCoords(x, y);
    return this.terrain[this.idx(col, row)];
  }

  getElevationAt(x: number, y: number): number {
    const { col, row } = this.getTileCoords(x, y);
    return this.elevation[this.idx(col, row)];
  }

  getWearAt(x: number, y: number): number {
    const { col, row } = this.getTileCoords(x, y);
    return this.wear[this.idx(col, row)];
  }

  getRutDepthCm(x: number, y: number): number {
    return this.sampleBilinear(this.rutDepthCm, x, y);
  }

  /** Continuous bilinear soil sample at exact world coordinate (x, y) */
  sampleSoilAt(x: number, y: number): SoilSample {
    const { col, row } = this.getTileCoords(x, y);
    const i = this.idx(col, row);
    const t = this.terrain[i];
    if (t === 'road' || t === 'bridge' || t === 'rock') {
      return {
        terrain: t,
        mudDepthCm: 0,
        bearingK: 900,
        rutDepthCm: 0,
        gravelFill: 0,
        moisture: 0,
        wear: 0,
      };
    }
    const gravelFill = this.sampleBilinear(this.gravelFill, x, y);
    const rawDepth = this.sampleBilinear(this.mudDepthCm, x, y);
    const rawK = this.sampleBilinear(this.bearingK, x, y);
    // Organic gravel fill shrinks effective soft mud depth & boosts soil bearing strength!
    const mudDepthCm = Math.max(0, rawDepth * (1 - gravelFill * 0.78));
    const bearingK = rawK * (1 - gravelFill) + 320 * gravelFill;

    return {
      terrain: t,
      mudDepthCm,
      bearingK,
      rutDepthCm: Math.min(mudDepthCm, this.sampleBilinear(this.rutDepthCm, x, y)),
      gravelFill,
      moisture: this.sampleBilinear(this.moisture, x, y),
      wear: this.sampleBilinear(this.wear, x, y),
    };
  }

  /** Dump a Gravel Aggregate bag directly onto mud/ruts anywhere to stabilize & fill ruts! */
  dumpOrganicGravel(x: number, y: number, radiusPx = 56) {
    const { col: c0, row: r0 } = this.getTileCoords(x, y);
    const tileRad = Math.ceil(radiusPx / TILE_SIZE);
    for (let dr = -tileRad; dr <= tileRad; dr++) {
      for (let dc = -tileRad; dc <= tileRad; dc++) {
        const c = c0 + dc;
        const r = r0 + dr;
        if (c < 0 || c >= MAP_COLS || r < 0 || r >= MAP_ROWS) continue;
        const wx = (c + 0.5) * TILE_SIZE;
        const wy = (r + 0.5) * TILE_SIZE;
        const d = Math.hypot(wx - x, wy - y);
        if (d > radiusPx) continue;
        const i = this.idx(c, r);
        if (this.terrain[i] === 'water' || this.terrain[i] === 'road' || this.terrain[i] === 'bridge') continue;
        const falloff = 1 - d / radiusPx;
        this.gravelFill[i] = Math.min(1, this.gravelFill[i] + 0.45 + falloff * 0.55);
        this.rutDepthCm[i] = Math.max(0, this.rutDepthCm[i] * (1 - falloff * 0.85));
      }
    }

    // Visually paint organic crushed gravel bed over the mud/ruts on wearCanvas
    const ctx = this.wearCtx;
    ctx.save();
    const grad = ctx.createRadialGradient(x, y, 6, x, y, radiusPx);
    grad.addColorStop(0, 'rgba(154, 160, 166, 0.88)');
    grad.addColorStop(0.65, 'rgba(136, 142, 148, 0.65)');
    grad.addColorStop(1, 'rgba(120, 126, 132, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, radiusPx, 0, Math.PI * 2);
    ctx.fill();

    // Scattered aggregate stone speckles
    for (let k = 0; k < 42; k++) {
      const a = k * 2.39996;
      const rr = Math.sqrt(k / 42) * (radiusPx * 0.85);
      const sx = x + Math.cos(a) * rr;
      const sy = y + Math.sin(a) * rr;
      ctx.fillStyle = k % 2 === 0 ? 'rgba(205, 212, 218, 0.55)' : 'rgba(82, 88, 94, 0.55)';
      ctx.fillRect(sx - 1.5, sy - 1.5, 3, 2.5);
    }
    ctx.restore();
  }

  getRiverFlowAt(x: number, y: number): { vx: number; vy: number } {
    const { col, row } = this.getTileCoords(x, y);
    const i = this.idx(col, row);
    if (this.terrain[i] !== 'water') return { vx: 0, vy: 0 };
    return this.riverFlow[i];
  }

  /** Box-blur smoothing pass on elevation[] to prevent 1-tile vertical gravity walls at terrain seams */
  private smoothElevation(passes = 2) {
    const tmp = new Float32Array(this.elevation.length);
    for (let p = 0; p < passes; p++) {
      for (let r = 0; r < MAP_ROWS; r++) {
        for (let c = 0; c < MAP_COLS; c++) {
          let sum = 0;
          let cnt = 0;
          for (let dr = -1; dr <= 1; dr++) {
            const rr = r + dr;
            if (rr < 0 || rr >= MAP_ROWS) continue;
            for (let dc = -1; dc <= 1; dc++) {
              const cc = c + dc;
              if (cc < 0 || cc >= MAP_COLS) continue;
              sum += this.elevation[rr * MAP_COLS + cc];
              cnt++;
            }
          }
          tmp[r * MAP_COLS + c] = sum / cnt;
        }
      }
      this.elevation.set(tmp);
    }
  }

  /** Returns gradient vector pointing uphill (positive = higher elevation); flat on bridges */
  getSlopeGradient(x: number, y: number): Vec2 {
    const { col, row } = this.getTileCoords(x, y);
    if (this.terrain[this.idx(col, row)] === 'bridge') {
      return { x: 0, y: 0 };
    }
    const eL = this.elevation[this.idx(col - 1, row)];
    const eR = this.elevation[this.idx(col + 1, row)];
    const eU = this.elevation[this.idx(col, row - 1)];
    const eD = this.elevation[this.idx(col, row + 1)];
    return {
      x: (eR - eL) * 0.5,
      y: (eD - eU) * 0.5,
    };
  }

  /**
   * Emergent per-wheel tire-terrain interaction at exact contact patch (wx, wy):
   * - Tire mark darkness/width scales continuously from slip magnitude, sinkage depth & normal load.
   * - Wheel sinkage & slip excavation physically carve rutDepthCm (in cm) into deformable soil!
   * - Smooth low-slip rolling compacts dirt/sand (+wear) and slightly levels shallow ruts.
   */
  interactWheelPatch(
    wx: number,
    wy: number,
    slipMag: number,
    slipSpeed: number,
    normalLoad: number,
    groundSpeed: number,
    wheelSinkCm: number,
    dt: number,
    hasGrader = false
  ) {
    const { col, row } = this.getTileCoords(wx, wy);
    const i = this.idx(col, row);
    const t = this.terrain[i];
    if (t === 'water') return;

    const loadF = Math.max(0.4, Math.min(2.2, normalLoad / 85));
    const scrub = Math.max(0, Math.min(1, (slipMag - 0.20) / 0.72));
    const motion = Math.max(groundSpeed, slipSpeed);
    if (motion < 5) return;

    const ctx = this.wearCtx;

    // Hard surfaces: rubber marks emerge purely from shear scrub & normal load!
    if (t === 'road' || t === 'bridge' || t === 'rock') {
      if (scrub < 0.05 || slipSpeed < 14) return;
      const alpha = Math.min(0.34, scrub * loadF * 0.24);
      const rad = 1.6 + scrub * 1.1;
      ctx.fillStyle = `rgba(10, 12, 16, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(wx, wy, rad, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (t === 'gravel') {
      if (scrub < 0.12) return;
      const alpha = Math.min(0.18, scrub * loadF * 0.12);
      ctx.fillStyle = `rgba(70, 74, 78, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(wx, wy, 2.0, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    const maxDepth = Math.max(0, this.mudDepthCm[i] * (1 - this.gravelFill[i] * 0.78));
    const workRate = dt * loadF * Math.min(2.2, motion / 65);

    // Physically excavate rutDepthCm from wheel sinkage & spinning excavation!
    if (maxDepth > 2) {
      const excavateCm = Math.max(0, slipSpeed - 12) * 0.26 * dt * (1 - this.rutDepthCm[i] / Math.max(1, maxDepth));
      const imprintTarget = Math.min(maxDepth, wheelSinkCm * 0.85);
      if (this.rutDepthCm[i] < imprintTarget) {
        this.rutDepthCm[i] += (imprintTarget - this.rutDepthCm[i]) * Math.min(1, dt * 1.8);
      }
      this.rutDepthCm[i] = Math.min(maxDepth, this.rutDepthCm[i] + excavateCm);
    }

    // Smooth low-slip rolling compacts dirt/sand & gently smooths shallow ruts (2.2x with Grader!)
    if (t !== 'mud' && scrub < 0.24) {
      const compMult = hasGrader ? 2.2 : 1.0;
      const prevWear = this.wear[i];
      this.wear[i] = Math.min(1, this.wear[i] + workRate * 0.055 * compMult);
      this.rutDepthCm[i] = Math.max(0, this.rutDepthCm[i] - workRate * 0.8 * compMult);

      if (this.wear[i] > 0.65 && prevWear <= 0.65 && t === 'dirt') {
        ctx.fillStyle = 'rgba(84, 76, 62, 0.22)';
        ctx.fillRect(col * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE);
      }
    }

    // Visual wheel rut darkness & width scale continuously with real sinkage depth (cm) & scrub!
    const depthFrac = Math.min(1, wheelSinkCm / 35);
    const alpha = Math.min(0.38, 0.05 + depthFrac * 0.22 + scrub * 0.14);
    const rad = 1.7 + depthFrac * 1.8 + scrub * 0.7;
    ctx.fillStyle =
      t === 'mud'
        ? `rgba(16, 11, 7, ${alpha.toFixed(3)})`
        : t === 'sand'
        ? `rgba(52, 42, 28, ${alpha.toFixed(3)})`
        : `rgba(26, 22, 17, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(wx, wy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Lightweight track helper for Auto-Mules */
  addTireWear(x: number, y: number, angle: number, amount: number) {
    const perpX = -Math.sin(angle) * 6;
    const perpY = Math.cos(angle) * 6;
    this.interactWheelPatch(x + perpX, y + perpY, 0.05, 0, 75, 70, 2, amount);
    this.interactWheelPatch(x - perpX, y - perpY, 0.05, 0, 75, 70, 2, amount);
  }

  /** Check if a point structure (relay, charger, anchor) can be deployed at (x, y) */
  canPlacePointStructure(x: number, y: number, type: 'relay' | 'charger' | 'anchor'): { valid: boolean; reason: string } {
    const t = this.getTerrainAt(x, y);
    if (t === 'water') return { valid: false, reason: 'CANNOT BUILD IN WATER' };
    for (const bk of this.bunkers) {
      if (Math.hypot(bk.x - x, bk.y - y) < bk.radius + 26) {
        return { valid: false, reason: 'TOO CLOSE TO BUNKER' };
      }
    }
    for (const b of this.boulders) {
      if (Math.hypot(b.x - x, b.y - y) < b.radius + 16) {
        return { valid: false, reason: 'BLOCKED BY BOULDER' };
      }
    }
    if (type === 'relay' && this.getSignalStrength(x, y, 60) < 0.06) {
      return { valid: false, reason: 'OUTSIDE SIGNAL RANGE' };
    }
    return { valid: true, reason: 'LMB TO START ASSEMBLY' };
  }

  /** Check if a road construction site can be staked at (x, y, angle) */
  canPlaceRoadSite(x: number, y: number, angle: number, length = 112, width = 46): { valid: boolean; reason: string } {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const halfL = length / 2;
    const halfW = width / 2;

    // Sample points along the road bed to ensure no water
    for (let lx = -halfL + 8; lx <= halfL - 8; lx += 18) {
      for (let ly = -halfW + 8; ly <= halfW - 8; ly += 18) {
        const wx = x + lx * cos - ly * sin;
        const wy = y + lx * sin + ly * cos;
        if (this.getTerrainAt(wx, wy) === 'water') {
          return { valid: false, reason: 'WATER — USE PONTOON BRIDGE' };
        }
      }
    }

    for (const bk of this.bunkers) {
      if (Math.hypot(bk.x - x, bk.y - y) < bk.radius + halfL * 0.55) {
        return { valid: false, reason: 'TOO CLOSE TO BUNKER' };
      }
    }

    for (const b of this.boulders) {
      const dx = b.x - x;
      const dy = b.y - y;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      if (Math.abs(lx) < halfL + b.radius * 0.5 && Math.abs(ly) < halfW + b.radius * 0.5) {
        return { valid: false, reason: 'BLOCKED BY BOULDER' };
      }
    }

    return { valid: true, reason: 'LMB TO STAKE ROAD SITE' };
  }

  addRoadSite(x: number, y: number, angle: number, length = 112, width = 46): RoadSite {
    const site: RoadSite = {
      id: `road-${this.roadSites.length + 1}`,
      x,
      y,
      angle,
      length,
      width,
      stage: 'grading',
      progress: 0,
      gravelDelivered: 0,
      gravelRequired: 2,
      cementDelivered: 0,
      cementRequired: 1,
    };
    this.roadSites.push(site);
    return site;
  }

  /** Bakes a terrain type (e.g. 'dirt', 'gravel', 'road') into tiles under a RoadSite for O(1) lookups */
  bakeRoadSiteTerrain(site: RoadSite, terrain: TerrainType) {
    const cos = Math.cos(site.angle);
    const sin = Math.sin(site.angle);
    const halfL = site.length / 2;
    const halfW = site.width / 2;
    for (let lx = -halfL; lx <= halfL; lx += 10) {
      for (let ly = -halfW; ly <= halfW; ly += 10) {
        const wx = site.x + lx * cos - ly * sin;
        const wy = site.y + lx * sin + ly * cos;
        const { col, row } = this.getTileCoords(wx, wy);
        const i = this.idx(col, row);
        if (this.terrain[i] !== 'water') {
          this.terrain[i] = terrain;
          this.rutDepthCm[i] = 0; // Grading/graveling/paving stabilizes ruts!
          if (terrain === 'road') {
            this.mudDepthCm[i] = 0;
            this.bearingK[i] = 900;
          } else if (terrain === 'gravel') {
            this.mudDepthCm[i] = 3;
            this.bearingK[i] = 320;
            this.gravelFill[i] = 1;
          }
        }
      }
    }
  }

  /** Marks tiles under a completed RoadSite as permanent 'road' */
  finalizeRoadSite(site: RoadSite) {
    this.bakeRoadSiteTerrain(site, 'road');
    site.stage = 'complete';
    site.progress = 1;
  }

  /** Returns true if point (px, py) is inside the oriented rectangle of a RoadSite */
  isPointInRoadSite(px: number, py: number, site: RoadSite, pad = 0): boolean {
    const dx = px - site.x;
    const dy = py - site.y;
    const cos = Math.cos(site.angle);
    const sin = Math.sin(site.angle);
    const lx = dx * cos + dy * sin;
    const ly = -dx * sin + dy * cos;
    return Math.abs(lx) <= site.length * 0.5 + pad && Math.abs(ly) <= site.width * 0.5 + pad;
  }

  /** Check if a pontoon bridge can be placed cleanly at (x, y, angle) */
  canPlacePontoonBridge(
    x: number,
    y: number,
    angle: number,
    length = 156,
    width = 44
  ): { valid: boolean; reason: string } {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const halfL = length / 2;
    const halfW = width / 2;

    // Check overlap with bunkers
    for (const bk of this.bunkers) {
      if (Math.hypot(bk.x - x, bk.y - y) < bk.radius + halfL * 0.65) {
        return { valid: false, reason: 'TOO CLOSE TO BUNKER' };
      }
    }

    // Check overlap with boulders in bridge local frame
    for (const b of this.boulders) {
      const dx = b.x - x;
      const dy = b.y - y;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      if (
        Math.abs(lx) < halfL + b.radius * 0.65 &&
        Math.abs(ly) < halfW + b.radius * 0.65
      ) {
        return { valid: false, reason: 'BLOCKED BY BOULDER' };
      }
    }

    return { valid: true, reason: 'LMB TO DEPLOY PONTOON' };
  }

  /** Deploy a floating pontoon bridge at exact blueprint coordinates */
  placePontoonBridge(
    x: number,
    y: number,
    angle: number,
    length = 156,
    width = 44
  ) {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const halfL = length / 2;
    const halfW = width / 2;

    // Mark all covered terrain tiles as drivable 'bridge'
    for (let lx = -halfL; lx <= halfL; lx += 12) {
      for (let ly = -halfW; ly <= halfW; ly += 12) {
        const wx = x + lx * cos - ly * sin;
        const wy = y + lx * sin + ly * cos;
        const { col, row } = this.getTileCoords(wx, wy);
        const i = this.idx(col, row);
        this.terrain[i] = 'bridge';
      }
    }

    this.bridges.push({
      id: `bridge-${this.bridges.length + 1}`,
      x,
      y,
      angle,
      length,
      width,
    });
  }

  /** Signal strength 0..1 at position (x,y) from connected bunkers & relays */
  getSignalStrength(x: number, y: number, antennaBonus = 0): number {
    if (this.levelId === 'proving') return 1;
    let best = 0;
    for (const b of this.bunkers) {
      if (!b.connected) continue;
      const r = b.signalRadius + antennaBonus;
      const d = Math.hypot(x - b.x, y - b.y);
      const s = 1 - Math.max(0, (d - r * 0.72) / (r * 0.42));
      if (s > best) best = s;
    }
    for (const st of this.structures) {
      if (st.type !== 'relay') continue;
      const r = st.radius + antennaBonus;
      const d = Math.hypot(x - st.x, y - st.y);
      const s = 1 - Math.max(0, (d - r * 0.72) / (r * 0.42));
      if (s > best) best = s;
    }
    return Math.max(0, Math.min(1, best));
  }

  /** Returns true if position is within a bunker bay or solar charger pad */
  isInChargeZone(x: number, y: number): boolean {
    for (const b of this.bunkers) {
      if (Math.hypot(x - b.x, y - b.y) < b.radius + 36) return true;
    }
    for (const st of this.structures) {
      if (st.type === 'charger' && Math.hypot(x - st.x, y - st.y) < st.radius) {
        return true;
      }
    }
    return false;
  }

  getNearestBunker(x: number, y: number): Bunker | null {
    for (const b of this.bunkers) {
      if (Math.hypot(x - b.x, y - b.y) < b.radius + 42) return b;
    }
    return null;
  }
}
