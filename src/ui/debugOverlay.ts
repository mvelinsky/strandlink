import { Game } from '../game';
import {
  evalPowerCurve,
  evalTorqueCurve,
  IDLE_RPM,
} from '../vehicle';

export class DebugOverlayUI {
  private panel = document.getElementById('debug-overlay')!;
  private curveCanvas = document.getElementById('debug-curve-canvas') as HTMLCanvasElement;
  private curveCtx: CanvasRenderingContext2D;
  private statsEl = document.getElementById('debug-stats')!;
  private wheelsEl = document.getElementById('debug-wheels')!;
  private btnToggle = document.getElementById('btn-debug')!;

  constructor(private game: Game) {
    this.curveCtx = this.curveCanvas.getContext('2d')!;
    this.btnToggle.onclick = () => this.toggle();
  }

  toggle() {
    this.game.debugOverlay = !this.game.debugOverlay;
    this.panel.classList.toggle('hidden', !this.game.debugOverlay);
    this.btnToggle.classList.toggle('active-dbg', this.game.debugOverlay);
  }

  update() {
    if (!this.game.debugOverlay) return;
    this.drawIceCurve();
    this.renderStats();
  }

  private drawIceCurve() {
    const ctx = this.curveCtx;
    const w = this.curveCanvas.width;
    const h = this.curveCanvas.height;
    const r = this.game.rover;
    const spec = r.spec;
    const redline = spec.redlineRpm;
    const peak = spec.peakTorqueRpm;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(6, 10, 14, 0.9)';
    ctx.fillRect(0, 0, w, h);

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      const gx = (i / 5) * w;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }

    const rpmToX = (rpm: number) =>
      ((rpm - IDLE_RPM) / (redline - IDLE_RPM)) * (w - 16) + 8;
    const valToY = (v: number) => h - 10 - v * (h - 22);

    // Rev limiter zone
    const revX = rpmToX(redline - 350);
    ctx.fillStyle = 'rgba(255, 90, 95, 0.16)';
    ctx.fillRect(revX, 0, w - revX, h);

    // Torque curve (cyan)
    ctx.strokeStyle = '#4be1f5';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let rpm = IDLE_RPM; rpm <= redline; rpm += 100) {
      const x = rpmToX(rpm);
      const y = valToY(evalTorqueCurve(rpm, peak, redline));
      if (rpm === IDLE_RPM) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Power curve (amber)
    ctx.strokeStyle = '#f5a623';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let rpm = IDLE_RPM; rpm <= redline; rpm += 100) {
      const x = rpmToX(rpm);
      const y = valToY(evalPowerCurve(rpm, peak, redline));
      if (rpm === IDLE_RPM) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Current RPM vertical cursor + live dots
    const curX = rpmToX(r.rpm);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(curX, 0);
    ctx.lineTo(curX, h);
    ctx.stroke();

    const curTqY = valToY(evalTorqueCurve(r.rpm, peak, redline));
    ctx.fillStyle = '#4be1f5';
    ctx.beginPath();
    ctx.arc(curX, curTqY, 4, 0, Math.PI * 2);
    ctx.fill();

    const curPwY = valToY(evalPowerCurve(r.rpm, peak, redline));
    ctx.fillStyle = '#f5a623';
    ctx.beginPath();
    ctx.arc(curX, curPwY, 3.5, 0, Math.PI * 2);
    ctx.fill();

    // Legend
    ctx.font = '700 9px monospace';
    ctx.fillStyle = '#4be1f5';
    ctx.fillText('TORQUE', 8, 11);
    ctx.fillStyle = '#f5a623';
    ctx.fillText('POWER', 56, 11);
    ctx.fillStyle = '#e6f2f8';
    ctx.fillText(`${Math.round(r.rpm)} RPM`, w - 58, 11);
  }

  private renderStats() {
    const r = this.game.rover;
    const spec = r.spec;
    const d = r.debug;
    const gear =
      r.gear === -1 ? 'R' : r.gear === 0 ? 'N' : r.lowRange ? `L${r.gear}` : `G${r.gear}`;
    const sv = d.sideView;

    this.statsEl.innerHTML = `
      <div><span>CHASSIS</span><strong>${spec.drivetrainTag} (${spec.axles.length * 2}W)</strong></div>
      <div><span>GEAR / RPM</span><strong>${gear} · ${Math.round(r.rpm)}</strong></div>
      <div><span>vLong / vLat</span><strong>${d.vLong.toFixed(1)} / ${d.vLat.toFixed(1)}</strong></div>
      <div><span>SLIP ANGLE</span><strong>${d.slipAngleDeg.toFixed(1)}°</strong></div>
      <div><span>SINK F / R (CLR)</span><strong>${sv.frontSinkCm.toFixed(0)} / ${sv.rearSinkCm.toFixed(0)}cm (${sv.clearanceCm.toFixed(0)})</strong></div>
      <div><span>BELLY UNLOAD</span><strong>${sv.bellyUnloadPct.toFixed(0)}% (${sv.bellyPenetrationCm.toFixed(1)}cm)</strong></div>
      <div><span>FUEL BURN</span><strong>${d.fuelBurnPerSec.toFixed(2)} L/s</strong></div>
      <div><span>CG (lf/lr/lat)</span><strong>${d.lf.toFixed(1)}/${d.lr.toFixed(1)} · ${d.cgLat.toFixed(2)}</strong></div>
    `;

    this.wheelsEl.innerHTML = d.wheels
      .map((w) => {
        const badge = w.locked
          ? '<span class="dbg-tag lock">LOCK</span>'
          : w.spinning
          ? '<span class="dbg-tag spin">SPIN</span>'
          : '<span class="dbg-tag ok">GRIP</span>';
        const drvMark = w.driven ? '●' : '○';
        return `
          <div class="dbg-wheel-row">
            <strong>${drvMark}${w.id}</strong>
            <span>${w.terrain.toUpperCase()}</span>
            <span>μ${w.mu.toFixed(2)}</span>
            <span>w${Math.round(w.wheelSpeed)}</span>
            <span>s${w.slipRatio >= 0 ? '+' : ''}${w.slipRatio.toFixed(2)}</span>
            ${badge}
          </div>
        `;
      })
      .join('');
  }
}
