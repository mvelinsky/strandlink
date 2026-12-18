import { SoundEngine } from '../audio';
import { Game, ToastMessage } from '../game';
import { SURFACE_SPECS } from '../surfaces';
import { ATTACHMENT_SPECS, Bunker, MATERIAL_SPECS } from '../types';

export class HudUI {
  private staticOverlay = document.getElementById('static-overlay') as HTMLDivElement;
  private hudCredits = document.getElementById('hud-credits')!;
  private hudBatteryBar = document.getElementById('hud-battery-bar') as HTMLDivElement;
  private hudBatteryText = document.getElementById('hud-battery-text')!;
  private hudSignalBar = document.getElementById('hud-signal-bar') as HTMLDivElement;
  private hudSignalText = document.getElementById('hud-signal-text')!;
  private hudCargoBar = document.getElementById('hud-cargo-bar') as HTMLDivElement;
  private hudCargoText = document.getElementById('hud-cargo-text')!;
  private hudTerrain = document.getElementById('hud-terrain')!;

  private manifestCount = document.getElementById('manifest-count')!;
  private manifestList = document.getElementById('manifest-list')!;
  private dockPrompt = document.getElementById('dock-prompt')!;
  private dockPromptName = document.getElementById('dock-prompt-name')!;
  private roadPrompt = document.getElementById('road-prompt')!;
  private roadPromptText = document.getElementById('road-prompt-text')!;
  private btnRoadAction = document.getElementById('btn-road-action') as HTMLButtonElement;
  private deployBarEl = document.getElementById('deploy-bar')!;
  private toastContainer = document.getElementById('toast-container')!;

  private dtGearEl = document.getElementById('dt-gear')!;
  private dtSpeedEl = document.getElementById('dt-speed')!;
  private dtRpmText = document.getElementById('dt-rpm-text')!;
  private dtRpmBar = document.getElementById('dt-rpm-bar') as HTMLDivElement;
  private dtTorqueText = document.getElementById('dt-torque-text')!;
  private dtTorqueBar = document.getElementById('dt-torque-bar') as HTMLDivElement;
  private ledSpin = document.getElementById('led-spin')!;
  private ledLock = document.getElementById('led-lock')!;

  constructor(
    private game: Game,
    private sound: SoundEngine,
    private onOpenCargo: () => void
  ) {
    this.btnRoadAction.onclick = () => {
      this.sound.unlock();
      this.game.interactRoadSite();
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
    }, 3600);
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
    this.manifestCount.textContent = String(active.length);
    if (active.length === 0) {
      this.manifestList.innerHTML =
        '<div class="empty-hint">Dock at a bunker [F] to accept delivery contracts.</div>';
      return;
    }

    this.manifestList.innerHTML = active
      .map((c) => {
        const dest = this.game.world.bunkers.find((b) => b.id === c.toId);
        const flags = [
          c.fragile ? 'FRAGILE' : '',
          c.waterSensitive ? 'NO-WATER' : '',
        ]
          .filter(Boolean)
          .join(' · ');
        return `
          <div class="manifest-item">
            <div class="manifest-item-top">
              <span>${c.title}</span>
              <span style="color: var(--amber)">$${c.payout}</span>
            </div>
            <div class="manifest-dest">→ ${dest ? dest.name : c.toId}</div>
            <div class="manifest-meta">
              <span>COND ${Math.round(c.condition)}% · ${c.massKg}kg (${c.gridW}×${c.gridH})</span>
              <span>${flags}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  renderDynamicBar() {
    const shortcuts = this.game.getDynamicShortcuts();
    let html = '';

    if (shortcuts.length === 0) {
      html += `<div class="bar-empty-msg">NO KITS ON DECK — LOAD AT BUNKER [F]</div>`;
    } else {
      shortcuts.forEach((sc, idx) => {
        const isActive =
          this.game.blueprint.active && this.game.blueprint.type === sc.type;
        html += `
          <button class="deploy-btn ${isActive ? 'active' : ''}" data-slot="${idx}" title="Key ${idx + 1} — ${MATERIAL_SPECS[sc.type].name}">
            <span class="key-hint">${idx + 1}</span>
            <span class="kit-name" style="color:${sc.color}">${sc.name}</span>
            <span class="kit-count">×${sc.count}</span>
          </button>
        `;
      });
    }

    const roadActive =
      this.game.blueprint.active && this.game.blueprint.type === 'road';
    const att = ATTACHMENT_SPECS[this.game.equippedAttachment];

    html += `
      <div class="bar-divider"></div>
      <button class="deploy-btn ${roadActive ? 'active' : ''}" id="btn-survey-road" title="Key V — Stake Multi-Stage Road Survey">
        <span class="key-hint">V</span>
        <span class="kit-name">SURVEY</span>
        <span class="kit-count" style="font-size:10px;color:var(--text-dim)">ROAD</span>
      </button>
      <button class="deploy-btn" id="btn-front-mount" title="Key TAB — Swap Front Equipment &amp; Manage Cargo">
        <span class="key-hint">TAB</span>
        <span class="kit-name">MOUNT</span>
        <span class="kit-count" style="font-size:10px;color:var(--amber)">${att.shortName}</span>
      </button>
    `;

    this.deployBarEl.innerHTML = html;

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

    const batPct = Math.round((r.battery / r.maxBattery) * 100);
    this.hudBatteryBar.style.width = `${batPct}%`;
    this.hudBatteryBar.style.background =
      batPct < 20 ? 'var(--red)' : batPct < 45 ? 'var(--amber)' : 'var(--green)';
    this.hudBatteryText.textContent = r.isCharging
      ? `${Math.round(r.battery)}L ⛽ REFUEL`
      : `${Math.round(r.battery)} / ${r.maxBattery}L`;

    const sigPct = Math.round(r.signal * 100);
    this.hudSignalBar.style.width = `${sigPct}%`;
    this.hudSignalBar.style.background =
      sigPct < 25 ? 'var(--red)' : sigPct < 55 ? 'var(--amber)' : 'var(--cyan)';
    this.hudSignalText.textContent =
      sigPct < 10 ? 'LOST' : sigPct < 35 ? 'WEAK' : sigPct < 75 ? 'FAIR' : 'STRONG';

    this.staticOverlay.style.opacity =
      r.signal < 0.35 ? String(((0.35 - r.signal) / 0.35) * 0.75) : '0';

    const phys = this.game.getCargoPhysics();
    const cargoPct = Math.min(
      100,
      (this.game.usedCargoSlots / this.game.maxCargoSlots) * 100
    );
    this.hudCargoBar.style.width = `${cargoPct}%`;
    const balanceTag =
      Math.abs(phys.cgLat) > 0.14
        ? phys.cgLat > 0
          ? 'PULL R'
          : 'PULL L'
        : phys.totalCargoKg > 0
        ? `${phys.frontWeightPct}F/${100 - phys.frontWeightPct}R`
        : 'EMPTY';
    this.hudCargoText.textContent = `${phys.totalCargoKg} kg · ${balanceTag}`;

    const wear = this.game.world.getWearAt(r.x, r.y);
    const rut = this.game.world.getRutAt(r.x, r.y);
    this.hudTerrain.textContent =
      r.terrain === 'mud' && rut > 0.4
        ? 'CHURNED MUD (!!)'
        : r.terrain === 'dirt' && rut > 0.4
        ? 'RUTTED DIRT (-)'
        : r.terrain === 'sand' && rut > 0.4
        ? 'CHURNED SAND (-)'
        : r.terrain === 'dirt' && wear > 0.55
        ? 'BEATEN TRAIL (+)'
        : SURFACE_SPECS[r.terrain]?.label || r.terrain.toUpperCase();

    // Drivetrain / Gearbox / Tachometer Cluster
    const gearLabel = r.gear === -1 ? 'R' : r.gear === 0 ? 'N' : String(r.gear);
    this.dtGearEl.textContent = gearLabel;
    this.dtGearEl.className = `dt-gear ${
      r.gear === -1 ? 'rev' : r.gear === 0 ? 'neu' : ''
    }`;

    this.dtSpeedEl.textContent = String(Math.round(r.speed * 0.36));

    const rpmPct = Math.min(100, (r.rpm / r.redlineRpm) * 100);
    this.dtRpmBar.style.width = `${rpmPct}%`;
    this.dtRpmBar.style.background =
      rpmPct > 84 ? 'var(--red)' : rpmPct > 65 ? 'var(--amber)' : 'var(--cyan)';
    this.dtRpmText.textContent = String(Math.round(r.rpm));

    const tqPct = Math.round(r.torquePct * 100);
    this.dtTorqueBar.style.width = `${tqPct}%`;
    this.dtTorqueText.textContent = `${tqPct}%`;

    this.ledSpin.classList.toggle('spin-on', r.wheelsSpinning);
    this.ledLock.classList.toggle('lock-on', r.wheelsLocked);

    // Road site material prompt
    const site = this.game.nearActionRoadSite;
    if (site && !this.game.activeBuild) {
      const isGravel = site.stage === 'needs_gravel';
      const hasMat =
        this.game.getMaterialCount(isGravel ? 'gravel' : 'cement') > 0;
      this.roadPromptText.textContent = isGravel
        ? hasMat
          ? `ROAD SITE // GRAVEL ${site.gravelDelivered}/${site.gravelRequired}`
          : `ROAD SITE // GRAVEL ${site.gravelDelivered}/${site.gravelRequired} (NEED GRAVEL ON DECK)`
        : hasMat
        ? `ROAD SITE // CEMENT ${site.cementDelivered}/${site.cementRequired}`
        : `ROAD SITE // NEED CEMENT DRUM ON DECK`;
      this.btnRoadAction.textContent = isGravel
        ? 'DUMP GRAVEL [B]'
        : 'POUR CEMENT [B]';
      this.btnRoadAction.disabled = !hasMat;
      this.roadPrompt.classList.remove('hidden');
    } else {
      this.roadPrompt.classList.add('hidden');
    }
  }
}
