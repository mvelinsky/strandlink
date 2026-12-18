import { Game } from '../game';
import { Bunker, MATERIAL_SPECS, MaterialType, RoverUpgrades } from '../types';

type BunkerTab = 'contracts' | 'fabricate' | 'upgrades' | 'network';

export class BunkerModalUI {
  private modal = document.getElementById('bunker-modal')!;
  private titleEl = document.getElementById('modal-bunker-name')!;
  private creditsEl = document.getElementById('modal-credits')!;
  private bodyEl = document.getElementById('modal-body')!;

  openBunker: Bunker | null = null;
  private activeTab: BunkerTab = 'contracts';

  constructor(private game: Game) {
    document.querySelectorAll<HTMLButtonElement>('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.activeTab = btn.dataset.tab as BunkerTab;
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
    this.renderBody();
  }

  close() {
    this.openBunker = null;
    this.modal.classList.add('hidden');
  }

  renderBody() {
    if (!this.openBunker) return;
    this.creditsEl.textContent = `$${this.game.credits}`;

    if (this.activeTab === 'contracts') {
      const available = this.game.contracts.filter(
        (c) => !c.accepted && c.fromId === this.openBunker!.id
      );
      if (available.length === 0) {
        this.bodyEl.innerHTML =
          '<div class="empty-hint">No open contracts here right now. Complete deliveries to generate more!</div>';
        return;
      }

      this.bodyEl.innerHTML = available
        .map((c) => {
          const dest = this.game.world.bunkers.find((b) => b.id === c.toId)!;
          const distM = Math.round(
            Math.hypot(dest.x - this.openBunker!.x, dest.y - this.openBunker!.y) / 4
          );
          const fits = this.game.findOpenDeckSpot(c.gridW, c.gridH) !== null;
          return `
            <div class="card-row">
              <div class="card-info">
                <div class="card-title">
                  <span>${c.title}</span>
                  <span class="tag amber">$${c.payout}</span>
                </div>
                <div class="card-desc">Deliver to <strong>${dest.name}</strong> (${distM}m away)</div>
                <div class="card-tags">
                  <span class="tag">${c.massKg} KG</span>
                  <span class="tag">${c.gridW}×${c.gridH} DECK</span>
                  ${!dest.connected ? '<span class="tag cyan">PIONEER BONUS</span>' : ''}
                  ${c.fragile ? '<span class="tag red">FRAGILE</span>' : ''}
                  ${c.waterSensitive ? '<span class="tag cyan">WATER-SENSITIVE</span>' : ''}
                </div>
              </div>
              <button class="primary-btn" data-accept="${c.id}" ${fits ? '' : 'disabled'}>
                ${fits ? 'LOAD CARGO' : 'NO DECK ROOM'}
              </button>
            </div>
          `;
        })
        .join('');

      this.bodyEl
        .querySelectorAll<HTMLButtonElement>('[data-accept]')
        .forEach((btn) => {
          btn.onclick = () => {
            this.game.acceptContract(btn.dataset.accept!);
            this.renderBody();
          };
        });
      return;
    }

    if (this.activeTab === 'fabricate') {
      const matList: MaterialType[] = [
        'gravel',
        'cement',
        'bridge',
        'relay',
        'charger',
        'anchor',
      ];
      this.bodyEl.innerHTML = matList
        .map((type) => {
          const spec = MATERIAL_SPECS[type];
          const count = this.game.getMaterialCount(type);
          const fits = this.game.findOpenDeckSpot(spec.gridW, spec.gridH) !== null;
          const canAfford = this.game.credits >= spec.cost && fits;
          return `
            <div class="card-row">
              <div class="card-info">
                <div class="card-title">
                  <span>${spec.name}</span>
                  <span class="tag cyan">ON DECK: ${count}</span>
                  <span class="tag">${spec.massKg} KG</span>
                  <span class="tag">${spec.gridW}×${spec.gridH}</span>
                </div>
                <div class="card-desc">${spec.desc}</div>
              </div>
              <button class="primary-btn" data-buy-mat="${type}" ${canAfford ? '' : 'disabled'}>
                ${!fits ? 'DECK FULL' : `LOAD $${spec.cost}`}
              </button>
            </div>
          `;
        })
        .join('');

      this.bodyEl
        .querySelectorAll<HTMLButtonElement>('[data-buy-mat]')
        .forEach((btn) => {
          btn.onclick = () => {
            this.game.buyMaterial(btn.dataset.buyMat as MaterialType);
            this.renderBody();
          };
        });
      return;
    }

    if (this.activeTab === 'upgrades') {
      const items: { key: keyof RoverUpgrades; name: string; desc: string }[] = [
        {
          key: 'treads',
          name: 'All-Terrain Treads',
          desc: 'Significantly improves traction and speed in mud, sand, rivers, and steep climbs.',
        },
        {
          key: 'battery',
          name: 'Auxiliary Fuel Tank',
          desc: '+45L diesel fuel capacity per level for longer off-road hauls.',
        },
        {
          key: 'cargo',
          name: 'Expanded Cargo Rack',
          desc: '+1 deck row (+4 cells) per level so you can stack more cargo & materials.',
        },
        {
          key: 'winch',
          name: 'Heavy Torque Winch',
          desc: '+50m grapple range and stronger pulling power for brutal hills and bogs.',
        },
        {
          key: 'antenna',
          name: 'High-Gain Comms Antenna',
          desc: 'Extends rover signal reception +85m beyond relay perimeters.',
        },
      ];

      this.bodyEl.innerHTML = items
        .map((item) => {
          const lvl = this.game.upgrades[item.key];
          const maxed = lvl >= 3;
          const cost = this.game.getUpgradeCost(item.key);
          const canAfford = !maxed && this.game.credits >= cost;
          return `
            <div class="card-row">
              <div class="card-info">
                <div class="card-title">
                  <span>${item.name}</span>
                  <span class="tag green">MK.${lvl} / 3</span>
                </div>
                <div class="card-desc">${item.desc}</div>
              </div>
              <button class="primary-btn" data-upgrade="${item.key}" ${canAfford ? '' : 'disabled'}>
                ${maxed ? 'MAXED' : `INSTALL $${cost}`}
              </button>
            </div>
          `;
        })
        .join('');

      this.bodyEl
        .querySelectorAll<HTMLButtonElement>('[data-upgrade]')
        .forEach((btn) => {
          btn.onclick = () => {
            this.game.buyUpgrade(btn.dataset.upgrade as keyof RoverUpgrades);
            this.renderBody();
          };
        });
      return;
    }

    if (this.activeTab === 'network') {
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
}
