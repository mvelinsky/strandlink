import type { CargoPhysics, SoilSample, TerrainType, Vec2 } from '../src/types.ts';
import {
  VehicleController,
  type PhysicsWorld,
  type VehicleInput,
  type VehicleState,
} from '../src/vehicle.ts';
import { DEFAULT_VEHICLE_SPEC, type VehicleSpec } from '../src/vehicles.ts';

export interface SimSample {
  t: number;
  x: number;
  y: number;
  angleDeg: number;
  speed: number;
  kmh: number;
  vLong: number;
  vLat: number;
  slipAngleDeg: number;
  gear: number;
  rpm: number;
  fuelL: number;
  wheelSpeeds: [number, number, number, number];
  slipRatios: [number, number, number, number];
  locked: boolean;
  spinning: boolean;
  terrain: TerrainType;
}

export class TestbedWorld implements PhysicsWorld {
  readonly worldWidth = 50000;
  readonly worldHeight = 50000;
  readonly boulders: { x: number; y: number; radius: number }[] = [];

  private terrainFn: (x: number, y: number) => TerrainType;
  private slopeFn: (x: number, y: number) => Vec2;
  private flowFn: (x: number, y: number) => { vx: number; vy: number };
  wearMap = new Map<string, number>();
  rutCmMap = new Map<string, number>();
  gravelFillMap = new Map<string, number>();
  mudDepthOverride?: number;

  constructor(opts: {
    terrain?: TerrainType | ((x: number, y: number) => TerrainType);
    slope?: Vec2 | ((x: number, y: number) => Vec2);
    flow?: { vx: number; vy: number } | ((x: number, y: number) => { vx: number; vy: number });
    mudDepthCm?: number;
  } = {}) {
    const t = opts.terrain ?? 'road';
    const s = opts.slope ?? { x: 0, y: 0 };
    const f = opts.flow ?? { vx: 0, vy: 0 };
    this.mudDepthOverride = opts.mudDepthCm;
    this.terrainFn = typeof t === 'function' ? t : () => t;
    this.slopeFn = typeof s === 'function' ? s : () => s;
    this.flowFn = typeof f === 'function' ? f : () => f;
  }

  private key(x: number, y: number) {
    return `${Math.floor(x / 24)},${Math.floor(y / 24)}`;
  }

  getTerrainAt(x: number, y: number) { return this.terrainFn(x, y); }
  getRoadSiteAt() { return null; }
  getSlopeGradient(x: number, y: number) { return this.slopeFn(x, y); }
  getRiverFlowAt(x: number, y: number) { return this.flowFn(x, y); }
  getSignalStrength() { return 1; }
  isInRefuelZone() { return false; }

  sampleSoilAt(x: number, y: number): SoilSample {
    const t = this.getTerrainAt(x, y);
    const k = this.key(x, y);
    const gravelFill = this.gravelFillMap.get(k) ?? 0;
    let rawDepth = 0;
    let rawK = 900;
    if (t === 'mud') { rawDepth = this.mudDepthOverride ?? 46; rawK = 38; }
    else if (t === 'sand') { rawDepth = 18; rawK = 88; }
    else if (t === 'dirt') { rawDepth = 8; rawK = 165; }
    else if (t === 'gravel') { rawDepth = 3; rawK = 320; }
    else if (t === 'water') { rawDepth = 14; rawK = 110; }
    const mudDepthCm = Math.max(0, rawDepth * (1 - gravelFill * 0.78));
    const bearingK = rawK * (1 - gravelFill) + 320 * gravelFill;
    return {
      terrain: t,
      mudDepthCm,
      bearingK,
      rutDepthCm: Math.min(mudDepthCm, this.rutCmMap.get(k) ?? 0),
      gravelFill,
      moisture: t === 'mud' ? 0.85 : t === 'sand' ? 0.2 : 0.45,
      wear: this.wearMap.get(k) ?? 0,
    };
  }

  interactWheelPatch(
    wx: number,
    wy: number,
    slipMag: number,
    slipSpeed: number,
    normalLoad: number,
    groundSpeed: number,
    wheelSinkCm: number,
    dt: number
  ): void {
    const soil = this.sampleSoilAt(wx, wy);
    const k = this.key(wx, wy);
    const scrub = Math.max(0, Math.min(1, (slipMag - 0.2) / 0.72));
    if (Math.max(groundSpeed, slipSpeed) < 5) return;
    if (soil.mudDepthCm > 2) {
      const cur = this.rutCmMap.get(k) ?? 0;
      const exc = Math.max(0, slipSpeed - 12) * 0.26 * dt * (1 - cur / soil.mudDepthCm);
      let next = cur;
      if (next < wheelSinkCm * 0.85) next += (wheelSinkCm * 0.85 - next) * Math.min(1, dt * 1.8);
      this.rutCmMap.set(k, Math.min(soil.mudDepthCm, next + exc));
    }
    if ((soil.terrain === 'dirt' || soil.terrain === 'sand') && scrub < 0.24) {
      const loadF = Math.max(0.4, Math.min(2.2, normalLoad / 85));
      this.wearMap.set(k, Math.min(1, (this.wearMap.get(k) ?? 0) + dt * loadF * 0.055));
    }
  }
}

export interface RunConfig {
  name: string;
  world: TestbedWorld;
  spec?: VehicleSpec;
  startX?: number;
  startY?: number;
  startAngle?: number;
  cargoKg?: number;
  cgLong?: number;
  cgLat?: number;
  treadLevel?: number;
  dt?: number;
}

export class SimulationRun {
  readonly ctrl = new VehicleController();
  readonly state: VehicleState;
  readonly world: TestbedWorld;
  readonly cargo: CargoPhysics;
  readonly treadLevel: number;
  readonly dt: number;
  readonly name: string;
  readonly history: SimSample[] = [];
  t = 0;

  constructor(cfg: RunConfig) {
    this.name = cfg.name;
    this.world = cfg.world;
    this.treadLevel = cfg.treadLevel ?? 0;
    this.dt = cfg.dt ?? 1 / 60;
    const spec = cfg.spec ?? DEFAULT_VEHICLE_SPEC;
    const cargoKg = cfg.cargoKg ?? 0;
    const dryKg = spec.dryMassKg;
    this.cargo = {
      totalCargoKg: cargoKg,
      roverDryKg: dryKg,
      totalMassKg: dryKg + cargoKg,
      massRatio: (dryKg + cargoKg) / dryKg,
      cgLong: cfg.cgLong ?? 0,
      cgLat: cfg.cgLat ?? 0,
      cgZ: 0,
      frontWeightPct: Math.round(50 + (cfg.cgLong ?? 0) * 42),
      leftWeightPct: Math.round(50 - (cfg.cgLat ?? 0) * 42),
      inertiaFactor: 1.0,
      strappedCount: 0,
      unstrappedTopCount: 0,
    };
    this.state = this.ctrl.createInitialState(
      cfg.startX ?? 500,
      cfg.startY ?? 2000,
      cfg.startAngle ?? 0,
      spec
    );
  }

  /** Step a scripted maneuver for `seconds` */
  phase(
    seconds: number,
    input: Partial<VehicleInput> | ((localT: number, s: VehicleState) => Partial<VehicleInput>)
  ): this {
    const steps = Math.round(seconds / this.dt);
    for (let i = 0; i < steps; i++) {
      const localT = i * this.dt;
      const raw = typeof input === 'function' ? input(localT, this.state) : input;
      const fullInput: VehicleInput = {
        pressingUp: raw.pressingUp ?? false,
        pressingDown: raw.pressingDown ?? false,
        steer: raw.steer ?? 0,
        boosting: raw.boosting ?? false,
        wantWinch: raw.wantWinch ?? false,
      };
      this.ctrl.step(
        this.state,
        fullInput,
        this.dt,
        this.world,
        this.cargo,
        false
      );
      this.t += this.dt;
      const w = this.state.debug.wheels;
      this.history.push({
        t: this.t,
        x: this.state.x,
        y: this.state.y,
        angleDeg: (this.state.angle * 180) / Math.PI,
        speed: this.state.speed,
        kmh: this.state.speed * 0.36,
        vLong: this.state.debug.vLong,
        vLat: this.state.debug.vLat,
        slipAngleDeg: this.state.debug.slipAngleDeg,
        gear: this.state.gear,
        rpm: this.state.rpm,
        fuelL: this.state.fuel,
        wheelSpeeds: [...this.state.wheelSpeeds] as [number, number, number, number],
        slipRatios: [
          w[0]?.slipRatio ?? 0,
          w[1]?.slipRatio ?? 0,
          w[2]?.slipRatio ?? 0,
          w[3]?.slipRatio ?? 0,
        ],
        locked: this.state.wheelsLocked,
        spinning: this.state.wheelsSpinning,
        terrain: this.state.terrain,
      });
    }
    return this;
  }

  /** Print a clean tabular time-series trace every `intervalSec` */
  printTable(intervalSec = 0.5) {
    console.log(`\n--- ${this.name} (${this.cargo.totalMassKg}kg) ---`);
    console.log('   t  | G |  RPM | km/h | vLong | slip° |   wFL   wRL | sFL   sRL | flags');
    let nextT = 0;
    for (const s of this.history) {
      if (s.t + 1e-4 >= nextT) {
        const flags = [s.spinning ? 'SPIN' : '', s.locked ? 'LOCK' : ''].filter(Boolean).join(',');
        console.log(
          `${s.t.toFixed(1).padStart(5)} | ${String(s.gear).padStart(1)} | ${Math.round(s.rpm).toString().padStart(4)} | ` +
          `${s.kmh.toFixed(1).padStart(4)} | ${s.vLong.toFixed(1).padStart(5)} | ${s.slipAngleDeg.toFixed(1).padStart(5)} | ` +
          `${s.wheelSpeeds[0].toFixed(0).padStart(5)} ${s.wheelSpeeds[2].toFixed(0).padStart(5)} | ` +
          `${s.slipRatios[0].toFixed(2).padStart(5)} ${s.slipRatios[2].toFixed(2).padStart(5)} | ${flags}`
        );
        nextT += intervalSec;
      }
    }
  }
}
