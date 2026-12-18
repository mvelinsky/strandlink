import { Game } from '../game';

interface SideParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  size: number;
  color: string;
}

/**
 * Unified Diegetic Side-View Instrument (Universal N-Axle!):
 * Automatically adapts to ANY VehicleSpec (2, 3, 4, 5+ axles) with pure graphics:
 *  - Center: live chassis cutaway, per-axle wheel sinkage (cm), hardpan subsoil contour,
 *    slope pitch, cargo stack, CG balance diamond, roof antenna pulse, front tool,
 *    spinning mud spray, bow-wave, and red underbody belly-drag glow.
 *  - Left channel: physical Diesel sight-glass column with etched ticks & slosh meniscus.
 *  - Top-right: 4 minimalist Signal radio-wave arcs.
 */
export class SideViewUI {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private particles: SideParticle[] = [];
  private scrollOffset = 0;
  private cssW = 248;
  private cssH = 104;

  constructor(private game: Game) {
    this.canvas = document.getElementById('sideview-canvas') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d')!;
    this.setupDpr();
  }

  private setupDpr() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  render(dt: number) {
    const ctx = this.ctx;
    const w = this.cssW;
    const h = this.cssH;
    const r = this.game.rover;
    const spec = r.spec;
    const sv = r.debug.sideView;
    const now = performance.now();

    const CM_TO_PX = 0.54;
    const groundY = 66;
    const clearPx = sv.clearanceCm * CM_TO_PX;

    // Fit ANY chassis length (from compact 27px buggy up to massive 56px 10x10!) cleanly inside viewport
    const centerX = w * 0.56;
    const maxBodyVisualPx = 152;
    const pxPerWorld = Math.min(2.9, maxBodyVisualPx / Math.max(26, spec.length));
    const bodyHalfPx = spec.length * 0.5 * pxPerWorld;
    const wheelScale = Math.min(1.0, 36 / Math.max(30, spec.length * 0.72));

    // Build axle layout sorted front-to-rear (or use sv.axles directly)
    const axles = sv.axles.length > 0 ? sv.axles : [];
    const axleNodes = axles.map((a) => {
      const x = centerX + a.rx * pxPerWorld;
      const sinkPx = a.sinkCm * CM_TO_PX;
      const mudPx = a.mudDepthCm * CM_TO_PX;
      const wheelR = Math.max(8.5, a.radiusCm * 0.31 * wheelScale);
      return { ...a, x, sinkPx, mudPx, wheelR, hubY: groundY + sinkPx - wheelR };
    });

    // Sort rear->front for clean soil polygon contour
    const sortedByX = [...axleNodes].sort((a, b) => a.x - b.x);
    const rearMost = sortedByX[0];
    const frontMost = sortedByX[sortedByX.length - 1];

    this.scrollOffset = (this.scrollOffset + r.debug.vLong * dt * 0.65) % 24;

    // 1. Deep dark instrument backdrop
    ctx.fillStyle = '#070c11';
    ctx.fillRect(0, 0, w, h);

    // Subtle precision reticle grid
    ctx.strokeStyle = 'rgba(75, 225, 245, 0.055)';
    ctx.lineWidth = 1;
    for (let gx = 28; gx < w; gx += 22) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (let gy = 18; gy < h; gy += 22) {
      ctx.beginPath();
      ctx.moveTo(26, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(25, 0, w - 25, h);
    ctx.clip();

    // Ground tilts ONLY for actual terrain hill slope (never tilts the world on braking!)
    const slopeTilt = Math.max(-0.26, Math.min(0.26, -sv.slopePitchRad * 0.65));

    ctx.save();
    ctx.translate(centerX, groundY);
    ctx.rotate(slopeTilt);
    ctx.translate(-centerX, -groundY);

    // 2. Per-Axle Horizontal Soil Gradient (respects real terrain under EACH axle, e.g. front on asphalt, rear in mud!)
    const avgMudPx =
      axleNodes.length > 0
        ? axleNodes.reduce((acc, a) => acc + a.mudPx, 0) / axleNodes.length
        : 0;
    const avgBearingK =
      axleNodes.length > 0
        ? axleNodes.reduce((acc, a) => acc + a.bearingK, 0) / axleNodes.length
        : 900;
    const softness = Math.max(0, Math.min(1, (215 - avgBearingK) / 175));
    const isRigidSurface =
      axleNodes.length > 0
        ? axleNodes.every((a) => a.terrain === 'road' || a.terrain === 'bridge' || a.terrain === 'rock')
        : r.terrain === 'road' || r.terrain === 'bridge' || r.terrain === 'rock';

    const axleSoilRgb = (t: string, k: number): [number, number, number] => {
      if (t === 'road' || t === 'bridge') return [35, 44, 53];
      if (t === 'rock') return [44, 51, 59];
      if (t === 'sand') return [130, 113, 77];
      if (t === 'gravel') return [110, 117, 124];
      if (t === 'water') return [36, 75, 94];
      const s = Math.max(0, Math.min(1, (215 - k) / 175));
      return [Math.round(78 - s * 22), Math.round(73 - s * 30), Math.round(57 - s * 26)];
    };

    if (sortedByX.length > 0) {
      const hGrad = ctx.createLinearGradient(0, groundY, w, groundY);
      for (const a of sortedByX) {
        const stop = Math.max(0, Math.min(1, a.x / w));
        const [sr, sg, sb] = axleSoilRgb(a.terrain, a.bearingK);
        hGrad.addColorStop(stop, `rgb(${sr}, ${sg}, ${sb})`);
      }
      ctx.fillStyle = hGrad;
      ctx.fillRect(0, groundY, w + 40, h - groundY + 45);
    } else {
      ctx.fillStyle = '#232c35';
      ctx.fillRect(0, groundY, w + 40, h - groundY + 45);
    }

    // Vertical depth compaction shadow (natural earth gets denser/darker deeper down)
    const depthShade = ctx.createLinearGradient(0, groundY, 0, h + 12);
    depthShade.addColorStop(0, 'rgba(0, 0, 0, 0)');
    depthShade.addColorStop(0.55, isRigidSurface ? 'rgba(0, 0, 0, 0.14)' : 'rgba(6, 8, 10, 0.34)');
    depthShade.addColorStop(1, isRigidSurface ? 'rgba(0, 0, 0, 0.28)' : 'rgba(4, 5, 7, 0.58)');
    ctx.fillStyle = depthShade;
    ctx.fillRect(0, groundY, w + 40, h - groundY + 45);

    // Subtle scrolling soil/pavement grain
    ctx.fillStyle = isRigidSurface
      ? 'rgba(135, 152, 168, 0.16)'
      : `rgba(185, 170, 142, ${(0.14 - softness * 0.05).toFixed(2)})`;
    for (let rx = -24 - this.scrollOffset; rx < w + 30; rx += 24) {
      ctx.fillRect(rx, groundY + 7, isRigidSurface ? 10 : 5, 1.8);
      ctx.fillRect(rx + 12, groundY + 15, isRigidSurface ? 7 : 4, 1.8);
    }

    if (softness > 0.45 && avgMudPx > 4 && avgMudPx < 28 && sortedByX.length > 0) {
      ctx.strokeStyle = 'rgba(140, 128, 114, 0.26)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, groundY + rearMost.mudPx);
      for (const a of sortedByX) {
        ctx.lineTo(a.x, groundY + a.mudPx);
      }
      ctx.lineTo(w + 40, groundY + frontMost.mudPx);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 4. Water overlay if wading
    if (r.terrain === 'water') {
      ctx.fillStyle = 'rgba(75, 200, 245, 0.25)';
      ctx.fillRect(0, groundY - 9, w + 40, 10);
      ctx.strokeStyle = 'rgba(130, 230, 255, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, groundY - 9);
      ctx.lineTo(w + 40, groundY - 9);
      ctx.stroke();
    }

    // Ground surface line
    ctx.strokeStyle =
      r.terrain === 'road' || r.terrain === 'bridge'
        ? '#7b8a99'
        : r.terrain === 'mud'
        ? '#5d4732'
        : '#7a7562';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, groundY);
    ctx.lineTo(w + 40, groundY);
    ctx.stroke();

    // 5. Compute chassis belly pose + real spring compression (spans 0.2x empty up to 5.5x 5-ton overload!)
    const frontSquatPx = frontMost
      ? Math.max(-3.5, Math.min(8.5, (frontMost.loadRatio - 1) * 2.1))
      : 0;
    const rearSquatPx = rearMost
      ? Math.max(-3.5, Math.min(8.5, (rearMost.loadRatio - 1) * 2.1))
      : 0;
    const frontBellyY = frontMost
      ? groundY + frontMost.sinkPx - clearPx + frontSquatPx
      : groundY - clearPx;
    const rearBellyY = rearMost
      ? groundY + rearMost.sinkPx - clearPx + rearSquatPx
      : groundY - clearPx;
    const bellyMidX = frontMost && rearMost ? 0.5 * (frontMost.x + rearMost.x) : centerX;
    const bellyMidY = 0.5 * (frontBellyY + rearBellyY);
    const bodyAngle =
      frontMost && rearMost && frontMost.x !== rearMost.x
        ? Math.atan2(frontBellyY - rearBellyY, frontMost.x - rearMost.x)
        : 0;

    // 6. Draw Suspension Struts for ALL N axles!
    ctx.strokeStyle = '#6c7c8c';
    ctx.lineWidth = 2.1;
    for (const a of axleNodes) {
      const dx = a.x - bellyMidX;
      const attachY = bellyMidY + Math.tan(bodyAngle) * dx - 2;
      ctx.beginPath();
      ctx.moveTo(a.x, a.hubY);
      ctx.lineTo(a.x, attachY);
      ctx.stroke();
    }

    // 7. Draw Chassis Side Silhouette (scaled to actual VehicleSpec length & colors!)
    ctx.save();
    ctx.translate(bellyMidX, bellyMidY);
    ctx.rotate(bodyAngle);

    const isBellyDragging = sv.bellyPenetrationCm > 0.5;
    ctx.fillStyle = isBellyDragging ? '#ff5a5f' : '#3a4652';
    ctx.fillRect(-bodyHalfPx + 1, -3, bodyHalfPx * 2 - 2, 4);

    // Main chassis tub
    ctx.fillStyle = spec.bodyColor;
    ctx.strokeStyle = '#141d26';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(-bodyHalfPx, -13, bodyHalfPx * 2, 11, 3);
    ctx.fill();
    ctx.stroke();

    // Subtle visual CG balance diamond (shifts longitudinally AND vertically with 3D stack height!)
    const cargoPhys = this.game.getCargoPhysics();
    if (cargoPhys.totalCargoKg > 0) {
      const cgOffsetPx = ((cargoPhys.frontWeightPct - 50) / 30) * (bodyHalfPx * 0.65);
      const clampedCg = Math.max(-bodyHalfPx * 0.7, Math.min(bodyHalfPx * 0.7, cgOffsetPx));
      const cgY = -7.5 - Math.min(16, (cargoPhys.cgZ ?? 0) * 12);
      const offBalance =
        Math.abs(cargoPhys.cgLat) > 0.14 ||
        Math.abs(cargoPhys.frontWeightPct - 50) > 12 ||
        (cargoPhys.cgZ ?? 0) > 0.72;
      ctx.fillStyle = offBalance ? '#f5a623' : spec.accentColor;
      ctx.beginPath();
      ctx.moveTo(clampedCg, cgY - 3.3);
      ctx.lineTo(clampedCg + 3, cgY);
      ctx.lineTo(clampedCg, cgY + 3.3);
      ctx.lineTo(clampedCg - 3, cgY);
      ctx.closePath();
      ctx.fill();
    }

    // Forward cab & visor scaled proportionally
    const cabBackX = Math.max(4, bodyHalfPx * 0.24);
    const cabFrontX = bodyHalfPx - 2;
    ctx.fillStyle = spec.cabColor;
    ctx.beginPath();
    ctx.moveTo(cabBackX, -13);
    ctx.lineTo(cabBackX + 6, -24);
    ctx.lineTo(cabFrontX - 6, -24);
    ctx.lineTo(cabFrontX, -13);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Windshield accent
    ctx.fillStyle = spec.accentColor;
    ctx.beginPath();
    ctx.moveTo(cabFrontX - 9, -22);
    ctx.lineTo(cabFrontX - 6, -22);
    ctx.lineTo(cabFrontX - 2, -14);
    ctx.lineTo(cabFrontX - 5, -14);
    ctx.closePath();
    ctx.fill();

    // Roof Signal Mast + Diegetic Radio Pulse
    const mastX = cabBackX + 10;
    const mastColor = r.signal < 0.25 ? '#ff5a5f' : r.signal < 0.55 ? '#f5a623' : '#4be1f5';
    ctx.strokeStyle = mastColor;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(mastX, -24);
    ctx.lineTo(mastX - 2, -32);
    ctx.stroke();
    ctx.fillStyle = mastColor;
    ctx.beginPath();
    ctx.arc(mastX - 2, -32, 1.7, 0, Math.PI * 2);
    ctx.fill();

    if (r.signal > 0.15) {
      const wavePhase = (now * 0.0022) % 1;
      ctx.strokeStyle = `rgba(75, 225, 245, ${((1 - wavePhase) * 0.45 * r.signal).toFixed(2)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(mastX - 2, -32, 3 + wavePhase * 10, -Math.PI * 0.85, -Math.PI * 0.15);
      ctx.stroke();
    }

    // Rear 3D cargo stack silhouette (scales crate height gently if stacked sky-high!)
    const bedStart = -bodyHalfPx + 3;
    const bedSpan = Math.max(18, cabBackX - bedStart - 3);
    const dRows = Math.max(1, this.game.deckRows);
    const sortedDeck = [...this.game.deckItems]
      .filter((it) => it.deckX >= 0 && it.deckY >= 0)
      .sort((a, b) => a.deckZ - b.deckZ);
    const maxZLayer = sortedDeck.reduce((m, it) => Math.max(m, it.deckZ + 1), 1);
    const ch = Math.max(3.4, Math.min(6.5, 24 / Math.max(3, maxZLayer)));
    for (const item of sortedDeck) {
      const sy = item.slideY ?? 0;
      const sx = item.slideX ?? 0;
      const cx = bedStart + bedSpan * (1 - (item.deckY + item.gridH + sy) / dRows) + 0.5;
      const cw = Math.max(5, (bedSpan * item.gridH) / dRows - 1);
      const cy = -13 - (item.deckZ + 1) * (ch + 0.5);
      const tilt = Math.max(-0.22, Math.min(0.22, -sy * 0.32 + sx * 0.14));

      ctx.save();
      ctx.translate(cx + cw * 0.5, cy + ch * 0.5);
      ctx.rotate(tilt);
      ctx.fillStyle = item.color;
      ctx.fillRect(-cw * 0.5, -ch * 0.5, cw, ch);
      ctx.strokeStyle = item.deckZ > 0 && !item.strapped ? '#ff5a5f' : '#10161d';
      ctx.lineWidth = item.deckZ > 0 && !item.strapped ? 1.1 : 0.9;
      ctx.strokeRect(-cw * 0.5, -ch * 0.5, cw, ch);
      ctx.restore();

      // Live strap tension visualization: amber (calm) -> orange (strained) -> pulsing crimson (near tensile limit!)
      if (item.strapped) {
        const t = Math.max(0, Math.min(1.2, item.strapStress ?? 0));
        const strapColor =
          t > 0.72 ? '#ff3b3f' : t > 0.36 ? '#ff8c24' : '#f5a623';
        const vib = t > 0.72 ? Math.sin(now * 0.06 + item.deckZ) * 0.8 : 0;
        ctx.strokeStyle = strapColor;
        ctx.lineWidth = t > 0.65 ? 1.5 : 1.05;
        ctx.beginPath();
        ctx.moveTo(cx + cw * 0.5 + vib, cy);
        ctx.lineTo(bedStart + bedSpan * (1 - (item.deckY + item.gridH * 0.5) / dRows), -13);
        ctx.stroke();
      }
    }

    // Mounted Front Equipment
    if (this.game.equippedAttachment === 'grader') {
      ctx.strokeStyle = '#6c7a86';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bodyHalfPx - 1, -8);
      ctx.lineTo(bodyHalfPx + 9, -2);
      ctx.stroke();
      ctx.fillStyle = '#f5a623';
      ctx.beginPath();
      ctx.moveTo(bodyHalfPx + 7, -11);
      ctx.lineTo(bodyHalfPx + 12, -11);
      ctx.lineTo(bodyHalfPx + 10, 2);
      ctx.lineTo(bodyHalfPx + 5, 2);
      ctx.closePath();
      ctx.fill();
    } else if (this.game.equippedAttachment === 'roller') {
      ctx.strokeStyle = '#6c7a86';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(bodyHalfPx - 1, -8);
      ctx.lineTo(bodyHalfPx + 10, -1);
      ctx.stroke();
      ctx.fillStyle = '#c89b2b';
      ctx.strokeStyle = '#141a21';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(bodyHalfPx + 11, 0, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();

    // 8. Draw ALL N Axles' Wheels (exact count, size, rotation, spin/lock state!)
    for (const a of axleNodes) {
      this.drawSideWheel(ctx, a.x, a.hubY, a.wheelR, a.wheelAngle, a.spinning, a.locked, a.driven);
    }

    // 9. Semi-transparent foreground soil/mud lip + bow waves for all sunk axles
    if (!isRigidSurface) {
      const lipR =
        r.terrain === 'sand'
          ? 130
          : r.terrain === 'gravel'
          ? 106
          : Math.round(72 - softness * 24);
      const lipG =
        r.terrain === 'sand'
          ? 113
          : r.terrain === 'gravel'
          ? 112
          : Math.round(67 - softness * 31);
      const lipB =
        r.terrain === 'sand'
          ? 77
          : r.terrain === 'gravel'
          ? 118
          : Math.round(52 - softness * 27);
      const lipAlpha = 0.56 + softness * 0.26;
      ctx.fillStyle = `rgba(${lipR}, ${lipG}, ${lipB}, ${lipAlpha.toFixed(2)})`;
      ctx.fillRect(0, groundY, w + 40, 42);

      if (Math.abs(r.debug.vLong) > 5) {
        const bowDir = r.debug.vLong >= 0 ? 1 : -1;
        for (const a of axleNodes) {
          if (a.sinkPx > 3) {
            ctx.beginPath();
            ctx.arc(a.x + bowDir * a.wheelR * 0.88, groundY, Math.min(7, a.sinkPx * 0.4), Math.PI, 0);
            ctx.fill();
          }
        }
      }
    }

    // 10. Subsurface Red Axle-Load Pressure Shadows (Show > Tell vertical force under each axle!)
    // Heavily loaded axles (braking nose, accelerating squat, heavy cargo) bloom a deep crimson
    // pressure lobe into the earth beneath the tire; unloaded axles shrink & fade!
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, groundY, w + 40, h - groundY + 45);
    ctx.clip();

    for (const a of axleNodes) {
      const load = Math.max(0.05, Math.min(6.0, a.loadRatio));
      // Smooth wide-range compression curve: 1.0x empty = subtle, 2.5x = strong, 5.0x (5 tons) = massive crimson bloom!
      const intensity = Math.max(0, Math.min(1, Math.log1p(load * 0.9) / Math.log1p(5.2)));
      const contactY = groundY + a.sinkPx;
      const radX = a.wheelR * (0.55 + intensity * 1.15);
      const radY = 3 + intensity * 23;

      // Subsurface pressure bulb radiating downward from contact patch into ground
      ctx.save();
      ctx.translate(a.x, contactY);
      ctx.scale(1, radY / Math.max(1, radX));
      const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, radX);
      const coreAlpha = 0.22 + intensity * 0.68;
      const midAlpha = 0.10 + intensity * 0.38;
      grad.addColorStop(0, `rgba(255, 72, 78, ${coreAlpha.toFixed(2)})`);
      grad.addColorStop(0.48, `rgba(220, 38, 48, ${midAlpha.toFixed(2)})`);
      grad.addColorStop(1, 'rgba(180, 20, 30, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, radX, 0, Math.PI); // Lower hemisphere only (pressing into the earth!)
      ctx.fill();
      ctx.restore();

      // Crisp contact-patch pressure bar right along the tire footprint
      const barW = a.wheelR * (0.6 + intensity * 0.75);
      ctx.fillStyle = `rgba(255, 95, 98, ${(0.25 + intensity * 0.72).toFixed(2)})`;
      ctx.fillRect(a.x - barW * 0.5, contactY, barW, 1.8 + intensity * 1.4);
    }

    // Belly-Drag Transfer Pressure Shadow (when chassis takes weight off the tires!)
    if (isBellyDragging && frontMost && rearMost) {
      const unloadT = Math.min(1, sv.bellyUnloadPct / 65);
      const pulse = 0.72 + Math.sin(now * 0.015) * 0.22;
      const midX = 0.5 * (frontMost.x + rearMost.x);
      const spanW = Math.max(24, frontMost.x - rearMost.x - frontMost.wheelR);
      const depthY = 6 + unloadT * 14;

      ctx.save();
      ctx.translate(midX, groundY);
      ctx.scale(1, depthY / (spanW * 0.5));
      const bGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, spanW * 0.5);
      bGrad.addColorStop(0, `rgba(255, 65, 72, ${(0.75 * unloadT * pulse).toFixed(2)})`);
      bGrad.addColorStop(0.6, `rgba(220, 34, 44, ${(0.35 * unloadT * pulse).toFixed(2)})`);
      bGrad.addColorStop(1, 'rgba(180, 20, 30, 0)');
      ctx.fillStyle = bGrad;
      ctx.beginPath();
      ctx.arc(0, 0, spanW * 0.5, 0, Math.PI);
      ctx.fill();
      ctx.restore();

      ctx.strokeStyle = `rgba(255, 90, 95, ${(0.65 * pulse).toFixed(2)})`;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(rearMost.x + rearMost.wheelR * 0.6, groundY + 1);
      ctx.lineTo(frontMost.x - frontMost.wheelR * 0.6, groundY + 1);
      ctx.stroke();
    }

    ctx.restore();

    // 11. Live Mud / Sand / Water Spray from every spinning axle
    const sprayColor =
      r.terrain === 'mud'
        ? '#5a432c'
        : r.terrain === 'sand'
        ? '#bfa977'
        : r.terrain === 'water'
        ? '#7cd8f7'
        : '#7c786a';

    const sprayDir = r.isReversing || r.gear < 0 ? 1 : -1;
    const spawnProb = Math.min(0.7, 1.4 / Math.max(2, axleNodes.length));
    for (const a of axleNodes) {
      if (a.spinning && Math.random() < spawnProb) {
        this.spawnSpray(a.x + sprayDir * a.wheelR * 0.6, groundY - 2, sprayColor, sprayDir);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.max(0, p.life / 0.45);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x, p.y, p.size, p.size);
    }
    ctx.globalAlpha = 1;

    ctx.restore(); // end slope rotate
    ctx.restore(); // end cutaway clip

    // =========================================================================
    // DIEGETIC EDGE INSTRUMENTS
    // =========================================================================
    this.drawFuelSightGlass(ctx, r.fuel / Math.max(1, r.maxFuel), r.isRefueling, slopeTilt, now);
    this.drawSignalArcs(ctx, w - 18, 22, r.signal, now);
  }

  private drawFuelSightGlass(
    ctx: CanvasRenderingContext2D,
    frac: number,
    refueling: boolean,
    slopeTilt: number,
    now: number
  ) {
    const f = Math.max(0, Math.min(1, frac));
    const gx = 7;
    const gy = 8;
    const gw = 11;
    const gh = 76;

    ctx.fillStyle = '#091017';
    ctx.fillRect(0, 0, 25, this.cssH);
    ctx.strokeStyle = 'rgba(75, 225, 245, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(24.5, 0);
    ctx.lineTo(24.5, this.cssH);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.strokeStyle =
      f < 0.2
        ? `rgba(255, 90, 95, ${(0.55 + Math.sin(now * 0.012) * 0.35).toFixed(2)})`
        : refueling
        ? 'rgba(69, 229, 140, 0.65)'
        : 'rgba(138, 164, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(gx, gy, gw, gh, 4);
    ctx.fill();
    ctx.stroke();

    if (f > 0.005) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(gx + 1, gy + 1, gw - 2, gh - 2, 3);
      ctx.clip();

      const fillTop = gy + gh - f * (gh - 2);
      const slosh = Math.max(-2.5, Math.min(2.5, slopeTilt * 9 + Math.sin(now * 0.006) * 0.5));
      const colorTop = refueling
        ? '#6effad'
        : f < 0.2
        ? '#ff6b70'
        : f < 0.45
        ? '#f5b841'
        : '#45e58c';
      const colorBot = refueling
        ? '#26a862'
        : f < 0.2
        ? '#b8252a'
        : f < 0.45
        ? '#b56e12'
        : '#1f8a52';

      const grad = ctx.createLinearGradient(gx, fillTop, gx, gy + gh);
      grad.addColorStop(0, colorTop);
      grad.addColorStop(1, colorBot);
      ctx.fillStyle = grad;

      ctx.beginPath();
      ctx.moveTo(gx, fillTop - slosh);
      ctx.lineTo(gx + gw, fillTop + slosh);
      ctx.lineTo(gx + gw, gy + gh);
      ctx.lineTo(gx, gy + gh);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(gx + 1, fillTop - slosh);
      ctx.lineTo(gx + gw - 1, fillTop + slosh);
      ctx.stroke();

      if (refueling) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
        for (let i = 0; i < 3; i++) {
          const phase = (now * 0.0012 + i * 0.33) % 1;
          const by = gy + gh - 3 - phase * Math.max(4, gy + gh - fillTop - 4);
          const bx = gx + 3.5 + ((i * 2.5) % 5);
          ctx.beginPath();
          ctx.arc(bx, by, 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }

    ctx.strokeStyle = 'rgba(230, 242, 248, 0.32)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const ty = gy + (gh * i) / 4;
      const tickLen = i === 2 ? 5 : 3;
      ctx.beginPath();
      ctx.moveTo(gx + gw - tickLen, ty);
      ctx.lineTo(gx + gw, ty);
      ctx.stroke();
    }

    const dropColor = refueling
      ? '#45e58c'
      : f < 0.2
      ? '#ff5a5f'
      : f < 0.45
      ? '#f5a623'
      : '#8aa4b8';
    ctx.fillStyle = dropColor;
    const dx = gx + gw * 0.5;
    const dy = 96;
    ctx.beginPath();
    ctx.moveTo(dx, dy - 6.5);
    ctx.bezierCurveTo(dx + 4, dy - 1.5, dx + 3.8, dy + 2.5, dx, dy + 2.5);
    ctx.bezierCurveTo(dx - 3.8, dy + 2.5, dx - 4, dy - 1.5, dx, dy - 6.5);
    ctx.closePath();
    ctx.fill();
  }

  private drawSignalArcs(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    signal: number,
    now: number
  ) {
    const activeBars =
      signal >= 0.72 ? 4 : signal >= 0.45 ? 3 : signal >= 0.2 ? 2 : signal >= 0.06 ? 1 : 0;
    const isLost = activeBars === 0;
    const isWeak = activeBars === 1;
    const pulse = isWeak || isLost ? 0.45 + Math.sin(now * 0.014) * 0.45 : 1;

    const activeColor =
      activeBars >= 3
        ? '#4be1f5'
        : activeBars === 2
        ? '#f5a623'
        : `rgba(255, 90, 95, ${pulse.toFixed(2)})`;

    ctx.fillStyle = isLost ? `rgba(255, 90, 95, ${pulse.toFixed(2)})` : activeColor;
    ctx.beginPath();
    ctx.arc(cx, cy, 2, 0, Math.PI * 2);
    ctx.fill();

    const radii = [5.5, 9, 12.5, 16];
    for (let i = 0; i < radii.length; i++) {
      const lit = i < activeBars;
      ctx.strokeStyle = lit ? activeColor : 'rgba(138, 164, 184, 0.16)';
      ctx.lineWidth = lit ? 1.7 : 1.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, radii[i], -Math.PI * 0.82, -Math.PI * 0.18);
      ctx.stroke();
    }

    if (isLost) {
      ctx.strokeStyle = `rgba(255, 90, 95, ${pulse.toFixed(2)})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 13);
      ctx.lineTo(cx + 10, cy + 2);
      ctx.stroke();
    }
  }

  private drawSideWheel(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    rad: number,
    rot: number,
    spinning: boolean,
    locked: boolean,
    driven: boolean
  ) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);

    ctx.fillStyle = '#171c22';
    ctx.strokeStyle = locked ? '#ff5a5f' : spinning ? '#f5a623' : '#3a4652';
    ctx.lineWidth = locked || spinning ? 2.0 : 1.3;
    ctx.beginPath();
    ctx.arc(0, 0, rad, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#2d3741';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);
      ctx.fillRect(rad - 2.1, -1.3, 2.6, 2.6);
      ctx.restore();
    }

    // Driven axles get a subtle brighter hub ring so RWD/FWD/AWD is visually readable!
    ctx.fillStyle = driven ? '#7e93a6' : '#4a5763';
    ctx.beginPath();
    ctx.arc(0, 0, rad * 0.48, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#182028';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-rad * 0.44, 0);
    ctx.lineTo(rad * 0.44, 0);
    ctx.moveTo(0, -rad * 0.44);
    ctx.lineTo(0, rad * 0.44);
    ctx.stroke();

    ctx.restore();
  }

  private spawnSpray(x: number, y: number, color: string, dirX: number) {
    this.particles.push({
      x,
      y,
      vx: dirX * (35 + Math.random() * 55),
      vy: -30 - Math.random() * 45,
      life: 0.3 + Math.random() * 0.18,
      size: 2 + Math.random() * 2.2,
      color,
    });
  }
}
