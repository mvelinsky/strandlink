import { SoundEngine } from '../audio';
import { Game } from '../game';
import { Bunker, MATERIAL_SPECS, MaterialType } from '../types';
import { DeckEditorView } from './deckView';

type BunkerTab = 'contracts' | 'fabricate' | 'network';

export class BunkerModalUI {
  private modal = document.getElementById('bunker-modal')!;
  private windowEl = this.modal.querySelector('.modal-window') as HTMLDivElement;
  private titleEl = document.getElementById('modal-bunker-name')!;
  private creditsEl = document.getElementById('modal-credits')!;
  private bodyEl = document.getElementById('modal-body')!;

  openBunker: Bunker | null = null;
  private activeTab: BunkerTab = 'contracts';
  private deckView: DeckEditorView | null = null;

  constructor(private game: Game, private sound: SoundEngine) {
    document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.activeTab = btn.dataset.tab as BunkerTab;
        this.deckView?.clearHeld();
        this.renderBody();
      };
    });
  }

  open(bunker: Bunker) {
    this.openBunker = bunker;
    this.game.paused = true;
    this.game.ensureContractsForBunker(bunker.id);
    this.titleEl.textContent = `${bunker.name}  (LVL ${bunker.level})`;
    this.modal.classList.remove('hidden');
    this.deckView?.reset();
    this.renderBody();
  }

  close() {
    this.openBunker = null;
    this.deckView?.clearHeld();
    this.modal.classList.add('hidden');
  }

  cancelHeld(): boolean {
    return this.deckView?.cancelHeld() ?? false;
  }

  rotateHeld() {
    this.deckView?.rotateHeld();
  }

  renderBody() {
    if (!this.openBunker) return;
    this.creditsEl.textContent = `$${this.game.credits}`;

    const isShopTab = this.activeTab === 'contracts' || this.activeTab === 'fabricate';
    this.windowEl.classList.toggle('bunker-split-window', isShopTab);

    if (this.activeTab === 'network') {
      this.deckView?.clearHeld();
      this.deckView = null;
      this.renderNetworkTab();
      return;
    }

    // Build split screen: Left = Buy/Accept List, Right = Live 3D Cargo Deck!
    const phys = this.game.getCargoPhysics();
    const cgHeightPct = Math.min(100, Math.round((phys.cgZ / 1.2) * 100));

    this.bodyEl.innerHTML = `
      <div class="bunker-split-layout">
        <div class="bunker-shop-col" id="bunker-shop-col"></div>
        <div class="bunker-deck-col">
          <div class="bunker-deck-head">
            <span>3D CARGO DECK (${this.game.rover.spec.shortName})</span>
            <div class="bunker-deck-btns">
              <button class="icon-btn" id="bunker-strap-btn">STRAP TOP</button>
              <button class="icon-btn" id="bunker-rot-btn">ROT [R]</button>
              <button class="icon-btn" id="bunker-pack-btn">AUTO-PACK</button>
            </div>
          </div>
          <div class="deck-stage compact-stage">
            <div id="bunker-cargo-grid" class="cargo-iso-wrap"></div>
            <div class="deck-hint" id="bunker-deck-hint"></div>
          </div>
          <div class="bunker-deck-stats">
            <span>MASS <strong>${phys.totalMassKg}kg</strong></span>
            <span>SPLIT <strong>${phys.frontWeightPct}F/${100 - phys.frontWeightPct}R</strong></span>
            <span>STRAPS <strong>${this.game.deckStrappedCount}/${this.game.deckStrapCapacity}</strong></span>
            <span style="color:${phys.unstrappedTopCount > 0 ? 'var(--red)' : 'var(--cyan)'}">CG-Z <strong>${cgHeightPct}%</strong></span>
          </div>
        </div>
      </div>
    `;

    this.deckView = new DeckEditorView(
      this.game,
      this.sound,
      {
        gridEl: document.getElementById('bunker-cargo-grid')!,
        hintEl: document.getElementById('bunker-deck-hint')!,
        compact: true,
      },
      () => this.renderBody()
    );

    document.getElementById('bunker-strap-btn')!.onclick = () => {
      this.game.strapAllTopCargo();
      this.renderBody();
    };
    document.getElementById('bunker-rot-btn')!.onclick = () => {
      this.deckView?.rotateHeld();
    };
    document.getElementById('bunker-pack-btn')!.onclick = () => {
      this.deckView?.clearHeld();
      this.game.autoBalanceDeck();
      this.renderBody();
    };

    const shopCol = document.getElementById('bunker-shop-col')!;
    if (this.activeTab === 'contracts') {
      this.renderContractsShop(shopCol);
    } else {
      this.renderMaterialsShop(shopCol);
    }
    this.deckView.render();
  }

  private renderContractsShop(shopCol: HTMLElement) {
    const available = this.game.contracts.filter(
      (c) => !c.accepted && c.fromId === this.openBunker!.id
    );
    if (available.length === 0) {
      shopCol.innerHTML =
        '<div class="empty-hint">No open contracts here right now. Complete deliveries to generate more!</div>';
      return;
    }

    shopCol.innerHTML = available
      .map((c) => {
        const dest = this.game.world.bunkers.find((b) => b.id === c.toId)!;
        const distM = Math.round(
          Math.hypot(dest.x - this.openBunker!.x, dest.y - this.openBunker!.y) / 4
        );
        return `
          <div class="card-row draggable-shop-card" data-drag-contract="${c.id}" style="border-left: 3px solid ${c.color};">
            <div class="card-info">
              <div class="card-title">
                <span>${c.title}</span>
                <span class="tag amber">$${c.payout}</span>
              </div>
              <div class="card-desc">→ <strong>${dest.name}</strong> (${distM}m) · Drag onto 3D stack →</div>
              <div class="card-tags">
                <span class="tag">${c.massKg} KG</span>
                <span class="tag">${c.gridW}×${c.gridH}</span>
                ${!dest.connected ? '<span class="tag cyan">PIONEER</span>' : ''}
                ${c.fragile ? '<span class="tag red">FRAGILE</span>' : ''}
                ${c.waterSensitive ? '<span class="tag cyan">NO-WATER</span>' : ''}
              </div>
            </div>
            <button class="primary-btn" data-accept="${c.id}">LOAD</button>
          </div>
        `;
      })
      .join('');

    shopCol.querySelectorAll<HTMLButtonElement>('[data-accept]').forEach((btn) => {
      btn.onmousedown = (ev) => ev.stopPropagation();
      btn.onclick = () => {
        this.game.acceptContract(btn.dataset.accept!);
        this.renderBody();
      };
    });

    shopCol.querySelectorAll<HTMLDivElement>('[data-drag-contract]').forEach((card) => {
      card.onmousedown = (ev) => {
        if (ev.button !== 0) return;
        const c = available.find((x) => x.id === card.dataset.dragContract);
        if (!c || !this.deckView) return;
        ev.preventDefault();
        this.deckView.startShopDrag(
          {
            kind: 'contract',
            contractId: c.id,
            title: c.title,
            massKg: c.massKg,
            w: c.gridW,
            h: c.gridH,
            color: c.color,
          },
          ev.clientX,
          ev.clientY
        );
      };
    });
  }

  private renderMaterialsShop(shopCol: HTMLElement) {
    const matList: MaterialType[] = ['gravel', 'cement', 'bridge', 'relay', 'charger', 'anchor'];
    shopCol.innerHTML = matList
      .map((type) => {
        const spec = MATERIAL_SPECS[type];
        const count = this.game.getMaterialCount(type);
        const canAfford = this.game.credits >= spec.cost;
        return `
          <div class="card-row draggable-shop-card" data-drag-mat="${type}" style="border-left: 3px solid ${spec.color};">
            <div class="card-info">
              <div class="card-title">
                <span>${spec.name}</span>
                <span class="tag cyan">×${count}</span>
                <span class="tag">${spec.massKg} KG</span>
                <span class="tag">${spec.gridW}×${spec.gridH}</span>
              </div>
              <div class="card-desc">${spec.desc}</div>
            </div>
            <button class="primary-btn" data-buy-mat="${type}" ${canAfford ? '' : 'disabled'}>
              $${spec.cost}
            </button>
          </div>
        `;
      })
      .join('');

    shopCol.querySelectorAll<HTMLButtonElement>('[data-buy-mat]').forEach((btn) => {
      btn.onmousedown = (ev) => ev.stopPropagation();
      btn.onclick = () => {
        this.game.buyMaterial(btn.dataset.buyMat as MaterialType);
        this.renderBody();
      };
    });

    shopCol.querySelectorAll<HTMLDivElement>('[data-drag-mat]').forEach((card) => {
      card.onmousedown = (ev) => {
        if (ev.button !== 0) return;
        const type = card.dataset.dragMat as MaterialType;
        const spec = MATERIAL_SPECS[type];
        if (!spec || this.game.credits < spec.cost || !this.deckView) return;
        ev.preventDefault();
        this.deckView.startShopDrag(
          {
            kind: 'material',
            materialType: type,
            title: spec.shortName,
            massKg: spec.massKg,
            w: spec.gridW,
            h: spec.gridH,
            color: spec.color,
          },
          ev.clientX,
          ev.clientY
        );
      };
    });
  }

  private renderNetworkTab() {
    const connected = this.game.world.bunkers.filter((b) => b.connected);
    const others = connected.filter((b) => b.id !== this.openBunker!.id);

    let html = `
      <div class="card-desc" style="margin-bottom: 6px;">
        Deploy autonomous <strong>Auto-Mule Drones ($220)</strong> between connected bunkers. They physically drive your routes, speed up on your roads &amp; bridges, and earn passive credits every trip!
      </div>
    `;

    if (others.length === 0) {
      html += `
        <div class="empty-hint">
          Link at least one other outpost to the Strand Network first (extend Relay Towers and drive into an offline bunker).
        </div>
      `;
    } else {
      for (const dest of others) {
        const dist = Math.hypot(
          dest.x - this.openBunker!.x,
          dest.y - this.openBunker!.y
        );
        const payout = Math.round(32 + dist * 0.025);
        const activeCount = this.game.autoMules.filter(
          (m) =>
            (m.fromId === this.openBunker!.id && m.toId === dest.id) ||
            (m.toId === this.openBunker!.id && m.fromId === dest.id)
        ).length;
        const canAfford = this.game.credits >= 220;

        html += `
          <div class="card-row">
            <div class="card-info">
              <div class="card-title">
                <span>Route: ${this.openBunker!.code} ⇄ ${dest.code}</span>
                <span class="tag green">+$${payout} / TRIP</span>
                <span class="tag cyan">ACTIVE: ${activeCount}</span>
              </div>
              <div class="card-desc">Autonomous courier between ${this.openBunker!.name} and ${dest.name}.</div>
            </div>
            <button class="primary-btn" data-mule="${dest.id}" ${canAfford ? '' : 'disabled'}>
              DEPLOY $220
            </button>
          </div>
        `;
      }
    }

    this.bodyEl.innerHTML = html;
    this.bodyEl
      .querySelectorAll<HTMLButtonElement>('[data-mule]')
      .forEach((btn) => {
        btn.onclick = () => {
          this.game.buyAutoMule(this.openBunker!.id, btn.dataset.mule!);
          this.renderBody();
        };
      });
  }
}
