import { SoundEngine } from '../audio';
import { Game } from '../game';
import { ATTACHMENT_SPECS, FrontAttachment } from '../types';
import { DeckEditorView } from './deckView';

export class CargoModalUI {
  private modal = document.getElementById('cargo-modal')!;
  private kickerEl = document.getElementById('cargo-modal-kicker')!;
  private telemetryEl = document.getElementById('cargo-telemetry')!;
  private deckView: DeckEditorView;

  isOpen = false;

  constructor(private game: Game, sound: SoundEngine) {
    this.deckView = new DeckEditorView(
      game,
      sound,
      {
        gridEl: document.getElementById('cargo-grid')!,
        hintEl: document.getElementById('deck-hint')!,
      },
      () => this.render()
    );

    document.getElementById('btn-rotate-crate')!.onclick = () => this.rotateHeld();
    document.getElementById('btn-auto-balance')!.onclick = () => {
      this.deckView.clearHeld();
      this.game.autoBalanceDeck();
      this.render();
    };
    document.getElementById('btn-strap-all')!.onclick = () => {
      this.game.strapAllTopCargo();
      this.render();
    };
  }

  open() {
    this.isOpen = true;
    this.deckView.reset();
    this.game.paused = true;
    this.modal.classList.remove('hidden');
    this.render();
  }

  close() {
    this.isOpen = false;
    this.deckView.clearHeld();
    this.modal.classList.add('hidden');
  }

  cancelHeld(): boolean {
    return this.deckView.cancelHeld();
  }

  rotateHeld() {
    this.deckView.rotateHeld();
  }

  render() {
    this.kickerEl.textContent = `${this.game.rover.spec.name.toUpperCase()} (${this.game.rover.spec.drivetrainTag}) // LOADOUT, WEIGHT & BALANCE`;
    this.deckView.render();

    const phys = this.game.getCargoPhysics();
    const fbNote =
      phys.frontWeightPct > 56
        ? 'FRONT-HEAVY: Crisp braking & turn-in, tail slides easier.'
        : phys.frontWeightPct < 44
        ? 'REAR-HEAVY: Strong uphill bite, front pushes wide in turns.'
        : 'BALANCED: Neutral front/rear axle traction.';

    const cgHeightPct = Math.min(100, Math.round((phys.cgZ / 1.2) * 100));
    const stabilityTag =
      phys.unstrappedTopCount > 0
        ? `⚠ ${phys.unstrappedTopCount} UNSECURED TOP CRATE${phys.unstrappedTopCount > 1 ? 'S' : ''}!`
        : phys.cgZ > 0.72
        ? 'HIGH CG: Slow down in sharp corners!'
        : 'LOW & SECURE: Stable roll geometry.';

    const lrPipPct = Math.max(8, Math.min(92, 50 + phys.cgLat * 45));
    const fbPipPct = Math.max(8, Math.min(92, 50 - phys.cgLong * 45));
    const attMass = ATTACHMENT_SPECS[this.game.equippedAttachment].massKg;
    const attOptions: FrontAttachment[] = ['none', 'grader', 'roller'];
    const equipHtml = attOptions
      .map((id) => {
        const spec = ATTACHMENT_SPECS[id];
        const eq = this.game.equippedAttachment === id;
        return `
          <button class="equip-btn ${eq ? 'equipped' : ''}" data-equip="${id}" title="${spec.desc}">
            <span>${eq ? '● ' : ''}${spec.shortName}</span>
            <span>${spec.massKg > 0 ? `+${spec.massKg}kg` : '0kg'}</span>
          </button>
        `;
      })
      .join('');

    this.telemetryEl.innerHTML = `
      <div class="tele-box">
        <div class="tele-label">FRONT EQUIPMENT MOUNT</div>
        <div class="equip-list">${equipHtml}</div>
      </div>
      <div class="tele-box">
        <div class="tele-label">3D STACK HEIGHT &amp; LASHING</div>
        <div class="tele-val">STRAPS ${this.game.deckStrappedCount} / ${this.game.deckStrapCapacity} <span style="color:${phys.cgZ > 0.7 ? 'var(--amber)' : 'var(--cyan)'};font-size:11px;">· CG-Z ${cgHeightPct}%</span></div>
        <div class="balance-track">
          <div class="balance-pip" style="left:${Math.max(8, Math.min(92, cgHeightPct))}%;background:${phys.unstrappedTopCount > 0 ? 'var(--red)' : phys.cgZ > 0.7 ? 'var(--amber)' : 'var(--cyan)'}"></div>
        </div>
        <div class="tele-sub" style="color:${phys.unstrappedTopCount > 0 ? 'var(--red)' : 'var(--text-dim)'}">${stabilityTag}</div>
      </div>
      <div class="tele-box">
        <div class="tele-label">TOTAL MASS (${this.game.rover.spec.shortName})</div>
        <div class="tele-val">${phys.totalMassKg} kg <span style="color:var(--amber);font-size:12px;">(${phys.massRatio.toFixed(2)}×)</span></div>
        <div class="tele-sub">Dry: ${phys.roverDryKg}kg · Cargo: ${phys.totalCargoKg}kg · Mount: ${attMass}kg</div>
      </div>
      <div class="tele-box">
        <div class="tele-label">FRONT / REAR &amp; L / R</div>
        <div class="tele-val">${phys.frontWeightPct}F/${100 - phys.frontWeightPct}R · ${phys.leftWeightPct}L/${100 - phys.leftWeightPct}R</div>
        <div class="balance-track">
          <div class="balance-center"></div>
          <div class="balance-pip" style="left:${fbPipPct}%"></div>
        </div>
        <div class="balance-track" style="margin-top:5px;">
          <div class="balance-center"></div>
          <div class="balance-pip" style="left:${lrPipPct}%;background:${Math.abs(phys.cgLat) > 0.12 ? 'var(--amber)' : 'var(--green)'}"></div>
        </div>
        <div class="tele-sub">${fbNote}</div>
      </div>
    `;

    this.telemetryEl
      .querySelectorAll<HTMLButtonElement>('[data-equip]')
      .forEach((btn) => {
        btn.onclick = () => {
          this.game.equipAttachment(btn.dataset.equip as FrontAttachment);
          this.render();
        };
      });
  }
}
