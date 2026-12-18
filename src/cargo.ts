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

  configureDeck(cols: number, rows: number) {
    this.baseCols = Math.max(2, cols);
    this.baseRows = Math.max(2, rows);
  }

  get cols(): number {
    return this.baseCols;
  }

  getRows(cargoUpgradeLevel: number): number {
    return this.baseRows + cargoUpgradeLevel;
  }

  getUsedSlots(): number {
    return this.items.reduce((sum, item) => sum + item.gridW * item.gridH, 0);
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

  canPlace(
    x: number,
    y: number,
    w: number,
    h: number,
    rows: number,
    ignoreId?: string
  ): boolean {
    if (x < 0 || y < 0 || x + w > this.cols || y + h > rows) return false;
    for (const item of this.items) {
      if (item.id === ignoreId || item.deckX < 0) continue;
      const overlapX = x < item.deckX + item.gridW && x + w > item.deckX;
      const overlapY = y < item.deckY + item.gridH && y + h > item.deckY;
      if (overlapX && overlapY) return false;
    }
    return true;
  }

  findOpenSpot(
    w: number,
    h: number,
    rows: number,
    ignoreId?: string
  ): { x: number; y: number; w: number; h: number } | null {
    const orientations: [number, number][] = w === h ? [[w, h]] : [[w, h], [h, w]];
    const cxTarget = this.cols / 2;
    const cyTarget = rows / 2;

    let best: { x: number; y: number; w: number; h: number; score: number } | null = null;
    for (const [ow, oh] of orientations) {
      for (let y = 0; y <= rows - oh; y++) {
        for (let x = 0; x <= this.cols - ow; x++) {
          if (this.canPlace(x, y, ow, oh, rows, ignoreId)) {
            const dist = Math.hypot(x + ow / 2 - cxTarget, y + oh / 2 - cyTarget);
            if (!best || dist < best.score) {
              best = { x, y, w: ow, h: oh, score: dist };
            }
          }
        }
      }
    }
    return best ? { x: best.x, y: best.y, w: best.w, h: best.h } : null;
  }

  addMaterial(type: MaterialType, rows: number): boolean {
    const spec = MATERIAL_SPECS[type];
    const spot = this.findOpenSpot(spec.gridW, spec.gridH, rows);
    if (!spot) return false;
    this.items.push({
      id: `deck-${this.nextId++}`,
      kind: 'material',
      title: spec.name,
      materialType: type,
      massKg: spec.massKg,
      gridW: spot.w,
      gridH: spot.h,
      deckX: spot.x,
      deckY: spot.y,
      color: spec.color,
    });
    return true;
  }

  consumeMaterial(type: MaterialType): boolean {
    const idx = this.items.findIndex(
      (d) => d.kind === 'material' && d.materialType === type
    );
    if (idx === -1) return false;
    this.items.splice(idx, 1);
    return true;
  }

  addContractItem(c: Contract, destCode: string | undefined, rows: number): boolean {
    const spot = this.findOpenSpot(c.gridW, c.gridH, rows);
    if (!spot) return false;
    this.items.push({
      id: `deck-${this.nextId++}`,
      kind: 'contract',
      title: c.title,
      contractId: c.id,
      massKg: c.massKg,
      gridW: spot.w,
      gridH: spot.h,
      deckX: spot.x,
      deckY: spot.y,
      color: c.color,
      destCode,
    });
    return true;
  }

  removeContracts(deliveredIds: Set<string>) {
    this.items = this.items.filter(
      (d) => !(d.kind === 'contract' && d.contractId && deliveredIds.has(d.contractId))
    );
  }

  moveItem(
    itemId: string,
    x: number,
    y: number,
    w: number,
    h: number,
    rows: number
  ): boolean {
    const item = this.items.find((d) => d.id === itemId);
    if (!item) return false;
    if (!this.canPlace(x, y, w, h, rows, itemId)) return false;
    item.deckX = x;
    item.deckY = y;
    item.gridW = w;
    item.gridH = h;
    return true;
  }

  autoBalance(rows: number) {
    const sorted = [...this.items].sort((a, b) => b.massKg - a.massKg);
    for (const item of sorted) {
      item.deckX = -1;
      item.deckY = -1;
    }
    for (const item of sorted) {
      const spot = this.findOpenSpot(item.gridW, item.gridH, rows, item.id);
      if (spot) {
        item.deckX = spot.x;
        item.deckY = spot.y;
        item.gridW = spot.w;
        item.gridH = spot.h;
      }
    }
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

  computePhysics(rows: number, roverDryKg = 600): CargoPhysics {
    const cols = this.cols;

    let totalCargoKg = 0;
    let sumLong = 0;
    let sumLat = 0;
    let momentSum = 0;

    for (const item of this.items) {
      if (item.deckX < 0 || item.deckY < 0) continue;
      const cx = item.deckX + item.gridW * 0.5;
      const cy = item.deckY + item.gridH * 0.5;
      const normLat = (cx / cols) * 2 - 1;
      const normLong = 1 - (cy / rows) * 2;

      totalCargoKg += item.massKg;
      sumLong += normLong * item.massKg;
      sumLat += normLat * item.massKg;
      momentSum += item.massKg * (normLat * normLat + normLong * normLong);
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
      frontWeightPct: Math.max(15, Math.min(85, frontWeightPct)),
      leftWeightPct: Math.max(15, Math.min(85, leftWeightPct)),
      inertiaFactor,
    };
  }
}
