import type { TerrainType } from './types.ts';

export interface SurfaceSpec {
  label: string;
  mu: number;         // Peak tire-surface friction coefficient
  pacejkaB: number;   // Pacejka stiffness factor (slope at zero slip; higher = sharper bite)
  pacejkaC: number;   // Pacejka shape factor (>1.0 creates peak & falloff into sliding friction)
  pacejkaE: number;   // Pacejka curvature factor (shapes peak sharpness & tail decay)
  rollRes: number;    // Rolling resistance coefficient
  viscDrag: number;   // Speed-squared viscous/sink drag (high in mud/water)
  powerMult: number;  // Fuel burn load multiplier
  dustColor: string;  // Particle spray color
}

/**
 * Pure Pacejka Magic Formula parameters per surface:
 *   D(s) = sin(C * atan(B*s - E*(B*s - atan(B*s))))
 * - Peak grip (~1.0) occurs naturally around slip s ≈ 0.12..0.25.
 * - Past peak (wheelspin s > 0.4 or brake lockup s = 1.0), C controls natural falloff
 *   to kinetic sliding friction with ZERO if(isSpinning) / if(isLocked) branches!
 *   (e.g. C=1.62 -> sin(1.62*pi/2) ≈ 0.56 sliding grip; C=1.70 -> ≈ 0.45 in mud!)
 */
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
    mu: 0.92,
    pacejkaB: 7.6,
    pacejkaC: 1.84,
    pacejkaE: 0.10,
    rollRes: 14,
    viscDrag: 0.0034,
    powerMult: 0.78,
    dustColor: 'rgba(185, 192, 198, 0.6)',
  },
  dirt: {
    label: 'PACKED DIRT',
    mu: 0.84,
    pacejkaB: 7.2,
    pacejkaC: 1.86,
    pacejkaE: 0.05,
    rollRes: 16,
    viscDrag: 0.0040,
    powerMult: 1.0,
    dustColor: 'rgba(140, 145, 138, 0.45)',
  },
  sand: {
    label: 'LOOSE SAND',
    mu: 0.52,
    pacejkaB: 5.2,
    pacejkaC: 1.86,
    pacejkaE: -0.10,
    rollRes: 24,
    viscDrag: 0.0072,
    powerMult: 1.25,
    dustColor: 'rgba(182, 162, 120, 0.65)',
  },
  mud: {
    label: 'DEEP MUD',
    mu: 0.32,
    pacejkaB: 4.0,
    pacejkaC: 1.90,
    pacejkaE: -0.20,
    rollRes: 72,
    viscDrag: 0.026,
    powerMult: 2.1,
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
    rollRes: 34,
    viscDrag: 0.0085,
    powerMult: 1.5,
    dustColor: 'rgba(160, 166, 172, 0.55)',
  },
};

/** Compute effective surface properties factoring in compaction (wear), churning (rut), and tread upgrades */
export function sampleSurfaceProps(
  terrain: TerrainType,
  wear: number,
  treadLevel: number,
  gravelCompaction = 0.7,
  rut = 0
): SurfaceSpec {
  const base = SURFACE_SPECS[terrain];
  const treadBonus = treadLevel * 0.14;

  if (terrain === 'dirt') {
    return {
      ...base,
      // Smooth rolling compacts dirt (+mu, -drag); aggressive spinning churns ruts (-mu, +drag)!
      mu: Math.max(0.48, base.mu + wear * 0.22 - rut * 0.22),
      pacejkaB: Math.max(4.5, base.pacejkaB + wear * 1.8 - rut * 1.8),
      rollRes: Math.max(10, base.rollRes - wear * 6 + rut * 22),
      viscDrag: Math.max(0.0025, base.viscDrag - wear * 0.0012 + rut * 0.0055),
      powerMult: Math.max(0.7, base.powerMult - wear * 0.22 + rut * 0.35),
    };
  }
  if (terrain === 'gravel') {
    return {
      ...base,
      mu: 0.84 + gravelCompaction * 0.18,
      pacejkaB: 6.6 + gravelCompaction * 1.6,
      rollRes: 20 - gravelCompaction * 6,
      viscDrag: 0.0048 - gravelCompaction * 0.0014,
      powerMult: 0.85 - gravelCompaction * 0.15,
    };
  }
  if (terrain === 'sand') {
    return {
      ...base,
      mu: Math.max(0.34, base.mu + wear * 0.10 - rut * 0.14 + treadBonus * 0.16),
      pacejkaB: Math.max(3.5, base.pacejkaB - rut * 0.8 + treadBonus * 1.1),
      rollRes: base.rollRes + rut * 18,
      viscDrag: base.viscDrag + rut * 0.006,
    };
  }
  if (terrain === 'mud') {
    return {
      ...base,
      // Digging ruts in mud makes it progressively slipperier and deeper!
      mu: Math.max(0.18, base.mu - rut * 0.13 + treadBonus * 0.22),
      pacejkaB: Math.max(2.6, base.pacejkaB - rut * 0.8 + treadBonus * 1.2),
      rollRes: base.rollRes + rut * 48 - treadBonus * 26,
      viscDrag: base.viscDrag + rut * 0.020 - treadBonus * 0.009,
      powerMult: base.powerMult + rut * 0.45 - treadBonus * 0.8,
    };
  }
  if (terrain === 'water' || terrain === 'rock') {
    return {
      ...base,
      mu: base.mu + treadBonus * 0.14,
    };
  }
  return base;
}
