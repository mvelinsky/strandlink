import { SoundEngine } from '../audio';
import { Game } from '../game';
import { ATTACHMENT_SPECS, FrontAttachment } from '../types';

export class CargoModalUI {
  private modal = document.getElementById('cargo-modal')!;
  private gridEl = document.getElementById('cargo-grid')!;
  private telemetryEl = document.getElementById('cargo-telemetry')!;
  private hintEl = document.getElementById('deck-hint')!;

  isOpen = false;
  private heldCrate: { id: string; w: number; h: number } | null = null;
  private hoverCell: { x: number; y: number } | null = null;

  constructor(private game: Game, private sound: SoundEngine) {
    document.getElementById('btn-rotate-crate')!.onclick = () => this.rotateHeld();
    document.getElementById('btn-auto-balance')!.onclick = () => {
      this.heldCrate = null;
      this.hoverCell = null;
      this.game.autoBalanceDeck();
      this.render();
    };
  }

  open() {
    this.isOpen = true;
    this.heldCrate = null;
    this.hoverCell = null;
    this.game.paused = true;
    this.modal.classList.remove('hidden');
    this.render();
  }

  close() {
    this.isOpen = false;
    this.heldCrate = null;
    this.hoverCell = null;
    this.modal.classList.add('hidden');
  }

  cancelHeld(): boolean {
    if (!this.heldCrate) return false;
    this.heldCrate = null;
    this.hoverCell = null;
    this.render();
    return true;
  }

  rotateHeld() {
    if (!this.heldCrate) return;
    this.heldCrate = {
      id: this.heldCrate.id,
      w: this.heldCrate.h,
      h: this.heldCrate.w,
    };
    this.render();
  }

  private updatePreview() {
    const cells = this.gridEl.querySelectorAll<HTMLDivElement>('.deck-cell');
    let previewValid = false;
    if (this.heldCrate && this.hoverCell) {
      previewValid = this.game.canPlaceOnDeck(
        this.hoverCell.x,
        this.hoverCell.y,
        this.heldCrate.w,
        this.heldCrate.h,
        this.heldCrate.id
      );
    }

    cells.forEach((cell) => {
      cell.classList.remove('preview-valid', 'preview-invalid');
      if (!this.heldCrate || !this.hoverCell) return;
      const x = Number(cell.dataset.x);
      const y = Number(cell.dataset.y);
      const inFootprint =
        x >= this.hoverCell.x &&
        x < this.hoverCell.x + this.heldCrate.w &&
        y >= this.hoverCell.y &&
        y < this.hoverCell.y + this.heldCrate.h;
      if (inFootprint) {
        cell.classList.add(previewValid ? 'preview-valid' : 'preview-invalid');
      }
    });
  }

  render() {
    const cols = this.game.deckCols;
    const rows = this.game.deckRows;
    const cellPx = 64;
    const gapPx = 4;
    const padPx = 8;

    this.gridEl.style.gridTemplateColumns = `repeat(${cols}, ${cellPx}px)`;
    this.gridEl.style.gridTemplateRows = `repeat(${rows}, ${cellPx}px)`;
    this.gridEl.classList.toggle('holding', this.heldCrate !== null);
    this.gridEl.innerHTML = '';

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const cell = document.createElement('div');
        cell.className = 'deck-cell';
        cell.dataset.x = String(x);
        cell.dataset.y = String(y);

        cell.onmouseenter = () => {
          if (!this.heldCrate) return;
          this.hoverCell = { x, y };
          this.updatePreview();
        };

        cell.onmousedown = (ev) => {
          if (ev.button !== 0 || !this.heldCrate) return;
          ev.preventDefault();
          if (
            this.game.moveDeckItem(
              this.heldCrate.id,
              x,
              y,
              this.heldCrate.w,
              this.heldCrate.h
            )
          ) {
            this.heldCrate = null;
            this.hoverCell = null;
            this.render();
          } else {
            this.sound.playError();
          }
        };

        this.gridEl.appendChild(cell);
      }
    }

    this.updatePreview();

    for (const item of this.game.deckItems) {
      if (item.deckX < 0 || item.deckY < 0) continue;
      const crate = document.createElement('div');
      crate.className = 'deck-crate';
      if (this.heldCrate && this.heldCrate.id === item.id) {
        crate.classList.add('selected');
      }
      const left = padPx + item.deckX * (cellPx + gapPx);
      const top = padPx + item.deckY * (cellPx + gapPx);
      const width = item.gridW * cellPx + (item.gridW - 1) * gapPx;
      const height = item.gridH * cellPx + (item.gridH - 1) * gapPx;
      crate.style.left = `${left}px`;
      crate.style.top = `${top}px`;
      crate.style.width = `${width}px`;
      crate.style.height = `${height}px`;
      crate.style.background = item.color;

      const tag = item.kind === 'contract' ? item.destCode || 'CARGO' : 'KIT';
      crate.innerHTML = `
        <div class="crate-title">${item.title}</div>
        <div class="crate-mass">${item.massKg}kg · ${tag}</div>
      `;

      crate.onclick = (ev) => {
        ev.stopPropagation();
        if (this.heldCrate && this.heldCrate.id === item.id) {
          this.heldCrate = null;
        } else if (!this.heldCrate) {
          this.heldCrate = { id: item.id, w: item.gridW, h: item.gridH };
          this.hoverCell = { x: item.deckX, y: item.deckY };
          this.sound.playPing();
        }
        this.render();
      };

      this.gridEl.appendChild(crate);
    }

    // Live Center of Gravity (CG) marker
    const phys = this.game.getCargoPhysics();
    const innerW = cols * cellPx + (cols - 1) * gapPx;
    const innerH = rows * cellPx + (rows - 1) * gapPx;
    const cgPxX = padPx + ((phys.cgLat + 1) * 0.5) * innerW;
    const cgPxY = padPx + ((1 - phys.cgLong) * 0.5) * innerH;
    const cgEl = document.createElement('div');
    cgEl.className = 'cg-marker';
    cgEl.style.left = `${cgPxX}px`;
    cgEl.style.top = `${cgPxY}px`;
    this.gridEl.appendChild(cgEl);

    if (this.heldCrate) {
      const item = this.game.deckItems.find((d) => d.id === this.heldCrate!.id);
      this.hintEl.textContent = `MOVING: ${item?.title || 'Item'} (${this.heldCrate.w}×${this.heldCrate.h}) · [R] Rotate · Click cell to drop · [ESC] Cancel`;
    } else if (this.game.deckItems.length === 0) {
      this.hintEl.textContent = 'Deck empty. Load contracts or build kits at a bunker [F].';
    } else {
      this.hintEl.textContent = 'Click any crate/kit to move it · [R] Rotate · Balance CG for optimal handling';
    }

    const fbNote =
      phys.frontWeightPct > 56
        ? 'FRONT-HEAVY: Crisp braking & turn-in, tail slides easier.'
        : phys.frontWeightPct < 44
        ? 'REAR-HEAVY: Strong uphill bite, front pushes wide in turns.'
        : 'BALANCED: Neutral front/rear axle traction.';

    const lrNote =
      phys.leftWeightPct > 55
        ? 'PULLS LEFT: Overloaded left wheels drift & drag left.'
        : phys.leftWeightPct < 45
        ? 'PULLS RIGHT: Overloaded right wheels drift & drag right.'
        : 'CENTERED: Straight tracking under throttle & braking.';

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
        <div class="tele-sub">${ATTACHMENT_SPECS[this.game.equippedAttachment].desc}</div>
      </div>
      <div class="tele-box">
        <div class="tele-label">TOTAL VEHICLE MASS</div>
        <div class="tele-val">${phys.totalMassKg} kg <span style="color:var(--amber);font-size:12px;">(${phys.massRatio.toFixed(2)}×)</span></div>
        <div class="tele-sub">Dry: ${phys.roverDryKg}kg · Cargo: ${phys.totalCargoKg}kg · Mount: ${attMass}kg</div>
      </div>
      <div class="tele-box">
        <div class="tele-label">FRONT / REAR SPLIT</div>
        <div class="tele-val">${phys.frontWeightPct}% F · ${100 - phys.frontWeightPct}% R</div>
        <div class="balance-track">
          <div class="balance-center"></div>
          <div class="balance-pip" style="left:${fbPipPct}%"></div>
        </div>
        <div class="tele-sub">${fbNote}</div>
      </div>
      <div class="tele-box">
        <div class="tele-label">LEFT / RIGHT BALANCE</div>
        <div class="tele-val">${phys.leftWeightPct}% L · ${100 - phys.leftWeightPct}% R</div>
        <div class="balance-track">
          <div class="balance-center"></div>
          <div class="balance-pip" style="left:${lrPipPct}%;background:${Math.abs(phys.cgLat) > 0.12 ? 'var(--amber)' : 'var(--green)'}"></div>
        </div>
        <div class="tele-sub">${lrNote}</div>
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
