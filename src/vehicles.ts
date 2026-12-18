export type VehicleId =
  | 'r09_4x4'
  | 'runner_rwd'
  | 'pioneer_fwd'
  | 'rally_4x4'
  | 'atlas_6x6'
  | 'goliath_10x10';

export interface AxleSpec {
  id: string;              // e.g. 'F', 'R', 'F1', 'F2', 'M', 'R1', 'R2'
  rx: number;              // Longitudinal offset from chassis center (+front, -rear) in px
  halfTrack: number;       // Lateral half-track distance from centerline in px
  steerFactor: number;     // Multiplier on steerAngle (+1 front, +0.5 twin-steer, 0 fixed, -0.5 rear counter-steer)
  driveShare: number;      // Relative drive torque allocation (0 = undriven!)
  brakeShare: number;      // Relative brake torque allocation
  wheelRadiusCm?: number;  // Optional per-axle tire radius override
  tireWidthFactor?: number;// Optional per-axle tire width override
}

export interface VehicleSpec {
  id: VehicleId;
  name: string;
  shortName: string;
  drivetrainTag: string;   // e.g. '4×4 AWD', '4×2 RWD', '4×2 FWD', '6×6 AWD', '10×10 AWS'
  desc: string;
  // Physical chassis geometry
  length: number;          // Chassis length in world px
  width: number;           // Chassis width in world px
  bodyColor: string;
  cabColor: string;
  accentColor: string;
  dryMassKg: number;       // Reference dry mass (600kg = 1.0 mass scale)
  inertiaScale: number;    // Rotational yaw inertia multiplier
  clearanceCm: number;     // Stock ground clearance before belly-drag (cm)
  wheelRadiusCm: number;   // Stock wheel radius (cm)
  tireWidthFactor: number; // Tire flotation width factor
  // Powertrain & steering
  engineForceScale: number;// Relative to baseline 112 engine force
  peakTorqueRpm: number;   // RPM of peak torque curve
  redlineRpm: number;      // Engine redline
  finalDriveMult?: number; // Optional final-drive gearing multiplier (<1 = taller highway/rally gearing)
  aeroDragMult?: number;   // Optional aerodynamic drag multiplier (<1 = sleeker body)
  hasLowRange: boolean;    // Whether transfer case supports LO crawler range
  vlsdAxleK: number;       // Left-right cross-axle VLSD coupling
  vlsdCenterK: number;     // Inter-axle center VLSD coupling
  maxSteerRad: number;     // Low-speed max steering lock (rad)
  fuelTankMult: number;    // Fuel tank size multiplier
  fuelBurnMult: number;    // Fuel burn rate multiplier
  // Cargo deck dimensions & 3D lashing capacity
  deckCols: number;
  deckRows: number;
  maxDeckLayers: number;
  strapCapacity: number;
  // Arbitrary N-axle configuration (2 wheels per axle: Left & Right)
  axles: AxleSpec[];
}

export const VEHICLE_SPECS: Record<VehicleId, VehicleSpec> = {
  r09_4x4: {
    id: 'r09_4x4',
    name: 'Unit R-09 Scout',
    shortName: 'R-09 4×4',
    drivetrainTag: '4×4 AWD',
    desc: 'Balanced 4-wheel all-terrain logistics rover with HI/LO crawler transfer case.',
    length: 30,
    width: 18,
    bodyColor: '#cfdbe6',
    cabColor: '#1f2e3b',
    accentColor: '#4be1f5',
    dryMassKg: 600,
    inertiaScale: 1.0,
    clearanceCm: 28,
    wheelRadiusCm: 38,
    tireWidthFactor: 1.0,
    engineForceScale: 1.0,
    peakTorqueRpm: 3300,
    redlineRpm: 6200,
    hasLowRange: true,
    vlsdAxleK: 1.45,
    vlsdCenterK: 0.9,
    maxSteerRad: 0.68,
    fuelTankMult: 1.0,
    fuelBurnMult: 1.0,
    deckCols: 3,
    deckRows: 4,
    maxDeckLayers: 3,
    strapCapacity: 4,
    axles: [
      { id: 'F', rx: 12.5, halfTrack: 10, steerFactor: 1.0, driveShare: 0.4, brakeShare: 0.62 },
      { id: 'R', rx: -12.5, halfTrack: 10, steerFactor: 0.0, driveShare: 0.6, brakeShare: 0.38 },
    ],
  },

  runner_rwd: {
    id: 'runner_rwd',
    name: 'Dune Runner',
    shortName: 'RUNNER RWD',
    drivetrainTag: '4×2 RWD',
    desc: 'Light, high-revving rear-wheel-drive desert runner. Playful drift & oversteer; struggles in deep bog.',
    length: 27,
    width: 17,
    bodyColor: '#e6b15c',
    cabColor: '#25211c',
    accentColor: '#f5a623',
    dryMassKg: 460,
    inertiaScale: 0.78,
    clearanceCm: 26,
    wheelRadiusCm: 37,
    tireWidthFactor: 0.96,
    engineForceScale: 1.02,
    peakTorqueRpm: 3900,
    redlineRpm: 6800,
    hasLowRange: false,
    vlsdAxleK: 1.15,
    vlsdCenterK: 0.0,
    maxSteerRad: 0.72,
    fuelTankMult: 0.85,
    fuelBurnMult: 0.88,
    deckCols: 2,
    deckRows: 3,
    maxDeckLayers: 2,
    strapCapacity: 2,
    axles: [
      { id: 'F', rx: 11.2, halfTrack: 9.8, steerFactor: 1.0, driveShare: 0.0, brakeShare: 0.65, tireWidthFactor: 0.88 },
      { id: 'R', rx: -11.2, halfTrack: 10.2, steerFactor: 0.0, driveShare: 1.0, brakeShare: 0.35, wheelRadiusCm: 41, tireWidthFactor: 1.12 },
    ],
  },

  pioneer_fwd: {
    id: 'pioneer_fwd',
    name: 'Pioneer Utility Van',
    shortName: 'PIONEER FWD',
    drivetrainTag: '4×2 FWD',
    desc: 'Front-wheel-drive compact cargo van. Stable under braking, classic power-on understeer when pushed.',
    length: 31,
    width: 18,
    bodyColor: '#9fb4c4',
    cabColor: '#1b2833',
    accentColor: '#45e58c',
    dryMassKg: 580,
    inertiaScale: 1.05,
    clearanceCm: 22,
    wheelRadiusCm: 35,
    tireWidthFactor: 0.92,
    engineForceScale: 0.92,
    peakTorqueRpm: 3400,
    redlineRpm: 6000,
    hasLowRange: false,
    vlsdAxleK: 0.95,
    vlsdCenterK: 0.0,
    maxSteerRad: 0.66,
    fuelTankMult: 1.0,
    fuelBurnMult: 0.85,
    deckCols: 3,
    deckRows: 4,
    maxDeckLayers: 3,
    strapCapacity: 4,
    axles: [
      { id: 'F', rx: 12.2, halfTrack: 9.8, steerFactor: 1.0, driveShare: 1.0, brakeShare: 0.68 },
      { id: 'R', rx: -12.8, halfTrack: 9.8, steerFactor: 0.0, driveShare: 0.0, brakeShare: 0.32 },
    ],
  },

  rally_4x4: {
    id: 'rally_4x4',
    name: 'Apex RS-4 Rally',
    shortName: 'APEX RS-4',
    drivetrainTag: '4×4 RALLY',
    desc: 'Turbocharged AWD gravel & tarmac rally coupe with tall 5-speed gearing (200+ km/h) and razor-sharp slide control.',
    length: 28,
    width: 17,
    bodyColor: '#2e6be6',
    cabColor: '#161c24',
    accentColor: '#f5a623',
    dryMassKg: 490,
    inertiaScale: 0.82,
    clearanceCm: 22,
    wheelRadiusCm: 34,
    tireWidthFactor: 0.98,
    engineForceScale: 3.45,
    peakTorqueRpm: 5200,
    redlineRpm: 7800,
    finalDriveMult: 0.39,
    aeroDragMult: 0.42,
    hasLowRange: false,
    vlsdAxleK: 1.55,
    vlsdCenterK: 1.1,
    maxSteerRad: 0.66,
    fuelTankMult: 0.9,
    fuelBurnMult: 1.35,
    deckCols: 2,
    deckRows: 2,
    maxDeckLayers: 2,
    strapCapacity: 2,
    axles: [
      { id: 'F', rx: 11.8, halfTrack: 10.4, steerFactor: 1.0, driveShare: 0.42, brakeShare: 0.64 },
      { id: 'R', rx: -11.8, halfTrack: 10.4, steerFactor: 0.0, driveShare: 0.58, brakeShare: 0.36 },
    ],
  },

  atlas_6x6: {
    id: 'atlas_6x6',
    name: 'Atlas 6×6 Hauler',
    shortName: 'ATLAS 6×6',
    drivetrainTag: '6×6 AWD',
    desc: 'Heavy 3-axle expedition truck with 6-wheel drive, subtle rear counter-steer, and superior mud flotation.',
    length: 40,
    width: 20,
    bodyColor: '#b9c6b8',
    cabColor: '#1d2722',
    accentColor: '#45e58c',
    dryMassKg: 840,
    inertiaScale: 1.48,
    clearanceCm: 33,
    wheelRadiusCm: 42,
    tireWidthFactor: 1.15,
    engineForceScale: 1.38,
    peakTorqueRpm: 2900,
    redlineRpm: 5600,
    hasLowRange: true,
    vlsdAxleK: 1.85,
    vlsdCenterK: 1.35,
    maxSteerRad: 0.64,
    fuelTankMult: 1.45,
    fuelBurnMult: 1.28,
    deckCols: 3,
    deckRows: 5,
    maxDeckLayers: 3,
    strapCapacity: 6,
    axles: [
      { id: 'F', rx: 16.5, halfTrack: 11.2, steerFactor: 1.0, driveShare: 0.28, brakeShare: 0.42 },
      { id: 'M', rx: -1.5, halfTrack: 11.2, steerFactor: 0.0, driveShare: 0.36, brakeShare: 0.30 },
      { id: 'R', rx: -15.5, halfTrack: 11.2, steerFactor: -0.26, driveShare: 0.36, brakeShare: 0.28 },
    ],
  },

  goliath_10x10: {
    id: 'goliath_10x10',
    name: 'Goliath 10×10 Leviathan',
    shortName: 'GOLIATH 10×10',
    drivetrainTag: '10×10 AWS',
    desc: '5-axle mobile logistics titan with twin-front steer + twin-rear counter-steer. Floats across deep bogs.',
    length: 56,
    width: 22,
    bodyColor: '#d4b483',
    cabColor: '#262018',
    accentColor: '#f5a623',
    dryMassKg: 1180,
    inertiaScale: 2.35,
    clearanceCm: 37,
    wheelRadiusCm: 44,
    tireWidthFactor: 1.24,
    engineForceScale: 1.95,
    peakTorqueRpm: 2600,
    redlineRpm: 5200,
    hasLowRange: true,
    vlsdAxleK: 2.2,
    vlsdCenterK: 1.8,
    maxSteerRad: 0.58,
    fuelTankMult: 2.1,
    fuelBurnMult: 1.65,
    deckCols: 4,
    deckRows: 6,
    maxDeckLayers: 3,
    strapCapacity: 9,
    axles: [
      { id: 'A1', rx: 23.0, halfTrack: 12.2, steerFactor: 1.0, driveShare: 0.16, brakeShare: 0.24 },
      { id: 'A2', rx: 11.5, halfTrack: 12.2, steerFactor: 0.52, driveShare: 0.19, brakeShare: 0.22 },
      { id: 'A3', rx: 0.0, halfTrack: 12.2, steerFactor: 0.0, driveShare: 0.21, brakeShare: 0.18 },
      { id: 'A4', rx: -11.5, halfTrack: 12.2, steerFactor: -0.35, driveShare: 0.22, brakeShare: 0.18 },
      { id: 'A5', rx: -23.0, halfTrack: 12.2, steerFactor: -0.72, driveShare: 0.22, brakeShare: 0.18 },
    ],
  },
};

export const VEHICLE_ORDER: VehicleId[] = [
  'r09_4x4',
  'runner_rwd',
  'pioneer_fwd',
  'rally_4x4',
  'atlas_6x6',
  'goliath_10x10',
];

export const DEFAULT_VEHICLE_SPEC: VehicleSpec = VEHICLE_SPECS.r09_4x4;
