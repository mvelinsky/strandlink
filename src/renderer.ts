import { Game } from './game';
import { WORLD_H, WORLD_W } from './world';

export class Renderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private miniCanvas: HTMLCanvasElement;
  private miniCtx: CanvasRenderingContext2D;
  private miniBg: HTMLCanvasElement;
  private t = 0;

  constructor(canvas: HTMLCanvasElement, miniCanvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.miniCanvas = miniCanvas;
    this.miniCtx = miniCanvas.getContext('2d')!;
    this.miniBg = document.createElement('canvas');
    this.miniBg.width = miniCanvas.width;
    this.miniBg.height = miniCanvas.height;
  }

  bakeMinimap(game: Game) {
    const mctx = this.miniBg.getContext('2d')!;
    mctx.drawImage(
      game.world.terrainCanvas,
      0,
      0,
      WORLD_W,
      WORLD_H,
      0,
      0,
      this.miniBg.width,
      this.miniBg.height
    );
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(window.innerWidth * dpr);
    this.canvas.height = Math.floor(window.innerHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  render(game: Game, dt: number) {
    this.t += dt;
    const ctx = this.ctx;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    ctx.fillStyle = '#090e13';
    ctx.fillRect(0, 0, vw, vh);

    ctx.save();
    ctx.translate(vw / 2, vh / 2);
    ctx.scale(game.cam.zoom, game.cam.zoom);
    ctx.translate(-game.cam.x, -game.cam.y);

    // 1. Base topographic terrain & real-time normal-mapped deformation relief heightfield
    game.world.flushDeformation();
    ctx.drawImage(game.world.terrainCanvas, 0, 0);
    ctx.drawImage(
      game.world.deform.canvas,
      0,
      0,
      game.world.worldWidth,
      game.world.worldHeight
    );

    // 1b. Road Construction Sites & Floating Pontoon Bridges (drawn under rover)
    this.drawRoadSites(ctx, game);
    this.drawPontoonBridges(ctx, game);

    // 2. Signal Network Coverage & Strand Links
    this.drawSignalNetwork(ctx, game);

    // 3. Salvage & Dropped Cargo Crates
    this.drawSalvage(ctx, game);
    this.drawDroppedCargo(ctx, game);

    // 4. Deployed Structures (Relays, Chargers, Anchors)
    this.drawStructures(ctx, game);

    // 5. Bunkers
    this.drawBunkers(ctx, game);

    // 6. Dust / Splash Particles
    for (const p of game.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 7. Auto-Mule Drones
    this.drawAutoMules(ctx, game);

    // 8. Winch Cable, Rover R-09, Active Build Beam, Blueprints & Debug Vectors
    this.drawWinch(ctx, game);
    this.drawRover(ctx, game);
    this.drawActiveBuild(ctx, game);
    this.drawBlueprint(ctx, game);
    if (game.debugOverlay) {
      this.drawPhysicsDebug(ctx, game);
    }

    // 9. Scanner Sonar Waves
    for (const w of game.scannerWaves) {
      ctx.strokeStyle = `rgba(75, 225, 245, ${w.alpha * 0.85})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(w.x, w.y, w.radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(75, 225, 245, ${w.alpha * 0.2})`;
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(w.x, w.y, Math.max(0, w.radius - 6), 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();

    // 10. Screen-space Directional Waypoints for active contracts & bunkers
    this.drawEdgeWaypoints(ctx, game, vw, vh);

    // 11. Minimap
    this.renderMinimap(game);
  }

  private drawRoadSites(ctx: CanvasRenderingContext2D, game: Game) {
    for (const site of game.world.roadSites) {
      ctx.save();
      ctx.translate(site.x, site.y);
      ctx.rotate(site.angle);

      const halfL = site.length / 2;
      const halfW = site.width / 2;

      if (site.stage === 'complete') {
        // Finished permanent high-speed asphalt highway
        ctx.fillStyle = '#303840';
        ctx.fillRect(-halfL, -halfW, site.length, site.width);
        ctx.strokeStyle = 'rgba(230, 240, 248, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-halfL, -halfW + 3);
        ctx.lineTo(halfL, -halfW + 3);
        ctx.moveTo(-halfL, halfW - 3);
        ctx.lineTo(halfL, halfW - 3);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(245, 166, 35, 0.8)';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([12, 10]);
        ctx.beginPath();
        ctx.moveTo(-halfL + 8, 0);
        ctx.lineTo(halfL - 8, 0);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        continue;
      }

      // Active construction stages
      if (site.stage === 'grading') {
        ctx.fillStyle = `rgba(92, 74, 52, ${0.22 + site.progress * 0.45})`;
        ctx.fillRect(-halfL, -halfW, site.length, site.width);
      } else if (site.stage === 'needs_gravel') {
        ctx.fillStyle = 'rgba(78, 62, 44, 0.72)';
        ctx.fillRect(-halfL, -halfW, site.length, site.width);
      } else if (site.stage === 'rolling_gravel') {
        ctx.fillStyle = `rgba(150, 158, 165, ${0.55 + site.progress * 0.3})`;
        ctx.fillRect(-halfL, -halfW, site.length, site.width);
        // Crushed aggregate speckles
        ctx.fillStyle = 'rgba(215, 222, 228, 0.35)';
        for (let gx = -halfL + 8; gx < halfL - 6; gx += 14) {
          for (let gy = -halfW + 8; gy < halfW - 6; gy += 12) {
            ctx.fillRect(gx, gy, 3, 2);
          }
        }
      } else if (site.stage === 'needs_cement') {
        ctx.fillStyle = '#79838c';
        ctx.fillRect(-halfL, -halfW, site.length, site.width);
      } else if (site.stage === 'curing') {
        // Wet concrete darkening as it cures into asphalt
        const shade = Math.round(145 - site.progress * 90);
        ctx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 8})`;
        ctx.fillRect(-halfL, -halfW, site.length, site.width);
      }

      // Dashed construction perimeter & orange corner survey stakes
      ctx.strokeStyle =
        site.stage === 'needs_gravel' || site.stage === 'needs_cement'
          ? '#f5a623'
          : '#4be1f5';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([7, 5]);
      ctx.strokeRect(-halfL, -halfW, site.length, site.width);
      ctx.setLineDash([]);

      for (const sx of [-halfL, halfL]) {
        for (const sy of [-halfW, halfW]) {
          ctx.fillStyle = '#f5a623';
          ctx.beginPath();
          ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();

      // World-upright progress label above the road site
      let label = '';
      let color = '#4be1f5';
      if (site.stage === 'grading') {
        const hasGrader = game.equippedAttachment === 'grader';
        label = hasGrader
          ? `1/3 GRADING ${Math.round(site.progress * 100)}% (DRIVE OVER)`
          : `1/3 GRADE ${Math.round(site.progress * 100)}% — EQUIP GRADER [TAB]`;
        if (!hasGrader) color = '#f5a623';
      } else if (site.stage === 'needs_gravel') {
        label = `2/3 GRAVEL ${site.gravelDelivered}/${site.gravelRequired} — STOP & PRESS [B]`;
        color = '#f5a623';
      } else if (site.stage === 'rolling_gravel') {
        const hasRoller = game.equippedAttachment === 'roller';
        label = hasRoller
          ? `2/3 ROLLING ${Math.round(site.progress * 100)}% (DRIVE OVER)`
          : `2/3 ROLL ${Math.round(site.progress * 100)}% — EQUIP ROLLER [TAB]`;
        if (!hasRoller) color = '#f5a623';
      } else if (site.stage === 'needs_cement') {
        label = `3/3 CEMENT ${site.cementDelivered}/${site.cementRequired} — STOP & PRESS [B]`;
        color = '#f5a623';
      } else if (site.stage === 'curing') {
        label = `CURING CONCRETE ${Math.round(site.progress * 100)}%`;
        color = '#45e58c';
      }

      ctx.save();
      ctx.translate(site.x, site.y - 36);
      ctx.font = '700 9px monospace';
      const tw = ctx.measureText(label).width + 14;
      ctx.fillStyle = 'rgba(10, 16, 23, 0.88)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(-tw / 2, -10, tw, 20, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.fillText(label, 0, 3);
      ctx.restore();
    }
  }

  private drawPontoonBridges(ctx: CanvasRenderingContext2D, game: Game) {
    for (const br of game.world.bridges) {
      ctx.save();
      ctx.translate(br.x, br.y);
      ctx.rotate(br.angle);

      const halfL = br.length / 2;
      const halfW = br.width / 2;
      const deckW = br.width - 12;

      // Subtle animated water ripples around floating pontoons
      const ripple = Math.sin(this.t * 2.8 + br.x * 0.05) * 2.2;
      ctx.strokeStyle = 'rgba(130, 215, 245, 0.22)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(
        -halfL - 4 - ripple,
        -halfW - 4 - ripple * 0.6,
        br.length + 8 + ripple * 2,
        br.width + 8 + ripple * 1.2,
        10
      );
      ctx.stroke();

      // Buoyant segmented pontoon floats along both sides
      const segCount = 5;
      const segLen = (br.length - 20) / segCount;
      for (let i = 0; i < segCount; i++) {
        const sx = -halfL + 10 + i * segLen;
        for (const side of [-1, 1]) {
          const sy = side * (halfW - 4);
          ctx.fillStyle = '#e68a1e';
          ctx.strokeStyle = '#1b222a';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.roundRect(sx + 2, sy - 4.5, segLen - 4, 9, 4);
          ctx.fill();
          ctx.stroke();

          // Metallic pontoon strap
          ctx.fillStyle = '#3c4957';
          ctx.fillRect(sx + segLen * 0.45, sy - 4.5, 3, 9);
        }
      }

      // Tapered steel entry/exit ramps
      ctx.fillStyle = '#485461';
      ctx.beginPath();
      ctx.moveTo(-halfL, -deckW / 2 + 2);
      ctx.lineTo(-halfL - 10, -deckW / 2 + 6);
      ctx.lineTo(-halfL - 10, deckW / 2 - 6);
      ctx.lineTo(-halfL, deckW / 2 - 2);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(halfL, -deckW / 2 + 2);
      ctx.lineTo(halfL + 10, -deckW / 2 + 6);
      ctx.lineTo(halfL + 10, deckW / 2 - 6);
      ctx.lineTo(halfL, deckW / 2 - 2);
      ctx.closePath();
      ctx.fill();

      // Main ribbed steel roadway deck
      ctx.fillStyle = '#2d3741';
      ctx.strokeStyle = '#141a21';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-halfL, -deckW / 2, br.length, deckW);
      ctx.strokeRect(-halfL, -deckW / 2, br.length, deckW);

      // Deck slats
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 1.5;
      for (let lx = -halfL + 10; lx < halfL; lx += 12) {
        ctx.beginPath();
        ctx.moveTo(lx, -deckW / 2 + 3);
        ctx.lineTo(lx, deckW / 2 - 3);
        ctx.stroke();
      }

      // Center guide dashes
      ctx.strokeStyle = 'rgba(245, 166, 35, 0.65)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.beginPath();
      ctx.moveTo(-halfL + 10, 0);
      ctx.lineTo(halfL - 10, 0);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.restore();
    }
  }

  private drawActiveBuild(ctx: CanvasRenderingContext2D, game: Game) {
    const ab = game.activeBuild;
    if (!ab) return;
    const pct = Math.min(1, ab.elapsed / ab.duration);

    ctx.save();
    // Crackling assembly / pouring laser beam from rover to site
    ctx.strokeStyle = '#4be1f5';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = '#4be1f5';
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.moveTo(game.rover.x, game.rover.y);
    ctx.lineTo(ab.x, ab.y);
    ctx.stroke();

    // Circular progress ring at site
    ctx.translate(ab.x, ab.y);
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 26, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#4be1f5';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 26, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
    ctx.stroke();

    const text = `${ab.label} ${Math.round(pct * 100)}%`;
    ctx.font = '700 10px monospace';
    const tw = ctx.measureText(text).width + 16;
    ctx.fillStyle = 'rgba(10, 16, 23, 0.92)';
    ctx.strokeStyle = '#4be1f5';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-tw / 2, -46, tw, 20, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#4be1f5';
    ctx.textAlign = 'center';
    ctx.fillText(text, 0, -33);
    ctx.restore();
  }

  private drawBlueprint(ctx: CanvasRenderingContext2D, game: Game) {
    const bp = game.blueprint;
    if (!bp.active) return;

    const color = bp.valid ? '#4be1f5' : '#ff5a5f';
    const fill = bp.valid ? 'rgba(75, 225, 245, 0.16)' : 'rgba(255, 90, 95, 0.18)';
    const maxReach = bp.type === 'bridge' ? 148 : bp.type === 'road' ? 136 : 115;

    ctx.save();
    // Deployment range ring around rover
    ctx.strokeStyle = 'rgba(75, 225, 245, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(game.rover.x, game.rover.y, maxReach, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Holographic tether line from rover to blueprint center
    ctx.strokeStyle = bp.valid ? 'rgba(75, 225, 245, 0.4)' : 'rgba(255, 90, 95, 0.4)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(game.rover.x, game.rover.y);
    ctx.lineTo(bp.x, bp.y);
    ctx.stroke();

    // Preview signal or charge radius for Relay / Charger!
    if (bp.type === 'relay' && bp.valid) {
      const elev = game.world.getElevationAt(bp.x, bp.y);
      const previewR = Math.round(350 + elev * 260);
      ctx.strokeStyle = 'rgba(75, 225, 245, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, previewR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (bp.type === 'charger' && bp.valid) {
      ctx.strokeStyle = 'rgba(69, 229, 140, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.arc(bp.x, bp.y, 95, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.translate(bp.x, bp.y);
    ctx.rotate(bp.angle);

    if (bp.type === 'bridge') {
      const halfL = bp.length / 2;
      const halfW = bp.width / 2;
      const deckW = bp.width - 12;
      const segCount = 5;
      const segLen = (bp.length - 20) / segCount;
      ctx.fillStyle = fill;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      for (let i = 0; i < segCount; i++) {
        const sx = -halfL + 10 + i * segLen;
        for (const side of [-1, 1]) {
          const sy = side * (halfW - 4);
          ctx.beginPath();
          ctx.roundRect(sx + 2, sy - 4.5, segLen - 4, 9, 4);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.setLineDash([8, 5]);
      ctx.fillRect(-halfL, -deckW / 2, bp.length, deckW);
      ctx.strokeRect(-halfL, -deckW / 2, bp.length, deckW);
      ctx.setLineDash([]);
    } else if (bp.type === 'road') {
      const halfL = bp.length / 2;
      const halfW = bp.width / 2;
      ctx.fillStyle = fill;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 5]);
      ctx.fillRect(-halfL, -halfW, bp.length, bp.width);
      ctx.strokeRect(-halfL, -halfW, bp.length, bp.width);
      ctx.setLineDash([]);
    } else {
      ctx.fillStyle = fill;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, bp.type === 'anchor' ? 10 : 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();

    // Floating status pill above blueprint
    ctx.save();
    ctx.translate(bp.x, bp.y - 44);
    const rotatable = bp.type === 'bridge' || bp.type === 'road';
    const label = bp.valid
      ? `${bp.reason}${rotatable ? '  ·  [R] ROTATE' : ''}`
      : bp.reason;
    ctx.font = '700 10px monospace';
    const tw = ctx.measureText(label).width + 18;
    ctx.fillStyle = 'rgba(10, 16, 23, 0.9)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-tw / 2, -11, tw, 22, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(label, 0, 3);
    ctx.restore();
  }

  private drawSignalNetwork(ctx: CanvasRenderingContext2D, game: Game) {
    if (game.world.levelId === 'proving') return;
    const nodes: { x: number; y: number; r: number }[] = [];

    for (const b of game.world.bunkers) {
      if (b.connected) nodes.push({ x: b.x, y: b.y, r: b.signalRadius });
    }
    for (const st of game.world.structures) {
      if (st.type === 'relay') nodes.push({ x: st.x, y: st.y, r: st.radius });
    }

    // Subtle cyan coverage fill + dashed boundary
    for (const n of nodes) {
      ctx.fillStyle = 'rgba(75, 225, 245, 0.045)';
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.strokeStyle = 'rgba(75, 225, 245, 0.34)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([10, 8]);
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Glowing "strand" links between overlapping signal nodes
    ctx.strokeStyle = 'rgba(75, 225, 245, 0.22)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const d = Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y);
        if (d < nodes[i].r + nodes[j].r) {
          ctx.beginPath();
          ctx.moveTo(nodes[i].x, nodes[i].y);
          ctx.lineTo(nodes[j].x, nodes[j].y);
          ctx.stroke();
        }
      }
    }
  }

  private drawBunkers(ctx: CanvasRenderingContext2D, game: Game) {
    for (const b of game.world.bunkers) {
      const isDest = game.activeContracts.some((c) => c.toId === b.id);

      // Outer landing pad ring
      ctx.save();
      ctx.translate(b.x, b.y);

      ctx.fillStyle = b.connected
        ? 'rgba(75, 225, 245, 0.08)'
        : 'rgba(245, 166, 35, 0.07)';
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 20, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isDest
        ? '#f5a623'
        : b.connected
        ? 'rgba(75, 225, 245, 0.65)'
        : 'rgba(245, 166, 35, 0.45)';
      ctx.lineWidth = isDest ? 3 : 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.arc(0, 0, b.radius + 14, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Pulsing destination ring
      if (isDest) {
        const pulse = (this.t * 1.4) % 1;
        ctx.strokeStyle = `rgba(245, 166, 35, ${1 - pulse})`;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, b.radius + 14 + pulse * 36, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Armored Octagonal Bunker Hatch
      ctx.fillStyle = '#1b242d';
      ctx.strokeStyle = b.connected ? '#4be1f5' : '#8a99a8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
        const px = Math.cos(a) * 34;
        const py = Math.sin(a) * 34;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner hatch doors
      ctx.fillStyle = '#283542';
      ctx.fillRect(-18, -12, 36, 24);
      ctx.strokeStyle = '#f5a623';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, -12);
      ctx.lineTo(0, 12);
      ctx.stroke();

      // Status beacon
      ctx.fillStyle = b.connected ? '#4be1f5' : '#f5a623';
      ctx.beginPath();
      ctx.arc(0, 0, 5, 0, Math.PI * 2);
      ctx.fill();

      // Label
      ctx.font = '700 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e6f2f8';
      ctx.fillText(b.name, 0, -b.radius - 22);
      ctx.font = '600 10px monospace';
      ctx.fillStyle = b.connected ? '#4be1f5' : '#f5a623';
      ctx.fillText(
        b.connected ? `ONLINE // LVL ${b.level}` : 'OFFLINE — DELIVER TO LINK',
        0,
        -b.radius - 9
      );

      ctx.restore();
    }
  }

  private drawStructures(ctx: CanvasRenderingContext2D, game: Game) {
    for (const st of game.world.structures) {
      ctx.save();
      ctx.translate(st.x, st.y);

      if (st.type === 'relay') {
        const pulse = (this.t * 0.9) % 1;
        ctx.strokeStyle = `rgba(75, 225, 245, ${(1 - pulse) * 0.6})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 14 + pulse * 30, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#14202b';
        ctx.strokeStyle = '#4be1f5';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#4be1f5';
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fill();
      } else if (st.type === 'charger') {
        // Glowing green charge radius
        ctx.fillStyle = 'rgba(69, 229, 140, 0.09)';
        ctx.beginPath();
        ctx.arc(0, 0, st.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(69, 229, 140, 0.5)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, st.radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        // Solar panels
        ctx.fillStyle = '#1b3a4b';
        ctx.strokeStyle = '#45e58c';
        ctx.lineWidth = 1.5;
        ctx.fillRect(-16, -7, 32, 14);
        ctx.strokeRect(-16, -7, 32, 14);
      } else if (st.type === 'anchor') {
        ctx.fillStyle = '#263038';
        ctx.strokeStyle = '#f5a623';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private drawSalvage(ctx: CanvasRenderingContext2D, game: Game) {
    const highlight = game.scanHighlightTimer > 0;
    for (const s of game.world.salvage) {
      if (s.collected) continue;
      ctx.save();
      ctx.translate(s.x, s.y);

      if (highlight) {
        ctx.strokeStyle = 'rgba(245, 166, 35, 0.7)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, 14 + Math.sin(this.t * 8) * 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = '#f5a623';
      ctx.strokeStyle = '#14191f';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-6, -5, 12, 10);
      ctx.strokeRect(-6, -5, 12, 10);
      ctx.restore();
    }
  }

  private drawDroppedCargo(ctx: CanvasRenderingContext2D, game: Game) {
    for (const d of game.droppedCargo) {
      ctx.save();
      ctx.translate(d.x, d.y);

      const w = 6 + d.item.gridW * 3;
      const h = 5 + d.item.gridH * 3;

      // Ground contact shadow (shrinks slightly as crate bounces in the air!)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.ellipse(2, 2.5, w * 0.55, h * 0.55, d.angle, 0, Math.PI * 2);
      ctx.fill();

      if (d.zHeight <= 0.5) {
        ctx.strokeStyle = 'rgba(255, 90, 95, 0.65)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, 13 + Math.sin(this.t * 7) * 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Elevated crate tumbling through air
      ctx.translate(-d.zHeight * 0.25, -d.zHeight * 0.65);
      ctx.rotate(d.angle);
      ctx.fillStyle = d.item.color;
      ctx.strokeStyle = '#10161d';
      ctx.lineWidth = 1.4;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }
  }

  private drawAutoMules(ctx: CanvasRenderingContext2D, game: Game) {
    for (const m of game.autoMules) {
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.rotate(m.angle);

      // Headlight
      ctx.fillStyle = 'rgba(69, 229, 140, 0.18)';
      ctx.beginPath();
      ctx.moveTo(8, 0);
      ctx.lineTo(36, -12);
      ctx.lineTo(36, 12);
      ctx.closePath();
      ctx.fill();

      // Chassis
      ctx.fillStyle = '#20362a';
      ctx.strokeStyle = '#45e58c';
      ctx.lineWidth = 1.5;
      ctx.fillRect(-10, -7, 20, 14);
      ctx.strokeRect(-10, -7, 20, 14);

      ctx.fillStyle = '#45e58c';
      ctx.fillRect(3, -3, 4, 6);
      ctx.restore();
    }
  }

  private drawWinch(ctx: CanvasRenderingContext2D, game: Game) {
    const r = game.rover;
    if (!r.winchActive || !r.winchTarget) return;

    ctx.save();
    ctx.strokeStyle = '#4be1f5';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = '#4be1f5';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(r.x, r.y);
    ctx.lineTo(r.winchTarget.x, r.winchTarget.y);
    ctx.stroke();

    // Anchor lock ring
    ctx.beginPath();
    ctx.arc(r.winchTarget.x, r.winchTarget.y, 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawRover(ctx: CanvasRenderingContext2D, game: Game) {
    const r = game.rover;
    const spec = r.spec;
    const halfL = spec.length * 0.5;
    const halfW = spec.width * 0.5;

    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.angle);

    // Headlight beam from actual nose
    const grad = ctx.createLinearGradient(halfL - 2, 0, halfL + 102, 0);
    grad.addColorStop(0, 'rgba(220, 248, 255, 0.24)');
    grad.addColorStop(1, 'rgba(220, 248, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(halfL - 2, -halfW * 0.55);
    ctx.lineTo(halfL + 102, -36);
    ctx.lineTo(halfL + 102, 36);
    ctx.lineTo(halfL - 2, halfW * 0.55);
    ctx.closePath();
    ctx.fill();

    // Soft chassis shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
    ctx.beginPath();
    ctx.roundRect(-halfL - 1, -halfW - 1, spec.length + 3, spec.width + 4, 5);
    ctx.fill();

    // Universal N-Wheel Rendering — 100% synced to spec.axles physics geometry!
    for (const axle of spec.axles) {
      const steer = r.steerAngle * axle.steerFactor;
      const wLen = Math.max(6.2, ((axle.wheelRadiusCm ?? spec.wheelRadiusCm) / 38) * 7.4);
      const wWid = Math.max(3.4, (axle.tireWidthFactor ?? spec.tireWidthFactor) * 4.0);
      const isDriven = axle.driveShare > 0;

      for (const side of [-1, 1]) {
        ctx.save();
        ctx.translate(axle.rx, side * axle.halfTrack);
        ctx.rotate(steer);
        ctx.fillStyle = '#11161b';
        ctx.strokeStyle = isDriven ? '#2e3a46' : '#20262c';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.roundRect(-wLen * 0.5, -wWid * 0.5, wLen, wWid, 1.2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // Main Chassis Body
    ctx.fillStyle = spec.bodyColor;
    ctx.strokeStyle = '#1a242e';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-halfL, -halfW, spec.length, spec.width, 4);
    ctx.fill();
    ctx.stroke();

    // Forward Cockpit Cab & Visor
    const cabLen = Math.min(11, spec.length * 0.3);
    const cabX = halfL - cabLen - 2;
    const cabW = spec.width - 5;
    ctx.fillStyle = spec.cabColor;
    ctx.beginPath();
    ctx.roundRect(cabX, -cabW * 0.5, cabLen, cabW, 2);
    ctx.fill();
    ctx.fillStyle = r.signal > 0.25 ? spec.accentColor : '#ff5a5f';
    ctx.fillRect(cabX + cabLen - 3, -cabW * 0.42, 2.5, cabW * 0.84);

    // Rear 3D Cargo Bed — render Z-sorted crates with elevation shadow & strap bands!
    const bedX = -halfL + 2.5;
    const bedY = -halfW + 2.2;
    const bedLen = Math.max(10, cabX - bedX - 2.2);
    const bedWid = spec.width - 4.4;
    ctx.fillStyle = '#2d3944';
    ctx.fillRect(bedX, bedY, bedLen, bedWid);

    const cols = game.deckCols;
    const rows = game.deckRows;
    const sortedDeck = [...game.deckItems]
      .filter((it) => it.deckX >= 0 && it.deckY >= 0)
      .sort((a, b) => a.deckZ - b.deckZ);

    for (const item of sortedDeck) {
      const zLift = item.deckZ * 1.3;
      const sx = item.slideX ?? 0;
      const sy = item.slideY ?? 0;
      const rx = bedX + bedLen * (1 - (item.deckY + item.gridH + sy) / rows) + 0.6 - zLift * 0.4;
      const rw = Math.max(2, (bedLen * item.gridH) / rows - 1.2);
      const ry = bedY + (bedWid * (item.deckX + sx)) / cols + 0.6 - zLift * 0.4;
      const rh = Math.max(2, (bedWid * item.gridW) / cols - 1.2);

      if (item.deckZ > 0) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
        ctx.fillRect(rx + 1.4, ry + 1.4, rw, rh);
      }

      ctx.fillStyle = item.color;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeStyle = item.deckZ > 0 && !item.strapped ? '#ff5a5f' : 'rgba(0, 0, 0, 0.55)';
      ctx.lineWidth = item.deckZ > 0 && !item.strapped ? 0.9 : 0.6;
      ctx.strokeRect(rx, ry, rw, rh);

      if (item.strapped) {
        const t = Math.max(0, Math.min(1.2, item.strapStress ?? 0));
        ctx.strokeStyle =
          t > 0.72
            ? 'rgba(255, 59, 63, 0.95)'
            : t > 0.36
            ? 'rgba(255, 140, 36, 0.92)'
            : 'rgba(245, 166, 35, 0.85)';
        ctx.lineWidth = t > 0.65 ? 1.05 : 0.7;
        ctx.beginPath();
        ctx.moveTo(rx, ry + rh * 0.5);
        ctx.lineTo(rx + rw, ry + rh * 0.5);
        ctx.stroke();
      }
    }

    // Front Mounted Equipment (anchored cleanly to actual vehicle nose!)
    const noseX = halfL;
    if (game.equippedAttachment === 'grader') {
      ctx.strokeStyle = '#6c7a86';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(noseX - 1, -halfW * 0.65);
      ctx.lineTo(noseX + 4, -halfW);
      ctx.moveTo(noseX - 1, halfW * 0.65);
      ctx.lineTo(noseX + 4, halfW);
      ctx.stroke();
      ctx.fillStyle = '#f5a623';
      ctx.strokeStyle = '#141a21';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(noseX + 4, -halfW - 6);
      ctx.lineTo(noseX + 8, -halfW - 5);
      ctx.lineTo(noseX + 6, halfW + 5);
      ctx.lineTo(noseX + 2, halfW + 6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (game.equippedAttachment === 'roller') {
      ctx.strokeStyle = '#5a6672';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(noseX - 1, -halfW - 2);
      ctx.lineTo(noseX + 6, -halfW - 3);
      ctx.moveTo(noseX - 1, halfW + 2);
      ctx.lineTo(noseX + 6, halfW + 3);
      ctx.stroke();
      ctx.fillStyle = '#c89b2b';
      ctx.strokeStyle = '#141a21';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(noseX + 3, -halfW - 5, 8, spec.width + 10, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(noseX + 6, -halfW - 3);
      ctx.lineTo(noseX + 6, halfW + 3);
      ctx.moveTo(noseX + 9, -halfW - 3);
      ctx.lineTo(noseX + 9, halfW + 3);
      ctx.stroke();
    }

    // Rear Brake Lights & Reverse Lights
    const tailX = -halfL - 1;
    if (r.isBraking) {
      ctx.fillStyle = '#ff3b3f';
      ctx.shadowColor = '#ff3b3f';
      ctx.shadowBlur = 8;
      ctx.fillRect(tailX, -halfW + 1.5, 2.5, 4);
      ctx.fillRect(tailX, halfW - 5.5, 2.5, 4);
      ctx.shadowBlur = 0;
    } else if (r.isReversing) {
      ctx.fillStyle = '#e8f7ff';
      ctx.shadowColor = '#ffffff';
      ctx.shadowBlur = 8;
      ctx.fillRect(tailX, -halfW + 1.5, 2.5, 4);
      ctx.fillRect(tailX, halfW - 5.5, 2.5, 4);
      ctx.shadowBlur = 0;
    }

    // Refueling / Charging aura
    if (r.isRefueling) {
      ctx.strokeStyle = 'rgba(69, 229, 140, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, halfL + 7 + Math.sin(this.t * 6) * 2, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawPhysicsDebug(ctx: CanvasRenderingContext2D, game: Game) {
    const r = game.rover;
    const d = r.debug;
    const fwdX = Math.cos(r.angle);
    const fwdY = Math.sin(r.angle);

    ctx.save();

    // 1. Heading reference line (dashed cyan)
    ctx.strokeStyle = 'rgba(75, 225, 245, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(r.x, r.y);
    ctx.lineTo(r.x + fwdX * 56, r.y + fwdY * 56);
    ctx.stroke();
    ctx.setLineDash([]);

    // 2. Actual Velocity Vector (bright white -> shows slip angle vs heading!)
    if (r.speed > 4) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(r.x, r.y);
      ctx.lineTo(r.x + r.vx * 0.42, r.y + r.vy * 0.42);
      ctx.stroke();
    }

    // 3. Per-Wheel Contact Patches & Live Force Vectors (FL, FR, RL, RR)
    for (const w of d.wheels) {
      const color = w.locked ? '#ff4d52' : w.spinning ? '#f5a623' : '#45e58c';
      // Wheel contact ring
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(w.wx, w.wy, 4.2, 0, Math.PI * 2);
      ctx.fill();

      // Net world force vector from this tire contact patch
      const scale = 0.28;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(w.wx, w.wy);
      ctx.lineTo(w.wx + w.fxWorld * scale, w.wy + w.fyWorld * scale);
      ctx.stroke();
    }

    // 4. Physical CG Crosshair
    ctx.strokeStyle = '#ff66ff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(r.x, r.y, 4, 0, Math.PI * 2);
    ctx.moveTo(r.x - 7, r.y);
    ctx.lineTo(r.x + 7, r.y);
    ctx.moveTo(r.x, r.y - 7);
    ctx.lineTo(r.x, r.y + 7);
    ctx.stroke();

    ctx.restore();
  }

  private drawEdgeWaypoints(
    ctx: CanvasRenderingContext2D,
    game: Game,
    vw: number,
    vh: number
  ) {
    const destIds = new Set(game.activeContracts.map((c) => c.toId));

    for (const b of game.world.bunkers) {
      const isDest = destIds.has(b.id);
      if (!isDest && game.scanHighlightTimer <= 0) continue;

      const sx = (b.x - game.cam.x) * game.cam.zoom + vw / 2;
      const sy = (b.y - game.cam.y) * game.cam.zoom + vh / 2;

      // Skip if already visible on screen
      if (sx > 40 && sx < vw - 40 && sy > 80 && sy < vh - 100) continue;

      const angle = Math.atan2(sy - vh / 2, sx - vw / 2);
      const padX = vw / 2 - 58;
      const padY = vh / 2 - 96;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const scale = Math.min(
        Math.abs(padX / (cos || 0.0001)),
        Math.abs(padY / (sin || 0.0001))
      );

      const wx = vw / 2 + cos * scale;
      const wy = vh / 2 + sin * scale;
      const distMeters = Math.round(Math.hypot(b.x - game.rover.x, b.y - game.rover.y) / 4);

      ctx.save();
      ctx.translate(wx, wy);

      // Marker pill
      ctx.fillStyle = 'rgba(10, 16, 23, 0.88)';
      ctx.strokeStyle = isDest ? '#f5a623' : '#4be1f5';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-36, -13, 72, 26, 5);
      ctx.fill();
      ctx.stroke();

      ctx.font = '700 10px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = isDest ? '#f5a623' : '#4be1f5';
      ctx.fillText(b.code, 0, -1);
      ctx.font = '600 9px monospace';
      ctx.fillStyle = '#c2d6e3';
      ctx.fillText(`${distMeters}m`, 0, 9);

      ctx.restore();
    }
  }

  private renderMinimap(game: Game) {
    const mctx = this.miniCtx;
    const mw = this.miniCanvas.width;
    const mh = this.miniCanvas.height;
    const sx = mw / WORLD_W;
    const sy = mh / WORLD_H;

    mctx.drawImage(this.miniBg, 0, 0);

    // Signal bubbles (skipped on Proving Ground which has clean global coverage)
    if (game.world.levelId !== 'proving') {
      mctx.fillStyle = 'rgba(75, 225, 245, 0.16)';
      mctx.strokeStyle = 'rgba(75, 225, 245, 0.5)';
      mctx.lineWidth = 1;
      for (const b of game.world.bunkers) {
        if (!b.connected) continue;
        mctx.beginPath();
        mctx.arc(b.x * sx, b.y * sy, b.signalRadius * sx, 0, Math.PI * 2);
        mctx.fill();
        mctx.stroke();
      }
      for (const st of game.world.structures) {
        if (st.type === 'relay') {
          mctx.beginPath();
          mctx.arc(st.x * sx, st.y * sy, st.radius * sx, 0, Math.PI * 2);
          mctx.fill();
          mctx.stroke();
        }
      }
    }

    // Bunkers
    const destIds = new Set(game.activeContracts.map((c) => c.toId));
    for (const b of game.world.bunkers) {
      mctx.fillStyle = destIds.has(b.id)
        ? '#f5a623'
        : b.connected
        ? '#4be1f5'
        : '#9aaab8';
      mctx.beginPath();
      mctx.arc(b.x * sx, b.y * sy, destIds.has(b.id) ? 4 : 3, 0, Math.PI * 2);
      mctx.fill();
    }

    // Auto-mules
    mctx.fillStyle = '#45e58c';
    for (const m of game.autoMules) {
      mctx.fillRect(m.x * sx - 1.5, m.y * sy - 1.5, 3, 3);
    }

    // Rover arrow
    mctx.save();
    mctx.translate(game.rover.x * sx, game.rover.y * sy);
    mctx.rotate(game.rover.angle);
    mctx.fillStyle = '#ffffff';
    mctx.beginPath();
    mctx.moveTo(5, 0);
    mctx.lineTo(-3, -3);
    mctx.lineTo(-3, 3);
    mctx.closePath();
    mctx.fill();
    mctx.restore();
  }
}
