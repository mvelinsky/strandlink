import {
  ATTACHMENT_SPECS,
  CargoPhysics,
  Contract,
  DeckItem,
  FrontAttachment,
  MATERIAL_SPECS,
  MaterialType,
} from './types';

export class CargoDeck {
  items: DeckItem[] = [];
  ownedAttachments = new Set<FrontAttachment>(['none', 'grader', 'roller']);
  equippedAttachment: FrontAttachment = 'none';
  private nextId = 1;
  private baseCols = 3;
  private baseRows = 4;
  private baseMaxLayers = 3;
  private baseStrapCapacity = 4;

  configureDeck(cols: number, rows: number, maxLayers = 3, strapCapacity = 4) {
    this.baseCols = Math.max(2, cols);
    this.baseRows = Math.max(2, rows);
    this.baseMaxLayers = Math.max(1, maxLayers);
    this.baseStrapCapacity = Math.max(1, strapCapacity);
  }

  get cols(): number {
    return this.baseCols;
  }

  get rows(): number {
    return this.baseRows;
  }

  get maxLayers(): number {
    return 99; // Stack as high as you dare!
  }

  get strapCapacity(): number {
    return this.baseStrapCapacity;
  }

  getStrappedCount(): number {
    return this.items.filter((i) => i.strapped && i.deckX >= 0).length;
  }

  getUsedSlots(): number {
    return this.items.reduce((sum, item) => sum + item.gridW * item.gridH, 0);
  }

  getTotalCapacitySlots(): number {
    return this.cols * this.rows * this.maxLayers;
  }

  getMaterialCount(type: MaterialType): number {
    return this.items.filter(
      (d) => d.kind === 'material' && d.materialType === type
    ).length;
  }

  reset() {
    this.items = [];
    this.equippedAttachment = 'none';
  }

  /** Returns true if any other crate is physically resting on top of `itemId` */
  hasStackedDependents(itemId: string): boolean {
    const base = this.items.find((d) => d.id === itemId);
    if (!base || base.deckX < 0) return false;
    return this.items.some((top) => {
      if (top.id === itemId || top.deckX < 0 || top.deckZ !== base.deckZ + 1) return false;
      const overlapX = base.deckX < top.deckX + top.gridW && base.deckX + base.gridW > top.deckX;
      const overlapY = base.deckY < top.deckY + top.gridH && base.deckY + base.gridH > top.deckY;
      return overlapX && overlapY;
    });
  }

  /** Check whether cell (cx, cy, cz) is occupied by any placed item (optionally ignoring ignoreId) */
  private isCellOccupied(cx: number, cy: number, cz: number, ignoreId?: string): boolean {
    for (const item of this.items) {
      if (item.id === ignoreId || item.deckX < 0 || item.deckZ !== cz) continue;
      if (
        cx >= item.deckX &&
        cx < item.deckX + item.gridW &&
        cy >= item.deckY &&
        cy < item.deckY + item.gridH
      ) {
        return true;
      }
    }
    return false;
  }

  canPlace(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    ignoreId?: string
  ): boolean {
    if (x < 0 || y < 0 || z < 0 || x + w > this.cols || y + h > this.rows) {
      return false;
    }

    // Cannot move a crate while something is resting on top of it
    if (ignoreId && this.hasStackedDependents(ignoreId)) {
      return false;
    }

    for (const item of this.items) {
      if (item.id === ignoreId || item.deckX < 0 || item.deckZ !== z) continue;
      const overlapX = x < item.deckX + item.gridW && x + w > item.deckX;
      const overlapY = y < item.deckY + item.gridH && y + h > item.deckY;
      if (overlapX && overlapY) return false;
    }

    // Upper layers (z > 0) require full physical support beneath every cell!
    if (z > 0) {
      for (let cy = y; cy < y + h; cy++) {
        for (let cx = x; cx < x + w; cx++) {
          if (!this.isCellOccupied(cx, cy, z - 1, ignoreId)) {
            return false;
          }
        }
      }
    }

    return true;
  }

  findOpenSpot(
    w: number,
    h: number,
    ignoreId?: string
  ): { x: number; y: number; z: number; w: number; h: number } | null {
    const orientations: [number, number][] = w === h ? [[w, h]] : [[w, h], [h, w]];
    const cxTarget = this.cols / 2;
    const cyTarget = this.rows / 2;

    for (let z = 0; z < 32; z++) {
      let best: { x: number; y: number; z: number; w: number; h: number; score: number } | null = null;
      for (const [ow, oh] of orientations) {
        for (let y = 0; y <= this.rows - oh; y++) {
          for (let x = 0; x <= this.cols - ow; x++) {
            if (this.canPlace(x, y, z, ow, oh, ignoreId)) {
              const dist = Math.hypot(x + ow / 2 - cxTarget, y + oh / 2 - cyTarget);
              if (!best || dist < best.score) {
                best = { x, y, z, w: ow, h: oh, score: dist };
              }
            }
          }
        }
      }
      if (best) return { x: best.x, y: best.y, z: best.z, w: best.w, h: best.h };
    }
    return null;
  }

  addMaterial(type: MaterialType): boolean {
    const spec = MATERIAL_SPECS[type];
    let spot = this.findOpenSpot(spec.gridW, spec.gridH);
    if (!spot) {
      this.autoBalance();
      spot = this.findOpenSpot(spec.gridW, spec.gridH);
    }
    if (!spot) return false;
    return this.addMaterialAt(type, spot.x, spot.y, spot.z, spot.w, spot.h);
  }

  addMaterialAt(
    type: MaterialType,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number
  ): boolean {
    if (!this.canPlace(x, y, z, w, h)) return false;
    const spec = MATERIAL_SPECS[type];
    const autoStrap = z > 0 && this.getStrappedCount() < this.strapCapacity;
    this.items.push({
      id: `deck-${this.nextId++}`,
      kind: 'material',
      title: spec.name,
      materialType: type,
      massKg: spec.massKg,
      gridW: w,
      gridH: h,
      deckX: x,
      deckY: y,
      deckZ: z,
      strapped: autoStrap,
      color: spec.color,
    });
    return true;
  }

  consumeMaterial(type: MaterialType): boolean {
    // Prefer consuming from top-most layer first so we don't leave floating cargo!
    const candidates = this.items
      .map((d, idx) => ({ d, idx }))
      .filter(({ d }) => d.kind === 'material' && d.materialType === type)
      .sort((a, b) => b.d.deckZ - a.d.deckZ);
    if (candidates.length === 0) return false;
    this.items.splice(candidates[0].idx, 1);
    this.settleUnsupportedItems();
    return true;
  }

  addContractItem(c: Contract, destCode: string | undefined): boolean {
    let spot = this.findOpenSpot(c.gridW, c.gridH);
    if (!spot) {
      this.autoBalance();
      spot = this.findOpenSpot(c.gridW, c.gridH);
    }
    if (!spot) return false;
    return this.addContractItemAt(c, destCode, spot.x, spot.y, spot.z, spot.w, spot.h);
  }

  addContractItemAt(
    c: Contract,
    destCode: string | undefined,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number
  ): boolean {
    if (!this.canPlace(x, y, z, w, h)) return false;
    const autoStrap = z > 0 && this.getStrappedCount() < this.strapCapacity;
    this.items.push({
      id: `deck-${this.nextId++}`,
      kind: 'contract',
      title: c.title,
      contractId: c.id,
      massKg: c.massKg,
      gridW: w,
      gridH: h,
      deckX: x,
      deckY: y,
      deckZ: z,
      strapped: autoStrap,
      color: c.color,
      destCode,
    });
    return true;
  }

  addRecoveredItem(item: DeckItem): boolean {
    const spot = this.findOpenSpot(item.gridW, item.gridH);
    if (!spot) return false;
    item.deckX = spot.x;
    item.deckY = spot.y;
    item.deckZ = spot.z;
    item.gridW = spot.w;
    item.gridH = spot.h;
    item.strapped = spot.z > 0 && this.getStrappedCount() < this.strapCapacity;
    this.items.push(item);
    return true;
  }

  removeContracts(deliveredIds: Set<string>) {
    this.items = this.items.filter(
      (d) => !(d.kind === 'contract' && d.contractId && deliveredIds.has(d.contractId))
    );
    this.settleUnsupportedItems();
  }

  /** Drop unsupported upper-layer crates down by gravity if a lower crate was delivered/consumed */
  private settleUnsupportedItems() {
    let changed = true;
    while (changed) {
      changed = false;
      const sorted = [...this.items].sort((a, b) => a.deckZ - b.deckZ);
      for (const item of sorted) {
        if (item.deckZ <= 0 || item.deckX < 0) continue;
        let supported = true;
        for (let cy = item.deckY; cy < item.deckY + item.gridH; cy++) {
          for (let cx = item.deckX; cx < item.deckX + item.gridW; cx++) {
            if (!this.isCellOccupied(cx, cy, item.deckZ - 1, item.id)) {
              supported = false;
              break;
            }
          }
          if (!supported) break;
        }
        if (!supported) {
          item.deckZ -= 1;
          changed = true;
        }
      }
    }
  }

  moveItem(
    itemId: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number
  ): boolean {
    const item = this.items.find((d) => d.id === itemId);
    if (!item) return false;
    if (!this.canPlace(x, y, z, w, h, itemId)) return false;
    item.deckX = x;
    item.deckY = y;
    item.deckZ = z;
    item.gridW = w;
    item.gridH = h;
    return true;
  }

  toggleStrap(itemId: string): { ok: boolean; strapped: boolean; reason?: string } {
    const item = this.items.find((d) => d.id === itemId);
    if (!item) return { ok: false, strapped: false };
    if (item.strapped) {
      item.strapped = false;
      item.strapStress = 0;
      return { ok: true, strapped: false };
    }
    if (this.getStrappedCount() >= this.strapCapacity) {
      return {
        ok: false,
        strapped: false,
        reason: `All ${this.strapCapacity} tie-down straps are in use!`,
      };
    }
    item.strapped = true;
    item.strapStress = 0;
    return { ok: true, strapped: true };
  }

  strapTopPriority(): number {
    // Clear existing straps and prioritize highest/heaviest crates first up to strapCapacity
    for (const item of this.items) item.strapped = false;
    const priority = [...this.items].sort(
      (a, b) => b.deckZ - a.deckZ || b.massKg - a.massKg
    );
    let count = 0;
    for (const item of priority) {
      if (count >= this.strapCapacity) break;
      item.strapped = true;
      item.strapStress = 0;
      count++;
    }
    return count;
  }

  autoBalance() {
    // Pack heaviest & largest footprint crates on Z=0 floor first, lighter cargo stacked above!
    const sorted = [...this.items].sort(
      (a, b) => b.massKg - a.massKg || b.gridW * b.gridH - a.gridW * a.gridH
    );
    for (const item of sorted) {
      item.deckX = -1;
      item.deckY = -1;
      item.deckZ = 0;
      item.strapped = false;
    }
    for (const item of sorted) {
      const spot = this.findOpenSpot(item.gridW, item.gridH, item.id);
      if (spot) {
        item.deckX = spot.x;
        item.deckY = spot.y;
        item.deckZ = spot.z;
        item.gridW = spot.w;
        item.gridH = spot.h;
      }
    }
    this.strapTopPriority();
  }

  getDynamicShortcuts(): { type: MaterialType; count: number; name: string; color: string }[] {
    const order: MaterialType[] = [];
    const counts = new Map<MaterialType, number>();
    for (const item of this.items) {
      if (item.kind !== 'material' || !item.materialType) continue;
      if (!counts.has(item.materialType)) order.push(item.materialType);
      counts.set(item.materialType, (counts.get(item.materialType) || 0) + 1);
    }
    return order.slice(0, 5).map((type) => ({
      type,
      count: counts.get(type) || 0,
      name: MATERIAL_SPECS[type].shortName,
      color: MATERIAL_SPECS[type].color,
    }));
  }

  computePhysics(roverDryKg = 600): CargoPhysics {
    const cols = this.cols;
    const rows = this.rows;

    let totalCargoKg = 0;
    let sumLong = 0;
    let sumLat = 0;
    let sumZ = 0;
    let momentSum = 0;
    let strappedCount = 0;
    let unstrappedTopCount = 0;

    for (const item of this.items) {
      if (item.deckX < 0 || item.deckY < 0) continue;
      const cx = item.deckX + item.gridW * 0.5 + (item.slideX ?? 0);
      const cy = item.deckY + item.gridH * 0.5 + (item.slideY ?? 0);
      const normLat = (cx / cols) * 2 - 1;
      // Cargo bed sits behind the cab, so bed center is ~0.22 behind chassis center!
      const normLong = 1 - (cy / rows) * 2 - 0.22;
      const heightUnit = item.deckZ + 0.45; // 0.45 floor -> 1.45 mid -> 2.45 top

      totalCargoKg += item.massKg;
      sumLong += normLong * item.massKg;
      sumLat += normLat * item.massKg;
      sumZ += heightUnit * item.massKg;
      momentSum += item.massKg * (normLat * normLat + normLong * normLong + item.deckZ * 0.25);

      if (item.strapped) strappedCount++;
      else if (item.deckZ > 0) unstrappedTopCount++;
    }

    const attMass = ATTACHMENT_SPECS[this.equippedAttachment].massKg;
    if (attMass > 0) {
      sumLong += 1.35 * attMass;
      momentSum += attMass * (1.35 * 1.35);
    }

    const totalMassKg = roverDryKg + totalCargoKg + attMass;
    const massRatio = totalMassKg / roverDryKg;
    const cgLong = totalCargoKg + attMass > 0 ? sumLong / totalMassKg : 0;
    const cgLat = totalCargoKg > 0 ? sumLat / totalMassKg : 0;
    const cgZ = totalCargoKg > 0 ? (sumZ / totalMassKg) * 1.35 : 0;

    const frontWeightPct = Math.round(50 + cgLong * 42);
    const leftWeightPct = Math.round(50 - cgLat * 42);
    const inertiaFactor = 1 + (momentSum / roverDryKg) * 0.55;

    return {
      totalCargoKg,
      roverDryKg,
      totalMassKg,
      massRatio,
      cgLong,
      cgLat,
      cgZ,
      frontWeightPct: Math.max(15, Math.min(85, frontWeightPct)),
      leftWeightPct: Math.max(15, Math.min(85, leftWeightPct)),
      inertiaFactor,
      strappedCount,
      unstrappedTopCount,
    };
  }

  /**
   * Simulate 3D cargo inertia, strap tension/snapping, and cascading top-down fall-off
   * driven directly by the chassis's real integrated acceleration (aLong, aLat).
   */
  stepInertia(
    aLong: number,
    aLat: number,
    boulderImpact: number,
    dt: number,
    hooks: {
      onDrop: (item: DeckItem, sx: number, sy: number, svx: number, svy: number) => void;
      onStrapSnap: () => void;
    }
  ): { droppedCount: number } {
    const impactKick = boulderImpact > 35 ? boulderImpact * 2.4 : 0;
    const inertX = -aLat + (impactKick > 0 ? (Math.random() - 0.5) * impactKick : 0);
    const inertY = aLong + impactKick;

    const ordered = [...this.items].sort((a, b) => b.deckZ - a.deckZ);
    let droppedCount = 0;

    for (const item of ordered) {
      if (item.deckX < 0 || item.deckY < 0) continue;
      let sx = item.slideX ?? 0;
      let sy = item.slideY ?? 0;
      let svx = item.slideVx ?? 0;
      let svy = item.slideVy ?? 0;

      if (this.hasStackedDependents(item.id)) {
        sx *= Math.max(0, 1 - 10 * dt);
        sy *= Math.max(0, 1 - 10 * dt);
        svx = 0;
        svy = 0;
        item.slideX = sx;
        item.slideY = sy;
        item.slideVx = svx;
        item.slideVy = svy;
        continue;
      }

      if (item.strapped) {
        const gMag = Math.hypot(aLong, aLat) / 340;
        const heightLeverage = 1 + item.deckZ * 0.45;
        const massLoad = item.massKg / 120;
        const impactG = boulderImpact > 35 ? boulderImpact / 55 : 0;
        const instStress = (gMag * massLoad * heightLeverage + impactG * heightLeverage * 0.55) / 2.25;
        const prevStress = item.strapStress ?? 0;
        const stress = prevStress + (instStress - prevStress) * Math.min(1, dt * 16);
        item.strapStress = stress;

        if (stress >= 1.0 || instStress >= 1.15) {
          item.strapped = false;
          item.strapStress = 0;
          hooks.onStrapSnap();
        } else {
          const strapSpring = 92;
          const strapDamp = 14;
          svx += (inertX * 0.0028 * heightLeverage - strapSpring * sx - strapDamp * svx) * dt;
          svy += (inertY * 0.0028 * heightLeverage - strapSpring * sy - strapDamp * svy) * dt;
          sx = Math.max(-0.24, Math.min(0.24, sx + svx * dt));
          sy = Math.max(-0.24, Math.min(0.24, sy + svy * dt));
          item.slideX = sx;
          item.slideY = sy;
          item.slideVx = svx;
          item.slideVy = svy;
          continue;
        }
      }

      if (item.deckZ === 0) {
        const fric = 95;
        const mag = Math.hypot(inertX, inertY);
        if (mag > fric) {
          const excess = (mag - fric) / mag;
          svx += inertX * excess * 0.006 * dt;
          svy += inertY * excess * 0.006 * dt;
        }
        svx *= Math.max(0, 1 - 8 * dt);
        svy *= Math.max(0, 1 - 8 * dt);
        sx = Math.max(-0.16, Math.min(0.16, sx + svx * dt));
        sy = Math.max(-0.16, Math.min(0.16, sy + svy * dt));
        if (boulderImpact > 145) {
          const idx = this.items.findIndex((d) => d.id === item.id);
          if (idx !== -1) this.items.splice(idx, 1);
          hooks.onDrop(item, sx, sy, 2.5, -3.5);
          droppedCount++;
          continue;
        }
      } else {
        const heightLeverage = 1 + item.deckZ * 0.35;
        const fricThreshold = item.deckZ >= 2 ? 75 : 105;
        const mag = Math.hypot(inertX, inertY);
        if (mag > fricThreshold) {
          const excess = (mag - fricThreshold) / mag;
          svx += inertX * excess * 0.011 * heightLeverage * dt;
          svy += inertY * excess * 0.011 * heightLeverage * dt;
        } else {
          svx *= Math.max(0, 1 - 6.5 * dt);
          svy *= Math.max(0, 1 - 6.5 * dt);
        }

        if (boulderImpact > 45) {
          const shock = (boulderImpact / 95) * heightLeverage;
          const dirX = (Math.random() - 0.5) * 2.2;
          const dirY = -0.8 + (Math.random() - 0.5) * 1.4;
          sx += dirX * shock * 0.45;
          sy += dirY * shock * 0.45;
          svx += dirX * shock * 2.5;
          svy += dirY * shock * 2.5;
        }

        sx += svx * dt;
        sy += svy * dt;

        const edgeLimit = item.deckZ >= 2 ? 0.56 : 0.68;
        if (Math.hypot(sx, sy) > edgeLimit) {
          const idx = this.items.findIndex((d) => d.id === item.id);
          if (idx !== -1) this.items.splice(idx, 1);
          hooks.onDrop(item, sx, sy, svx, svy);
          droppedCount++;
          continue;
        }
      }

      item.slideX = sx;
      item.slideY = sy;
      item.slideVx = svx;
      item.slideVy = svy;
    }

    return { droppedCount };
  }
}
