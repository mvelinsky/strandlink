import { sampleSurfaceProps } from './surfaces.ts';
import type { Boulder, CargoPhysics, RoadSite, TerrainType, Vec2 } from './types.ts';

export interface PhysicsWorld {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly boulders: Boulder[];
  getTerrainAt(x: number, y: number): TerrainType;
  getWearAt(x: number, y: number): number;
  getRutAt(x: number, y: number): number;
  getRoadSiteAt(x: number, y: number): RoadSite | null;
  getSlopeGradient(x: number, y: number): Vec2;
  getRiverFlowAt(x: number, y: number): { vx: number; vy: number };
  getSignalStrength(x: number, y: number, antennaBonus?: number): number;
  isInChargeZone(x: number, y: number): boolean;
  interactWheelPatch(
    wx: number,
    wy: number,
    slipMag: number,
    slipSpeed: number,
    normalLoad: number,
    groundSpeed: number,
    dt: number,
    hasGrader?: boolean
  ): void;
}

export interface VehicleInput {
  pressingUp: boolean;
  pressingDown: boolean;
  steer: number; // -1..1
  boosting: boolean;
  wantWinch: boolean;
}

export interface WheelDebug {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  wx: number;
  wy: number;
  terrain: TerrainType;
  mu: number;
  normalLoad: number;
  wheelSpeed: number;
  slipRatio: number; // Continuous longitudinal slip ratio sx (-1 = locked, 0 = pure roll, >0.35 = spinning)
  slipVel: number;
  fxWorld: number;
  fyWorld: number;
  // Strictly read-only telemetry indicators derived from emergent slipRatio
  locked: boolean;
  spinning: boolean;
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
}

export interface VehicleState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  steerAngle: number;
  slip: number;
  speed: number;
  terrain: TerrainType;
  battery: number; // Liters of diesel fuel
  maxBattery: number;
  signal: number;
  isCharging: boolean;
  isBraking: boolean;
  isReversing: boolean;
  brakePressure: number;
  // Read-only HUD LEDs derived from emergent wheel slip ratios
  wheelsLocked: boolean;
  wheelsSpinning: boolean;
  // 4 independent wheel rim surface speeds [FL, FR, RL, RR] (px/s)
  wheelSpeeds: [number, number, number, number];
  // Axle averages (convenience for HUD / telemetry)
  wheelSpeedF: number;
  wheelSpeedR: number;
  // ICE Powertrain
  rpm: number;
  redlineRpm: number;
  gear: number; // -1 = R, 0 = N, 1..5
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

export const IDLE_RPM = 900;
export const REDLINE_RPM = 6200;
export const FINAL_DRIVE_SCALE = 21.5;

/** Authentic ICE turbodiesel torque curve (0..1): weak at idle, strong mid-range surge, rev-limiter cut at 6150 RPM */
export function evalTorqueCurve(rpm: number): number {
  if (rpm >= 6150) return 0;
  const x = Math.max(IDLE_RPM, Math.min(6150, rpm));
  const peak = 3300;
  const spread = x < peak ? 2200 : 2850;
  const d = (x - peak) / spread;
  let mult = Math.max(0.42, Math.min(1.0, 1.0 - 0.56 * d * d));
  if (x > 5850) {
    mult *= Math.max(0, (6150 - x) / 300);
  }
  return mult;
}

/** Normalized ICE Power curve (Torque * RPM / PeakPower) */
export function evalPowerCurve(rpm: number): number {
  const tq = evalTorqueCurve(rpm);
  const peakRef = evalTorqueCurve(4750) * 4750;
  return Math.min(1, (tq * rpm) / (peakRef || 1));
}

/**
 * Pure Pacejka Magic Formula (0..1):
 * Continuous from s=0 -> peak (~1.0 around s≈0.14..0.25) -> kinetic sliding falloff (s>=1.0).
 * Zero discrete branches for spinning or locked wheels!
 */
export function pacejkaMagic(s: number, B: number, C: number, E: number): number {
  const Bs = B * s;
  const val = Math.sin(C * Math.atan(Bs - E * (Bs - Math.atan(Bs))));
  return Math.max(0, val);
}

export class VehicleController {
  private reverseArmed = false;
  private wasPressingDown = false;

  createInitialState(x: number, y: number, angle: number): VehicleState {
    return {
      x,
      y,
      vx: 0,
      vy: 0,
      angle,
      omega: 0,
      steerAngle: 0,
      slip: 0,
      speed: 0,
      terrain: 'road',
      battery: 100,
      maxBattery: 100,
      signal: 1,
      isCharging: false,
      isBraking: false,
      isReversing: false,
      brakePressure: 0,
      wheelsLocked: false,
      wheelsSpinning: false,
      wheelSpeeds: [0, 0, 0, 0],
      wheelSpeedF: 0,
      wheelSpeedR: 0,
      rpm: IDLE_RPM,
      redlineRpm: REDLINE_RPM,
      gear: 0,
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
        lf: 12.5,
        lr: 12.5,
        cgLat: 0,
        wheels: [],
      },
    };
  }

  resetControls() {
    this.reverseArmed = false;
    this.wasPressingDown = false;
  }

  step(
    r: VehicleState,
    input: VehicleInput,
    dt: number,
    world: PhysicsWorld,
    cargoPhys: CargoPhysics,
    treadLevel: number,
    _fuelTankLevel: number,
    winchLevel: number,
    antennaBonus: number,
    hasGrader: boolean
  ): VehicleStepResult {
    const { pressingUp, pressingDown, steer, boosting } = input;

    r.terrain = world.getTerrainAt(r.x, r.y);
    r.signal = world.getSignalStrength(r.x, r.y, antennaBonus);
    r.isCharging = world.isInChargeZone(r.x, r.y);

    const signalFactor =
      r.signal > 0.25 ? 1 : r.signal > 0.04 ? 0.45 + r.signal * 2 : 0.12;

    // Brake & reverse state machine:
    // - Forward + S -> brakes to 0; release & press S again to reverse.
    // - Reversing + release S -> auto-applies smooth brakes.
    // - Reversing + W -> immediately applies forward drive torque.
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

    // Mass, CG, wheelbase & track width
    const mass = cargoPhys.massRatio;
    const wheelbase = 25;
    const halfTrack = 10;
    const lf = Math.max(6.5, Math.min(18.5, wheelbase * 0.5 - cargoPhys.cgLong * 5.6));
    const lr = wheelbase - lf;
    const Iz = mass * 235 * cargoPhys.inertiaFactor;
    const cgLat = cargoPhys.cgLat;

    // Smart Sim-Racing Keyboard Steering (speed-sensitive lock, tap precision, counter-steer & caster)
    const groundSpeed = Math.hypot(r.vx, r.vy);
    const speedT = Math.max(0, Math.min(1, (groundSpeed - 30) / 165));
    const smoothSpeedT = speedT * speedT * (3 - 2 * speedT);
    const baseMaxSteer = (0.68 - smoothSpeedT * 0.47) * (0.65 + 0.35 * signalFactor);

    const slipRad = groundSpeed > 25 ? Math.atan2(vLatNow, Math.abs(vLongNow) + 12) : 0;
    const isCounterSteering =
      steer !== 0 && Math.sign(steer) === Math.sign(slipRad) && Math.abs(slipRad) > 0.12;
    const counterSteerBonus = isCounterSteering ? Math.min(0.28, Math.abs(slipRad) * 0.65) : 0;
    const maxSteer = Math.min(0.68, baseMaxSteer + counterSteerBonus);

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

    const hasFuel = r.battery > 0.5;
    const drivingThrottle = pressingUp || r.isReversing;

    // Automatic gearbox selection & shift timer
    if (r.shiftTimer > 0) r.shiftTimer = Math.max(0, r.shiftTimer - dt);

    if (r.isReversing) {
      r.gear = -1;
    } else if (pressingUp) {
      if (r.gear <= 0) r.gear = 1;
    } else if (Math.abs(vLongNow) < 4 && !drivingThrottle) {
      r.gear = 0;
    } else if (vLongNow > 6 && r.gear <= 0) {
      r.gear = 1;
    }

    const activeRatio = GEAR_RATIOS[r.gear] ?? 0;
    const isShiftingCut = r.shiftTimer > 0;

    // Engine RPM coupled to signed wheel shaft speed in the active gear's direction
    // (When rolling backward and slamming 1st gear, torque converter stalls near peak torque ~2600 RPM instead of hitting rev limiter!)
    const avgFrontW = 0.5 * (r.wheelSpeeds[0] + r.wheelSpeeds[1]);
    const avgRearW = 0.5 * (r.wheelSpeeds[2] + r.wheelSpeeds[3]);
    const signedWheelSpeed =
      activeRatio !== 0 ? (0.4 * avgFrontW + 0.6 * avgRearW) * Math.sign(activeRatio) : 0;
    const shaftRpm = Math.max(0, signedWheelSpeed) * Math.abs(activeRatio) * FINAL_DRIVE_SCALE;
    const converterStallRpm = signedWheelSpeed < -6 ? 2800 : 1850;
    let targetRpm = IDLE_RPM;
    if (r.gear !== 0) {
      targetRpm = drivingThrottle
        ? Math.max(converterStallRpm, shaftRpm)
        : Math.max(IDLE_RPM, shaftRpm);
    }
    targetRpm = Math.min(r.redlineRpm, targetRpm);
    const rpmLerp = isShiftingCut ? 12 : drivingThrottle ? 10 : 6;
    r.rpm += (targetRpm - r.rpm) * Math.min(1, dt * rpmLerp);

    // Automatic upshift / downshift with hysteresis (prevent shift hunting if ground speed hasn't caught up to shaft speed)
    const groundEquivRpm = Math.abs(vLongNow) * Math.abs(activeRatio) * FINAL_DRIVE_SCALE;
    if (r.gear >= 1 && r.shiftTimer <= 0) {
      const upshiftRpm = boosting ? 5450 : 4750;
      const downshiftRpm = drivingThrottle ? 2550 : 1850;
      // Upshift based on BOTH engine RPM and actual road speed (real transmission output-shaft speed sensor!)
      if (r.rpm >= upshiftRpm && groundEquivRpm >= upshiftRpm * 0.85 && r.gear < 5 && vLongNow > 12) {
        r.gear++;
        r.shiftTimer = 0.15;
      } else if (r.rpm <= downshiftRpm && r.gear > 1) {
        r.gear--;
        r.shiftTimer = 0.12;
      }
    }

    const curveMult = evalTorqueCurve(r.rpm);
    const boostMult = boosting && hasFuel ? 1.32 : 1.0;
    r.torquePct = drivingThrottle && !isShiftingCut && hasFuel ? curveMult : 0;

    // Real automatic transmission Hydraulic Torque Converter multiplication:
    // At cruise (turbine ≈ engine RPM), converter locks at 1.0x.
    // At stall or when slamming 1st gear while rolling backward, stator multiplies torque up to ~1.9x!
    const turbineRpm = signedWheelSpeed * Math.abs(activeRatio) * FINAL_DRIVE_SCALE;
    const convRatio = Math.max(-0.8, Math.min(1.0, turbineRpm / Math.max(IDLE_RPM, r.rpm)));
    const converterMult = convRatio < 0.82 ? 1 + (0.82 - convRatio) * 0.55 : 1.0;

    const engineDriveForce =
      drivingThrottle && hasFuel && !isShiftingCut && activeRatio !== 0
        ? 112 * curveMult * converterMult * boostMult * signalFactor * activeRatio
        : 0;

    const slope = world.getSlopeGradient(r.x, r.y);
    const slopeStrength = 1350 * mass * (1 - treadLevel * 0.14 * 0.45);

    // 4-Wheel Sub-Stepped Continuous Pacejka + VLSD Physics (6 sub-steps for crisp stability)
    const subSteps = 6;
    const subDt = dt / subSteps;
    const gN = mass * 340;
    const baseWf = lr / wheelbase;
    const baseWr = lf / wheelbase;
    const baseWLeft = Math.max(0.25, Math.min(0.75, 0.5 - cgLat * 0.42));
    const baseWRight = 1 - baseWLeft;

    let peakSlip = 0;
    let avgPowerMult = 0;
    let lastDustColor = 'rgba(140, 145, 138, 0.45)';
    let lastEngineBrake = 0;
    let lastWheelsDebug: WheelDebug[] = [];

    const wheelDefs: {
      idx: number;
      id: 'FL' | 'FR' | 'RL' | 'RR';
      rx: number;
      ry: number;
      isFront: boolean;
      isLeft: boolean;
    }[] = [
      { idx: 0, id: 'FL', rx: lf, ry: -halfTrack, isFront: true, isLeft: true },
      { idx: 1, id: 'FR', rx: lf, ry: halfTrack, isFront: true, isLeft: false },
      { idx: 2, id: 'RL', rx: -lr, ry: -halfTrack, isFront: false, isLeft: true },
      { idx: 3, id: 'RR', rx: -lr, ry: halfTrack, isFront: false, isLeft: false },
    ];

    for (let step = 0; step < subSteps; step++) {
      const fwdX = Math.cos(r.angle);
      const fwdY = Math.sin(r.angle);
      const rightX = -fwdY;
      const rightY = fwdX;

      const vLong = r.vx * fwdX + r.vy * fwdY;
      const vLat = r.vx * rightX + r.vy * rightY;
      const cosS = Math.cos(r.steerAngle);
      const sinS = Math.sin(r.steerAngle);

      const holdingBrakeStop = brakingFromForward && Math.abs(vLong) <= 8;
      const brakeActive =
        !holdingBrakeStop && !drivingThrottle && r.brakePressure > 0.02 && Math.abs(vLong) > 6;
      const brakeTotal = brakeActive ? 620 * mass * r.brakePressure : 0;

      // Dynamic longitudinal & lateral weight transfer
      const approxLongForce = brakeActive ? -Math.sign(vLong) * brakeTotal : engineDriveForce;
      const longTransfer = Math.max(-0.18, Math.min(0.18, -(approxLongForce / (gN + 1)) * 0.19));
      const wf = baseWf + longTransfer;
      const wr = baseWr - longTransfer;
      const latTransfer = Math.max(-0.14, Math.min(0.14, (vLong * r.omega) / 1400));

      // ICE compression braking off-throttle (rear-biased 20/80 for natural lift-off turn-in!)
      const engineBrake =
        !drivingThrottle && !r.isBraking && activeRatio !== 0 && Math.abs(vLong) > 6
          ? -Math.sign(vLong) * (r.rpm / REDLINE_RPM) * 34 * Math.abs(activeRatio)
          : 0;
      lastEngineBrake = engineBrake;

      // Real Viscous Limited-Slip Differential (VLSD) torque distribution across 4 independent wheels!
      // Base AWD split: 40% Front (20% FL, 20% FR) / 60% Rear (30% RL, 30% RR)
      const axleDriveF = engineDriveForce * 0.4 + engineBrake * 0.2;
      const axleDriveR = engineDriveForce * 0.6 + engineBrake * 0.8;

      // Viscous clutch between L/R wheels on each axle transfers torque from fast-spinning wheel to slower wheel
      const vlsdK = 1.45;
      const vlsdF = (r.wheelSpeeds[1] - r.wheelSpeeds[0]) * vlsdK;
      const vlsdR = (r.wheelSpeeds[3] - r.wheelSpeeds[2]) * vlsdK;
      // Mild center viscous coupling between front and rear axles
      const wAvgF = 0.5 * (r.wheelSpeeds[0] + r.wheelSpeeds[1]);
      const wAvgR = 0.5 * (r.wheelSpeeds[2] + r.wheelSpeeds[3]);
      const centerVlsd = (wAvgR - wAvgF) * 0.9;

      const wheelDriveTorque = [
        axleDriveF * 0.5 + vlsdF + centerVlsd * 0.5, // FL
        axleDriveF * 0.5 - vlsdF + centerVlsd * 0.5, // FR
        axleDriveR * 0.5 + vlsdR - centerVlsd * 0.5, // RL
        axleDriveR * 0.5 - vlsdR - centerVlsd * 0.5, // RR
      ];
      const wheelBrakeTorque = [
        brakeActive ? brakeTotal * 0.31 : 0, // FL (62% front bias)
        brakeActive ? brakeTotal * 0.31 : 0, // FR
        brakeActive ? brakeTotal * 0.19 : 0, // RL (38% rear bias)
        brakeActive ? brakeTotal * 0.19 : 0, // RR
      ];

      let sumFxLocal = 0;
      let sumFyLocal = 0;
      let sumTorque = 0;
      let sumRoll = 0;
      let stepPowerMult = 0;
      let waterWheels = 0;
      let waterFlowX = 0;
      let waterFlowY = 0;
      const stepWheelsDebug: WheelDebug[] = [];

      const wheelInertia = 0.09; // Per-wheel rotational inertia (4 independent wheels!)
      const maxWheelSpd = activeRatio !== 0 ? 290 / Math.abs(activeRatio) : 260;

      for (const w of wheelDefs) {
        const wx = r.x + w.rx * fwdX + w.ry * rightX;
        const wy = r.y + w.rx * fwdY + w.ry * rightY;

        const wt = world.getTerrainAt(wx, wy);
        const wear = world.getWearAt(wx, wy);
        const rut = world.getRutAt(wx, wy);
        let gravelComp = 0.75;
        if (wt === 'gravel') {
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
        if (wt === 'water') {
          const fl = world.getRiverFlowAt(wx, wy);
          waterWheels++;
          waterFlowX += fl.vx;
          waterFlowY += fl.vy;
        }

        const surf = sampleSurfaceProps(wt, wear, treadLevel, gravelComp, rut);
        stepPowerMult += surf.powerMult * 0.25;
        if (!w.isFront) lastDustColor = surf.dustColor;

        // Per-wheel normal load with tire load sensitivity
        const axleFrac = w.isFront ? wf : wr;
        const sideFrac = w.isLeft
          ? Math.max(0.18, baseWLeft - latTransfer)
          : Math.max(0.18, baseWRight + latTransfer);
        const normalLoad = gN * axleFrac * sideFrac;
        const loadSens = Math.pow(Math.max(0.5, normalLoad / 85), -0.14);
        const maxStaticGrip = surf.mu * loadSens * normalLoad;

        // Contact patch velocity in steered wheel frame
        const vPatchLong = vLong - r.omega * w.ry;
        const vPatchLat = vLat + r.omega * w.rx;
        const vWheelLong = w.isFront
          ? vPatchLong * cosS + vPatchLat * sinS
          : vPatchLong;
        const vWheelLat = w.isFront
          ? -vPatchLong * sinS + vPatchLat * cosS
          : vPatchLat;

        const wSpeed = r.wheelSpeeds[w.idx];
        const slipVelLong = wSpeed - vWheelLong;

        // === PURE CONTINUOUS COMBINED-SLIP PACEJKA MAGIC FORMULA ===
        // ZERO if(isLocked) / ZERO if(isSpinning) branches!
        // Wheelspin, brake lockup, power-on understeer, lift-off turn-in & drifting ALL emerge naturally!
        let tireFx = 0;
        let fyWheel = 0;
        let sx = 0;
        let sMag = 0;

        if (holdingBrakeStop) {
          r.wheelSpeeds[w.idx] = 0;
          tireFx = -vWheelLong * 18 * mass;
          fyWheel = -vWheelLat * 14 * mass;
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

          // Integrate THIS wheel's own independent angular velocity from drive, brake & tire-ground reaction!
          const netTorque = wheelDriveTorque[w.idx] - tireFx;
          let nextW = wSpeed + (netTorque / wheelInertia) * subDt;

          // Caliper friction opposes wheel rotation & clamps cleanly at 0 (natural wheel lockup!)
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

        // Rolling & viscous surface drag acting on chassis (separate from tire-ground torque reaction!)
        const rollDrag =
          vWheelLong * (surf.rollRes * 0.011) +
          vWheelLong * Math.abs(vWheelLong) * (surf.viscDrag * 0.25);
        sumRoll += surf.rollRes * 0.25;

        const fxWheel = tireFx - rollDrag;
        const fyWheelFinal = fyWheel - vWheelLat * (surf.viscDrag * 4.5);

        const fxChassis = w.isFront
          ? fxWheel * cosS - fyWheelFinal * sinS
          : fxWheel;
        const fyChassis = w.isFront
          ? fxWheel * sinS + fyWheelFinal * cosS
          : fyWheelFinal;

        sumFxLocal += fxChassis;
        sumFyLocal += fyChassis;
        sumTorque += w.rx * fyChassis - 0.52 * w.ry * fxChassis;

        // Per-wheel emergent terrain deformation & tire marks + read-only telemetry snapshot
        if (step === subSteps - 1) {
          const patchSpd = Math.hypot(vPatchLong, vPatchLat);
          const slipSpeed = Math.hypot(slipVelLong, vWheelLat);
          world.interactWheelPatch(
            wx,
            wy,
            sMag,
            slipSpeed,
            normalLoad,
            patchSpd,
            dt,
            hasGrader
          );

          const fxWorld = fxChassis * fwdX + fyChassis * rightX;
          const fyWorld = fxChassis * fwdY + fyChassis * rightY;
          const obsLocked = brakeActive && patchSpd > 16 && sx < -0.52;
          const obsSpinning =
            !brakeActive && drivingThrottle && sx > 0.36 && Math.abs(slipVelLong) > 18;
          stepWheelsDebug.push({
            id: w.id,
            wx,
            wy,
            terrain: wt,
            mu: surf.mu,
            normalLoad,
            wheelSpeed: r.wheelSpeeds[w.idx],
            slipRatio: sx,
            slipVel: slipVelLong,
            fxWorld,
            fyWorld,
            locked: obsLocked,
            spinning: obsSpinning,
          });
        }
      }

      if (step === subSteps - 1) lastWheelsDebug = stepWheelsDebug;
      avgPowerMult = stepPowerMult;

      if (!drivingThrottle && !r.isBraking && Math.abs(vLong) < 16) {
        sumFxLocal -= vLong * sumRoll * 0.14;
      }

      let worldFx = sumFxLocal * fwdX + sumFyLocal * rightX;
      let worldFy = sumFxLocal * fwdY + sumFyLocal * rightY;

      worldFx -= slope.x * slopeStrength;
      worldFy -= slope.y * slopeStrength;

      // Relative-velocity hydrodynamic river push
      if (waterWheels > 0) {
        const immersion = waterWheels / 4;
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
        const pull = (390 + winchLevel * 90) * mass;
        const wfx = (wdx / wdist) * pull;
        const wfy = (wdy / wdist) * pull;
        worldFx += wfx;
        worldFy += wfy;
        const wLat = wfx * rightX + wfy * rightY;
        sumTorque += lf * wLat * 0.35;
      }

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

    r.wheelSpeedF = 0.5 * (r.wheelSpeeds[0] + r.wheelSpeeds[1]);
    r.wheelSpeedR = 0.5 * (r.wheelSpeeds[2] + r.wheelSpeeds[3]);
    r.slip = peakSlip;
    // Read-only HUD LEDs derived purely from emergent wheel telemetry
    r.wheelsLocked = lastWheelsDebug.some((w) => w.locked);
    r.wheelsSpinning = lastWheelsDebug.some((w) => w.spinning);
    r.speed = Math.hypot(r.vx, r.vy);

    // ICE Hydrocarbon Fuel consumption
    const rpmFrac = Math.max(0.15, (r.rpm - 700) / 5500);
    let fuelBurnPerSec = 0;
    if (drivingThrottle && hasFuel) {
      fuelBurnPerSec = (0.9 + rpmFrac * 2.1) * mass * avgPowerMult * (boosting ? 1.75 : 1.0);
      r.battery = Math.max(0, r.battery - fuelBurnPerSec * dt);
    } else if (hasFuel && !r.isCharging) {
      fuelBurnPerSec = 0.06;
      r.battery = Math.max(0, r.battery - fuelBurnPerSec * dt);
    }
    if (r.winchActive && r.winchTarget && hasFuel) {
      fuelBurnPerSec += 2.0;
      r.battery = Math.max(0, r.battery - 2.0 * dt);
    }
    if (r.isCharging) {
      r.battery = Math.min(r.maxBattery, r.battery + 36 * dt);
    }

    // Boulder collisions
    let maxImpact = 0;
    const roverRad = 13;
    for (const b of world.boulders) {
      const dx = r.x - b.x;
      const dy = r.y - b.y;
      const dist = Math.hypot(dx, dy);
      const minDist = roverRad + b.radius;
      if (dist < minDist && dist > 0.001) {
        const nx = dx / dist;
        const ny = dy / dist;
        r.x = b.x + nx * minDist;
        r.y = b.y + ny * minDist;
        const impact = Math.abs(r.vx * nx + r.vy * ny);
        if (impact > maxImpact) maxImpact = impact;
        r.vx = (r.vx - 1.45 * (r.vx * nx + r.vy * ny) * nx) * 0.52;
        r.vy = (r.vy - 1.45 * (r.vx * nx + r.vy * ny) * ny) * 0.52;
        const fwdX = Math.cos(r.angle);
        const fwdY = Math.sin(r.angle);
        const cross = fwdX * ny - fwdY * nx;
        r.omega += cross * Math.min(3.5, impact * 0.025);
      }
    }

    const skidding = r.slip > 0.38 || r.wheelsLocked || r.wheelsSpinning;

    const fwdX = Math.cos(r.angle);
    const fwdY = Math.sin(r.angle);
    const vLongFinal = r.vx * fwdX + r.vy * fwdY;
    const vLatFinal = -r.vx * fwdY + r.vy * fwdX;
    const slipAngleDeg =
      r.speed > 12 ? (Math.atan2(vLatFinal, Math.abs(vLongFinal) + 1) * 180) / Math.PI : 0;

    r.debug = {
      vLong: vLongFinal,
      vLat: vLatFinal,
      slipAngleDeg,
      fuelBurnPerSec,
      engineTorquePct: r.torquePct,
      enginePowerPct: drivingThrottle && !isShiftingCut && hasFuel ? evalPowerCurve(r.rpm) : 0,
      engineBrakeForce: lastEngineBrake,
      lf,
      lr,
      cgLat,
      wheels: lastWheelsDebug,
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
