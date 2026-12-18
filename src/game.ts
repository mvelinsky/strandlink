import { SoundEngine } from './audio';
import { CargoDeck } from './cargo';
import {
  ActiveBuildState,
  BlueprintState,
  ConstructionHooks,
  ConstructionManager,
} from './construction';
import {
  ATTACHMENT_SPECS,
  AutoMule,
  BuildableType,
  Bunker,
  CargoPhysics,
  Contract,
  DeckItem,
  DroppedCargo,
  FrontAttachment,
  LevelId,
  MATERIAL_SPECS,
  MaterialType,
  Particle,
  RoadSite,
  ScannerWave,
  Vec2,
} from './types';
import { VehicleController, VehicleState } from './vehicle';
import { VEHICLE_SPECS, VehicleId } from './vehicles';
import { World } from './world';

const CARGO_NAMES = [
  'Cryo-Med Capsules',
  'Water Filter Cores',
  'Geothermal Coils',
  'Optical Fiber Spools',
  'Hydroponic Seeds',
  'Reactor Coolant Cells',
  'Precision Gyro Array',
  'Data Archive Drives',
  'Atmospheric Sensors',
  'Composite Hull Plates',
];

const CRATE_COLORS = ['#f5a623', '#4be1f5', '#e67e22', '#45e58c', '#c78dff', '#ff7b72'];

export interface ToastMessage {
  text: string;
  tone: 'info' | 'good' | 'warn' | 'bad';
}

export class Game {
  world!: World;
  sound: SoundEngine;
  levelId: LevelId = 'frontier';
  vehicleId: VehicleId = 'r09_4x4';

  readonly vehicle = new VehicleController();
  readonly cargo = new CargoDeck();
  readonly construction = new ConstructionManager();
  rover!: VehicleState;

  credits = 320;

  contracts: Contract[] = [];
  droppedCargo: DroppedCargo[] = [];
  autoMules: AutoMule[] = [];
  particles: Particle[] = [];
  scannerWaves: ScannerWave[] = [];
  scanHighlightTimer = 0;

  cam = { x: 0, y: 0, zoom: 1.0, targetZoom: 1.0 };

  keys = new Set<string>();
  mouseWorld: Vec2 = { x: 0, y: 0 };
  mouseRightDown = false;
  paused = false;
  debugOverlay = false;

  onToast: (msg: ToastMessage) => void = () => {};
  onBunkerChange: (bunker: Bunker | null) => void = () => {};
  onContractsChanged: () => void = () => {};

  private currentNearBunker: Bunker | null = null;
  private contractIdCounter = 1;
  private muleIdCounter = 1;
  private time = 0;
  private lowFuelWarned = false;
  private lowSignalWarned = false;
  private dropIdCounter = 1;

  private readonly constructionHooks: ConstructionHooks = {
    toast: (text, tone) => this.onToast({ text, tone }),
    spawnDust: (x, y, color, count) => this.spawnDust(x, y, color, count),
    triggerScanner: (x, y, r) => this.triggerScanner(x, y, r),
    onDeckChanged: () => this.onContractsChanged(),
  };

  constructor(
    sound: SoundEngine,
    levelId: LevelId = 'frontier',
    vehicleId: VehicleId = 'r09_4x4'
  ) {
    this.sound = sound;
    this.vehicleId = vehicleId;
    this.loadLevel(levelId);
  }

  loadLevel(levelId: LevelId) {
    this.levelId = levelId;
    this.world = new World(levelId, 4209);

    this.contracts = [];
    this.droppedCargo = [];
    this.autoMules = [];
    this.particles = [];
    this.scannerWaves = [];
    this.currentNearBunker = null;
    this.cargo.reset();
    const spec = VEHICLE_SPECS[this.vehicleId] ?? VEHICLE_SPECS.r09_4x4;
    this.cargo.configureDeck(spec.deckCols, spec.deckRows, spec.maxDeckLayers, spec.strapCapacity);
    this.construction.reset();
    this.vehicle.resetControls();

    const hub = this.world.bunkers[0];
    const startX = hub.x + (levelId === 'proving' ? 90 : 0);
    const startY = hub.y + (levelId === 'proving' ? 14 : 42);
    const startAngle = levelId === 'proving' ? 0 : -Math.PI / 2;
    this.rover = this.vehicle.createInitialState(startX, startY, startAngle, spec);
    const baseFuel = Math.round((levelId === 'proving' ? 1000 : 100) * spec.fuelTankMult);
    this.rover.maxFuel = baseFuel;
    this.rover.fuel = baseFuel;
    this.cam.x = startX;
    this.cam.y = startY;

    this.credits = levelId === 'proving' ? 9999 : 320;
    this.generateInitialContracts();

    if (levelId === 'proving') {
      this.cargo.addMaterial('bridge');
      this.cargo.addMaterial('gravel');
      this.cargo.addMaterial('gravel');
    } else {
      this.cargo.addMaterial('relay');
      this.cargo.addMaterial('gravel');
      this.cargo.addMaterial('gravel');
      this.cargo.addMaterial('cement');
    }

    this.onBunkerChange(this.world.getNearestBunker(this.rover.x, this.rover.y));
    this.onContractsChanged();
  }

  // Facade accessors for Renderer & UI
  get deckCols(): number { return this.cargo.cols; }
  get deckRows(): number { return this.cargo.rows; }
  get deckMaxLayers(): number { return this.cargo.maxLayers; }
  get deckStrapCapacity(): number { return this.cargo.strapCapacity; }
  get deckStrappedCount(): number { return this.cargo.getStrappedCount(); }
  get deckItems(): DeckItem[] { return this.cargo.items; }
  get maxCargoSlots(): number { return this.cargo.getTotalCapacitySlots(); }
  get usedCargoSlots(): number { return this.cargo.getUsedSlots(); }
  get equippedAttachment(): FrontAttachment { return this.cargo.equippedAttachment; }
  get blueprint(): BlueprintState { return this.construction.blueprint; }
  get activeBuild(): ActiveBuildState | null { return this.construction.activeBuild; }
  get nearActionRoadSite(): RoadSite | null { return this.construction.nearActionRoadSite; }
  get winchRange(): number { return 200; }
  get antennaBonus(): number { return 0; }
  get activeContracts(): Contract[] { return this.contracts.filter((c) => c.accepted); }

  getMaterialCount(type: MaterialType): number { return this.cargo.getMaterialCount(type); }
  getCargoPhysics(): CargoPhysics {
    return this.cargo.computePhysics(this.rover.spec.dryMassKg);
  }

  selectVehicle(id: VehicleId) {
    const spec = VEHICLE_SPECS[id];
    if (!spec) return;
    this.vehicleId = id;
    const prev = this.rover;
    const fuelFrac = prev ? prev.fuel / Math.max(1, prev.maxFuel) : 1;
    const next = this.vehicle.createInitialState(prev.x, prev.y, prev.angle, spec);
    const maxFuel = Math.round(
      (this.levelId === 'proving' ? 1000 : 100) * spec.fuelTankMult
    );
    next.maxFuel = maxFuel;
    next.fuel = Math.max(10, Math.round(maxFuel * fuelFrac));
    this.rover = next;
    this.vehicle.resetControls();
    this.construction.cancelBlueprint();
    this.cargo.configureDeck(spec.deckCols, spec.deckRows, spec.maxDeckLayers, spec.strapCapacity);
    this.cargo.autoBalance();
    this.sound.playDeploy(true);
    this.onToast({
      text: `${spec.name.toUpperCase()} (${spec.drivetrainTag} · ${spec.axles.length * 2}W)`,
      tone: 'good',
    });
    this.onContractsChanged();
  }

  getDynamicShortcuts() { return this.cargo.getDynamicShortcuts(); }

  canPlaceOnDeck(x: number, y: number, z: number, w: number, h: number, ignoreId?: string): boolean {
    return this.cargo.canPlace(x, y, z, w, h, ignoreId);
  }

  hasStackedDependents(itemId: string): boolean {
    return this.cargo.hasStackedDependents(itemId);
  }

  findOpenDeckSpot(w: number, h: number, ignoreId?: string) {
    return this.cargo.findOpenSpot(w, h, ignoreId);
  }

  moveDeckItem(itemId: string, x: number, y: number, z: number, w: number, h: number): boolean {
    const ok = this.cargo.moveItem(itemId, x, y, z, w, h);
    if (ok) {
      this.sound.playDeploy(false);
      this.onContractsChanged();
    }
    return ok;
  }

  toggleDeckStrap(itemId: string): boolean {
    const res = this.cargo.toggleStrap(itemId);
    if (!res.ok) {
      this.sound.playError();
      if (res.reason) this.onToast({ text: res.reason, tone: 'warn' });
      return false;
    }
    this.sound.playDeploy(false);
    this.onContractsChanged();
    return true;
  }

  strapAllTopCargo() {
    const count = this.cargo.strapTopPriority();
    this.sound.playDeploy(false);
    this.onToast({
      text: `Secured ${count}/${this.deckStrapCapacity} tie-down straps (top layers prioritized).`,
      tone: 'info',
    });
    this.onContractsChanged();
  }

  autoBalanceDeck() {
    this.cargo.autoBalance();
    this.sound.playDeploy(false);
    this.onContractsChanged();
  }

  equipAttachment(att: FrontAttachment): boolean {
    if (!this.cargo.ownedAttachments.has(att)) return false;
    this.cargo.equippedAttachment = att;
    const spec = ATTACHMENT_SPECS[att];
    this.sound.playDeploy(false);
    this.onToast({
      text:
        att === 'none'
          ? 'Front mount cleared (0 kg nose weight).'
          : `Mounted ${spec.name} (+${spec.massKg}kg front nose).`,
      tone: 'info',
    });
    this.onContractsChanged();
    return true;
  }

  toggleLowRange() {
    if (!this.rover.spec.hasLowRange) {
      this.onToast({
        text: `${this.rover.spec.shortName} has no LO-range transfer case.`,
        tone: 'warn',
      });
      return;
    }
    this.rover.lowRange = !this.rover.lowRange;
    this.sound.playWinchAttach();
    this.onToast({
      text: this.rover.lowRange
        ? 'TRANSFER CASE: LO-RANGE CRAWLER (L1–L2 · High Torque, Anti-Dig)'
        : 'TRANSFER CASE: HI-RANGE (1–5 · Highway)',
      tone: 'info',
    });
  }

  useDynamicShortcut(slotIndex: number): boolean {
    const entry = this.cargo.getDynamicShortcuts()[slotIndex];
    if (!entry) return false;

    if (entry.type === 'gravel') {
      if (this.nearActionRoadSite && this.nearActionRoadSite.stage === 'needs_gravel') {
        return this.interactRoadSite();
      }
      // Organic gravel dump directly into mud/ruts anywhere!
      return this.construction.startOrganicGravelDump(
        this.rover,
        this.world,
        this.cargo,
        this.sound,
        this.constructionHooks
      );
    }

    if (entry.type === 'cement') {
      if (this.nearActionRoadSite && this.nearActionRoadSite.stage === 'needs_cement') {
        return this.interactRoadSite();
      }
      this.onToast({
        text: `${entry.count}× ${MATERIAL_SPECS.cement.name} on deck — bring to a compacted gravel road site & press [B].`,
        tone: 'info',
      });
      return false;
    }
    return this.toggleBlueprint(entry.type);
  }

  // Construction delegation
  toggleBlueprint(type: BuildableType): boolean {
    return this.construction.toggleBlueprint(
      type,
      this.rover,
      this.mouseWorld,
      this.world,
      this.cargo,
      this.sound,
      this.constructionHooks
    );
  }

  cancelBlueprint() {
    this.construction.cancelBlueprint();
  }

  rotateBlueprint(deltaRad = Math.PI / 12) {
    this.construction.rotateBlueprint(deltaRad, this.rover, this.mouseWorld, this.world);
  }

  confirmBlueprint(): boolean {
    return this.construction.confirmBlueprint(
      this.rover,
      this.mouseWorld,
      this.world,
      this.sound,
      this.constructionHooks
    );
  }

  interactRoadSite(): boolean {
    return this.construction.interactRoadSite(
      this.rover,
      this.cargo,
      this.sound,
      this.constructionHooks
    );
  }

  // Contracts & Economy
  private generateInitialContracts() {
    for (const b of this.world.bunkers) {
      this.ensureContractsForBunker(b.id);
    }
  }

  ensureContractsForBunker(bunkerId: string) {
    const existing = this.contracts.filter((c) => !c.accepted && c.fromId === bunkerId);
    const needed = 3 - existing.length;
    if (needed <= 0) return;

    const origin = this.world.bunkers.find((b) => b.id === bunkerId);
    if (!origin) return;
    const others = this.world.bunkers.filter((b) => b.id !== bunkerId);

    for (let i = 0; i < needed; i++) {
      const dest = others[Math.floor(Math.random() * others.length)];
      const dist = Math.hypot(dest.x - origin.x, dest.y - origin.y);
      const tier = 1 + Math.floor(Math.random() * 3);
      const gridW = tier === 1 ? 1 : tier === 2 ? (Math.random() < 0.5 ? 2 : 1) : 2;
      const gridH = tier === 1 ? 1 : tier === 2 ? (gridW === 2 ? 1 : 2) : 2;
      const massKg =
        tier === 1
          ? 45 + Math.floor(Math.random() * 35)
          : tier === 2
          ? 100 + Math.floor(Math.random() * 55)
          : 185 + Math.floor(Math.random() * 75);
      const fragile = Math.random() < 0.35;
      const waterSensitive = Math.random() < 0.35;
      const title = CARGO_NAMES[Math.floor(Math.random() * CARGO_NAMES.length)];

      let payout = Math.round((dist * 0.085 + massKg * 0.65) * (1 + (dest.level - 1) * 0.15));
      if (fragile) payout = Math.round(payout * 1.25);
      if (waterSensitive) payout = Math.round(payout * 1.2);
      if (!dest.connected) payout = Math.round(payout * 1.25);

      this.contracts.push({
        id: `c-${this.contractIdCounter++}`,
        title,
        fromId: origin.id,
        toId: dest.id,
        massKg,
        gridW,
        gridH,
        color: CRATE_COLORS[this.contractIdCounter % CRATE_COLORS.length],
        payout,
        fragile,
        waterSensitive,
        condition: 100,
        accepted: false,
      });
    }
  }

  acceptContract(contractId: string): boolean {
    const c = this.contracts.find((x) => x.id === contractId && !x.accepted);
    if (!c) return false;
    const dest = this.world.bunkers.find((b) => b.id === c.toId);
    if (!this.cargo.addContractItem(c, dest?.code)) {
      this.sound.playError();
      this.onToast({
        text: 'No room on 3D Cargo Deck! Rearrange or stack [TAB], or swap to a larger rig.',
        tone: 'warn',
      });
      return false;
    }
    c.accepted = true;
    this.sound.playDeploy(false);
    this.onToast({
      text: `Loaded ${c.title} (${c.massKg}kg). Press [TAB] to balance deck.`,
      tone: 'info',
    });
    this.onContractsChanged();
    return true;
  }

  acceptContractAt(
    contractId: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number
  ): boolean {
    const c = this.contracts.find((xItem) => xItem.id === contractId && !xItem.accepted);
    if (!c) return false;
    const dest = this.world.bunkers.find((b) => b.id === c.toId);
    if (!this.cargo.addContractItemAt(c, dest?.code, x, y, z, w, h)) {
      this.sound.playError();
      return false;
    }
    c.accepted = true;
    this.sound.playDeploy(false);
    this.onContractsChanged();
    return true;
  }

  buyMaterial(type: MaterialType): boolean {
    const spec = MATERIAL_SPECS[type];
    if (this.credits < spec.cost) {
      this.sound.playError();
      this.onToast({ text: `Need $${spec.cost} for ${spec.name}.`, tone: 'warn' });
      return false;
    }
    if (!this.cargo.addMaterial(type)) {
      this.sound.playError();
      this.onToast({
        text: `No ${spec.gridW}×${spec.gridH} space on 3D Cargo Deck! Rearrange [TAB] first.`,
        tone: 'warn',
      });
      return false;
    }
    this.credits -= spec.cost;
    this.sound.playDeploy(false);
    this.onToast({
      text: `Loaded ${spec.name} (${spec.massKg}kg) onto Cargo Deck.`,
      tone: 'good',
    });
    this.onContractsChanged();
    return true;
  }

  buyMaterialAt(
    type: MaterialType,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number
  ): boolean {
    const spec = MATERIAL_SPECS[type];
    if (this.credits < spec.cost) {
      this.sound.playError();
      this.onToast({ text: `Need $${spec.cost} for ${spec.name}.`, tone: 'warn' });
      return false;
    }
    if (!this.cargo.addMaterialAt(type, x, y, z, w, h)) {
      this.sound.playError();
      return false;
    }
    this.credits -= spec.cost;
    this.sound.playDeploy(false);
    this.onContractsChanged();
    return true;
  }

  buyAutoMule(fromId: string, toId: string): boolean {
    const cost = 220;
    if (this.credits < cost) {
      this.sound.playError();
      this.onToast({ text: `Need $${cost} to deploy an Auto-Mule.`, tone: 'warn' });
      return false;
    }
    const from = this.world.bunkers.find((b) => b.id === fromId);
    const to = this.world.bunkers.find((b) => b.id === toId);
    if (!from || !to || !from.connected || !to.connected) return false;

    this.credits -= cost;
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const payoutPerTrip = Math.round(32 + dist * 0.025);

    this.autoMules.push({
      id: `mule-${this.muleIdCounter++}`,
      fromId,
      toId,
      x: from.x,
      y: from.y,
      angle: Math.atan2(to.y - from.y, to.x - from.x),
      headingToDest: true,
      speed: 78,
      payoutPerTrip,
      tripsCompleted: 0,
    });
    this.sound.playDelivery();
    this.onToast({
      text: `Auto-Mule deployed: ${from.code} ⇄ ${to.code} (+$${payoutPerTrip}/trip)`,
      tone: 'good',
    });
    return true;
  }

  triggerScanner(x = this.rover.x, y = this.rover.y, maxRadius = 620) {
    this.scannerWaves.push({ x, y, radius: 12, maxRadius, alpha: 1 });
    this.scanHighlightTimer = 5.0;
    this.sound.playPing();
  }

  recallToHub() {
    const cost = Math.min(this.credits, 40);
    this.credits -= cost;
    const hub = this.world.bunkers[0];
    this.rover.x = hub.x + (this.levelId === 'proving' ? 90 : 0);
    this.rover.y = hub.y + (this.levelId === 'proving' ? 14 : 42);
    this.rover.vx = 0;
    this.rover.vy = 0;
    this.rover.aLong = 0;
    this.rover.aLat = 0;
    this.rover.omega = 0;
    this.rover.steerAngle = 0;
    this.rover.slip = 0;
    this.rover.wheelSpeeds.fill(0);
    this.rover.wheelSinksCm.fill(0);
    this.rover.prevWheelPos.fill(null);
    this.rover.wheelMudCoat.fill(0);
    this.rover.wheelWetCoat.fill(0);
    this.rover.prevChassisPos = { x: this.rover.x, y: this.rover.y };
    this.rover.wheelSpeedF = 0;
    this.rover.wheelSpeedR = 0;
    this.rover.rpm = 900;
    this.rover.gear = 0;
    this.rover.shiftTimer = 0;
    this.rover.fuel = this.rover.maxFuel;
    this.rover.winchActive = false;
    this.rover.winchTarget = null;
    this.construction.reset();
    this.vehicle.resetControls();
    this.sound.playDeploy(false);
    this.onToast({
      text: `Emergency Recall to ${hub.code} (-$${cost}). Diesel refilled.`,
      tone: 'warn',
    });
  }

  private findWinchTarget(): Vec2 | null {
    const maxR = this.winchRange;
    let best: Vec2 | null = null;
    let bestScore = Infinity;

    const candidates: Vec2[] = [];
    for (const b of this.world.boulders) candidates.push({ x: b.x, y: b.y });
    for (const st of this.world.structures) candidates.push({ x: st.x, y: st.y });
    for (const bk of this.world.bunkers) candidates.push({ x: bk.x, y: bk.y });

    for (const pt of candidates) {
      const d = Math.hypot(pt.x - this.rover.x, pt.y - this.rover.y);
      if (d < 22 || d > maxR) continue;
      const dMouse = Math.hypot(pt.x - this.mouseWorld.x, pt.y - this.mouseWorld.y);
      const score = this.mouseRightDown ? dMouse * 0.7 + d * 0.3 : d;
      if (score < bestScore) {
        bestScore = score;
        best = pt;
      }
    }
    return best;
  }

  update(dt: number) {
    if (this.paused) {
      this.sound.updateEngine(900, false);
      return;
    }

    this.time += dt;
    if (this.scanHighlightTimer > 0) this.scanHighlightTimer -= dt;

    this.stepRover(dt);
    this.construction.update(
      dt,
      this.time,
      this.rover,
      this.mouseWorld,
      this.world,
      this.cargo,
      this.sound,
      this.constructionHooks
    );
    this.updateAutoMules(dt);
    this.updateParticles(dt);
    this.updateScannerWaves(dt);
    this.checkDeliveriesAndSalvage();

    const leadX = this.rover.x + this.rover.vx * 0.25;
    const leadY = this.rover.y + this.rover.vy * 0.25;
    this.cam.x += (leadX - this.cam.x) * Math.min(1, dt * 6);
    this.cam.y += (leadY - this.cam.y) * Math.min(1, dt * 6);
    this.cam.zoom += (this.cam.targetZoom - this.cam.zoom) * Math.min(1, dt * 8);
  }

  private stepRover(dt: number) {
    const r = this.rover;
    const pressingUp = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const pressingDown = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const steer =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const boosting = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const gentle = this.keys.has('ControlLeft') || this.keys.has('ControlRight');
    const wantWinch = this.keys.has('KeyE') || this.mouseRightDown;

    if (this.blueprint.active && (pressingUp || pressingDown || steer !== 0)) {
      this.cancelBlueprint();
    }

    if (wantWinch && r.fuel > 0.5) {
      if (!r.winchActive) {
        const target = this.findWinchTarget();
        if (target) {
          r.winchTarget = target;
          r.winchActive = true;
          this.sound.playWinchAttach();
        }
      }
      if (r.winchActive && r.winchTarget) {
        const dist = Math.hypot(r.winchTarget.x - r.x, r.winchTarget.y - r.y);
        if (dist > this.winchRange * 1.25 || dist < 18) {
          r.winchActive = false;
          r.winchTarget = null;
        }
      }
    } else {
      r.winchActive = false;
      r.winchTarget = null;
    }

    const res = this.vehicle.step(
      r,
      { pressingUp, pressingDown, steer, boosting, gentle, wantWinch },
      dt,
      this.world,
      this.getCargoPhysics(),
      this.equippedAttachment === 'grader'
    );

    // Emergent 3D cargo inertia, strap tension & cascading avalanche delegated to CargoDeck
    let snappedAny = false;
    const { droppedCount } = this.cargo.stepInertia(r.aLong, r.aLat, res.boulderImpact, dt, {
      onDrop: (item, sx, sy, svx, svy) => this.launchDroppedCrate(item, sx, sy, svx, svy),
      onStrapSnap: () => {
        if (!snappedAny) {
          snappedAny = true;
          this.sound.playError();
        }
        this.spawnDust(r.x, r.y, '#f5a623', 3);
      },
    });
    if (droppedCount > 0) {
      this.sound.playError();
      this.onContractsChanged();
    }
    this.updateDroppedCargo(dt);

    if (res.inWater) {
      for (const c of this.activeContracts) {
        if (c.waterSensitive && c.condition > 15) {
          c.condition = Math.max(15, c.condition - 12 * dt);
        }
      }
    }
    if (res.boulderImpact > 55) {
      for (const c of this.activeContracts) {
        if (c.fragile) {
          c.condition = Math.max(20, c.condition - Math.round(res.boulderImpact * 0.14));
        }
      }
      this.spawnDust(r.x, r.y, '#c8d4de', 5);
    }

    if (r.speed > 14 && Math.random() < (res.skidding ? 0.78 : 0.35)) {
      this.spawnDust(
        r.x - Math.cos(r.angle) * 12,
        r.y - Math.sin(r.angle) * 12,
        res.dustColor,
        res.skidding ? 2 : 1
      );
    }

    this.throwSpinClumps(r.debug.wheels);

    if (r.signal < 0.22 && !this.lowSignalWarned) {
      this.lowSignalWarned = true;
      this.onToast({ text: 'SIGNAL WEAK! Deploy a Relay Tower before losing link.', tone: 'warn' });
    } else if (r.signal > 0.45) {
      this.lowSignalWarned = false;
    }

    if (r.fuel < 18 && !this.lowFuelWarned) {
      this.lowFuelWarned = true;
      this.onToast({ text: 'FUEL LOW! Head to a bunker, Fuel Depot, or Recall.', tone: 'bad' });
    } else if (r.fuel > 35) {
      this.lowFuelWarned = false;
    }

    this.sound.updateEngine(r.rpm, res.drivingThrottle);

    const near = this.world.getNearestBunker(r.x, r.y);
    if (near !== this.currentNearBunker) {
      this.currentNearBunker = near;
      this.onBunkerChange(near);
    }
  }

  private updateAutoMules(dt: number) {
    for (const m of this.autoMules) {
      const targetId = m.headingToDest ? m.toId : m.fromId;
      const target = this.world.bunkers.find((b) => b.id === targetId);
      if (!target) continue;

      const dx = target.x - m.x;
      const dy = target.y - m.y;
      const dist = Math.hypot(dx, dy);

      if (dist < 32) {
        m.headingToDest = !m.headingToDest;
        m.tripsCompleted++;
        this.credits += m.payoutPerTrip;
        this.onToast({
          text: `Auto-Mule delivered to ${target.code} (+$${m.payoutPerTrip})`,
          tone: 'good',
        });
        continue;
      }

      const t = this.world.getTerrainAt(m.x, m.y);
      const mult =
        t === 'road' || t === 'bridge' ? 1.55 : t === 'mud' || t === 'water' ? 0.55 : 1.0;

      m.angle = Math.atan2(dy, dx);
      m.x += (dx / dist) * m.speed * mult * dt;
      m.y += (dy / dist) * m.speed * mult * dt;
      this.world.addTireWear(m.x, m.y, m.angle, 0.03 * dt);
    }
  }

  private checkDeliveriesAndSalvage() {
    for (const s of this.world.salvage) {
      if (s.collected) continue;
      if (Math.hypot(this.rover.x - s.x, this.rover.y - s.y) < 28) {
        s.collected = true;
        this.credits += s.credits;
        this.sound.playDelivery();
        this.onToast({ text: `Recovered surface salvage! +$${s.credits}`, tone: 'good' });
      }
    }

    if (!this.currentNearBunker) return;
    const bunker = this.currentNearBunker;

    if (!bunker.connected && this.rover.signal > 0.08) {
      bunker.connected = true;
      this.sound.playDeploy(true);
      this.triggerScanner(bunker.x, bunker.y, bunker.signalRadius);
      this.onToast({ text: `${bunker.name} LINKED TO STRAND NETWORK!`, tone: 'good' });
    }

    const delivered = this.contracts.filter((c) => c.accepted && c.toId === bunker.id);
    if (delivered.length === 0) return;

    let totalEarned = 0;
    for (const c of delivered) {
      const condMult = 0.5 + (c.condition / 100) * 0.5;
      totalEarned += Math.round(c.payout * condMult);
      bunker.deliveriesCompleted++;
      bunker.level = 1 + Math.floor(bunker.deliveriesCompleted / 2);
    }

    const deliveredIds = new Set(delivered.map((d) => d.id));
    this.contracts = this.contracts.filter((c) => !deliveredIds.has(c.id));
    this.cargo.removeContracts(deliveredIds);
    for (const b of this.world.bunkers) {
      this.ensureContractsForBunker(b.id);
    }

    this.credits += totalEarned;
    this.sound.playDelivery();
    this.onToast({
      text: `Delivered ${delivered.length} order(s) to ${bunker.code}! +$${totalEarned}`,
      tone: 'good',
    });
    this.onContractsChanged();
  }

  private spawnDust(x: number, y: number, color: string, count: number) {
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 8,
        y: y + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 26,
        vy: (Math.random() - 0.5) * 26,
        life: 0.45 + Math.random() * 0.35,
        maxLife: 0.8,
        size: 2.5 + Math.random() * 3.5,
        color,
      });
    }
  }

  /** Spinning tires on soft ground fling clumps that land as persistent flecks */
  private throwSpinClumps(wheels: { wx: number; wy: number; terrain: string; spinning: boolean; slipVel: number; sinkCm: number }[]) {
    if (this.particles.length > 450) return;
    const r = this.rover;
    for (const w of wheels) {
      if (!w.spinning) continue;
      const mud = w.terrain === 'mud';
      if (!mud && w.terrain !== 'dirt' && w.terrain !== 'sand') continue;
      const power = Math.min(1, Math.abs(w.slipVel) / 70);
      if (Math.random() > 0.35 + power * 0.5) continue;
      const kickDir = w.slipVel >= 0 ? r.angle + Math.PI : r.angle;
      const ang = kickDir + (Math.random() - 0.5) * 1.4;
      const spd = 40 + Math.random() * 90 * (0.4 + power);
      this.particles.push({
        x: w.wx,
        y: w.wy,
        vx: Math.cos(ang) * spd + r.vx * 0.4,
        vy: Math.sin(ang) * spd + r.vy * 0.4,
        life: 0.35 + Math.random() * 0.4,
        maxLife: 0.75,
        size: 1.2 + Math.random() * 1.8,
        color: mud ? '#3a2a1c' : w.terrain === 'sand' ? '#8a7448' : '#4a3d2c',
        deposit: mud ? 'mud' : 'dirt',
      });
    }
  }

  private updateParticles(dt: number) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.deposit) {
        const drag = Math.max(0, 1 - 2.2 * dt);
        p.vx *= drag;
        p.vy *= drag;
      }
      p.life -= dt;
      if (p.life <= 0) {
        if (p.deposit) {
          this.world.depositFleck(p.x, p.y, p.size * 0.55, 14 + p.size * 6, p.deposit === 'mud');
        }
        this.particles.splice(i, 1);
      }
    }
  }

  private launchDroppedCrate(item: DeckItem, sx: number, sy: number, svx: number, svy: number) {
    const r = this.rover;
    const fwdX = Math.cos(r.angle);
    const fwdY = Math.sin(r.angle);
    const rightX = -fwdY;
    const rightY = fwdX;

    if (item.kind === 'contract' && item.contractId) {
      const c = this.contracts.find((x) => x.id === item.contractId);
      if (c) c.condition = Math.max(15, c.condition - (c.fragile ? 14 : 6));
    }

    item.slideX = 0;
    item.slideY = 0;
    item.slideVx = 0;
    item.slideVy = 0;
    item.strapStress = 0;

    const exitLat = sx * 24 + svx * 16 + (Math.random() - 0.5) * 26;
    const exitLong = -sy * 24 - svy * 16 + (Math.random() - 0.5) * 26;
    const worldExitVx = exitLong * fwdX + exitLat * rightX;
    const worldExitVy = exitLong * fwdY + exitLat * rightY;

    this.droppedCargo.push({
      id: `drop-${this.dropIdCounter++}`,
      item,
      x: r.x + (sx * rightX - sy * fwdX) * 8 + (Math.random() - 0.5) * 8,
      y: r.y + (sx * rightY - sy * fwdY) * 8 + (Math.random() - 0.5) * 8,
      vx: r.vx * 0.65 + worldExitVx,
      vy: r.vy * 0.65 + worldExitVy,
      angle: r.angle,
      omega: (Math.random() - 0.5) * 10 + (svx - svy) * 1.4,
      zHeight: 4 + item.deckZ * 4,
      vz: 12 + item.deckZ * 3 + Math.random() * 10,
      droppedAt: this.time,
    });
  }

  private updateDroppedCargo(dt: number) {
    const r = this.rover;
    for (let i = this.droppedCargo.length - 1; i >= 0; i--) {
      const d = this.droppedCargo[i];
      d.x = Math.max(24, Math.min(this.world.worldWidth - 24, d.x + d.vx * dt));
      d.y = Math.max(24, Math.min(this.world.worldHeight - 24, d.y + d.vy * dt));
      d.angle += d.omega * dt;

      if (d.zHeight > 0 || d.vz !== 0) {
        d.vz -= 68 * dt;
        d.zHeight += d.vz * dt;
        if (d.zHeight <= 0) {
          d.zHeight = 0;
          if (Math.abs(d.vz) > 10) {
            d.vz = -d.vz * 0.35;
            this.spawnDust(d.x, d.y, 'rgba(130, 120, 105, 0.55)', 3);
          } else {
            d.vz = 0;
          }
        }
      }

      const groundDrag = d.zHeight > 0.2 ? 0.8 : 5.2;
      const drag = Math.max(0, 1 - groundDrag * dt);
      d.vx *= drag;
      d.vy *= drag;
      d.omega *= Math.max(0, 1 - (d.zHeight > 0.2 ? 1.2 : 6.0) * dt);

      if (this.time - d.droppedAt > 1.3) {
        const dist = Math.hypot(d.x - r.x, d.y - r.y);
        if (dist < 28) {
          if (this.cargo.addRecoveredItem(d.item)) {
            this.droppedCargo.splice(i, 1);
            this.sound.playDeploy(false);
            this.onContractsChanged();
          }
        }
      }
    }
  }

  private updateScannerWaves(dt: number) {
    for (let i = this.scannerWaves.length - 1; i >= 0; i--) {
      const w = this.scannerWaves[i];
      w.radius += 520 * dt;
      w.alpha = Math.max(0, 1 - w.radius / w.maxRadius);
      if (w.radius >= w.maxRadius) this.scannerWaves.splice(i, 1);
    }
  }
}
