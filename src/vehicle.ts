import { sampleSurfacePropsFromSoil } from './surfaces.ts';
import type { Boulder, CargoPhysics, RoadSite, SoilSample, TerrainType, Vec2 } from './types.ts';
import { DEFAULT_VEHICLE_SPEC, type VehicleSpec } from './vehicles.ts';

export interface PhysicsWorld {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly boulders: Boulder[];
  getTerrainAt(x: number, y: number): TerrainType;
  sampleSoilAt(x: number, y: number): SoilSample;
  getRoadSiteAt(x: number, y: number): RoadSite | null;
  getSlopeGradient(x: number, y: number): Vec2;
  getRiverFlowAt(x: number, y: number): { vx: number; vy: number };
  getSignalStrength(x: number, y: number, antennaBonus?: number): number;
  isInRefuelZone(x: number, y: number): boolean;
  interactWheelPatch(
    wx: number,
    wy: number,
    slipMag: number,
    slipSpeed: number,
    normalLoad: number,
    groundSpeed: number,
    wheelSinkCm: number,
    dt: number,
    hasGrader?: boolean,
    prevWx?: number,
    prevWy?: number,
    tireWidthPx?: number,
    wheelRot?: number,
    mudCoat?: number,
    wetCoat?: number
  ): void;
  carveBellyPatch?(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    bellyHalfW: number,
    bellyPenCm: number
  ): void;
  levelBladePatch?(x: number, y: number, angle: number, bladeHalfW: number): void;
}

export interface VehicleInput {
  pressingUp: boolean;
  pressingDown: boolean;
  steer: number; // -1..1
  boosting: boolean;
  gentle?: boolean; // Ctrl modifier: feathered throttle & threshold braking
  wantWinch: boolean;
}

export interface WheelDebug {
  id: string; // e.g. 'FL','FR','RL','RR' or 'A1L'..'A5R'
  axleIdx: number;
  wx: number;
  wy: number;
  steerAngle: number;
  driven: boolean;
  terrain: TerrainType;
  mu: number;
  normalLoad: number;
  wheelSpeed: number;
  slipRatio: number;
  slipVel: number;
  sinkCm: number;
  mudDepthCm: number;
  bearingK: number;
  fxWorld: number;
  fyWorld: number;
  locked: boolean;
  spinning: boolean;
}

export interface SideViewAxleTelemetry {
  id: string;
  rx: number;
  terrain: TerrainType;
  sinkCm: number;
  mudDepthCm: number;
  bearingK: number;
  loadRatio: number; // Live axle normalLoad / nominal dry axle load (shows squat, dive, cargo, belly-unload!)
  wheelAngle: number;
  radiusCm: number;
  spinning: boolean;
  locked: boolean;
  driven: boolean;
  steerFactor: number;
}

export interface SideViewTelemetry {
  chassisLength: number;
  clearanceCm: number;
  wheelRadiusCm: number;
  frontSinkCm: number;
  rearSinkCm: number;
  frontMudDepthCm: number;
  rearMudDepthCm: number;
  bellyPenetrationCm: number;
  bellyUnloadPct: number;
  slopePitchRad: number; // Pure terrain slope angle (ground only tilts on hills!)
  pitchRad: number;
  frontWheelAngle: number;
  rearWheelAngle: number;
  axles: SideViewAxleTelemetry[];
}

export interface VehicleDebugTelemetry {
  vLong: number;
  vLat: number;
  slipAngleDeg: number;
  fuelBurnPerSec: number;
  engineTorquePct: number;
  enginePowerPct: number;
  engineBrakeForce: number;
  lf: number;
  lr: number;
  cgLat: number;
  wheels: WheelDebug[];
  sideView: SideViewTelemetry;
}

export interface VehicleState {
  spec: VehicleSpec;
  x: number;
  y: number;
  vx: number;
  vy: number;
  aLong: number; // Real integrated chassis longitudinal acceleration (px/s^2)
  aLat: number;  // Real integrated chassis lateral acceleration (px/s^2)
  angle: number;
  omega: number;
  steerAngle: number;
  slip: number;
  speed: number;
  terrain: TerrainType;
  fuel: number; // Liters of diesel fuel
  maxFuel: number;
  signal: number;
  isRefueling: boolean;
  isBraking: boolean;
  isReversing: boolean;
  brakePressure: number;
  wheelsLocked: boolean;
  wheelsSpinning: boolean;
  // Arbitrary N independent wheel rim surface speeds (px/s)
  wheelSpeeds: number[];
  // Arbitrary N independent physical wheel sinkage depths (cm)
  wheelSinksCm: number[];
  // Per-wheel previous world coordinates & surface carry-out coats (mud / water)
  prevWheelPos: (Vec2 | null)[];
  wheelMudCoat: number[];
  wheelWetCoat: number[];
  prevChassisPos: Vec2 | null;
  // Per-axle visual wheel rotation angles (rad)
  axleRots: number[];
  // First/last axle convenience fields (kept in sync)
  frontWheelRot: number;
  rearWheelRot: number;
  wheelSpeedF: number;
  wheelSpeedR: number;
  // ICE Powertrain & Transfer Case (HI / LO crawler)
  rpm: number;
  redlineRpm: number;
  gear: number; // -1 = R, 0 = N, 1..5 (HI) or 1..2 (LO)
  lowRange: boolean;
  torquePct: number;
  shiftTimer: number;
  // Winch
  winchTarget: Vec2 | null;
  winchActive: boolean;
  debug: VehicleDebugTelemetry;
}

export interface VehicleStepResult {
  boulderImpact: number;
  inWater: boolean;
  drivingThrottle: boolean;
  skidding: boolean;
  dustColor: string;
}

export const GEAR_RATIOS: Record<number, number> = {
  [-1]: -3.1,
  0: 0,
  1: 3.1,
  2: 2.25,
  3: 1.68,
  4: 1.32,
  5: 1.05,
};

export const LOW_RANGE_RATIOS: Record<number, number> = {
  [-1]: -4.2,
  0: 0,
  1: 4.5,
  2: 3.1,
};

export const IDLE_RPM = 900;
export const REDLINE_RPM = 6200;
export const FINAL_DRIVE_SCALE = 21.5;

/** Authentic ICE torque curve (0..1) parameterized by peak torque RPM & redline */
export function evalTorqueCurve(
  rpm: number,
  peakRpm = 3300,
  redlineRpm = REDLINE_RPM
): number {
  const cutRpm = redlineRpm - 50;
  if (rpm >= cutRpm) return 0;
  const x = Math.max(IDLE_RPM, Math.min(cutRpm, rpm));
  const spread = x < peakRpm ? peakRpm - IDLE_RPM + 120 : redlineRpm - peakRpm;
  const d = (x - peakRpm) / Math.max(800, spread);
  let mult = Math.max(0.42, Math.min(1.0, 1.0 - 0.56 * d * d));
  const softCutStart = cutRpm - 300;
  if (x > softCutStart) {
    mult *= Math.max(0, (cutRpm - x) / 300);
  }
  return mult;
}

/** Normalized ICE Power curve (Torque * RPM / PeakPower) */
export function evalPowerCurve(
  rpm: number,
  peakRpm = 3300,
  redlineRpm = REDLINE_RPM
): number {
  const tq = evalTorqueCurve(rpm, peakRpm, redlineRpm);
  const powerPeakRpm = Math.min(redlineRpm - 400, peakRpm + (redlineRpm - peakRpm) * 0.5);
  const peakRef = evalTorqueCurve(powerPeakRpm, peakRpm, redlineRpm) * powerPeakRpm;
  return Math.min(1, (tq * rpm) / (peakRef || 1));
}

/** Pure continuous Pacejka Magic Formula (zero discrete spin/lock branches!) */
export function pacejkaMagic(s: number, B: number, C: number, E: number): number {
  const Bs = B * s;
  const val = Math.sin(C * Math.atan(Bs - E * (Bs - Math.atan(Bs))));
  return Math.max(0, val);
}

interface CompiledWheel {
  idx: number;
  axleIdx: number;
  id: string;
  rx: number;
  ry: number;
  isLeft: boolean;
  steerFactor: number;
  driveNorm: number;
  brakeNorm: number;
  radiusCm: number;
  widthFactor: number;
}

export class VehicleController {
  private reverseArmed = false;
  private wasPressingDown = false;

  createInitialState(
    x: number,
    y: number,
    angle: number,
    spec: VehicleSpec = DEFAULT_VEHICLE_SPEC
  ): VehicleState {
    const numAxles = spec.axles.length;
    const numWheels = numAxles * 2;
    const baseFuel = Math.round(100 * spec.fuelTankMult);
    const axlesInit: SideViewAxleTelemetry[] = spec.axles.map((a) => ({
      id: a.id,
      rx: a.rx,
      terrain: 'road',
      sinkCm: 0,
      mudDepthCm: 0,
      bearingK: 900,
      loadRatio: 1,
      wheelAngle: 0,
      radiusCm: a.wheelRadiusCm ?? spec.wheelRadiusCm,
      spinning: false,
      locked: false,
      driven: a.driveShare > 0,
      steerFactor: a.steerFactor,
    }));

    return {
      spec,
      x,
      y,
      vx: 0,
      vy: 0,
      aLong: 0,
      aLat: 0,
      angle,
      omega: 0,
      steerAngle: 0,
      slip: 0,
      speed: 0,
      terrain: 'road',
      fuel: baseFuel,
      maxFuel: baseFuel,
      signal: 1,
      isRefueling: false,
      isBraking: false,
      isReversing: false,
      brakePressure: 0,
      wheelsLocked: false,
      wheelsSpinning: false,
      wheelSpeeds: new Array<number>(numWheels).fill(0),
      wheelSinksCm: new Array<number>(numWheels).fill(0),
      prevWheelPos: new Array<Vec2 | null>(numWheels).fill(null),
      wheelMudCoat: new Array<number>(numWheels).fill(0),
      wheelWetCoat: new Array<number>(numWheels).fill(0),
      prevChassisPos: { x, y },
      axleRots: new Array<number>(numAxles).fill(0),
      frontWheelRot: 0,
      rearWheelRot: 0,
      wheelSpeedF: 0,
      wheelSpeedR: 0,
      rpm: IDLE_RPM,
      redlineRpm: spec.redlineRpm,
      gear: 0,
      lowRange: false,
      torquePct: 0,
      shiftTimer: 0,
      winchTarget: null,
      winchActive: false,
      debug: {
        vLong: 0,
        vLat: 0,
        slipAngleDeg: 0,
        fuelBurnPerSec: 0,
        engineTorquePct: 0,
        enginePowerPct: 0,
        engineBrakeForce: 0,
        lf: spec.axles[0]?.rx ?? 12.5,
        lr: Math.abs(spec.axles[numAxles - 1]?.rx ?? 12.5),
        cgLat: 0,
        wheels: [],
        sideView: {
          chassisLength: spec.length,
          clearanceCm: spec.clearanceCm,
          wheelRadiusCm: spec.wheelRadiusCm,
          frontSinkCm: 0,
          rearSinkCm: 0,
          frontMudDepthCm: 0,
          rearMudDepthCm: 0,
          bellyPenetrationCm: 0,
          bellyUnloadPct: 0,
          slopePitchRad: 0,
          pitchRad: 0,
          frontWheelAngle: 0,
          rearWheelAngle: 0,
          axles: axlesInit,
        },
      },
    };
  }

  resetControls() {
    this.reverseArmed = false;
    this.wasPressingDown = false;
  }

  /** Compile arbitrary N-axle spec into flat normalized wheel array */
  private compileWheels(spec: VehicleSpec, treadLevel: number): CompiledWheel[] {
    let totalDrive = 0;
    let totalBrake = 0;
    for (const a of spec.axles) {
      totalDrive += Math.max(0, a.driveShare);
      totalBrake += Math.max(0, a.brakeShare);
    }
    const safeDrive = totalDrive > 0 ? totalDrive : 1;
    const safeBrake = totalBrake > 0 ? totalBrake : 1;

    const wheels: CompiledWheel[] = [];
    let idx = 0;
    for (let ai = 0; ai < spec.axles.length; ai++) {
      const a = spec.axles[ai];
      const drivePerWheel = (Math.max(0, a.driveShare) / safeDrive) * 0.5;
      const brakePerWheel = (Math.max(0, a.brakeShare) / safeBrake) * 0.5;
      const radiusCm = (a.wheelRadiusCm ?? spec.wheelRadiusCm) + treadLevel * 3.0;
      const widthFactor = (a.tireWidthFactor ?? spec.tireWidthFactor) * (1 + treadLevel * 0.16);

      wheels.push({
        idx: idx++,
        axleIdx: ai,
        id: `${a.id}L`,
        rx: a.rx,
        ry: -a.halfTrack,
        isLeft: true,
        steerFactor: a.steerFactor,
        driveNorm: drivePerWheel,
        brakeNorm: brakePerWheel,
        radiusCm,
        widthFactor,
      });
      wheels.push({
        idx: idx++,
        axleIdx: ai,
        id: `${a.id}R`,
        rx: a.rx,
        ry: a.halfTrack,
        isLeft: false,
        steerFactor: a.steerFactor,
        driveNorm: drivePerWheel,
        brakeNorm: brakePerWheel,
        radiusCm,
        widthFactor,
      });
    }
    return wheels;
  }

  step(
    r: VehicleState,
    input: VehicleInput,
    dt: number,
    world: PhysicsWorld,
    cargoPhys: CargoPhysics,
    hasGrader = false
  ): VehicleStepResult {
    const treadLevel = 0;
    const winchLevel = 0;
    const antennaBonus = 0;
    const spec = r.spec ?? DEFAULT_VEHICLE_SPEC;
    const { pressingUp, pressingDown, steer, boosting, gentle = false } = input;

    // Ensure dynamic arrays match spec (in case spec was swapped externally)
    const numAxles = spec.axles.length;
    const numWheels = numAxles * 2;
    if (r.wheelSpeeds.length !== numWheels) {
      r.wheelSpeeds = new Array<number>(numWheels).fill(0);
    }
    if (r.wheelSinksCm.length !== numWheels) {
      r.wheelSinksCm = new Array<number>(numWheels).fill(0);
    }
    if (!r.prevWheelPos || r.prevWheelPos.length !== numWheels) {
      r.prevWheelPos = new Array<Vec2 | null>(numWheels).fill(null);
    }
    if (!r.wheelMudCoat || r.wheelMudCoat.length !== numWheels) {
      r.wheelMudCoat = new Array<number>(numWheels).fill(0);
    }
    if (!r.wheelWetCoat || r.wheelWetCoat.length !== numWheels) {
      r.wheelWetCoat = new Array<number>(numWheels).fill(0);
    }
    if (r.axleRots.length !== numAxles) {
      r.axleRots = new Array<number>(numAxles).fill(0);
    }
    if (!spec.hasLowRange && r.lowRange) {
      r.lowRange = false;
    }
    r.redlineRpm = spec.redlineRpm;

    r.terrain = world.getTerrainAt(r.x, r.y);
    r.signal = world.getSignalStrength(r.x, r.y, antennaBonus);
    r.isRefueling = world.isInRefuelZone(r.x, r.y);

    const signalFactor =
      r.signal > 0.25 ? 1 : r.signal > 0.04 ? 0.45 + r.signal * 2 : 0.12;

    const fwdXNow = Math.cos(r.angle);
    const fwdYNow = Math.sin(r.angle);
    const vLongNow = r.vx * fwdXNow + r.vy * fwdYNow;
    const vLatNow = -r.vx * fwdYNow + r.vy * fwdXNow;

    if (pressingDown && !this.wasPressingDown) {
      this.reverseArmed = vLongNow <= 8;
    }
    if (!pressingDown || pressingUp) {
      this.reverseArmed = false;
    }
    this.wasPressingDown = pressingDown;

    const brakingFromForward = pressingDown && !this.reverseArmed;
    const autoBrakingFromReverse = !pressingDown && !pressingUp && vLongNow < -4;
    r.isBraking = brakingFromForward || autoBrakingFromReverse;
    r.isReversing = pressingDown && this.reverseArmed && !pressingUp;

    if (brakingFromForward) {
      r.brakePressure = Math.min(1, r.brakePressure + dt * 5.8);
    } else if (autoBrakingFromReverse) {
      r.brakePressure = Math.min(0.55, r.brakePressure + dt * 5.0);
    } else {
      r.brakePressure = Math.max(0, r.brakePressure - dt * 5.2);
    }

    // Physical vehicle geometry & mass (normalized to 600kg = 1.0 reference unit)
    const wheels = this.compileWheels(spec, treadLevel);
    const mass = spec.dryMassKg / 600 + cargoPhys.totalCargoKg / 600;
    const clearanceCm = spec.clearanceCm + treadLevel * 3.8;
    const wheelRadiusCm = spec.wheelRadiusCm + treadLevel * 3.0;

    let minRx = Infinity;
    let maxRx = -Infinity;
    let sumRx = 0;
    let sumTrack = 0;
    for (const w of wheels) {
      if (w.rx < minRx) minRx = w.rx;
      if (w.rx > maxRx) maxRx = w.rx;
      sumRx += w.rx;
      sumTrack += Math.abs(w.ry);
    }
    const span = Math.max(12, maxRx - minRx);
    const trackWidth = Math.max(12, (sumTrack / numWheels) * 2);
    const meanRx = sumRx / numWheels;
    let sumRxVar = 0;
    for (const w of wheels) {
      const d = w.rx - meanRx;
      sumRxVar += d * d;
    }
    const safeRxVar = Math.max(10, sumRxVar);

    // True 3D Center-of-Gravity height (world-px scale matching rx & trackWidth):
    // Dry chassis sits low (~5.6px); cargo sits higher (~9.5..18px) so heavy/tall loads
    // physically amplify longitudinal & lateral weight transfer!
    const dryMassKg = spec.dryMassKg;
    const totalMassKg = Math.max(dryMassKg, cargoPhys.totalMassKg || dryMassKg);
    const extraMassKg = Math.max(0, totalMassKg - dryMassKg);
    const hDryPx = 6.2 + (clearanceCm - 26) * 0.14;
    const hCargoPx = 11.5 + (cargoPhys.cgZ ?? 0) * 10.0;
    const hCgPx = (dryMassKg * hDryPx + extraMassKg * hCargoPx) / totalMassKg;

    // CG shift from arranged cargo crates along chassis length
    const cgShiftX = Math.max(-span * 0.28, Math.min(span * 0.28, cargoPhys.cgLong * (span * 0.224)));
    const lf = Math.max(4, maxRx - cgShiftX);
    const lr = Math.max(4, cgShiftX - minRx);
    const Iz = mass * 235 * spec.inertiaScale * cargoPhys.inertiaFactor;
    const cgLat = cargoPhys.cgLat;

    // Smart Sim-Racing Speed-Sensitive Keyboard Steering
    const groundSpeed = Math.hypot(r.vx, r.vy);
    const speedT = Math.max(0, Math.min(1, (groundSpeed - 30) / 165));
    const smoothSpeedT = speedT * speedT * (3 - 2 * speedT);
    const superSpeedT = Math.max(0, Math.min(1, (groundSpeed - 200) / 360));
    const hiLockRatio = 0.31 - superSpeedT * 0.16; // narrows from ~31% at 70 km/h down to ~15% at 200 km/h
    const baseMaxSteer =
      spec.maxSteerRad * (1 - smoothSpeedT * (1 - hiLockRatio)) * (0.65 + 0.35 * signalFactor);

    const slipRad = groundSpeed > 25 ? Math.atan2(vLatNow, Math.abs(vLongNow) + 12) : 0;
    const isCounterSteering =
      steer !== 0 && Math.sign(steer) === Math.sign(slipRad) && Math.abs(slipRad) > 0.12;
    const counterSteerBonus = isCounterSteering ? Math.min(0.28, Math.abs(slipRad) * 0.65) : 0;
    const maxSteer = Math.min(spec.maxSteerRad, baseMaxSteer + counterSteerBonus);

    const casterAngle =
      steer === 0 && Math.abs(vLongNow) > 45
        ? Math.max(-0.22, Math.min(0.22, slipRad * 0.42))
        : 0;
    const targetSteer = steer !== 0 ? steer * maxSteer : casterAngle;

    const turnInSlew = 7.4 - smoothSpeedT * 6.05;
    const returnSlew = 8.8;
    const steerSlew = steer !== 0 && !isCounterSteering ? turnInSlew : returnSlew;
    const steerDiff = targetSteer - r.steerAngle;
    const maxDelta = steerSlew * dt;
    r.steerAngle += Math.max(-maxDelta, Math.min(maxDelta, steerDiff));

    const hasFuel = r.fuel > 0.5;
    const drivingThrottle = pressingUp || r.isReversing;

    // Automatic Gearbox + Transfer Case (HI: 1..5, LO: L1..L2 governed crawler)
    if (r.shiftTimer > 0) r.shiftTimer = Math.max(0, r.shiftTimer - dt);
    const maxGear = r.lowRange ? 2 : 5;
    const ratios = r.lowRange ? LOW_RANGE_RATIOS : GEAR_RATIOS;

    if (r.isReversing) {
      r.gear = -1;
    } else if (pressingUp) {
      if (r.gear <= 0) r.gear = 1;
      if (r.gear > maxGear) r.gear = maxGear;
    } else if (Math.abs(vLongNow) < 4 && !drivingThrottle) {
      r.gear = 0;
    } else if (vLongNow > 6 && r.gear <= 0) {
      r.gear = 1;
    } else if (r.gear > maxGear) {
      r.gear = maxGear;
    }

    const activeRatio = ratios[r.gear] ?? 0;
    const isShiftingCut = r.shiftTimer > 0;

    // Universal driven-wheel weighted average speed for ICE RPM & Torque Converter
    let drivenWheelSpeedSum = 0;
    for (const w of wheels) {
      if (w.driveNorm > 0) {
        drivenWheelSpeedSum += w.driveNorm * r.wheelSpeeds[w.idx];
      }
    }
    const signedWheelSpeed =
      activeRatio !== 0 ? drivenWheelSpeedSum * Math.sign(activeRatio) : 0;
    const rpmScale = spec.redlineRpm / REDLINE_RPM;
    const finalDriveMult = spec.finalDriveMult ?? 1.0;
    const aeroDragMult = spec.aeroDragMult ?? 1.0;
    const effectiveFinalDrive = FINAL_DRIVE_SCALE * finalDriveMult;
    const shaftRpm =
      Math.max(0, signedWheelSpeed) * Math.abs(activeRatio) * effectiveFinalDrive * rpmScale;
    const converterStallRpm =
      signedWheelSpeed < -6 ? 2800 : r.lowRange ? 1550 : gentle ? 1300 : 1850;
    let targetRpm = IDLE_RPM;
    if (r.gear !== 0) {
      targetRpm = drivingThrottle
        ? Math.max(converterStallRpm, shaftRpm)
        : Math.max(IDLE_RPM, shaftRpm);
    }
    targetRpm = Math.min(r.redlineRpm, targetRpm);
    const rpmLerp = isShiftingCut ? 12 : drivingThrottle ? 10 : 6;
    r.rpm += (targetRpm - r.rpm) * Math.min(1, dt * rpmLerp);

    const groundEquivRpm =
      Math.abs(vLongNow) * Math.abs(activeRatio) * effectiveFinalDrive * rpmScale;
    if (r.gear >= 1 && r.shiftTimer <= 0) {
      const upshiftRpm = r.lowRange
        ? spec.redlineRpm * 0.66
        : boosting
        ? spec.redlineRpm * 0.88
        : gentle
        ? spec.redlineRpm * 0.50
        : spec.redlineRpm * 0.766;
      const downshiftRpm = drivingThrottle ? spec.redlineRpm * 0.41 : spec.redlineRpm * 0.3;
      if (
        r.rpm >= upshiftRpm &&
        groundEquivRpm >= upshiftRpm * 0.85 &&
        r.gear < maxGear &&
        vLongNow > 12
      ) {
        r.gear++;
        r.shiftTimer = 0.15;
      } else if (r.rpm <= downshiftRpm && r.gear > 1) {
        r.gear--;
        r.shiftTimer = 0.12;
      }
    }

    const curveMult = evalTorqueCurve(r.rpm, spec.peakTorqueRpm, spec.redlineRpm);
    const boostMult = !r.lowRange && boosting && hasFuel ? 1.32 : 1.0;
    const gentleMult =
      gentle && !boosting ? 0.28 / Math.max(1, spec.engineForceScale) : 1.0;
    r.torquePct = drivingThrottle && !isShiftingCut && hasFuel ? curveMult * gentleMult : 0;

    // Hydraulic Torque Converter stall multiplication
    const turbineRpm = signedWheelSpeed * Math.abs(activeRatio) * effectiveFinalDrive * rpmScale;
    const convRatio = Math.max(-0.8, Math.min(1.0, turbineRpm / Math.max(IDLE_RPM, r.rpm)));
    const converterMult = convRatio < 0.82 ? 1 + (0.82 - convRatio) * 0.55 : 1.0;
    const lowRangeThrottleGovernor = r.lowRange ? 0.52 : 1.0;

    const engineDriveForce =
      drivingThrottle && hasFuel && !isShiftingCut && activeRatio !== 0
        ? 112 *
          spec.engineForceScale *
          lowRangeThrottleGovernor *
          gentleMult *
          curveMult *
          converterMult *
          boostMult *
          signalFactor *
          activeRatio
        : 0;

    const slope = world.getSlopeGradient(r.x, r.y);
    const slopeStrength = 1350 * mass * (1 - treadLevel * 0.14 * 0.45);

    // Universal N-Wheel Sub-Stepped Continuous Pacejka + Terramechanics Solver
    const subSteps = 6;
    const subDt = dt / subSteps;
    const gN = mass * 340;
    const baseWLeft = Math.max(0.25, Math.min(0.75, 0.5 - cgLat * 0.42));
    const baseWRight = 1 - baseWLeft;

    let peakSlip = 0;
    let avgPowerMult = 0;
    let lastDustColor = 'rgba(140, 145, 138, 0.45)';
    let lastEngineBrake = 0;
    let lastBellyPen = 0;
    let lastBellyUnloadPct = 0;
    let lastWheelsDebug: WheelDebug[] = [];

    const wheelDriveTorque = new Array<number>(numWheels).fill(0);
    const wheelBrakeTorque = new Array<number>(numWheels).fill(0);
    const wheelGrossLoads = new Array<number>(numWheels).fill(0);

    // Count driven axles to know whether center VLSD applies
    let drivenAxleCount = 0;
    for (const a of spec.axles) {
      if (a.driveShare > 0) drivenAxleCount++;
    }

    for (let step = 0; step < subSteps; step++) {
      const fwdX = Math.cos(r.angle);
      const fwdY = Math.sin(r.angle);
      const rightX = -fwdY;
      const rightY = fwdX;

      const vLong = r.vx * fwdX + r.vy * fwdY;
      const vLat = r.vx * rightX + r.vy * rightY;

      const holdingBrakeStop = brakingFromForward && Math.abs(vLong) <= 8;
      const brakeActive =
        !holdingBrakeStop && !drivingThrottle && r.brakePressure > 0.02 && Math.abs(vLong) > 6;
      const brakeTotal = brakeActive ? 620 * mass * r.brakePressure * (gentle ? 0.35 : 1.0) : 0;

      // Per-wheel local belly contact: wheels that climbed onto firm ground keep 100% of their load!
      let sumBellyPen = 0;
      let sumBellyUnload = 0;
      for (let i = 0; i < numWheels; i++) {
        const localPen = Math.max(0, r.wheelSinksCm[i] - clearanceCm);
        sumBellyPen += localPen;
        sumBellyUnload += Math.min(0.68, localPen * 0.055);
      }
      const bellyPenCm = sumBellyPen / numWheels;
      const bellyUnloadFrac = sumBellyUnload / numWheels;
      lastBellyPen = bellyPenCm;
      lastBellyUnloadPct = bellyUnloadFrac * 100;

      // === REAL RIGID-BODY WEIGHT TRANSFER (Newton-Euler Moment Equilibrium) ===
      // Driven by ACTUAL integrated chassis acceleration (aLong, aLat) + terrain slope gravity + 3D hCgPx!
      // Zero hardcoded throttle guesses: spinning tires in mud produce low aLong -> no fake squat;
      // heavy cargo raises both total mass AND hCgPx -> dramatically larger dive/squat/roll!
      const slopeLong = slope.x * fwdX + slope.y * fwdY;
      const slopeLat = slope.x * rightX + slope.y * rightY;
      const gAccel = 340;
      const gEffLong = (r.aLong ?? 0) / gAccel + slopeLong * 3.2;
      const gEffLat = (r.aLat ?? 0) / gAccel + slopeLat * 3.2;

      const targetLongMoment = cgShiftX - gEffLong * hCgPx;
      const longSlopeK = (targetLongMoment - meanRx) / safeRxVar;
      const latTransfer = gEffLat * (hCgPx / trackWidth);

      const leftSideFrac = Math.max(0.02, baseWLeft - latTransfer);
      const rightSideFrac = Math.max(0.02, baseWRight + latTransfer);

      let loadWeightSum = 0;
      for (const w of wheels) {
        // Tires can only push up against the road (cannot pull down -> clamp at 0 if wheel lifts!)
        const fLong = Math.max(0.01 / numWheels, 1 / numWheels + longSlopeK * (w.rx - meanRx));
        const fSide = w.isLeft ? leftSideFrac * 2 : rightSideFrac * 2;
        const rawW = fLong * fSide;
        wheelGrossLoads[w.idx] = rawW;
        loadWeightSum += rawW;
      }
      const loadNorm = gN / (loadWeightSum || 1);
      for (let i = 0; i < numWheels; i++) {
        wheelGrossLoads[i] *= loadNorm;
      }

      // ICE Engine Compression Braking
      const engineBrake =
        !drivingThrottle && !r.isBraking && activeRatio !== 0 && Math.abs(vLong) > 6
          ? -Math.sign(vLong) * (r.rpm / r.redlineRpm) * 34 * spec.engineForceScale * Math.abs(activeRatio)
          : 0;
      lastEngineBrake = engineBrake;

      // Universal N-Wheel Drive, Brake & VLSD Torque Allocation
      const vlsdAxleK = r.lowRange ? spec.vlsdAxleK * 2.2 : spec.vlsdAxleK;
      const vlsdCenterK = r.lowRange ? spec.vlsdCenterK * 2.6 : spec.vlsdCenterK;

      let stepDrivenMean = 0;
      if (drivenAxleCount > 1 && vlsdCenterK > 0) {
        for (const w of wheels) {
          if (w.driveNorm > 0) stepDrivenMean += w.driveNorm * r.wheelSpeeds[w.idx];
        }
      }

      for (const w of wheels) {
        let trq = w.driveNorm * (engineDriveForce + engineBrake);
        if (w.driveNorm > 0 && drivenAxleCount > 1 && vlsdCenterK > 0) {
          trq += (stepDrivenMean - r.wheelSpeeds[w.idx]) * vlsdCenterK;
        }
        wheelDriveTorque[w.idx] = trq;
        wheelBrakeTorque[w.idx] = brakeActive ? brakeTotal * w.brakeNorm : 0;
      }

      // Cross-axle Left <-> Right VLSD on every driven axle
      for (let ai = 0; ai < numAxles; ai++) {
        if (spec.axles[ai].driveShare <= 0) continue;
        const li = ai * 2;
        const ri = ai * 2 + 1;
        const vlsdLR = (r.wheelSpeeds[ri] - r.wheelSpeeds[li]) * vlsdAxleK;
        wheelDriveTorque[li] += vlsdLR;
        wheelDriveTorque[ri] -= vlsdLR;
      }

      let sumFxLocal = 0;
      let sumFyLocal = 0;
      let sumTorque = 0;
      let sumRoll = 0;
      let stepPowerMult = 0;
      let waterWheels = 0;
      let waterFlowX = 0;
      let waterFlowY = 0;
      const stepWheelsDebug: WheelDebug[] = [];

      const wheelInertia = 0.09;
      const maxWheelSpd = r.lowRange
        ? r.gear === 2
          ? 58
          : 36
        : activeRatio !== 0
        ? (290 / (Math.abs(activeRatio) * finalDriveMult)) * rpmScale
        : 260 / finalDriveMult;

      for (const w of wheels) {
        const wx = r.x + w.rx * fwdX + w.ry * rightX;
        const wy = r.y + w.rx * fwdY + w.ry * rightY;
        const wheelSteer = r.steerAngle * w.steerFactor;
        const cosS = Math.cos(wheelSteer);
        const sinS = Math.sin(wheelSteer);

        const soil = world.sampleSoilAt(wx, wy);
        if (soil.terrain === 'water') {
          const fl = world.getRiverFlowAt(wx, wy);
          waterWheels++;
          waterFlowX += fl.vx;
          waterFlowY += fl.vy;
        }

        const grossWheelLoad = wheelGrossLoads[w.idx];
        const localPen = Math.max(0, r.wheelSinksCm[w.idx] - clearanceCm);
        const localWeightFactor = 1 - Math.min(0.68, localPen * 0.055);
        const normalLoad = grossWheelLoad * localWeightFactor;

        // Patch velocity in chassis frame -> rotated into THIS wheel's steering frame
        const vPatchLong = vLong - r.omega * w.ry;
        const vPatchLat = vLat + r.omega * (w.rx - cgShiftX);
        const vWheelLong = vPatchLong * cosS + vPatchLat * sinS;
        const vWheelLat = -vPatchLong * sinS + vPatchLat * cosS;

        const wSpeed = r.wheelSpeeds[w.idx];
        const slipVelLong = wSpeed - vWheelLong;

        // === REAL BEKKER-WONG WHEEL SINKAGE & SLIP EXCAVATION (cm) ===
        let curSink = r.wheelSinksCm[w.idx];
        if (soil.mudDepthCm <= 0.5) {
          curSink = Math.max(0, curSink - 80 * subDt);
        } else {
          const bekkerCm = Math.min(
            soil.mudDepthCm,
            Math.pow(grossWheelLoad / (soil.bearingK * w.widthFactor * 0.16), 0.72) * 2.2
          );
          const baselineSink = Math.min(soil.mudDepthCm, Math.max(soil.rutDepthCm, bekkerCm));
          if (curSink > soil.mudDepthCm) {
            curSink += (soil.mudDepthCm - curSink) * Math.min(1, subDt * 10.0);
          } else if (curSink < baselineSink) {
            curSink += (baselineSink - curSink) * Math.min(1, subDt * 4.5);
          } else {
            const lowSlipClimb = Math.max(0, 1 - Math.abs(slipVelLong) / 22);
            const rollClimbRate = Math.min(3.8, Math.abs(vWheelLong) / 14) * lowSlipClimb;
            curSink += (baselineSink - curSink) * Math.min(1, subDt * rollClimbRate);
          }
          const excessSlip = Math.max(0, Math.abs(slipVelLong) - 10);
          const softFactor = Math.max(0, 1 - soil.bearingK / 220);
          const excavateCm =
            excessSlip * 0.45 * softFactor * (1 - curSink / Math.max(1, soil.mudDepthCm)) * subDt;
          curSink = Math.min(soil.mudDepthCm, curSink + excavateCm);
        }
        r.wheelSinksCm[w.idx] = curSink;

        let gravelComp = 0.75;
        if (soil.terrain === 'gravel') {
          const site = world.getRoadSiteAt(wx, wy);
          if (site) {
            gravelComp =
              site.stage === 'needs_cement' || site.stage === 'curing'
                ? 1
                : site.stage === 'rolling_gravel'
                ? site.progress
                : 0.5;
          }
        }
        const surf = sampleSurfacePropsFromSoil(soil, curSink, treadLevel, gravelComp);
        stepPowerMult += surf.powerMult / numWheels;
        if (w.axleIdx === numAxles - 1) lastDustColor = surf.dustColor;

        const loadSens = Math.pow(Math.max(0.5, normalLoad / 85), -0.14);
        const maxStaticGrip = surf.mu * loadSens * normalLoad;

        // === PURE CONTINUOUS COMBINED-SLIP PACEJKA MAGIC FORMULA ===
        let tireFx = 0;
        let fyWheel = 0;
        let sx = 0;
        let sMag = 0;

        if (holdingBrakeStop) {
          r.wheelSpeeds[w.idx] = 0;
          tireFx = -vWheelLong * (18 / (numWheels / 4)) * mass;
          fyWheel = -vWheelLat * (14 / (numWheels / 4)) * mass;
        } else {
          const vReg = 18;
          const vDenomLong = Math.max(Math.abs(vWheelLong), Math.abs(wSpeed), vReg);
          const vDenomLat = Math.max(Math.abs(vWheelLong), vReg);
          sx = slipVelLong / vDenomLong;
          const sy = -vWheelLat / vDenomLat;
          sMag = Math.hypot(sx, sy);

          if (sMag > 1e-5) {
            const pacejkaD = pacejkaMagic(sMag, surf.pacejkaB, surf.pacejkaC, surf.pacejkaE);
            const fTotal = pacejkaD * maxStaticGrip;
            tireFx = fTotal * (sx / sMag);
            fyWheel = fTotal * (sy / sMag);
          }

          const netTorque = wheelDriveTorque[w.idx] - tireFx;
          let nextW = wSpeed + (netTorque / wheelInertia) * subDt;

          const bTrq = wheelBrakeTorque[w.idx];
          if (bTrq > 0) {
            const decel = (bTrq / wheelInertia) * subDt;
            if (Math.abs(nextW) <= decel) nextW = 0;
            else nextW -= Math.sign(nextW) * decel;
          }

          r.wheelSpeeds[w.idx] = Math.max(-maxWheelSpd, Math.min(maxWheelSpd, nextW));
        }

        if (Math.hypot(vPatchLong, vPatchLat) > 16) {
          peakSlip = Math.max(peakSlip, Math.min(1, sMag));
        }

        // Physical Bulldozing Resistance (bow wave of soil of depth curSink!)
        const wheelShareScale = 4 / numWheels;
        const bulldozeMag = curSink > 2 ? Math.pow(curSink, 1.32) * 0.24 * wheelShareScale : 0;
        const bulldozeFx = Math.tanh(vWheelLong / 12) * bulldozeMag;

        const rollDrag =
          (vWheelLong * (surf.rollRes * 0.011) +
            vWheelLong * Math.abs(vWheelLong) * (surf.viscDrag * 0.25 * aeroDragMult)) *
            wheelShareScale +
          bulldozeFx;
        sumRoll += surf.rollRes / numWheels;

        const fxWheel = tireFx - rollDrag;
        const fyWheelFinal =
          fyWheel - vWheelLat * (surf.viscDrag * 4.5 * wheelShareScale + bulldozeMag * 0.025);

        const fxChassis = fxWheel * cosS - fyWheelFinal * sinS;
        const fyChassis = fxWheel * sinS + fyWheelFinal * cosS;

        sumFxLocal += fxChassis;
        sumFyLocal += fyChassis;
        sumTorque += (w.rx - cgShiftX) * fyChassis - 0.52 * w.ry * fxChassis;

        if (step === subSteps - 1) {
          const patchSpd = Math.hypot(vPatchLong, vPatchLat);
          const slipSpeed = Math.hypot(slipVelLong, vWheelLat);

          // Update transient mud & water carry-out coats per wheel!
          const prevW = r.prevWheelPos[w.idx];
          const movedDist = prevW ? Math.hypot(wx - prevW.x, wy - prevW.y) : 0;
          const safePrevWx = prevW && movedDist < 42 ? prevW.x : wx;
          const safePrevWy = prevW && movedDist < 42 ? prevW.y : wy;

          if (soil.terrain === 'water') {
            r.wheelWetCoat[w.idx] = 1.0;
            r.wheelMudCoat[w.idx] = Math.max(0, r.wheelMudCoat[w.idx] - dt * 1.8);
          } else {
            r.wheelWetCoat[w.idx] = Math.max(0, r.wheelWetCoat[w.idx] - movedDist / 95);
            if (soil.terrain === 'mud' || (soil.bearingK < 95 && curSink > 8)) {
              r.wheelMudCoat[w.idx] = Math.min(1.0, r.wheelMudCoat[w.idx] + dt * 1.6 + (curSink / 35) * 0.2);
            } else {
              r.wheelMudCoat[w.idx] = Math.max(0, r.wheelMudCoat[w.idx] - movedDist / 115);
            }
          }

          world.interactWheelPatch(
            wx,
            wy,
            sMag,
            slipSpeed,
            grossWheelLoad,
            patchSpd,
            curSink,
            dt,
            hasGrader,
            safePrevWx,
            safePrevWy,
            w.widthFactor * 4.2,
            r.axleRots[w.axleIdx] ?? 0,
            r.wheelMudCoat[w.idx],
            r.wheelWetCoat[w.idx]
          );
          r.prevWheelPos[w.idx] = { x: wx, y: wy };

          const fxWorld = fxChassis * fwdX + fyChassis * rightX;
          const fyWorld = fxChassis * fwdY + fyChassis * rightY;
          const obsLocked =
            brakeActive && patchSpd > 16 && sx * Math.sign(vWheelLong || 1) < -0.52;
          const obsSpinning =
            !brakeActive &&
            drivingThrottle &&
            sx * Math.sign(r.wheelSpeeds[w.idx] || 1) > 0.36 &&
            Math.abs(slipVelLong) > 18;
          stepWheelsDebug.push({
            id: w.id,
            axleIdx: w.axleIdx,
            wx,
            wy,
            steerAngle: wheelSteer,
            driven: w.driveNorm > 0,
            terrain: soil.terrain,
            mu: surf.mu,
            normalLoad,
            wheelSpeed: r.wheelSpeeds[w.idx],
            slipRatio: sx,
            slipVel: slipVelLong,
            sinkCm: curSink,
            mudDepthCm: soil.mudDepthCm,
            bearingK: soil.bearingK,
            fxWorld,
            fyWorld,
            locked: obsLocked,
            spinning: obsSpinning,
          });
        }
      }

      if (step === subSteps - 1) {
        lastWheelsDebug = stepWheelsDebug;

        // Carve belly-drag center scrape & grader/roller blade leveling into fine deformation field!
        const prevC = r.prevChassisPos;
        const cDist = prevC ? Math.hypot(r.x - prevC.x, r.y - prevC.y) : 0;
        if (bellyPenCm > 0.4 && prevC && cDist > 0.1 && cDist < 42) {
          world.carveBellyPatch?.(prevC.x, prevC.y, r.x, r.y, spec.width * 0.44, bellyPenCm);
        }
        if (hasGrader && cDist > 0.2 && cDist < 42) {
          const noseX = r.x + fwdX * (spec.length * 0.5 + 5);
          const noseY = r.y + fwdY * (spec.length * 0.5 + 5);
          world.levelBladePatch?.(noseX, noseY, r.angle, spec.width * 0.68);
        }
        r.prevChassisPos = { x: r.x, y: r.y };
      }
      avgPowerMult = stepPowerMult;

      // Physical Chassis Belly-Drag / Suction Resistance when high-centered
      if (bellyPenCm > 0.2) {
        const bellySupportN = gN * bellyUnloadFrac;
        const bellyDragMag = bellySupportN * 0.52 + bellyPenCm * 8.5;
        const vMag = Math.hypot(vLong, vLat);
        if (vMag > 1.5) {
          sumFxLocal -= (vLong / vMag) * bellyDragMag * Math.min(1, vMag / 8);
          sumFyLocal -= (vLat / vMag) * bellyDragMag * Math.min(1, vMag / 8);
        }
      }

      if (!drivingThrottle && !r.isBraking && Math.abs(vLong) < 16) {
        sumFxLocal -= vLong * sumRoll * 0.14;
      }

      let worldFx = sumFxLocal * fwdX + sumFyLocal * rightX;
      let worldFy = sumFxLocal * fwdY + sumFyLocal * rightY;

      worldFx -= slope.x * slopeStrength;
      worldFy -= slope.y * slopeStrength;

      if (waterWheels > 0) {
        const immersion = waterWheels / numWheels;
        const avgFlowX = waterFlowX / waterWheels;
        const avgFlowY = waterFlowY / waterWheels;
        const vRelX = avgFlowX - r.vx;
        const vRelY = avgFlowY - r.vy;
        const vRelMag = Math.hypot(vRelX, vRelY);
        const dragCoeff = immersion * mass * (1.45 + 0.012 * vRelMag);
        worldFx += vRelX * dragCoeff;
        worldFy += vRelY * dragCoeff;
      }

      if (r.winchActive && r.winchTarget && hasFuel) {
        const wdx = r.winchTarget.x - r.x;
        const wdy = r.winchTarget.y - r.y;
        const wdist = Math.hypot(wdx, wdy) || 1;
        const pull = (420 + winchLevel * 95) * mass;
        const wfx = (wdx / wdist) * pull;
        const wfy = (wdy / wdist) * pull;
        worldFx += wfx;
        worldFy += wfy;
        const wLat = wfx * rightX + wfy * rightY;
        sumTorque += lf * wLat * 0.35;
      }

      const instALong = (worldFx * fwdX + worldFy * fwdY) / mass;
      const instALat = (worldFx * rightX + worldFy * rightY) / mass;
      const accelLerp = Math.min(1, subDt * 28); // Suspension pitch/roll compliance (~35ms)
      r.aLong = (r.aLong ?? 0) + (instALong - (r.aLong ?? 0)) * accelLerp;
      r.aLat = (r.aLat ?? 0) + (instALat - (r.aLat ?? 0)) * accelLerp;

      r.vx += (worldFx / mass) * subDt;
      r.vy += (worldFy / mass) * subDt;
      r.omega += (sumTorque / Iz) * subDt;

      r.omega *= Math.exp(-3.2 * subDt);
      if (Math.hypot(r.vx, r.vy) < 5 && Math.abs(r.omega) < 0.08) {
        r.omega = 0;
      }

      r.angle += r.omega * subDt;
      r.x = Math.max(24, Math.min(world.worldWidth - 24, r.x + r.vx * subDt));
      r.y = Math.max(24, Math.min(world.worldHeight - 24, r.y + r.vy * subDt));
    }

    // Per-axle rotation & telemetry
    const nominalAxleLoad = ((spec.dryMassKg / 600) * 340) / numAxles;
    const sideAxles: SideViewAxleTelemetry[] = [];
    for (let ai = 0; ai < numAxles; ai++) {
      const a = spec.axles[ai];
      const li = ai * 2;
      const ri = ai * 2 + 1;
      const axleSpeed = 0.5 * (r.wheelSpeeds[li] + r.wheelSpeeds[ri]);
      const axleRadCm = (a.wheelRadiusCm ?? spec.wheelRadiusCm) + treadLevel * 3.0;
      r.axleRots[ai] += (axleSpeed / (axleRadCm * 0.42)) * dt;

      const wL = lastWheelsDebug[li];
      const wR = lastWheelsDebug[ri];
      const axleLoad = wL && wR ? wL.normalLoad + wR.normalLoad : nominalAxleLoad;
      sideAxles.push({
        id: a.id,
        rx: a.rx,
        terrain: wL?.terrain ?? r.terrain,
        sinkCm: 0.5 * (r.wheelSinksCm[li] + r.wheelSinksCm[ri]),
        mudDepthCm: wL && wR ? 0.5 * (wL.mudDepthCm + wR.mudDepthCm) : 0,
        bearingK: wL && wR ? 0.5 * (wL.bearingK + wR.bearingK) : 900,
        loadRatio: axleLoad / Math.max(1, nominalAxleLoad),
        wheelAngle: r.axleRots[ai],
        radiusCm: axleRadCm,
        spinning: Boolean(wL?.spinning || wR?.spinning),
        locked: Boolean(wL?.locked || wR?.locked),
        driven: a.driveShare > 0,
        steerFactor: a.steerFactor,
      });
    }

    r.wheelSpeedF = 0.5 * (r.wheelSpeeds[0] + r.wheelSpeeds[1]);
    r.wheelSpeedR = 0.5 * (r.wheelSpeeds[numWheels - 2] + r.wheelSpeeds[numWheels - 1]);
    r.frontWheelRot = r.axleRots[0] ?? 0;
    r.rearWheelRot = r.axleRots[numAxles - 1] ?? 0;
    r.slip = peakSlip;
    r.wheelsLocked = lastWheelsDebug.some((w) => w.locked);
    r.wheelsSpinning = lastWheelsDebug.some((w) => w.spinning);
    r.speed = Math.hypot(r.vx, r.vy);

    // ICE Hydrocarbon Fuel consumption
    const rpmFrac = Math.max(0.15, (r.rpm - 700) / (r.redlineRpm - 700));
    let fuelBurnPerSec = 0;
    if (drivingThrottle && hasFuel) {
      fuelBurnPerSec =
        (0.9 + rpmFrac * 2.1) *
        mass *
        avgPowerMult *
        spec.fuelBurnMult *
        (boosting ? 1.75 : gentle ? 0.28 : 1.0);
      r.fuel = Math.max(0, r.fuel - fuelBurnPerSec * dt);
    } else if (hasFuel && !r.isRefueling) {
      fuelBurnPerSec = 0.06 * spec.fuelBurnMult;
      r.fuel = Math.max(0, r.fuel - fuelBurnPerSec * dt);
    }
    if (r.winchActive && r.winchTarget && hasFuel) {
      fuelBurnPerSec += 2.0;
      r.fuel = Math.max(0, r.fuel - 2.0 * dt);
    }
    if (r.isRefueling) {
      r.fuel = Math.min(r.maxFuel, r.fuel + 36 * spec.fuelTankMult * dt);
    }

    // Oriented Bounding Box (OBB) boulder collisions matching spec.length x spec.width!
    let maxImpact = 0;
    const halfL = spec.length * 0.5;
    const halfW = spec.width * 0.5;
    const cosA = Math.cos(r.angle);
    const sinA = Math.sin(r.angle);
    for (const b of world.boulders) {
      const dx = b.x - r.x;
      const dy = b.y - r.y;
      const localX = dx * cosA + dy * sinA;
      const localY = -dx * sinA + dy * cosA;
      const closestX = Math.max(-halfL, Math.min(halfL, localX));
      const closestY = Math.max(-halfW, Math.min(halfW, localY));
      const diffX = localX - closestX;
      const diffY = localY - closestY;
      const dist = Math.hypot(diffX, diffY);

      if (dist < b.radius) {
        let localNx = 0;
        let localNy = 0;
        let overlap = 0;
        if (dist > 0.001) {
          localNx = -diffX / dist;
          localNy = -diffY / dist;
          overlap = b.radius - dist;
        } else {
          // Center inside OBB: push along shallowest axis
          const penX = halfL - Math.abs(localX);
          const penY = halfW - Math.abs(localY);
          if (penX < penY) {
            localNx = localX > 0 ? -1 : 1;
            overlap = penX + b.radius;
          } else {
            localNy = localY > 0 ? -1 : 1;
            overlap = penY + b.radius;
          }
        }
        const nx = localNx * cosA - localNy * sinA;
        const ny = localNx * sinA + localNy * cosA;
        r.x += nx * overlap;
        r.y += ny * overlap;

        const vDotN = r.vx * nx + r.vy * ny;
        if (vDotN < 0) {
          const impact = -vDotN;
          if (impact > maxImpact) maxImpact = impact;
          r.vx = (r.vx - 1.45 * vDotN * nx) * 0.52;
          r.vy = (r.vy - 1.45 * vDotN * ny) * 0.52;
          const leverArm = closestX * localNy - closestY * localNx;
          r.omega += leverArm * Math.min(0.25, impact * 0.0022);
        }
      }
    }

    const skidding = r.slip > 0.38 || r.wheelsLocked || r.wheelsSpinning;
    const fwdX = Math.cos(r.angle);
    const fwdY = Math.sin(r.angle);
    const vLongFinal = r.vx * fwdX + r.vy * fwdY;
    const vLatFinal = -r.vx * fwdY + r.vy * fwdX;
    const slipAngleDeg =
      r.speed > 12 ? (Math.atan2(vLatFinal, Math.abs(vLongFinal) + 1) * 180) / Math.PI : 0;

    // Live physical side-view telemetry (front-most & rear-most + full N-axle array)
    const slopeAlongFwd = slope.x * fwdX + slope.y * fwdY;
    const firstAxle = sideAxles[0];
    const lastAxle = sideAxles[numAxles - 1];
    const frontSinkCm = firstAxle?.sinkCm ?? 0;
    const rearSinkCm = lastAxle?.sinkCm ?? 0;
    const frontMudDepthCm = firstAxle?.mudDepthCm ?? 0;
    const rearMudDepthCm = lastAxle?.mudDepthCm ?? 0;
    const slopePitchRad = Math.max(-0.42, Math.min(0.42, slopeAlongFwd * 3.8));
    const sinkPitch = Math.atan2(rearSinkCm - frontSinkCm, span * 5.6);
    const pitchRad = Math.max(-0.42, Math.min(0.42, slopePitchRad + sinkPitch));

    r.debug = {
      vLong: vLongFinal,
      vLat: vLatFinal,
      slipAngleDeg,
      fuelBurnPerSec,
      engineTorquePct: r.torquePct,
      enginePowerPct:
        drivingThrottle && !isShiftingCut && hasFuel
          ? evalPowerCurve(r.rpm, spec.peakTorqueRpm, spec.redlineRpm)
          : 0,
      engineBrakeForce: lastEngineBrake,
      lf,
      lr,
      cgLat,
      wheels: lastWheelsDebug,
      sideView: {
        chassisLength: spec.length,
        clearanceCm,
        wheelRadiusCm,
        frontSinkCm,
        rearSinkCm,
        frontMudDepthCm,
        rearMudDepthCm,
        bellyPenetrationCm: lastBellyPen,
        bellyUnloadPct: lastBellyUnloadPct,
        slopePitchRad,
        pitchRad,
        frontWheelAngle: r.frontWheelRot,
        rearWheelAngle: r.rearWheelRot,
        axles: sideAxles,
      },
    };

    return {
      boulderImpact: maxImpact,
      inWater: r.terrain === 'water',
      drivingThrottle: drivingThrottle && hasFuel,
      skidding,
      dustColor: lastDustColor,
    };
  }
}
