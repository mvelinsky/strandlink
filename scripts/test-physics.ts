import type { CargoPhysics, SoilSample, TerrainType, Vec2 } from '../src/types.ts';
import {
  VehicleController,
  type PhysicsWorld,
  type VehicleInput,
  type VehicleState,
} from '../src/vehicle.ts';
import { VEHICLE_SPECS } from '../src/vehicles.ts';

/** Pure headless mock world for isolated vehicle & ICE physics tests */
class MockWorld implements PhysicsWorld {
  readonly worldWidth = 50000;
  readonly worldHeight = 50000;
  readonly boulders: { x: number; y: number; radius: number }[] = [];

  terrainFn: (x: number, y: number) => TerrainType;
  slopeFn: (x: number, y: number) => Vec2;
  flowFn: (x: number, y: number) => { vx: number; vy: number };
  wearMap = new Map<string, number>();
  rutCmMap = new Map<string, number>();
  gravelFillMap = new Map<string, number>();
  asphaltMarkEvents = 0;
  mudDepthOverride?: number;

  constructor(
    terrain: TerrainType | ((x: number, y: number) => TerrainType) = 'road',
    slope: Vec2 | ((x: number, y: number) => Vec2) = { x: 0, y: 0 },
    flow: { vx: number; vy: number } | ((x: number, y: number) => { vx: number; vy: number }) = { vx: 0, vy: 0 },
    mudDepthCm?: number
  ) {
    this.terrainFn = typeof terrain === 'function' ? terrain : () => terrain;
    this.slopeFn = typeof slope === 'function' ? slope : () => slope;
    this.flowFn = typeof flow === 'function' ? flow : () => flow;
    this.mudDepthOverride = mudDepthCm;
  }

  private tileKey(x: number, y: number) {
    return `${Math.floor(x / 24)},${Math.floor(y / 24)}`;
  }

  getTerrainAt(x: number, y: number): TerrainType { return this.terrainFn(x, y); }
  getRutDepthCm(x: number, y: number): number { return this.rutCmMap.get(this.tileKey(x, y)) ?? 0; }
  getRoadSiteAt() { return null; }
  getSlopeGradient(x: number, y: number): Vec2 { return this.slopeFn(x, y); }
  getRiverFlowAt(x: number, y: number) { return this.flowFn(x, y); }
  getSignalStrength(): number { return 1; }
  isInRefuelZone(): boolean { return false; }

  sampleSoilAt(x: number, y: number): SoilSample {
    const t = this.getTerrainAt(x, y);
    const key = this.tileKey(x, y);
    const gravelFill = this.gravelFillMap.get(key) ?? 0;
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
      rutDepthCm: Math.min(mudDepthCm, this.rutCmMap.get(key) ?? 0),
      gravelFill,
      moisture: t === 'mud' ? 0.85 : t === 'sand' ? 0.2 : 0.45,
      wear: this.wearMap.get(key) ?? 0,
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
    const t = soil.terrain;
    const key = this.tileKey(wx, wy);
    const loadF = Math.max(0.4, Math.min(2.2, normalLoad / 85));
    const scrub = Math.max(0, Math.min(1, (slipMag - 0.20) / 0.72));
    const motion = Math.max(groundSpeed, slipSpeed);
    if (motion < 5) return;

    if (t === 'road' || t === 'bridge' || t === 'rock') {
      if (scrub >= 0.05 && slipSpeed >= 14) this.asphaltMarkEvents++;
      return;
    }

    if (soil.mudDepthCm > 2) {
      const cur = this.rutCmMap.get(key) ?? 0;
      const exc = Math.max(0, slipSpeed - 12) * 0.26 * dt * (1 - cur / soil.mudDepthCm);
      let next = cur;
      if (next < wheelSinkCm * 0.85) next += (wheelSinkCm * 0.85 - next) * Math.min(1, dt * 1.8);
      this.rutCmMap.set(key, Math.min(soil.mudDepthCm, next + exc));
    }

    if ((t === 'dirt' || t === 'sand') && scrub < 0.24) {
      this.wearMap.set(key, Math.min(1, (this.wearMap.get(key) ?? 0) + dt * loadF * 0.055));
    }
  }
}

function makeCargo(opts: Partial<CargoPhysics> = {}): CargoPhysics {
  const totalCargoKg = opts.totalCargoKg ?? 0;
  const roverDryKg = 600;
  const totalMassKg = roverDryKg + totalCargoKg;
  return {
    totalCargoKg,
    roverDryKg,
    totalMassKg,
    massRatio: opts.massRatio ?? totalMassKg / roverDryKg,
    cgLong: opts.cgLong ?? 0,
    cgLat: opts.cgLat ?? 0,
    cgZ: opts.cgZ ?? 0,
    frontWeightPct: opts.frontWeightPct ?? 50,
    leftWeightPct: opts.leftWeightPct ?? 50,
    inertiaFactor: opts.inertiaFactor ?? 1.0,
    strappedCount: opts.strappedCount ?? 0,
    unstrappedTopCount: opts.unstrappedTopCount ?? 0,
  };
}

const DT = 1 / 60;
const IDLE_INPUT: VehicleInput = {
  pressingUp: false,
  pressingDown: false,
  steer: 0,
  boosting: false,
  wantWinch: false,
};

function sim(
  ctrl: VehicleController,
  r: VehicleState,
  world: PhysicsWorld,
  seconds: number,
  inputFn: (t: number, r: VehicleState) => VehicleInput,
  cargo: CargoPhysics = makeCargo(),
  onStep?: (t: number, r: VehicleState) => void
) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) {
    const t = i * DT;
    ctrl.step(r, inputFn(t, r), DT, world, cargo, false);
    if (onStep) onStep(t, r);
  }
}

let passed = 0;
let failed = 0;

function expect(cond: boolean, name: string, detail: string) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}  (${detail})`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}  (${detail})`);
  }
}

console.log('\n=== STRANDLINK // HEADLESS ICE & 4-WHEEL PHYSICS SUITE ===\n');

// ---------------------------------------------------------------------------
// TEST 1: Asphalt 0 -> Top Speed, 5-Speed Automatic Shifts & Zero High-Speed Spin
// ---------------------------------------------------------------------------
console.log('[1] Asphalt 0 -> Top Speed & 5-Speed Automatic Gearbox');
{
  const world = new MockWorld('road');
  const ctrl = new VehicleController();
  const r = ctrl.createInitialState(200, 2000, 0);
  const gearsSeen = new Set<number>();
  let spinFramesAtCruise = 0;
  let maxRpm = 0;
  let maxSpeed = 0;

  sim(ctrl, r, world, 14, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo(), (t, s) => {
    gearsSeen.add(s.gear);
    if (s.rpm > maxRpm) maxRpm = s.rpm;
    if (s.speed > maxSpeed) maxSpeed = s.speed;
    if (t > 2.5 && s.wheelsSpinning) spinFramesAtCruise++;
    if (Math.abs(t - Math.round(t)) < DT * 0.5 && t <= 12) {
      console.log(
        `    t=${t.toFixed(0).padStart(2)}s | G=${s.gear} | RPM=${Math.round(s.rpm).toString().padStart(4)} | ` +
        `v=${s.speed.toFixed(1).padStart(5)} (${Math.round(s.speed * 0.36)} km/h) | ` +
        `wF=${s.wheelSpeedF.toFixed(1)} wR=${s.wheelSpeedR.toFixed(1)} | spin=${s.wheelsSpinning}`
      );
    }
  });

  expect(gearsSeen.has(1) && gearsSeen.has(2) && gearsSeen.has(3), 'Shifts cleanly through gears 1->2->3+', `gears=${[...gearsSeen].join(',')}`);
  expect(maxSpeed > 150 && maxSpeed < 340, 'Realistic asphalt top speed', `maxSpeed=${maxSpeed.toFixed(1)} px/s (${Math.round(maxSpeed * 0.36)} km/h)`);
  expect(maxRpm <= 6200, 'ICE rev-limiter bounds RPM <= 6200', `maxRpm=${Math.round(maxRpm)}`);
  expect(spinFramesAtCruise === 0, 'ZERO phantom wheelspin at cruise / top speed on asphalt', `spinFrames=${spinFramesAtCruise}`);
}

// ---------------------------------------------------------------------------
// TEST 2: Locked-Wheel Braking vs. Threshold/Pulsed Braking (ABS-off)
// ---------------------------------------------------------------------------
console.log('\n[2] Locked-Wheel Braking vs. Pulsed Threshold Braking (Dirt)');
{
  const runBrake = (pulse: boolean, steerWhileBraking: number) => {
    const world = new MockWorld('dirt');
    const ctrl = new VehicleController();
    const r = ctrl.createInitialState(200, 2000, 0);
    // Accelerate up to ~160 px/s
    sim(ctrl, r, world, 4.5, () => ({ ...IDLE_INPUT, pressingUp: true, boosting: true }));
    const startX = r.x;
    const startSpeed = r.speed;
    const startAngle = r.angle;
    let lockedFrames = 0;

    sim(
      ctrl,
      r,
      world,
      4.5,
      (_t, s) => ({
        ...IDLE_INPUT,
        // Smart human threshold-braking: modulate right under lockup pressure (~0.46) vs slamming 1.0
        pressingDown:
          s.debug.vLong > 5
            ? pulse
              ? !s.wheelsLocked && s.brakePressure < 0.46
              : true
            : false,
        steer: steerWhileBraking,
      }),
      makeCargo(),
      (_t, s) => {
        if (s.wheelsLocked) lockedFrames++;
      }
    );
    return {
      startSpeed,
      stopDist: r.x - startX,
      finalSpeed: r.speed,
      lockedFrames,
      angleTurned: Math.abs(r.angle - startAngle),
    };
  };

  const slam = runBrake(false, 0);
  const pulsed = runBrake(true, 0);
  const slamTurn = runBrake(false, 1);
  const pulseTurn = runBrake(true, 1);

  expect(slam.lockedFrames > 15, 'Slamming brake on dirt locks wheels', `lockedFrames=${slam.lockedFrames}`);
  expect(slam.finalSpeed < 2, 'Slamming brake stops at 0 without reversing', `finalSpeed=${slam.finalSpeed.toFixed(2)}`);
  expect(pulsed.stopDist < slam.stopDist, 'Threshold/pulsed braking stops SHORTER than full wheel lockup', `pulsed=${pulsed.stopDist.toFixed(1)}px vs locked=${slam.stopDist.toFixed(1)}px`);
  expect(pulseTurn.angleTurned > slamTurn.angleTurned * 1.25, 'Locked front wheels resist steering vs rolling wheels', `pulsedTurn=${(pulseTurn.angleTurned * 57.3).toFixed(1)}° vs lockedTurn=${(slamTurn.angleTurned * 57.3).toFixed(1)}°`);
}

// ---------------------------------------------------------------------------
// TEST 3: Reverse State Machine (Brake-Stop -> 2nd S Reverse -> Release Auto-Brake -> W Spin)
// ---------------------------------------------------------------------------
console.log('\n[3] Brake-to-Stop, Reverse Auto-Brake & Reverse->W Wheelspin');
{
  const world = new MockWorld('dirt');
  const ctrl = new VehicleController();
  const r = ctrl.createInitialState(1000, 2000, 0);

  // Move forward
  sim(ctrl, r, world, 2.0, () => ({ ...IDLE_INPUT, pressingUp: true }));
  // Hold S to stop
  sim(ctrl, r, world, 3.0, () => ({ ...IDLE_INPUT, pressingDown: true }));
  expect(r.debug.vLong > -3 && r.gear !== -1, 'Holding S from forward stops & refuses to reverse', `vLong=${r.debug.vLong.toFixed(2)}, gear=${r.gear}`);

  // Release S briefly, then press S again -> engages Reverse!
  sim(ctrl, r, world, 0.1, () => IDLE_INPUT);
  sim(ctrl, r, world, 2.0, () => ({ ...IDLE_INPUT, pressingDown: true }));
  const revSpeed = r.debug.vLong;
  expect(revSpeed < -40 && r.gear === -1, 'Second press of S engages Reverse', `vLong=${revSpeed.toFixed(1)}, gear=${r.gear}`);

  // Release S -> auto-brake brings rover smoothly to stop
  sim(ctrl, r, world, 2.5, () => IDLE_INPUT);
  expect(Math.abs(r.debug.vLong) < 3, 'Releasing S in reverse auto-brakes to stop', `vLong=${r.debug.vLong.toFixed(2)}`);

  // Reverse again, then slam W immediately -> tires spin!
  sim(ctrl, r, world, 1.8, () => ({ ...IDLE_INPUT, pressingDown: true }));
  let spunOnReverseToW = false;
  sim(ctrl, r, world, 0.6, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo(), (_t, s) => {
    if (s.wheelsSpinning) spunOnReverseToW = true;
  });
  expect(spunOnReverseToW, 'Slamming W from reverse breaks traction & spins tires', `spun=${spunOnReverseToW}`);
}

// ---------------------------------------------------------------------------
// TEST 4: Loose Sand Power-On Understeer vs. Lift-Off Turn-In
// ---------------------------------------------------------------------------
console.log('\n[4] Loose Sand: Full-Throttle Understeer vs. Lift-Off Turn-In');
{
  const testSandTurn = (fullThrottle: boolean) => {
    const world = new MockWorld('sand');
    const ctrl = new VehicleController();
    const r = ctrl.createInitialState(1000, 2000, 0);
    // Build speed on sand first
    sim(ctrl, r, world, 3.0, () => ({ ...IDLE_INPUT, pressingUp: true }));
    const a0 = r.angle;
    let spinFrames = 0;
    sim(
      ctrl,
      r,
      world,
      0.65,
      () => ({ ...IDLE_INPUT, pressingUp: fullThrottle, boosting: fullThrottle, steer: 1 }),
      makeCargo(),
      (_t, s) => {
        if (s.wheelsSpinning) spinFrames++;
      }
    );
    return { turnDeg: ((r.angle - a0) * 180) / Math.PI, spinFrames, endSpeed: r.speed };
  };

  const onPower = testSandTurn(true);
  const liftOff = testSandTurn(false);

  expect(
    liftOff.turnDeg > onPower.turnDeg * 1.15,
    'Lifting off throttle in loose sand turns MUCH sharper than full throttle',
    `liftOff=${liftOff.turnDeg.toFixed(1)}° vs fullThrottle=${onPower.turnDeg.toFixed(1)}° (spinFrames=${onPower.spinFrames})`
  );
}

// ---------------------------------------------------------------------------
// TEST 5: Deep Mud Wheelspin & Gravel Roadbed Advantage
// ---------------------------------------------------------------------------
console.log('\n[5] Deep Mud Traction Loss vs. Gravel Roadbed');
{
  const runLaunch = (terrain: TerrainType) => {
    const world = new MockWorld(terrain);
    const ctrl = new VehicleController();
    const r = ctrl.createInitialState(200, 2000, 0);
    let spinFrames = 0;
    sim(ctrl, r, world, 3.5, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo(), (_t, s) => {
      if (s.wheelsSpinning) spinFrames++;
    });
    return { dist: r.x - 200, speed: r.speed, spinFrames };
  };

  const mud = runLaunch('mud');
  const gravel = runLaunch('gravel');
  expect(mud.spinFrames > 20, 'Full throttle launch in deep mud spins tires', `mudSpinFrames=${mud.spinFrames}`);
  expect(gravel.speed > mud.speed * 1.8, 'Gravel roadbed dramatically outperforms deep mud', `gravel=${gravel.speed.toFixed(1)} vs mud=${mud.speed.toFixed(1)} px/s`);
}

// ---------------------------------------------------------------------------
// TEST 6: 4-Wheel Split-Mu (Left Wheels in Mud, Right Wheels on Asphalt)
// ---------------------------------------------------------------------------
console.log('\n[6] 4-Wheel Split-Mu Pull (Left=Mud, Right=Asphalt)');
{
  // Heading east (angle=0): y < 2000 is LEFT (mud), y >= 2000 is RIGHT (asphalt)
  const world = new MockWorld((_x, y) => (y < 2000 ? 'mud' : 'road'));
  const ctrl = new VehicleController();
  const r = ctrl.createInitialState(500, 2000, 0);

  sim(ctrl, r, world, 2.0, () => ({ ...IDLE_INPUT, pressingUp: true }));
  const yawDeg = (r.angle * 180) / Math.PI;
  expect(yawDeg < -4, 'Straddling mud(L) + asphalt(R) pulls nose LEFT into mud', `yaw=${yawDeg.toFixed(2)}°`);
}

// ---------------------------------------------------------------------------
// TEST 7: Cargo Weight, Hillclimb & Left/Right CG Imbalance
// ---------------------------------------------------------------------------
console.log('\n[7] Cargo Mass, Hillclimb Torque & Lateral CG Imbalance');
{
  const hillWorld = new MockWorld('dirt', { x: 0.08, y: 0 }); // Uphill pointing +X
  const emptyCtrl = new VehicleController();
  const emptyR = emptyCtrl.createInitialState(500, 2000, 0);
  sim(emptyCtrl, emptyR, hillWorld, 4.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 0 }));

  const heavyCtrl = new VehicleController();
  const heavyR = heavyCtrl.createInitialState(500, 2000, 0);
  sim(heavyCtrl, heavyR, hillWorld, 4.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 600 }));

  expect(emptyR.x > heavyR.x + 25, 'Heavy 600kg cargo climbs slower than empty rover', `emptyDist=${(emptyR.x - 500).toFixed(1)} vs heavyDist=${(heavyR.x - 500).toFixed(1)}`);
  expect(heavyR.fuel < emptyR.fuel, 'Heavy cargo burns more diesel fuel climbing', `heavyFuel=${heavyR.fuel.toFixed(1)}L vs emptyFuel=${emptyR.fuel.toFixed(1)}L`);

  // Lateral CG imbalance test (Left-heavy vs Centered on sand)
  const sandWorld = new MockWorld('sand');
  const leftCtrl = new VehicleController();
  const leftR = leftCtrl.createInitialState(500, 2000, 0);
  sim(leftCtrl, leftR, sandWorld, 2.5, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 450, cgLat: -0.38 }));
  const leftYawDeg = (leftR.angle * 180) / Math.PI;
  expect(Math.abs(leftYawDeg) > 1.5, 'Unbalanced lateral cargo CG affects straight tracking', `leftHeavyYaw=${leftYawDeg.toFixed(2)}°`);
}

// ---------------------------------------------------------------------------
// TEST 8: ICE Fuel Economy & Compression Engine Braking
// ---------------------------------------------------------------------------
console.log('\n[8] ICE Fuel Burn & Engine Compression Braking');
{
  const world = new MockWorld('road');
  const ctrl = new VehicleController();
  const r = ctrl.createInitialState(200, 2000, 0);
  sim(ctrl, r, world, 3.0, () => IDLE_INPUT);
  const idleBurn = 100 - r.fuel;

  const ctrl2 = new VehicleController();
  const r2 = ctrl2.createInitialState(200, 2000, 0);
  sim(ctrl2, r2, world, 3.0, () => ({ ...IDLE_INPUT, pressingUp: true, boosting: true }));
  const wotBurn = 100 - r2.fuel;

  // Lift off throttle at speed -> engine braking should engage!
  let sawEngineBrake = false;
  sim(ctrl2, r2, world, 1.0, () => IDLE_INPUT, makeCargo(), (_t, s) => {
    if (Math.abs(s.debug.engineBrakeForce) > 10) sawEngineBrake = true;
  });

  expect(wotBurn > idleBurn * 15, 'Full-throttle diesel burn vastly exceeds idle trickle', `wot=${wotBurn.toFixed(2)}L vs idle=${idleBurn.toFixed(2)}L`);
  expect(sawEngineBrake, 'ICE compression engine braking engages off-throttle in gear', `sawEngineBrake=${sawEngineBrake}`);
}

// ---------------------------------------------------------------------------
// TEST 9: River Sideways Crossing (Must NOT rocket downstream faster than water!)
// ---------------------------------------------------------------------------
console.log('\n[9] River Sideways Crossing (Relative Fluid Velocity)');
{
  const RIVER_FLOW = 62;
  const world = new MockWorld('water', { x: 0, y: 0 }, { vx: 0, vy: RIVER_FLOW });
  const ctrl = new VehicleController();
  // Head East (angle=0) straight across a South-flowing (+Y) river!
  const r = ctrl.createInitialState(500, 2000, 0);
  let maxDownstreamVy = 0;

  sim(ctrl, r, world, 4.0, () => ({ ...IDLE_INPUT, pressingUp: true, boosting: true }), makeCargo(), (_t, s) => {
    if (s.vy > maxDownstreamVy) maxDownstreamVy = s.vy;
  });

  expect(
    maxDownstreamVy <= RIVER_FLOW * 1.05,
    'Accelerating sideways in river NEVER exceeds river flow speed downstream',
    `maxDownstreamVy=${maxDownstreamVy.toFixed(1)} vs riverFlow=${RIVER_FLOW}`
  );
  expect(r.x > 540, 'Rover makes real progress across the river', `crossDist=${(r.x - 500).toFixed(1)}px`);
}

// ---------------------------------------------------------------------------
// TEST 10: Angled Exit From Deep Mud onto Dry Asphalt (No Invisible Barrier!)
// ---------------------------------------------------------------------------
console.log('\n[10] Angled Mud -> Asphalt Exit (No Barrier Bounce-Back)');
{
  // Asphalt is y < 2000, Deep Mud is y >= 2000.
  // Start in mud (y = 2020) angled 30° into the asphalt (-0.52 rad), holding W + gentle steer left (-0.3)
  const world = new MockWorld((_x, y) => (y < 2000 ? 'road' : 'mud'));
  const ctrl = new VehicleController();
  const r = ctrl.createInitialState(500, 2020, -0.52);

  sim(ctrl, r, world, 3.0, () => ({ ...IDLE_INPUT, pressingUp: true, steer: -0.3 }));
  expect(
    r.y < 1940,
    'Angled mud->asphalt exit climbs cleanly onto asphalt without sliding along border',
    `endY=${r.y.toFixed(1)} (target < 1940, border=2000), angle=${((r.angle * 180) / Math.PI).toFixed(1)}°`
  );
}

// ---------------------------------------------------------------------------
// TEST 11: Smart Speed-Sensitive Keyboard Steering
// ---------------------------------------------------------------------------
console.log('\n[11] Smart Speed-Sensitive Keyboard Steering');
{
  const world = new MockWorld('road');

  // Low-speed full lock test
  const lowCtrl = new VehicleController();
  const lowR = lowCtrl.createInitialState(500, 2000, 0);
  sim(lowCtrl, lowR, world, 0.5, () => ({ ...IDLE_INPUT, steer: 1 }));
  const lowSteerDeg = (lowR.steerAngle * 180) / Math.PI;

  // High-speed steering lock & tap precision test
  const hiCtrl = new VehicleController();
  const hiR = hiCtrl.createInitialState(500, 2000, 0);
  sim(hiCtrl, hiR, world, 6.0, () => ({ ...IDLE_INPUT, pressingUp: true })); // ~194 px/s
  // Short 0.08s keyboard tap at high speed
  sim(hiCtrl, hiR, world, 0.08, () => ({ ...IDLE_INPUT, pressingUp: true, steer: 1 }));
  const hiTapSteerDeg = (hiR.steerAngle * 180) / Math.PI;
  // Held full turn at high speed
  sim(hiCtrl, hiR, world, 0.6, () => ({ ...IDLE_INPUT, pressingUp: true, steer: 1 }));
  const hiHoldSteerDeg = (hiR.steerAngle * 180) / Math.PI;

  expect(lowSteerDeg > 35, 'Low speed achieves full lock (~39°)', `lowLock=${lowSteerDeg.toFixed(1)}°`);
  expect(hiHoldSteerDeg < 18 && hiHoldSteerDeg > 9, 'High speed narrows steering lock smoothly (~12-16°)', `hiLock=${hiHoldSteerDeg.toFixed(1)}°`);
  expect(hiTapSteerDeg < hiHoldSteerDeg * 0.9, 'Short keyboard tap at high speed gives surgical partial steering', `tap=${hiTapSteerDeg.toFixed(1)}° vs hold=${hiHoldSteerDeg.toFixed(1)}°`);
}

// ---------------------------------------------------------------------------
// TEST 12: Emergent Terrain Deformation (Mud Churning vs. Asphalt Marks)
// ---------------------------------------------------------------------------
console.log('\n[12] Emergent Terrain Deformation & Shear-Driven Tire Marks');
{
  // 1) Clean asphalt cruise leaves ZERO rubber marks; slammed brake lockup leaves marks!
  const roadWorld = new MockWorld('road');
  const roadCtrl = new VehicleController();
  const roadR = roadCtrl.createInitialState(200, 2000, 0);
  sim(roadCtrl, roadR, roadWorld, 5.0, () => ({ ...IDLE_INPUT, pressingUp: true }));
  const cruiseMarks = roadWorld.asphaltMarkEvents;
  sim(roadCtrl, roadR, roadWorld, 1.5, () => ({ ...IDLE_INPUT, pressingDown: true }));
  const brakeMarks = roadWorld.asphaltMarkEvents - cruiseMarks;

  expect(cruiseMarks === 0, 'Clean asphalt acceleration/cruise leaves ZERO rubber marks', `cruiseMarks=${cruiseMarks}`);
  expect(brakeMarks > 20, 'Heavy braking lockup on asphalt leaves emergent rubber skid marks', `brakeMarks=${brakeMarks}`);

  // 2) Deep Bog (48cm): HI-range boost digs in & triggers belly-drag; LO-range crawler sinks LESS & crawls farther!
  const hiMudWorld = new MockWorld('mud', { x: 0, y: 0 }, { vx: 0, vy: 0 }, 48);
  const hiMudCtrl = new VehicleController();
  const hiMudR = hiMudCtrl.createInitialState(500, 2000, 0);
  sim(hiMudCtrl, hiMudR, hiMudWorld, 4.5, () => ({ ...IDLE_INPUT, pressingUp: true, boosting: true }), makeCargo({ totalCargoKg: 400 }));
  const hiSink = hiMudR.debug.sideView.frontSinkCm;
  const hiBelly = hiMudR.debug.sideView.bellyPenetrationCm;
  const hiRutCm = hiMudWorld.getRutDepthCm(hiMudR.x, hiMudR.y);

  const loMudWorld = new MockWorld('mud', { x: 0, y: 0 }, { vx: 0, vy: 0 }, 48);
  const loMudCtrl = new VehicleController();
  const loMudR = loMudCtrl.createInitialState(500, 2000, 0);
  loMudR.lowRange = true;
  sim(loMudCtrl, loMudR, loMudWorld, 4.5, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 400 }));
  const loSink = loMudR.debug.sideView.frontSinkCm;

  expect(hiRutCm > 15, 'Spinning wheels in deep bog excavate physical ruts (cm)', `rutDepth=${hiRutCm.toFixed(1)}cm`);
  expect(hiBelly > 1.0, 'Loaded rover mashing HI-range in 48cm bog sinks past clearance & belly-drags', `sink=${hiSink.toFixed(1)}cm, bellyPen=${hiBelly.toFixed(1)}cm, unload=${hiMudR.debug.sideView.bellyUnloadPct.toFixed(0)}%`);
  expect(loSink < hiSink - 2, 'LO-range crawler digs LESS deep than mashed HI-range in bog', `LO=${loSink.toFixed(1)}cm vs HI=${hiSink.toFixed(1)}cm`);
}

// ---------------------------------------------------------------------------
// TEST 13: Universal N-Wheel Architecture (RWD / FWD / 6x6 / 10x10 AWS)
// ---------------------------------------------------------------------------
console.log('\n[13] Universal N-Wheel Solver (RWD, FWD, 6x6 AWD, 10x10 AWS)');
{
  const mudWorld = new MockWorld('mud', { x: 0, y: 0 }, { vx: 0, vy: 0 }, 46);

  // 1) RWD spins ONLY rear wheels under throttle; front wheels remain un-driven!
  const rwdCtrl = new VehicleController();
  const rwd = rwdCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.runner_rwd);
  sim(rwdCtrl, rwd, mudWorld, 1.5, () => ({ ...IDLE_INPUT, pressingUp: true }));
  const rwdFrontSpin = rwd.debug.wheels.slice(0, 2).some((w) => w.spinning);
  const rwdRearSpin = rwd.debug.wheels.slice(2, 4).some((w) => w.spinning);
  expect(
    !rwdFrontSpin && rwdRearSpin,
    '4x2 RWD spins ONLY rear wheels in mud (front axle free-rolls)',
    `wF=${rwd.wheelSpeedF.toFixed(1)}, wR=${rwd.wheelSpeedR.toFixed(1)}`
  );

  // 2) FWD spins ONLY front wheels under throttle; rear wheels remain un-driven!
  const fwdCtrl = new VehicleController();
  const fwd = fwdCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.pioneer_fwd);
  sim(fwdCtrl, fwd, mudWorld, 1.5, () => ({ ...IDLE_INPUT, pressingUp: true }));
  const fwdFrontSpin = fwd.debug.wheels.slice(0, 2).some((w) => w.spinning);
  const fwdRearSpin = fwd.debug.wheels.slice(2, 4).some((w) => w.spinning);
  expect(
    fwdFrontSpin && !fwdRearSpin,
    '4x2 FWD spins ONLY front wheels in mud (rear axle free-rolls)',
    `wF=${fwd.wheelSpeedF.toFixed(1)}, wR=${fwd.wheelSpeedR.toFixed(1)}`
  );

  // 3) 6x6 AWD solves all 6 wheels with rear counter-steering
  const sixCtrl = new VehicleController();
  const six = sixCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.atlas_6x6);
  const roadWorld = new MockWorld('road');
  sim(sixCtrl, six, roadWorld, 1.0, () => ({ ...IDLE_INPUT, pressingUp: true, steer: 1 }));
  expect(
    six.debug.wheels.length === 6 &&
      six.debug.wheels[0].steerAngle > 0.1 &&
      six.debug.wheels[4].steerAngle < -0.02,
    '6x6 AWD simulates all 6 wheels with front-steer + rear counter-steer',
    `wheels=${six.debug.wheels.length}, front=${((six.debug.wheels[0].steerAngle * 180) / Math.PI).toFixed(1)}°, rear=${((six.debug.wheels[4].steerAngle * 180) / Math.PI).toFixed(1)}°`
  );

  // 4) 10x10 AWS simulates all 10 wheels (twin-front + twin-rear steer) & floats higher over deep bog!
  const tenCtrl = new VehicleController();
  const ten = tenCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.goliath_10x10);
  const tenBog = new MockWorld('mud', { x: 0, y: 0 }, { vx: 0, vy: 0 }, 48);
  ten.lowRange = true;
  sim(tenCtrl, ten, tenBog, 2.5, () => ({ ...IDLE_INPUT, pressingUp: true, steer: 1 }), makeCargo({ totalCargoKg: 500 }));
  const tenAvgSink = ten.wheelSinksCm.reduce((a, b) => a + b, 0) / ten.wheelSinksCm.length;

  const fourCtrl = new VehicleController();
  const four = fourCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.r09_4x4);
  const fourBog = new MockWorld('mud', { x: 0, y: 0 }, { vx: 0, vy: 0 }, 48);
  four.lowRange = true;
  sim(fourCtrl, four, fourBog, 2.5, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 500 }));
  const fourAvgSink = four.wheelSinksCm.reduce((a, b) => a + b, 0) / four.wheelSinksCm.length;

  expect(
    ten.debug.wheels.length === 10 &&
      ten.debug.wheels[0].steerAngle > ten.debug.wheels[2].steerAngle &&
      ten.debug.wheels[2].steerAngle > 0 &&
      ten.debug.wheels[8].steerAngle < 0,
    '10x10 AWS simulates all 10 wheels with twin-front + twin-rear steering',
    `wheels=${ten.debug.wheels.length}, A1=${((ten.debug.wheels[0].steerAngle * 180) / Math.PI).toFixed(1)}°, A2=${((ten.debug.wheels[2].steerAngle * 180) / Math.PI).toFixed(1)}°, A5=${((ten.debug.wheels[8].steerAngle * 180) / Math.PI).toFixed(1)}°`
  );
  expect(
    tenAvgSink < fourAvgSink - 3,
    '10x10 spreads 500kg load across 10 wide tires -> floats MUCH higher in 48cm bog than 4x4',
    `10x10=${tenAvgSink.toFixed(1)}cm vs 4x4=${fourAvgSink.toFixed(1)}cm`
  );

  // 5) 3D Cargo CG-Z height increases lateral weight transfer in high-speed turns
  const lowCgCtrl = new VehicleController();
  const lowCg = lowCgCtrl.createInitialState(500, 2000, 0);
  sim(lowCgCtrl, lowCg, roadWorld, 3.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 400, cgZ: 0.1 }));
  sim(lowCgCtrl, lowCg, roadWorld, 0.4, () => ({ ...IDLE_INPUT, pressingUp: true, steer: 1 }), makeCargo({ totalCargoKg: 400, cgZ: 0.1 }));
  const lowCgLatDiff = Math.abs(lowCg.debug.wheels[1].normalLoad - lowCg.debug.wheels[0].normalLoad);

  const highCgCtrl = new VehicleController();
  const highCg = highCgCtrl.createInitialState(500, 2000, 0);
  sim(highCgCtrl, highCg, roadWorld, 3.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 400, cgZ: 1.2 }));
  sim(highCgCtrl, highCg, roadWorld, 0.4, () => ({ ...IDLE_INPUT, pressingUp: true, steer: 1 }), makeCargo({ totalCargoKg: 400, cgZ: 1.2 }));
  const highCgLatDiff = Math.abs(highCg.debug.wheels[1].normalLoad - highCg.debug.wheels[0].normalLoad);

  expect(
    highCgLatDiff > lowCgLatDiff * 1.4,
    'High 3D stacked cargo (cgZ=1.2) amplifies lateral weight transfer in turns vs low cargo',
    `highDiff=${highCgLatDiff.toFixed(1)} vs lowDiff=${lowCgLatDiff.toFixed(1)}`
  );

  // 6) Rigid-body longitudinal weight transfer scales with real acceleration & cargo mass/height (no fake throttle squat in mud!)
  const emptyBrakeCtrl = new VehicleController();
  const emptyBrake = emptyBrakeCtrl.createInitialState(500, 2000, 0);
  sim(emptyBrakeCtrl, emptyBrake, roadWorld, 2.5, () => ({ ...IDLE_INPUT, pressingUp: true }));
  sim(emptyBrakeCtrl, emptyBrake, roadWorld, 0.25, () => ({ ...IDLE_INPUT, pressingDown: true }));
  const emptyBrakeTransfer =
    (emptyBrake.debug.wheels[0].normalLoad + emptyBrake.debug.wheels[1].normalLoad) -
    (emptyBrake.debug.wheels[2].normalLoad + emptyBrake.debug.wheels[3].normalLoad);

  const heavyBrakeCtrl = new VehicleController();
  const heavyBrake = heavyBrakeCtrl.createInitialState(500, 2000, 0);
  const heavyLoad = makeCargo({ totalCargoKg: 550, cgZ: 1.0 });
  sim(heavyBrakeCtrl, heavyBrake, roadWorld, 2.5, () => ({ ...IDLE_INPUT, pressingUp: true }), heavyLoad);
  sim(heavyBrakeCtrl, heavyBrake, roadWorld, 0.25, () => ({ ...IDLE_INPUT, pressingDown: true }), heavyLoad);
  const heavyBrakeTransfer =
    (heavyBrake.debug.wheels[0].normalLoad + heavyBrake.debug.wheels[1].normalLoad) -
    (heavyBrake.debug.wheels[2].normalLoad + heavyBrake.debug.wheels[3].normalLoad);

  const mudSpinCtrl = new VehicleController();
  const mudSpin = mudSpinCtrl.createInitialState(500, 2000, 0);
  sim(mudSpinCtrl, mudSpin, mudWorld, 0.6, () => ({ ...IDLE_INPUT, pressingUp: true }));
  const mudFakeTransfer = Math.abs(
    (mudSpin.debug.wheels[2].normalLoad + mudSpin.debug.wheels[3].normalLoad) -
      (mudSpin.debug.wheels[0].normalLoad + mudSpin.debug.wheels[1].normalLoad)
  );

  expect(
    heavyBrakeTransfer > emptyBrakeTransfer * 1.45,
    'Heavy 3D cargo produces larger rigid-body braking weight transfer than empty rover',
    `heavyΔW=${heavyBrakeTransfer.toFixed(1)} vs emptyΔW=${emptyBrakeTransfer.toFixed(1)}`
  );
  expect(
    mudFakeTransfer < 22,
    'Spinning tires in deep mud produce minimal weight transfer (no fake throttle squat!)',
    `mudΔW=${mudFakeTransfer.toFixed(1)}`
  );

  // 7) Per-wheel local belly unloading: front axle on asphalt keeps full normal load while rear axle is sunk in 48cm bog
  const splitWorld = new MockWorld((x) => (x >= 2000 ? 'road' : 'mud'), { x: 0, y: 0 }, { vx: 0, vy: 0 }, 48);
  const splitCtrl = new VehicleController();
  const splitR = splitCtrl.createInitialState(2000, 2000, 0);
  // Pre-sink rear wheels deep into mud (x < 2000) while front wheels sit on asphalt (x > 2000)
  splitR.wheelSinksCm[2] = 44;
  splitR.wheelSinksCm[3] = 44;
  sim(splitCtrl, splitR, splitWorld, 0.2, () => IDLE_INPUT);
  const frontLoad = splitR.debug.wheels[0].normalLoad + splitR.debug.wheels[1].normalLoad;
  const rearLoad = splitR.debug.wheels[2].normalLoad + splitR.debug.wheels[3].normalLoad;
  expect(
    frontLoad > rearLoad * 1.4 && splitR.wheelSinksCm[0] < 1,
    'Front axle on asphalt keeps full normal load even while rear axle is belly-sunk in bog',
    `frontLoad=${frontLoad.toFixed(0)} rearLoad=${rearLoad.toFixed(0)} frontSink=${splitR.wheelSinksCm[0].toFixed(1)}cm`
  );

  // 8) OBB boulder collision: Goliath 10x10 (length=56) collides with boulder at its nose (rx=+26)
  const boulderWorld = new MockWorld('road');
  boulderWorld.boulders.push({ x: 534, y: 2000, radius: 8 });
  const goliathCtrl = new VehicleController();
  const goliathR = goliathCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.goliath_10x10);
  goliathR.vx = 120;
  const boulderRes = goliathCtrl.step(goliathR, { ...IDLE_INPUT, pressingUp: true }, 0.016, boulderWorld, makeCargo(), false);
  expect(
    boulderRes.boulderImpact > 40 && goliathR.x < 500,
    'Goliath 10x10 OBB nose collides cleanly with boulder at rx=+26',
    `impact=${boulderRes.boulderImpact.toFixed(1)} x=${goliathR.x.toFixed(2)}`
  );

  // 9) Apex RS-4 Rally (4x4 RALLY): tall final drive + low aero drag reaches ~200 km/h on asphalt
  const rallyCtrl = new VehicleController();
  const rallyR = rallyCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.rally_4x4);
  sim(rallyCtrl, rallyR, roadWorld, 12.0, () => ({ ...IDLE_INPUT, pressingUp: true }));
  const rallyKmh = rallyR.speed * 0.36;
  expect(
    rallyKmh >= 195 && rallyR.gear === 5 && !rallyR.wheelsSpinning,
    'Apex RS-4 Rally reaches ~200 km/h on asphalt in 5th gear without cruise wheelspin',
    `topSpeed=${rallyKmh.toFixed(1)}km/h (${rallyR.speed.toFixed(1)}px/s) gear=${rallyR.gear} rpm=${Math.round(rallyR.rpm)}`
  );

  // 10) Reversing at full throttle in deep mud triggers wheelspin telemetry (for mud clump spray & audio)
  const revMudCtrl = new VehicleController();
  const revMudR = revMudCtrl.createInitialState(500, 2000, 0);
  let revMudSpinFrames = 0;
  let sawNegSlip = false;
  sim(revMudCtrl, revMudR, mudWorld, 1.5, () => ({ ...IDLE_INPUT, pressingDown: true }), makeCargo(), (_t, s) => {
    if (s.wheelsSpinning) revMudSpinFrames++;
    if (s.debug.wheels.some((w) => w.spinning && w.slipVel < -18)) sawNegSlip = true;
  });
  expect(
    revMudSpinFrames > 10 && sawNegSlip,
    'Reversing under throttle in deep mud triggers negative-slip wheelspin telemetry',
    `revSpinFrames=${revMudSpinFrames} sawNegSlip=${sawNegSlip}`
  );

  // 11) Ctrl+W (gentle throttle) in loose sand/dirt reduces wheelspin & sinkage vs mashing full throttle
  const sandGentleWorld = new MockWorld('sand');
  const mashCtrl = new VehicleController();
  const mashR = mashCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.rally_4x4);
  let mashSpinFrames = 0;
  sim(mashCtrl, mashR, sandGentleWorld, 2.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo(), (_t, s) => {
    if (s.wheelsSpinning) mashSpinFrames++;
  });

  const gentleCtrl = new VehicleController();
  const gentleR = gentleCtrl.createInitialState(500, 2000, 0, VEHICLE_SPECS.rally_4x4);
  let gentleSpinFrames = 0;
  sim(gentleCtrl, gentleR, sandGentleWorld, 2.0, () => ({ ...IDLE_INPUT, pressingUp: true, gentle: true }), makeCargo(), (_t, s) => {
    if (s.wheelsSpinning) gentleSpinFrames++;
  });

  expect(
    gentleSpinFrames < mashSpinFrames * 0.25 && gentleR.wheelSinksCm[0] < mashR.wheelSinksCm[0],
    'Ctrl+W (gentle throttle) digs shallower & avoids wheelspin in loose sand vs mashing W',
    `gentleSpin=${gentleSpinFrames} (sink=${gentleR.wheelSinksCm[0].toFixed(1)}cm) vs mashSpin=${mashSpinFrames} (sink=${mashR.wheelSinksCm[0].toFixed(1)}cm)`
  );

  // 12) Overloaded truck sinks deeper & loses progress in dirt, sand, and mud
  const dirtWorld = new MockWorld('dirt');
  const emptyDirt = new VehicleController();
  const emptyDirtR = emptyDirt.createInitialState(500, 2000, 0);
  sim(emptyDirt, emptyDirtR, dirtWorld, 4.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 0 }));

  const heavyDirt = new VehicleController();
  const heavyDirtR = heavyDirt.createInitialState(500, 2000, 0);
  sim(heavyDirt, heavyDirtR, dirtWorld, 4.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 1400 }));

  const emptyDirtSink = emptyDirtR.wheelSinksCm.reduce((a, b) => a + b, 0) / emptyDirtR.wheelSinksCm.length;
  const heavyDirtSink = heavyDirtR.wheelSinksCm.reduce((a, b) => a + b, 0) / heavyDirtR.wheelSinksCm.length;
  expect(
    heavyDirtSink > emptyDirtSink && heavyDirtR.x < emptyDirtR.x - 40,
    'Overloaded 1400kg truck sinks deeper & covers less distance in dirt than empty truck',
    `heavySink=${heavyDirtSink.toFixed(2)}cm dist=${(heavyDirtR.x - 500).toFixed(1)}px vs emptySink=${emptyDirtSink.toFixed(2)}cm dist=${(emptyDirtR.x - 500).toFixed(1)}px`
  );

  const heavySand = new VehicleController();
  const heavySandR = heavySand.createInitialState(500, 2000, 0);
  sim(heavySand, heavySandR, sandGentleWorld, 4.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 1400 }));

  const medSand = new VehicleController();
  const medSandR = medSand.createInitialState(500, 2000, 0);
  sim(medSand, medSandR, sandGentleWorld, 4.0, () => ({ ...IDLE_INPUT, pressingUp: true }), makeCargo({ totalCargoKg: 600 }));

  const medSandSink = medSandR.wheelSinksCm.reduce((a, b) => a + b, 0) / medSandR.wheelSinksCm.length;
  const heavySandSink = heavySandR.wheelSinksCm.reduce((a, b) => a + b, 0) / heavySandR.wheelSinksCm.length;
  expect(
    heavySandSink > medSandSink && heavySandR.x < medSandR.x,
    'Overloaded 1400kg truck sinks deeper & covers less distance in loose sand than 600kg truck',
    `heavySink=${heavySandSink.toFixed(2)}cm dist=${(heavySandR.x - 500).toFixed(1)}px vs medSink=${medSandSink.toFixed(2)}cm dist=${(medSandR.x - 500).toFixed(1)}px`
  );
}

console.log(`\n=== SUMMARY: ${passed} PASSED, ${failed} FAILED ===\n`);
if (failed > 0) process.exit(1);
