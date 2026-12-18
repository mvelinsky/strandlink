/**
 * Standalone Terramechanics Sandbox Experiment (does NOT touch src/):
 * Models physical wheel sinkage depth z (cm), slip excavation, bulldozing drag,
 * and chassis belly-drag / high-centering when z > groundClearance!
 */

interface SoilColumn {
  mudDepthCm: number;   // Depth to hardpan/bedrock (cm), e.g. 0 on asphalt, 45 in deep bog
  bearingK: number;     // Soil bearing stiffness (N/cm^n)
  rutDepthCm: number;   // Permanently excavated rut depth from prior passes (cm)
}

interface RoverSpec {
  name: string;
  massKg: number;
  wheelRadiusCm: number;
  clearanceCm: number;  // Chassis belly height above ground
  tireWidthCm: number;
}

function runMudCrossingExperiment(
  rover: RoverSpec,
  mudDepthCm: number,
  throttleLevel: number, // 0..1 (e.g. 0.45 gentle crawl vs 1.0 mashed gas!)
  priorRutCm = 0
) {
  const dt = 1 / 60;
  const g = 9.81;
  const totalWeightN = rover.massKg * g;

  let x = 0; // meters
  let vx = 1.5; // initial entry speed (m/s)
  let wheelSpeed = 1.5; // m/s rim speed
  let wheelSinkCm = priorRutCm;
  let maxSinkCm = 0;
  let bellyDragEvents = 0;
  let maxBellyUnloadPct = 0;

  const soil: SoilColumn = {
    mudDepthCm,
    bearingK: 38, // Soft saturated bog
    rutDepthCm: priorRutCm,
  };

  for (let i = 0; i < 60 * 6; i++) {
    // 1. Chassis belly contact when wheel sinkage exceeds ground clearance!
    const bellyPenetrationCm = Math.max(0, wheelSinkCm - rover.clearanceCm);
    // Mud ridge under the skidplate supports weight -> UNLOADS the tires!
    const bellySupportN = Math.min(
      totalWeightN * 0.82,
      bellyPenetrationCm * 520 // N supported per cm of belly penetration
    );
    const tireNormalN = Math.max(totalWeightN * 0.12, totalWeightN - bellySupportN);
    const bellyUnloadPct = (bellySupportN / totalWeightN) * 100;
    if (bellyPenetrationCm > 0.5) bellyDragEvents++;
    if (bellyUnloadPct > maxBellyUnloadPct) maxBellyUnloadPct = bellyUnloadPct;

    // 2. Static Bekker sinkage target under current tire normal load (clamped by hardpan mudDepthCm)
    const loadPerWheel = tireNormalN / 4;
    const bekkerStaticCm = Math.min(
      soil.mudDepthCm,
      Math.pow(loadPerWheel / (soil.bearingK * (rover.tireWidthCm / 25)), 0.72)
    );

    // 3. Slip ratio & Pacejka traction on unloaded tire normal force
    const vDenom = Math.max(Math.abs(vx), Math.abs(wheelSpeed), 0.8);
    const sx = (wheelSpeed - vx) / vDenom;
    // If wheel touches hardpan at bottom of shallow mud, it gains firm subsoil bite!
    const hardpanFactor =
      soil.mudDepthCm > 0 && wheelSinkCm >= soil.mudDepthCm - 1.5 ? 0.55 : 0.28;
    const Bs = 4.2 * Math.abs(sx);
    const pacejkaD = Math.max(0, Math.sin(1.85 * Math.atan(Bs)));
    const tireTractionN = Math.sign(sx) * pacejkaD * hardpanFactor * tireNormalN;

    // 4. Slip excavation: spinning tires physically shovel mud out, sinking deeper into mud!
    const slipVelocity = Math.max(0, Math.abs(wheelSpeed - vx) - 0.35);
    const excavateRateCmPerSec = slipVelocity * 2.4 * (1 - wheelSinkCm / Math.max(1, soil.mudDepthCm));
    const targetSink = Math.min(soil.mudDepthCm, Math.max(soil.rutDepthCm, bekkerStaticCm));
    if (wheelSinkCm < targetSink) {
      wheelSinkCm += (targetSink - wheelSinkCm) * Math.min(1, dt * 4);
    }
    wheelSinkCm = Math.min(soil.mudDepthCm, wheelSinkCm + excavateRateCmPerSec * dt);
    soil.rutDepthCm = Math.max(soil.rutDepthCm, wheelSinkCm * 0.82);
    if (wheelSinkCm > maxSinkCm) maxSinkCm = wheelSinkCm;

    // 5. Bulldozing soil resistance (wall of mud in front of sunk wheels) + Belly suction drag!
    const bulldozeN = 4 * (16 * Math.pow(wheelSinkCm, 1.35));
    const bellyFrictionN = bellySupportN * 0.65 + bellyPenetrationCm * 140 * Math.min(1, Math.abs(vx) + 0.2);

    // 6. Engine drive vs wheel inertia
    const driveN = throttleLevel * 4200; // N at wheels in 1st gear
    wheelSpeed += ((driveN - tireTractionN) / 280) * dt;
    wheelSpeed = Math.max(0, Math.min(12, wheelSpeed));

    // 7. Chassis acceleration
    const dragSign = vx >= 0 ? 1 : -1;
    const totalResist = vx > 0.02 ? bulldozeN + bellyFrictionN : 0;
    const netF = tireTractionN - dragSign * totalResist;
    vx = Math.max(0, vx + (netF / rover.massKg) * dt);
    x += vx * dt;
  }

  console.log(
    `  ${rover.name.padEnd(24)} | mud=${String(mudDepthCm).padStart(2)}cm | throt=${Math.round(throttleLevel * 100).toString().padStart(3)}% | ` +
    `dist=${x.toFixed(1).padStart(5)}m | endV=${(vx * 3.6).toFixed(1).padStart(4)}km/h | ` +
    `sink=${maxSinkCm.toFixed(1).padStart(4)}cm (clr=${rover.clearanceCm}cm) | bellyUnload=${maxBellyUnloadPct.toFixed(0).padStart(2)}%`
  );
}

console.log('\n=== TERRAMECHANICS SANDBOX: PHYSICAL WHEEL SINKAGE & BELLY-DRAG HIGH-CENTERING ===\n');
const stockEmpty: RoverSpec = { name: 'Stock Empty (600kg)', massKg: 600, wheelRadiusCm: 38, clearanceCm: 28, tireWidthCm: 28 };
const stockHeavy: RoverSpec = { name: 'Stock Loaded (1200kg)', massKg: 1200, wheelRadiusCm: 38, clearanceCm: 28, tireWidthCm: 28 };
const liftedMud: RoverSpec = { name: 'Lifted Mud-Tires (1200kg)', massKg: 1200, wheelRadiusCm: 48, clearanceCm: 38, tireWidthCm: 40 };

console.log('--- Scenario A: Shallow Mud (20cm over firm subsoil) ---');
runMudCrossingExperiment(stockEmpty, 20, 0.50);
runMudCrossingExperiment(stockHeavy, 20, 0.50);
runMudCrossingExperiment(stockHeavy, 20, 1.00);

console.log('\n--- Scenario B: Deep Bog (48cm mud — exceeds stock 28cm clearance!) ---');
runMudCrossingExperiment(stockEmpty, 48, 0.45); // Gentle crawl
runMudCrossingExperiment(stockEmpty, 48, 1.00); // Mash gas -> digs in & bellies out!
runMudCrossingExperiment(stockHeavy, 48, 1.00); // Loaded + mash gas -> high-centered!
runMudCrossingExperiment(liftedMud, 48, 0.55);  // Wide lifted mud tires float & clear!

console.log('\n--- Scenario C: Driving Back Through a Previously Dug 26cm Rut ---');
runMudCrossingExperiment(stockEmpty, 48, 0.50, 26);
console.log('');
