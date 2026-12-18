import { SoundEngine } from './audio';
import { CargoDeck } from './cargo';
import {
  BuildableType,
  MATERIAL_SPECS,
  MaterialType,
  RoadSite,
  Vec2,
} from './types';
import { VehicleState } from './vehicle';
import { World } from './world';

export interface BlueprintState {
  active: boolean;
  type: BuildableType;
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
  angleOffset: number;
  valid: boolean;
  reason: string;
}

export interface ActiveBuildState {
  kind: 'structure' | 'road_material' | 'organic_gravel';
  materialType: MaterialType;
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
  roadSiteId?: string;
  elapsed: number;
  duration: number;
  label: string;
}

export interface ConstructionHooks {
  toast: (text: string, tone: 'info' | 'good' | 'warn' | 'bad') => void;
  spawnDust: (x: number, y: number, color: string, count: number) => void;
  triggerScanner: (x: number, y: number, radius: number) => void;
  onDeckChanged: () => void;
}

export class ConstructionManager {
  blueprint: BlueprintState = {
    active: false,
    type: 'bridge',
    x: 0,
    y: 0,
    angle: 0,
    length: 156,
    width: 44,
    angleOffset: 0,
    valid: false,
    reason: '',
  };

  activeBuild: ActiveBuildState | null = null;
  nearActionRoadSite: RoadSite | null = null;

  private structIdCounter = 1;
  private toolHintCooldown = 0;

  reset() {
    this.blueprint.active = false;
    this.activeBuild = null;
    this.nearActionRoadSite = null;
    this.toolHintCooldown = 0;
  }

  toggleBlueprint(
    type: BuildableType,
    rover: VehicleState,
    mouseWorld: Vec2,
    world: World,
    cargo: CargoDeck,
    sound: SoundEngine,
    hooks: ConstructionHooks
  ): boolean {
    if (this.activeBuild) {
      sound.playError();
      hooks.toast('Assembly already in progress!', 'warn');
      return false;
    }
    if (this.blueprint.active && this.blueprint.type === type) {
      this.blueprint.active = false;
      return false;
    }

    if (type !== 'road' && cargo.getMaterialCount(type) <= 0) {
      sound.playError();
      hooks.toast(
        `No ${MATERIAL_SPECS[type].name} on deck! Load one at a bunker [F].`,
        'warn'
      );
      return false;
    }

    if (rover.speed > 16) {
      sound.playError();
      hooks.toast('Come to a full stop to position blueprint!', 'warn');
      return false;
    }

    this.blueprint.active = true;
    this.blueprint.type = type;
    this.blueprint.angleOffset = 0;
    this.blueprint.length = type === 'bridge' ? 156 : type === 'road' ? 112 : 28;
    this.blueprint.width = type === 'bridge' ? 44 : type === 'road' ? 46 : 28;
    this.updateBlueprint(rover, mouseWorld, world);
    sound.playPing();

    const hint =
      type === 'road'
        ? 'ROAD SURVEY: Aim with mouse, [R] rotate, Left-Click to stake out Stage 1.'
        : type === 'bridge'
        ? 'PONTOON BLUEPRINT: Aim across water, [R] rotate, Left-Click to assemble.'
        : `${MATERIAL_SPECS[type].shortName} BLUEPRINT: Position with mouse, Left-Click to assemble.`;
    hooks.toast(hint, 'info');
    return true;
  }

  cancelBlueprint() {
    this.blueprint.active = false;
  }

  rotateBlueprint(deltaRad: number, rover: VehicleState, mouseWorld: Vec2, world: World) {
    if (!this.blueprint.active) return;
    this.blueprint.angleOffset += deltaRad;
    this.updateBlueprint(rover, mouseWorld, world);
  }

  confirmBlueprint(
    rover: VehicleState,
    mouseWorld: Vec2,
    world: World,
    sound: SoundEngine,
    hooks: ConstructionHooks
  ): boolean {
    if (!this.blueprint.active) return false;
    this.updateBlueprint(rover, mouseWorld, world);
    if (!this.blueprint.valid) {
      sound.playError();
      hooks.toast(`Cannot build: ${this.blueprint.reason}`, 'bad');
      return false;
    }

    const bp = this.blueprint;
    this.blueprint.active = false;

    if (bp.type === 'road') {
      world.addRoadSite(bp.x, bp.y, bp.angle, bp.length, bp.width);
      sound.playDeploy(false);
      hooks.toast(
        'Road site staked! STAGE 1: Equip Grader Blade [TAB] & drive over to grade.',
        'good'
      );
      return true;
    }

    const spec = MATERIAL_SPECS[bp.type];
    this.activeBuild = {
      kind: 'structure',
      materialType: bp.type,
      x: bp.x,
      y: bp.y,
      angle: bp.angle,
      length: bp.length,
      width: bp.width,
      elapsed: 0,
      duration: spec.buildTime,
      label: `ASSEMBLING ${spec.shortName}`,
    };
    sound.playWinchAttach();
    hooks.toast(
      `Hold position — assembling ${spec.name} (${spec.buildTime.toFixed(1)}s)...`,
      'info'
    );
    return true;
  }

  interactRoadSite(
    rover: VehicleState,
    cargo: CargoDeck,
    sound: SoundEngine,
    hooks: ConstructionHooks
  ): boolean {
    if (this.activeBuild) return false;
    const site = this.nearActionRoadSite;
    if (!site) return false;

    if (rover.speed > 18) {
      sound.playError();
      hooks.toast('Stop rover to unload road materials!', 'warn');
      return false;
    }

    const needed: MaterialType | null =
      site.stage === 'needs_gravel'
        ? 'gravel'
        : site.stage === 'needs_cement'
        ? 'cement'
        : null;
    if (!needed) return false;

    if (cargo.getMaterialCount(needed) <= 0) {
      sound.playError();
      hooks.toast(
        `Need ${MATERIAL_SPECS[needed].name} on Cargo Deck! Buy at a bunker [F].`,
        'warn'
      );
      return false;
    }

    const spec = MATERIAL_SPECS[needed];
    this.activeBuild = {
      kind: 'road_material',
      materialType: needed,
      x: site.x,
      y: site.y,
      angle: site.angle,
      length: site.length,
      width: site.width,
      roadSiteId: site.id,
      elapsed: 0,
      duration: spec.buildTime,
      label: needed === 'gravel' ? 'DUMPING GRAVEL' : 'POURING CEMENT',
    };
    sound.playWinchAttach();
    return true;
  }

  /** Dump a Gravel Aggregate bag organically into soft mud or deep ruts anywhere! */
  startOrganicGravelDump(
    rover: VehicleState,
    world: World,
    cargo: CargoDeck,
    sound: SoundEngine,
    hooks: ConstructionHooks
  ): boolean {
    if (this.activeBuild) return false;
    if (cargo.getMaterialCount('gravel') <= 0) {
      sound.playError();
      hooks.toast('No Gravel Aggregate on deck! Load some at a bunker [F].', 'warn');
      return false;
    }
    if (rover.speed > 18) {
      sound.playError();
      hooks.toast('Come to a stop to dump Gravel Aggregate into the mud!', 'warn');
      return false;
    }
    const targetX = rover.x + Math.cos(rover.angle) * 24;
    const targetY = rover.y + Math.sin(rover.angle) * 24;
    const soil = world.sampleSoilAt(targetX, targetY);
    if (soil.terrain === 'water' || soil.terrain === 'road' || soil.terrain === 'bridge') {
      sound.playError();
      hooks.toast('Cannot dump loose gravel here — use on mud, sand, or rutted dirt.', 'warn');
      return false;
    }

    this.activeBuild = {
      kind: 'organic_gravel',
      materialType: 'gravel',
      x: targetX,
      y: targetY,
      angle: rover.angle,
      length: 56,
      width: 56,
      elapsed: 0,
      duration: 1.4,
      label: 'FILLING RUTS WITH GRAVEL',
    };
    sound.playWinchAttach();
    hooks.toast('Dumping Gravel Aggregate to stabilize mud & fill ruts...', 'info');
    return true;
  }

  update(
    dt: number,
    time: number,
    rover: VehicleState,
    mouseWorld: Vec2,
    world: World,
    cargo: CargoDeck,
    sound: SoundEngine,
    hooks: ConstructionHooks
  ) {
    this.updateBlueprint(rover, mouseWorld, world);
    this.updateActiveBuild(dt, time, rover, world, cargo, sound, hooks);
    this.updateRoadSites(dt, rover, world, cargo, sound, hooks);
  }

  private updateBlueprint(rover: VehicleState, mouseWorld: Vec2, world: World) {
    if (!this.blueprint.active) return;
    const bp = this.blueprint;
    const dx = mouseWorld.x - rover.x;
    const dy = mouseWorld.y - rover.y;
    const dist = Math.hypot(dx, dy);
    const baseAngle = dist > 4 ? Math.atan2(dy, dx) : rover.angle;

    const minReach = bp.type === 'bridge' ? 78 : bp.type === 'road' ? 68 : 44;
    const maxReach = bp.type === 'bridge' ? 148 : bp.type === 'road' ? 136 : 115;
    const reach = Math.max(minReach, Math.min(maxReach, dist > 4 ? dist : minReach + 18));

    bp.x = rover.x + Math.cos(baseAngle) * reach;
    bp.y = rover.y + Math.sin(baseAngle) * reach;
    bp.angle = baseAngle + bp.angleOffset;

    if (rover.speed > 18) {
      bp.valid = false;
      bp.reason = 'STOP ROVER TO PLACE';
      return;
    }

    if (bp.type === 'bridge') {
      const check = world.canPlacePontoonBridge(bp.x, bp.y, bp.angle, bp.length, bp.width);
      bp.valid = check.valid;
      bp.reason = check.reason;
    } else if (bp.type === 'road') {
      const check = world.canPlaceRoadSite(bp.x, bp.y, bp.angle, bp.length, bp.width);
      bp.valid = check.valid;
      bp.reason = check.reason;
    } else {
      const check = world.canPlacePointStructure(bp.x, bp.y, bp.type);
      bp.valid = check.valid;
      bp.reason = check.reason;
    }
  }

  private updateActiveBuild(
    dt: number,
    time: number,
    rover: VehicleState,
    world: World,
    cargo: CargoDeck,
    sound: SoundEngine,
    hooks: ConstructionHooks
  ) {
    const ab = this.activeBuild;
    if (!ab) return;

    if (rover.speed > 20) {
      this.activeBuild = null;
      sound.playError();
      hooks.toast('Assembly cancelled — rover moved!', 'warn');
      return;
    }

    ab.elapsed += dt;
    if (Math.random() < 0.45) {
      const color =
        ab.materialType === 'cement'
          ? 'rgba(205, 212, 220, 0.8)'
          : ab.materialType === 'gravel'
          ? 'rgba(165, 175, 185, 0.8)'
          : 'rgba(75, 225, 245, 0.9)';
      hooks.spawnDust(ab.x, ab.y, color, 2);
    }

    if (ab.elapsed < ab.duration) return;

    this.activeBuild = null;
    if (!cargo.consumeMaterial(ab.materialType)) return;
    hooks.onDeckChanged();

    if (ab.kind === 'organic_gravel') {
      world.dumpOrganicGravel(ab.x, ab.y, 58);
      sound.playDeploy(false);
      hooks.spawnDust(ab.x, ab.y, 'rgba(185, 192, 198, 0.85)', 12);
      hooks.toast('Gravel dumped! Ruts filled & soil bearing strength raised.', 'good');
      return;
    }

    if (ab.kind === 'road_material' && ab.roadSiteId) {
      const site = world.roadSites.find((s) => s.id === ab.roadSiteId);
      if (!site) return;
      if (ab.materialType === 'gravel') {
        site.gravelDelivered++;
        world.bakeRoadSiteTerrain(site, 'gravel');
        sound.playDeploy(false);
        if (site.gravelDelivered >= site.gravelRequired) {
          site.stage = 'rolling_gravel';
          site.progress = 0;
          hooks.toast(
            `Gravel complete (${site.gravelDelivered}/${site.gravelRequired})! Equip Compactor Roller [TAB] & roll flat.`,
            'good'
          );
        } else {
          hooks.toast(
            `Gravel unloaded (${site.gravelDelivered}/${site.gravelRequired}). Need ${site.gravelRequired - site.gravelDelivered} more bag!`,
            'info'
          );
        }
      } else if (ab.materialType === 'cement') {
        site.cementDelivered++;
        if (site.cementDelivered >= site.cementRequired) {
          site.stage = 'curing';
          site.progress = 0;
          sound.playDeploy(false);
          hooks.toast('Cement poured! STAGE 3: Let concrete cure (~6s) into highway.', 'good');
        }
      }
      return;
    }

    const t = ab.materialType;
    if (t === 'bridge') {
      world.placePontoonBridge(ab.x, ab.y, ab.angle, ab.length, ab.width);
      sound.playDeploy(false);
      hooks.spawnDust(ab.x, ab.y, 'rgba(130, 215, 245, 0.9)', 14);
      hooks.toast('Pontoon Bridge assembled & floating!', 'good');
    } else if (t === 'relay') {
      const elev = world.getElevationAt(ab.x, ab.y);
      const radius = Math.round(350 + elev * 260);
      world.structures.push({
        id: `st-${this.structIdCounter++}`,
        type: 'relay',
        x: ab.x,
        y: ab.y,
        angle: 0,
        radius,
        elevation: elev,
        createdAt: time,
      });
      sound.playDeploy(true);
      hooks.triggerScanner(ab.x, ab.y, radius);
      hooks.toast(
        `Relay Tower online! Radius ${radius}m (Elev +${Math.round(elev * 100)}%)`,
        'good'
      );
    } else if (t === 'charger') {
      world.structures.push({
        id: `st-${this.structIdCounter++}`,
        type: 'charger',
        x: ab.x,
        y: ab.y,
        angle: 0,
        radius: 95,
        elevation: world.getElevationAt(ab.x, ab.y),
        createdAt: time,
      });
      sound.playDeploy(false);
      hooks.toast('Solar Charger online! Park nearby to recharge.', 'good');
    } else if (t === 'anchor') {
      world.structures.push({
        id: `st-${this.structIdCounter++}`,
        type: 'anchor',
        x: ab.x,
        y: ab.y,
        angle: 0,
        radius: 18,
        elevation: world.getElevationAt(ab.x, ab.y),
        createdAt: time,
      });
      sound.playDeploy(false);
      hooks.toast('Winch Anchor bolted into terrain.', 'info');
    }
  }

  private updateRoadSites(
    dt: number,
    rover: VehicleState,
    world: World,
    cargo: CargoDeck,
    sound: SoundEngine,
    hooks: ConstructionHooks
  ) {
    if (this.toolHintCooldown > 0) this.toolHintCooldown -= dt;
    let nearAction: RoadSite | null = null;

    for (const site of world.roadSites) {
      if (site.stage === 'complete') continue;

      if (site.stage === 'curing') {
        site.progress = Math.min(1, site.progress + dt / 6.5);
        if (site.progress >= 1) {
          world.finalizeRoadSite(site);
          sound.playDelivery();
          hooks.toast('Highway segment cured & open! High-speed asphalt ready.', 'good');
        }
        continue;
      }

      const onSite = world.isPointInRoadSite(rover.x, rover.y, site, 6);
      const nearSite = world.isPointInRoadSite(rover.x, rover.y, site, 56);

      if (site.stage === 'grading' && onSite && rover.speed > 14) {
        if (cargo.equippedAttachment === 'grader') {
          site.progress = Math.min(1, site.progress + (rover.speed / 240) * dt);
          if (Math.random() < 0.5) {
            hooks.spawnDust(rover.x, rover.y, 'rgba(155, 130, 95, 0.75)', 2);
          }
          if (site.progress >= 1) {
            site.stage = 'needs_gravel';
            site.progress = 0;
            world.bakeRoadSiteTerrain(site, 'dirt');
            sound.playDeploy(false);
            hooks.toast(
              `Roadbed graded! Bring ${site.gravelRequired}× Gravel Aggregate & press [B].`,
              'good'
            );
          }
        } else if (this.toolHintCooldown <= 0) {
          this.toolHintCooldown = 3.5;
          hooks.toast('Equip Front Grader Blade [TAB] to grade this roadbed!', 'warn');
        }
      }

      if (site.stage === 'rolling_gravel' && onSite && rover.speed > 14) {
        if (cargo.equippedAttachment === 'roller') {
          site.progress = Math.min(1, site.progress + (rover.speed / 220) * dt);
          if (Math.random() < 0.5) {
            hooks.spawnDust(rover.x, rover.y, 'rgba(185, 192, 200, 0.75)', 2);
          }
          if (site.progress >= 1) {
            site.stage = 'needs_cement';
            site.progress = 0;
            sound.playDeploy(false);
            hooks.toast('Gravel compacted! Bring a Cement Drum & press [B] to pour.', 'good');
          }
        } else if (this.toolHintCooldown <= 0) {
          this.toolHintCooldown = 3.5;
          hooks.toast('Equip Compactor Roller [TAB] to roll & compact gravel!', 'warn');
        }
      }

      if (nearSite && (site.stage === 'needs_gravel' || site.stage === 'needs_cement')) {
        nearAction = site;
      }
    }

    this.nearActionRoadSite = nearAction;
  }
}
