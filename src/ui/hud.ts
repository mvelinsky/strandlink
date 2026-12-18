import { SoundEngine } from '../audio';
import { Game, ToastMessage } from '../game';
import { ATTACHMENT_SPECS, Bunker, MATERIAL_SPECS, MaterialType } from '../types';

const TACH_SEGMENTS = 18;

function getMaterialSvg(type: MaterialType): string {
  switch (type) {
    case 'bridge':
      return `<svg viewBox="0 0 22 22" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <line x1="2" y1="11" x2="20" y2="11" stroke-width="2.2"/>
        <rect x="4" y="11" width="4" height="4" rx="1" fill="currentColor" fill-opacity="0.25"/>
        <rect x="14" y="11" width="4" height="4" rx="1" fill="currentColor" fill-opacity="0.25"/>
        <path d="M2 17.5c2-1 4-1 6 0s4 1 6 0 4-1 6 0" opacity="0.65"/>
      </svg>`;
    case 'gravel':
      return `<svg viewBox="0 0 22 22" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
        <path d="M3 16.5L8 8.5l4 3.2 3.5-4.2L19 16.5z" fill="currentColor" fill-opacity="0.22"/>
        <circle cx="8.5" cy="14" r="1" fill="currentColor"/>
        <circle cx="13.5" cy="14" r="1" fill="currentColor"/>
        <circle cx="11.5" cy="11.5" r="0.8" fill="currentColor"/>
      </svg>`;
    case 'cement':
      return `<svg viewBox="0 0 22 22" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <rect x="6" y="4.5" width="10" height="13" rx="2" fill="currentColor" fill-opacity="0.2"/>
        <line x1="6" y1="8.5" x2="16" y2="8.5"/>
        <line x1="6" y1="13.5" x2="16" y2="13.5"/>
      </svg>`;
    case 'relay':
      return `<svg viewBox="0 0 22 22" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
        <line x1="11" y1="7" x2="11" y2="18"/>
        <line x1="7.5" y1="18" x2="14.5" y2="18"/>
        <circle cx="11" cy="6.5" r="1.4" fill="currentColor"/>
        <path d="M7.5 4.5a5 5 0 0 0 0 4"/>
        <path d="M14.5 4.5a5 5 0 0 1 0 4"/>
      </svg>`;
    case 'charger':
      return `<svg viewBox="0 0 22 22" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <polygon points="12.5 3.5 6 12 10.8 12 9.5 18.5 16 10 11.2 10" fill="currentColor" fill-opacity="0.24"/>
      </svg>`;
    case 'anchor':
      return `<svg viewBox="0 0 22 22" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="11" cy="5.5" r="2"/>
        <line x1="11" y1="7.5" x2="11" y2="17.5"/>
        <path d="M6 12.5a5 5 0 0 0 10 0"/>
      </svg>`;
  }
}

export class HudUI {
  private staticOverlay = document.getElementById('static-overlay') as HTMLDivElement;
  private hudCredits = document.getElementById('hud-credits')!;
  private podViewport = document.getElementById('btn-cargo-card')!;

  private manifestPanel = document.getElementById('hud-manifest')!;
  private manifestList = document.getElementById('manifest-list')!;
  private dockPrompt = document.getElementById('dock-prompt')!;
  private dockPromptName = document.getElementById('dock-prompt-name')!;
  private roadPrompt = document.getElementById('road-prompt')!;
  private roadPromptText = document.getElementById('road-prompt-text')!;
  private btnRoadAction = document.getElementById('btn-road-action') as HTMLButtonElement;
  private deployBarEl = document.getElementById('deploy-bar')!;
  private toastContainer = document.getElementById('toast-container')!;

  private dtGearEl = document.getElementById('dt-gear')!;
  private btnLowRange = document.getElementById('btn-low-range') as HTMLButtonElement;
  private dtSpeedEl = document.getElementById('dt-speed')!;
  private dtRpmLedsEl = document.getElementById('dt-rpm-leds')!;
  private dtTorqueBandEl = document.getElementById('dt-torque-band') as HTMLDivElement;
  private ledSpin = document.getElementById('led-spin')!;
  private ledLock = document.getElementById('led-lock')!;

  private tachSegments: HTMLSpanElement[] = [];
  private deckLoadFill: HTMLDivElement | null = null;

  constructor(
    private game: Game,
    private sound: SoundEngine,
    private onOpenCargo: () => void
  ) {
    // Build 18 discrete rally-style LED tachometer segments
    this.dtRpmLedsEl.innerHTML = '';
    for (let i = 0; i < TACH_SEGMENTS; i++) {
      const seg = document.createElement('span');
      seg.className = 'tach-seg';
      if (i >= TACH_SEGMENTS - 3) seg.classList.add('zone-red');
      else if (i >= TACH_SEGMENTS - 7) seg.classList.add('zone-amber');
      this.dtRpmLedsEl.appendChild(seg);
      this.tachSegments.push(seg);
    }

    this.btnRoadAction.onclick = () => {
      this.sound.unlock();
      this.game.interactRoadSite();
    };
    this.btnLowRange.onclick = () => {
      this.sound.unlock();
      this.game.toggleLowRange();
    };
  }

  showToast(msg: ToastMessage) {
    const el = document.createElement('div');
    el.className = `toast ${msg.tone}`;
    el.textContent = msg.text;
    this.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 3200);
  }

  setNearBunker(bunker: Bunker | null) {
    if (bunker) {
      this.dockPromptName.textContent = bunker.name;
      this.dockPrompt.classList.remove('hidden');
    } else {
      this.dockPrompt.classList.add('hidden');
    }
  }

  renderManifest() {
    const active = this.game.activeContracts;
    if (active.length === 0) {
      this.manifestPanel.classList.add('hidden');
      this.manifestList.innerHTML = '';
      return;
    }

    this.manifestPanel.classList.remove('hidden');
    this.manifestList.innerHTML = active
      .map((c) => {
        const dest = this.game.world.bunkers.find((b) => b.id === c.toId);
        const cond = Math.max(0, Math.min(100, Math.round(c.condition)));
        const condColor =
          cond < 40 ? 'var(--red)' : cond < 75 ? 'var(--amber)' : 'var(--green)';
        return `
          <div class="manifest-ticket" title="${c.title} · ${c.massKg}kg · Condition ${cond}%">
            <div class="ticket-row">
              <span class="ticket-dest">→ ${dest ? dest.name : c.toId}</span>
              <span class="ticket-pay">$${c.payout}</span>
            </div>
            <div class="ticket-cond-track">
              <div class="ticket-cond-fill" style="width:${cond}%;background:${condColor}"></div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  renderDynamicBar() {
    const shortcuts = this.game.getDynamicShortcuts();
    let html = '';

    shortcuts.forEach((sc, idx) => {
      const isActive =
        this.game.blueprint.active && this.game.blueprint.type === sc.type;
      html += `
        <button class="dock-tile ${isActive ? 'active' : ''}" data-slot="${idx}" style="--tile-accent:${sc.color}" title="[${idx + 1}] ${MATERIAL_SPECS[sc.type].name} (×${sc.count})">
          <span class="tile-key">${idx + 1}</span>
          <span class="tile-icon">${getMaterialSvg(sc.type)}</span>
          <span class="tile-badge">×${sc.count}</span>
        </button>
      `;
    });

    const roadActive =
      this.game.blueprint.active && this.game.blueprint.type === 'road';
    const att = ATTACHMENT_SPECS[this.game.equippedAttachment];
    const hasMount = this.game.equippedAttachment !== 'none';

    if (shortcuts.length > 0) {
      html += `<div class="dock-divider"></div>`;
    }

    html += `
      <button class="dock-tile ${roadActive ? 'active' : ''}" id="btn-survey-road" title="[V] Stake Multi-Stage Road">
        <span class="tile-key">V</span>
        <span class="tile-icon">
          <svg viewBox="0 0 22 22" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <line x1="7.5" y1="4" x2="3.5" y2="18"/>
            <line x1="14.5" y1="4" x2="18.5" y2="18"/>
            <line x1="11" y1="5.5" x2="11" y2="8" stroke-dasharray="2 2"/>
            <line x1="11" y1="11" x2="11" y2="16.5" stroke-dasharray="2.5 2"/>
          </svg>
        </span>
      </button>
      <button class="dock-tile deck-tile ${hasMount ? 'has-mount' : ''}" id="btn-front-mount" title="[TAB] Cargo Deck &amp; Equipment (${att.name})">
        <span class="tile-key">TAB</span>
        <span class="tile-icon">
          <svg viewBox="0 0 22 22" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
            <rect x="4" y="4" width="6" height="6" rx="1"/>
            <rect x="12" y="4" width="6" height="6" rx="1"/>
            <rect x="4" y="12" width="6" height="6" rx="1"/>
            <rect x="12" y="12" width="6" height="6" rx="1" fill="currentColor" fill-opacity="0.25"/>
          </svg>
        </span>
        ${hasMount ? `<span class="tile-mount-tag">${att.shortName}</span>` : ''}
        <div class="tile-load-track"><div class="tile-load-fill" id="deck-load-fill"></div></div>
      </button>
    `;

    this.deployBarEl.innerHTML = html;
    this.deckLoadFill = document.getElementById('deck-load-fill') as HTMLDivElement | null;

    this.deployBarEl
      .querySelectorAll<HTMLButtonElement>('[data-slot]')
      .forEach((btn) => {
        btn.onclick = () => {
          this.sound.unlock();
          this.game.useDynamicShortcut(Number(btn.dataset.slot));
          this.renderDynamicBar();
        };
      });

    const btnSurvey = document.getElementById('btn-survey-road');
    if (btnSurvey) {
      btnSurvey.onclick = () => {
        this.sound.unlock();
        this.game.toggleBlueprint('road');
        this.renderDynamicBar();
      };
    }

    const btnMount = document.getElementById('btn-front-mount');
    if (btnMount) {
      btnMount.onclick = () => {
        this.sound.unlock();
        this.onOpenCargo();
      };
    }
  }

  update() {
    const r = this.game.rover;
    this.hudCredits.textContent = `$${this.game.credits}`;

    // Diegetic CRT static overlay as signal degrades
    this.staticOverlay.style.opacity =
      r.signal < 0.35 ? String(((0.35 - r.signal) / 0.35) * 0.72) : '0';

    // Update hover tooltip with exact numbers on demand (zero screen clutter!)
    const phys = this.game.getCargoPhysics();
    this.podViewport.title = `Diesel ${Math.round(r.battery)}/${r.maxBattery}L · Signal ${Math.round(
      r.signal * 100
    )}% · Cargo ${phys.totalCargoKg}kg (${phys.frontWeightPct}F/${
      100 - phys.frontWeightPct
    }R) · Click for Cargo Deck [TAB]`;

    // Micro cargo deck fullness bar integrated into the TAB dock tile
    if (this.deckLoadFill) {
      const cargoPct = Math.min(
        100,
        (this.game.usedCargoSlots / Math.max(1, this.game.maxCargoSlots)) * 100
      );
      this.deckLoadFill.style.width = `${cargoPct}%`;
    }

    // Gear, Transfer Case & Speed
    const gearLabel =
      r.gear === -1
        ? 'R'
        : r.gear === 0
        ? 'N'
        : r.lowRange
        ? `L${r.gear}`
        : String(r.gear);
    this.dtGearEl.textContent = gearLabel;
    this.dtGearEl.className = `dt-gear ${
      r.gear === -1 || r.lowRange ? 'rev' : r.gear === 0 ? 'neu' : ''
    }`;
    this.btnLowRange.textContent = r.spec.hasLowRange ? (r.lowRange ? 'LO' : 'HI') : '2WD';
    this.btnLowRange.classList.toggle('low', r.lowRange);
    this.btnLowRange.classList.toggle('no-low', !r.spec.hasLowRange);

    this.dtSpeedEl.textContent = String(Math.round(r.speed * 0.36));

    // 18-LED Segmented Tachometer + Live Diesel Torque-Band Glow
    const rpmFrac = Math.max(0, Math.min(1, (r.rpm - 750) / (r.redlineRpm - 750)));
    const litCount = Math.max(1, Math.round(rpmFrac * TACH_SEGMENTS));
    for (let i = 0; i < TACH_SEGMENTS; i++) {
      this.tachSegments[i].classList.toggle('lit', i < litCount);
    }

    // Torque sweet-spot underline glows proportionally to active diesel torque!
    const tqGlow = Math.max(0.12, Math.min(1, r.torquePct));
    this.dtTorqueBandEl.style.opacity = tqGlow.toFixed(2);

    // Silent-when-off Spin & Lock glyphs
    this.ledSpin.classList.toggle('spin-on', r.wheelsSpinning);
    this.ledLock.classList.toggle('lock-on', r.wheelsLocked);

    // Contextual road site material prompt
    const site = this.game.nearActionRoadSite;
    if (site && !this.game.activeBuild) {
      const isGravel = site.stage === 'needs_gravel';
      const hasMat =
        this.game.getMaterialCount(isGravel ? 'gravel' : 'cement') > 0;
      this.roadPromptText.textContent = isGravel
        ? `GRAVEL ${site.gravelDelivered}/${site.gravelRequired}${hasMat ? '' : ' · NEED BAG'}`
        : `CEMENT ${site.cementDelivered}/${site.cementRequired}${hasMat ? '' : ' · NEED DRUM'}`;
      this.btnRoadAction.textContent = isGravel ? 'DUMP [B]' : 'POUR [B]';
      this.btnRoadAction.disabled = !hasMat;
      this.roadPrompt.classList.remove('hidden');
    } else {
      this.roadPrompt.classList.add('hidden');
    }
  }
}
