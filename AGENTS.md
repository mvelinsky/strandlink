# AGENTS.md — STRANDLINK

**STRANDLINK** is a top-down 2D *Death Stranding*-inspired surface-rover logistics game built with **Vite + TypeScript + HTML5 Canvas + Web Audio API** (zero external runtime dependencies).

Players pilot surface vehicles across continuous, deformable off-road terrain, manage physical cargo weight & balance on a grid deck, haul deliveries, and build multi-stage logistics infrastructure (relay towers, pontoon bridges, staged highways, and organic gravel patches).

---

## Quick Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start Vite dev server (default `http://localhost:5173/`) |
| `npm run test:physics` | Run headless Node TypeScript physics & terramechanics suite (37 assertions in `scripts/test-physics.ts`) |
| `npm run build` | Type-check (`tsc`) and build production bundle (`vite build`) |

Always run `npm run test:physics && npm run build` after any physics, terrain, or vehicle change.

---

## Architecture Map

```text
src/
├── main.ts            # Entry point, input bindings, localStorage persistence (map & vehicle), RAF loop
├── game.ts            # Top-level game coordinator (contracts, economy, vehicle swap, updates)
├── types.ts           # Shared domain types (SoilSample, DeckItem, RoadSite, Contract, Upgrades)
├── vehicles.ts        # Declarative N-wheel VehicleSpec & AxleSpec presets (4x4, RWD, FWD, 6x6, 10x10)
├── vehicle.ts         # Universal N-wheel physics solver (ICE, gearbox, torque converter, VLSD, Pacejka, Bekker-Wong sinkage)
├── surfaces.ts        # Continuous tire-surface property solver derived from SoilSample & bearingK
├── world.ts           # Procedural maps (Frontier & Proving Ground), continuous Float32Array soil fields, terrain cache & rut decals
├── cargo.ts           # Grid-based CargoDeck layout, mass/CG/inertia computation, front attachments
├── construction.ts    # Blueprints, pontoon bridges, multi-stage road building, organic gravel dumping
├── renderer.ts        # Top-down world, N-wheel spec-synced vehicle rendering, debug vectors, minimap
├── audio.ts           # Procedural Web Audio synthesizer (diesel engine rumble, skid, winch, pings)
├── style.css          # Consolidated diegetic HUD & modal styles
└── ui/
    ├── hud.ts         # Top-corner pills, 18-LED tachometer, silent slip/lock glyphs, SVG deck dock
    ├── sideView.ts    # Live graphic N-axle cutaway (diesel sight-glass, signal arcs, soil gradient, subsurface axle-load shadows)
    ├── debugOverlay.ts# Toggleable [F3 / `] ICE curve & N-wheel live telemetry overlay
    ├── cargoModal.ts  # Interactive [TAB] cargo arrangement, CG visualizer & front mount selector
    └── bunkerModal.ts # Bunker terminal [F] (contracts, build kits, upgrades, Auto-Mule automation)

scripts/
├── testbed.ts            # Headless fluent simulation sandbox (`TestbedWorld`, `SimulationRun`) for prototyping physics
├── test-physics.ts       # Automated headless physics regression suite (`npm run test:physics`)
└── exp-terramechanics.ts # Standalone Bekker sinkage & belly-drag experiment script
```

---

## Core Engineering & Physics Principles

These are strict design invariants established with the project owner. **Do not regress them.**

### 1. Emergent Physics Only — No Naive Boolean Hacks
- **Never branch tire/chassis physics on `if (isSpinning)` or `if (isLocked)`.**
- Wheelspin, brake lockup, power-on sand understeer, lift-off turn-in, split-mu pull, and tire marks MUST emerge continuously from the **N-wheel independent rim-speed Combined-Slip Pacejka Magic Formula**, **VLSD**, and **Hydraulic Torque Converter** in `src/vehicle.ts`.
- `wheelsSpinning` and `wheelsLocked` are strictly **read-only telemetry observers** computed *after* physics integration (for audio, HUD glyphs, and particles).
- Keep pure tire reaction force `tireFx` separate from rolling/viscous drag `rollDrag` when feeding forces back into wheel angular acceleration (otherwise rolling drag creates phantom wheelspin at top speed).

### 2. Universal N-Wheel Architecture (Single Source of Truth)
- Vehicles are defined declaratively in `src/vehicles.ts` via `VehicleSpec` + `AxleSpec[]` (`rx`, `halfTrack`, `steerFactor`, `driveShare`, `brakeShare`, optional per-axle tire radius/width).
- `VehicleController` (`src/vehicle.ts`), top-down `Renderer.drawRover` (`src/renderer.ts`), `SideViewUI` (`src/ui/sideView.ts`), and `DebugOverlayUI` (`src/ui/debugOverlay.ts`) **all read directly from `rover.spec`**. Never hardcode 4-wheel or 6-wheel assumptions anywhere.
- Supports arbitrary drivetrains (RWD, FWD, AWD, 6×6, 8×8, 10×10) and multi-axle steering (front steer, twin-steer, rear counter-steer).

### 3. ICE Powertrain, Gearbox, Braking & Steering Feel
- Powertrain is an **Internal Combustion Engine (Diesel)** burning fuel in liters — not an electric motor. Includes realistic RPM torque/power curves, rev limiter, compression engine braking off-throttle, automatic 5-speed HI-range (`1–5`), and governed **LO-range crawler (`L1–L2`, key `L`)** with tighter VLSD lock to crawl through mud without excavating ruts.
- **Brake / Reverse rules:**
  - Moving forward + `S` brakes smoothly to `0` and holds (never reverses until `S` is released and pressed again).
  - Releasing `S` while reversing auto-applies smooth brakes.
  - Pressing `W` while reversing immediately applies forward drive torque via the hydraulic torque converter (breaking traction / spinning tires on loose surfaces).
- **Smart keyboard steering:** Speed-sensitive max lock (`~39°` low speed → `~12°` at highway speed), surgical short-tap precision, drift counter-steer bonus, and high-speed caster self-alignment.

### 4. Continuous Terramechanics ("Dirt Is Hard Mud")
- Natural earth (`dirt` ↔ `mud`) is **one continuous deformable soil medium** stored as bilinearly sampled `Float32Array` fields (`mudDepthCm`, `bearingK`, `rutDepthCm`, `gravelFill`, `moisture`, `wear`) in `src/world.ts`.
- **Do not treat dirt as thin mud on top of shallow bedrock.** Dirt has deep natural earth held up by high bearing stiffness (`bearingK ≈ 135–225`); bog has low `bearingK ≈ 34–46`.
- **Bekker-Wong sinkage & belly-drag:**
  - Each wheel tracks physical sinkage in `cm`. Spinning tires (`excessSlip`) shovel soft soil out from under themselves and cannot climb out until slip drops or firmer ground is reached.
  - When average sinkage exceeds chassis `clearanceCm`, the chassis belly contacts the mud ridge — **physically unloading the tires** and adding belly-suction drag (emergent high-centering).
  - Dumping a `Gravel Aggregate` bag anywhere on soft mud physically increases `gravelFill` & `bearingK` and reduces rut depth so a bogged vehicle can recover.
- **Elevation smoothing:** Terrain elevation MUST be smoothed (`smoothElevation` in `src/world.ts`) so adjacent tiles never form invisible vertical gravity cliff walls.
- **River physics:** Use relative hydrodynamic velocity `(v_water - v_vehicle)` weighted by per-wheel water immersion — never a constant force that accelerates vehicles faster than the river.

---

## UI & Visual Design Philosophy: **Show > Tell**

- **Keep the viewport uncluttered (~90%+ open world).** Avoid redundant `"LABEL + progress bar + text readout"` metric cards or permanent walls of control hints.
- **Consolidate vehicle telemetry into the Bottom-Left Diegetic Pod (`#hud-drivetrain` + `#sideview-canvas`):**
  - Left channel: vertical **Diesel Sight-Glass** (liquid level, quarter-ticks, slope meniscus, refueling bubbles, droplet glyph — exact liters on hover).
  - Top-right corner + cab roof mast: **4 Signal Radio Arcs**.
  - Center cutaway: live N-axle chassis silhouette, continuous earth depth gradient (solid slab only on rigid `road`/`bridge`/`rock`), **subsurface red axle-load pressure shadows** blooming beneath each tire proportional to live vertical load, real suspension compression on the chassis body (**horizon tilts ONLY for actual hills, never for flat-ground braking**), cargo stack + CG diamond, mounted front tool, mud bow-wave, spray, and belly-drag glow.
  - Bottom strip: 18-LED segmented tachometer over a glowing peak-torque band, Gear, `HI`/`LO` toggle, speed, and **silent-when-off** Spin/Lock SVG glyphs.
- **Top corners:** Floating `$credits` pill + conditional active-contract tickets (hidden when empty) on top-left; one compact utility capsule (Vehicle selector, Map selector, Debug, Audio, Recall, `?` Field Manual & Keymap) on top-right.
- **Bottom-center:** Compact SVG icon dock (`1–5` dynamic deck inventory shortcuts — never hardcoded fixed build slots — plus `V` Road Survey and `TAB` Deck/Mount).

---

## Prototyping & Verification Workflow

1. **Prototype physics changes headlessly first:** Use `scripts/testbed.ts` (`TestbedWorld` + `SimulationRun`) to test hypotheses and inspect numeric traces before changing production code.
2. **Add regression assertions:** Whenever adding a new physical behavior or vehicle configuration, add deterministic assertions to `scripts/test-physics.ts` and verify `npm run test:physics` passes 100%.
3. **Verify TypeScript + Vite build:** Run `npm run build` (`tsc && vite build`) with zero warnings/errors.
4. **Visually test on `PROVING GROUND`:** Switch the map selector to `PROVING GROUND` (persistent in `localStorage`, `$9999`, `1000L` fuel, full relay signal, asphalt straight, mud pit, sand strip, hillclimb, skidpad) and inspect live behavior + `[F3]` telemetry overlay in the browser.
