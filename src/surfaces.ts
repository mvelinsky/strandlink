import type { SoilSample, TerrainType } from './types.ts';

export interface SurfaceSpec {
  label: string;
  mu: number;         // Peak tire-surface friction coefficient
  pacejkaB: number;   // Pacejka stiffness factor
  pacejkaC: number;   // Pacejka shape factor (controls falloff into sliding friction)
  pacejkaE: number;   // Pacejka curvature factor
  rollRes: number;    // Base rolling resistance
  viscDrag: number;   // Speed-squared hydrodynamic / viscous drag
  powerMult: number;  // Fuel burn load multiplier
  dustColor: string;  // Particle spray color
}

export const SURFACE_SPECS: Record<TerrainType, SurfaceSpec> = {
  road: {
    label: 'ASPHALT ROAD',
    mu: 1.18,
    pacejkaB: 10.5,
    pacejkaC: 1.82,
    pacejkaE: 0.25,
    rollRes: 6,
    viscDrag: 0.0014,
    powerMult: 0.55,
    dustColor: 'rgba(165, 168, 172, 0.45)',
  },
  bridge: {
    label: 'PONTOON BRIDGE',
    mu: 1.15,
    pacejkaB: 10.0,
    pacejkaC: 1.82,
    pacejkaE: 0.25,
    rollRes: 7,
    viscDrag: 0.0016,
    powerMult: 0.58,
    dustColor: 'rgba(165, 168, 172, 0.4)',
  },
  gravel: {
    label: 'GRAVEL ROADBED',
    mu: 0.94,
    pacejkaB: 7.8,
    pacejkaC: 1.82,
    pacejkaE: 0.12,
    rollRes: 13,
    viscDrag: 0.0032,
    powerMult: 0.76,
    dustColor: 'rgba(185, 192, 198, 0.6)',
  },
  dirt: {
    label: 'PACKED DIRT',
    mu: 0.84,
    pacejkaB: 7.2,
    pacejkaC: 1.86,
    pacejkaE: 0.05,
    rollRes: 15,
    viscDrag: 0.0038,
    powerMult: 1.0,
    dustColor: 'rgba(140, 145, 138, 0.45)',
  },
  sand: {
    label: 'LOOSE SAND',
    mu: 0.52,
    pacejkaB: 5.2,
    pacejkaC: 1.86,
    pacejkaE: -0.10,
    rollRes: 22,
    viscDrag: 0.0068,
    powerMult: 1.25,
    dustColor: 'rgba(182, 162, 120, 0.65)',
  },
  mud: {
    label: 'DEEP MUD',
    mu: 0.34,
    pacejkaB: 4.2,
    pacejkaC: 1.88,
    pacejkaE: -0.20,
    rollRes: 36, // Base roll drag; bulk resistance now emerges physically from wheel sinkage & belly drag!
    viscDrag: 0.014,
    powerMult: 1.9,
    dustColor: 'rgba(65, 52, 38, 0.78)',
  },
  water: {
    label: 'RIVER CURRENT',
    mu: 0.46,
    pacejkaB: 4.8,
    pacejkaC: 1.80,
    pacejkaE: -0.15,
    rollRes: 24,
    viscDrag: 0.009,
    powerMult: 2.0,
    dustColor: 'rgba(130, 215, 245, 0.72)',
  },
  rock: {
    label: 'ROCKY RIDGE',
    mu: 0.74,
    pacejkaB: 6.4,
    pacejkaC: 1.80,
    pacejkaE: 0.15,
    rollRes: 32,
    viscDrag: 0.0080,
    powerMult: 1.5,
    dustColor: 'rgba(160, 166, 172, 0.55)',
  },
};

/**
 * Compute continuous tire-surface properties from physical SoilSample + actual wheel sinkage depth (cm).
 * - Shallow mud where sinkCm reaches mudDepthCm bites into firm subsoil (+mu)!
 * - Organic gravelFill blends soil continuously toward firm gravel traction!
 * - Compaction (wear) firms dirt; deeper soft mud lowers base grip smoothly along moisture/depth gradients!
 */
export function sampleSurfacePropsFromSoil(
  soil: SoilSample,
  wheelSinkCm: number,
  treadLevel: number,
  gravelCompaction = 0.75
): SurfaceSpec {
  const base = SURFACE_SPECS[soil.terrain];
  const treadBonus = treadLevel * 0.10;

  if (soil.terrain === 'road' || soil.terrain === 'bridge') return base;
  if (soil.terrain === 'gravel') {
    return {
      ...base,
      mu: 0.86 + gravelCompaction * 0.16,
      pacejkaB: 6.8 + gravelCompaction * 1.5,
      rollRes: 18 - gravelCompaction * 5,
      viscDrag: 0.0044 - gravelCompaction * 0.0012,
      powerMult: 0.84 - gravelCompaction * 0.14,
    };
  }
  if (soil.terrain === 'water' || soil.terrain === 'rock') {
    return {
      ...base,
      mu: base.mu + treadBonus,
    };
  }

  // Softness emerges directly from soil bearing stiffness (dirt = hard mud, bog = soft mud!)
  const softness = Math.max(0, Math.min(1, (215 - soil.bearingK) / 175));
  let mu = base.mu + treadBonus;
  let pacejkaB = base.pacejkaB + treadLevel * 0.6;
  let rollRes = base.rollRes;
  let viscDrag = base.viscDrag;
  let powerMult = base.powerMult;

  if (soil.terrain === 'dirt') {
    mu = base.mu + soil.wear * 0.20 - softness * 0.26 + treadBonus * 0.5;
    pacejkaB = base.pacejkaB + soil.wear * 1.6 - softness * 1.6;
    rollRes = Math.max(10, base.rollRes - soil.wear * 5 + softness * 11);
    viscDrag = Math.max(0.0024, base.viscDrag - soil.wear * 0.001 + softness * 0.0045);
    powerMult = Math.max(0.72, base.powerMult - soil.wear * 0.2 + softness * 0.4);
  } else if (soil.terrain === 'mud') {
    // Hardpan bite only if mud sits over genuinely shallow firm base (<= 26cm)
    const onHardpan =
      soil.mudDepthCm > 6 &&
      soil.mudDepthCm <= 26 &&
      wheelSinkCm >= soil.mudDepthCm - 2.0;
    const hardpanBonus = onHardpan ? 0.22 : 0;
    mu = Math.max(0.24, base.mu + hardpanBonus + treadBonus * 1.2);
    pacejkaB = base.pacejkaB + (onHardpan ? 1.4 : 0) + treadLevel * 0.9;
  } else if (soil.terrain === 'sand') {
    mu = base.mu + soil.wear * 0.08 + treadBonus;
  }

  // Organic Gravel Fill (dumping gravel directly into mud/ruts blends soil smoothly toward gravel!)
  if (soil.gravelFill > 0.02) {
    const gf = Math.min(1, soil.gravelFill);
    const gr = SURFACE_SPECS.gravel;
    mu = mu * (1 - gf) + gr.mu * gf;
    pacejkaB = pacejkaB * (1 - gf) + gr.pacejkaB * gf;
    rollRes = rollRes * (1 - gf) + gr.rollRes * gf;
    viscDrag = viscDrag * (1 - gf) + gr.viscDrag * gf;
    powerMult = powerMult * (1 - gf) + gr.powerMult * gf;
  }

  return {
    ...base,
    mu,
    pacejkaB,
    rollRes,
    viscDrag,
    powerMult,
  };
}
