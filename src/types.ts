export type LevelId = 'frontier' | 'proving';

export type TerrainType =
  | 'dirt'
  | 'sand'
  | 'mud'
  | 'water'
  | 'rock'
  | 'gravel'
  | 'road'
  | 'bridge';

export interface SoilSample {
  terrain: TerrainType;
  mudDepthCm: number;   // Deformable soil depth to hardpan (cm): 0 on asphalt/rock -> 50 in deep bog
  bearingK: number;     // Soil bearing stiffness: ~38 soft mud -> ~160 dirt -> 900+ rigid asphalt
  rutDepthCm: number;   // Physically excavated rut depth from prior wheel passes (cm)
  gravelFill: number;   // 0..1 organic gravel reinforcement dumped onto soft ground
  moisture: number;     // 0..1 continuous ground moisture
  wear: number;         // 0..1 smooth rolling compaction
}

export type BuildableType = 'relay' | 'charger' | 'bridge' | 'road' | 'anchor';

export type MaterialType =
  | 'relay'
  | 'charger'
  | 'bridge'
  | 'anchor'
  | 'gravel'
  | 'cement';

export type FrontAttachment = 'none' | 'grader' | 'roller';

export interface AttachmentSpec {
  id: FrontAttachment;
  name: string;
  shortName: string;
  massKg: number; // physical weight mounted on front nose!
  cost: number;
  desc: string;
}

export const ATTACHMENT_SPECS: Record<FrontAttachment, AttachmentSpec> = {
  none: {
    id: 'none',
    name: 'Unmounted (Bare Bumper)',
    shortName: 'NONE',
    massKg: 0,
    cost: 0,
    desc: 'Zero nose weight. Best agility, ground clearance, and fuel efficiency.',
  },
  grader: {
    id: 'grader',
    name: 'Front Grader Blade',
    shortName: 'GRADER',
    massKg: 85,
    cost: 110,
    desc: 'Required to grade Stage 1 road sites. Also packs desire paths 2× faster.',
  },
  roller: {
    id: 'roller',
    name: 'Compactor Roller Drum',
    shortName: 'ROLLER',
    massKg: 165,
    cost: 140,
    desc: 'Heavy front steel drum required to roll & compact Stage 2 gravel roadbeds.',
  },
};

export interface Vec2 {
  x: number;
  y: number;
}

export interface Bunker {
  id: string;
  name: string;
  code: string;
  x: number;
  y: number;
  radius: number;
  connected: boolean;
  level: number;
  deliveriesCompleted: number;
  signalRadius: number;
}

export interface Structure {
  id: string;
  type: BuildableType;
  x: number;
  y: number;
  angle: number;
  radius: number; // signal or charge radius
  elevation: number;
  createdAt: number;
}

export interface PontoonBridge {
  id: string;
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
}

export type RoadStage =
  | 'grading'        // Drive back & forth to pack & grade dirt
  | 'needs_gravel'   // Stop nearby with Gravel Bag & unload
  | 'rolling_gravel' // Drive over gravel to compact roadbed
  | 'needs_cement'   // Stop nearby with Cement Drum & pour
  | 'curing'         // Wet concrete curing into permanent asphalt
  | 'complete';      // Finished permanent road segment

export interface RoadSite {
  id: string;
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
  stage: RoadStage;
  progress: number; // 0..1 within current stage
  gravelDelivered: number;
  gravelRequired: number;
  cementDelivered: number;
  cementRequired: number;
}

export interface DeckItem {
  id: string;
  kind: 'contract' | 'material';
  title: string;
  contractId?: string;
  materialType?: MaterialType;
  massKg: number;
  gridW: number;
  gridH: number;
  deckX: number;
  deckY: number;
  deckZ: number; // 0 = bed floor, 1 = mid stack, 2 = top stack
  strapped: boolean;
  strapStress?: number; // 0..1+ live tension on tie-down strap (snaps at >= 1.0)
  slideX?: number;  // Live physical lateral shift in deck-cell units (-1..+1)
  slideY?: number;  // Live physical longitudinal shift in deck-cell units (-1..+1)
  slideVx?: number;
  slideVy?: number;
  color: string;
  destCode?: string;
}

export interface DroppedCargo {
  id: string;
  item: DeckItem;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  omega: number;
  zHeight: number;
  vz: number;
  droppedAt: number;
}

export interface Boulder {
  x: number;
  y: number;
  radius: number;
}

export interface SalvageCrate {
  id: string;
  x: number;
  y: number;
  credits: number;
  collected: boolean;
}

export interface Contract {
  id: string;
  title: string;
  fromId: string;
  toId: string;
  massKg: number; // physical weight in kg
  gridW: number;  // width in deck cells
  gridH: number;  // height in deck cells
  color: string;  // crate accent color
  payout: number;
  fragile: boolean;
  waterSensitive: boolean;
  condition: number; // 0..100
  accepted: boolean;
}

export interface CargoPhysics {
  totalCargoKg: number;
  roverDryKg: number;
  totalMassKg: number;
  massRatio: number;     // totalMassKg / roverDryKg (1.0+)
  cgLong: number;        // -1 (rear) .. +1 (front)
  cgLat: number;         // -1 (left) .. +1 (right)
  cgZ: number;           // 0 (empty/floor) .. 1+ (vertical stack height factor)
  frontWeightPct: number;
  leftWeightPct: number;
  inertiaFactor: number; // 1.0+ rotational inertia multiplier
  strappedCount: number;
  unstrappedTopCount: number;
}

export interface AutoMule {
  id: string;
  fromId: string;
  toId: string;
  x: number;
  y: number;
  angle: number;
  headingToDest: boolean;
  speed: number;
  payoutPerTrip: number;
  tripsCompleted: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  deposit?: 'mud' | 'dirt'; // lands as a persistent fleck when it expires
}

export interface ScannerWave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

export interface MaterialSpec {
  type: MaterialType;
  name: string;
  shortName: string;
  cost: number;
  massKg: number;
  gridW: number;
  gridH: number;
  color: string;
  buildTime: number; // seconds to physically deploy/unload
  desc: string;
}

export const MATERIAL_SPECS: Record<MaterialType, MaterialSpec> = {
  relay: {
    type: 'relay',
    name: 'Relay Tower Kit',
    shortName: 'RELAY',
    cost: 80,
    massKg: 135,
    gridW: 2,
    gridH: 1,
    color: '#4be1f5',
    buildTime: 2.6,
    desc: 'Stop & deploy on high ground to expand the cyan signal network.',
  },
  charger: {
    type: 'charger',
    name: 'Fuel Depot Tank',
    shortName: 'FUEL DEPOT',
    cost: 60,
    massKg: 115,
    gridW: 2,
    gridH: 1,
    color: '#45e58c',
    buildTime: 2.0,
    desc: 'Stop & deploy a portable diesel refuel tank along remote routes.',
  },
  bridge: {
    type: 'bridge',
    name: 'Pontoon Bridge Kit',
    shortName: 'PONTOON',
    cost: 45,
    massKg: 195,
    gridW: 2,
    gridH: 2,
    color: '#f5a623',
    buildTime: 3.2,
    desc: 'Heavy floating pontoon span. Stop & aim blueprint across rivers or bogs.',
  },
  anchor: {
    type: 'anchor',
    name: 'Winch Anchor Kit',
    shortName: 'ANCHOR',
    cost: 15,
    massKg: 50,
    gridW: 1,
    gridH: 1,
    color: '#ff9f43',
    buildTime: 1.2,
    desc: 'Compact steel grapple post for winching up steep hills or out of mud.',
  },
  gravel: {
    type: 'gravel',
    name: 'Gravel Aggregate',
    shortName: 'GRAVEL',
    cost: 15,
    massKg: 95,
    gridW: 1,
    gridH: 1,
    color: '#a9b5bf',
    buildTime: 1.6,
    desc: 'Stage 2 road material. Haul to a graded road site, unload, then roll flat.',
  },
  cement: {
    type: 'cement',
    name: 'Cement Drum',
    shortName: 'CEMENT',
    cost: 25,
    massKg: 165,
    gridW: 2,
    gridH: 1,
    color: '#d0d7de',
    buildTime: 2.2,
    desc: 'Stage 3 road material. Pour over compacted gravel and let cure into highway.',
  },
};
