import { SoundEngine } from './audio';
import { Game } from './game';
import { Renderer } from './renderer';
import { Bunker, LevelId } from './types';
import { VEHICLE_ORDER, VEHICLE_SPECS, VehicleId } from './vehicles';
import { BunkerModalUI } from './ui/bunkerModal';
import { CargoModalUI } from './ui/cargoModal';
import { DebugOverlayUI } from './ui/debugOverlay';
import { HudUI } from './ui/hud';
import { SideViewUI } from './ui/sideView';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const miniCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
const helpModal = document.getElementById('help-modal')!;
const levelSelect = document.getElementById('level-select') as HTMLSelectElement;
const vehicleSelect = document.getElementById('vehicle-select') as HTMLSelectElement;

const LEVEL_STORAGE_KEY = 'strandlink_level';
const VEHICLE_STORAGE_KEY = 'strandlink_vehicle';

function getSavedLevel(): LevelId {
  return localStorage.getItem(LEVEL_STORAGE_KEY) === 'proving'
    ? 'proving'
    : 'frontier';
}

function getSavedVehicle(): VehicleId {
  const raw = localStorage.getItem(VEHICLE_STORAGE_KEY) as VehicleId | null;
  return raw && raw in VEHICLE_SPECS ? raw : 'r09_4x4';
}

// Populate vehicle selector from VEHICLE_ORDER (single source of truth)
vehicleSelect.innerHTML = '';
for (const id of VEHICLE_ORDER) {
  const opt = document.createElement('option');
  opt.value = id;
  opt.textContent = VEHICLE_SPECS[id].shortName;
  vehicleSelect.appendChild(opt);
}

const initialLevel = getSavedLevel();
const initialVehicle = getSavedVehicle();
levelSelect.value = initialLevel;
vehicleSelect.value = initialVehicle;

const sound = new SoundEngine();
const game = new Game(sound, initialLevel, initialVehicle);
const renderer = new Renderer(canvas, miniCanvas);
renderer.resize();
renderer.bakeMinimap(game);

const cargoModal = new CargoModalUI(game, sound);
const bunkerModal = new BunkerModalUI(game, sound);
const debugOverlay = new DebugOverlayUI(game);
const sideView = new SideViewUI(game);
const hud = new HudUI(game, sound, () => openCargo());

let nearBunker: Bunker | null = null;

function openCargo() {
  bunkerModal.close();
  helpModal.classList.add('hidden');
  cargoModal.open();
}

function openBunker(bunker: Bunker) {
  cargoModal.close();
  helpModal.classList.add('hidden');
  bunkerModal.open(bunker);
}

function closeModals() {
  bunkerModal.close();
  cargoModal.close();
  helpModal.classList.add('hidden');
  game.paused = false;
}

game.onToast = (msg) => hud.showToast(msg);
game.onBunkerChange = (b) => {
  nearBunker = b;
  hud.setNearBunker(b);
};
game.onContractsChanged = () => {
  hud.renderManifest();
  hud.renderDynamicBar();
  if (bunkerModal.openBunker) bunkerModal.renderBody();
};

// Window & Input Events
window.addEventListener('resize', () => renderer.resize());

window.addEventListener('keydown', (e) => {
  sound.unlock();
  if (e.code === 'F3' || e.code === 'Backquote') {
    e.preventDefault();
    debugOverlay.toggle();
    return;
  }

  if (e.code === 'Tab' || e.code === 'KeyI') {
    e.preventDefault();
    if (cargoModal.isOpen) closeModals();
    else if (!bunkerModal.openBunker) openCargo();
    return;
  }

  if (e.code === 'Escape') {
    if (cargoModal.isOpen && cargoModal.cancelHeld()) return;
    if (bunkerModal.openBunker && bunkerModal.cancelHeld()) return;
    if (game.blueprint.active) {
      game.cancelBlueprint();
      hud.renderDynamicBar();
      return;
    }
    closeModals();
    return;
  }

  if (cargoModal.isOpen) {
    if (e.code === 'KeyR') cargoModal.rotateHeld();
    return;
  }

  if (bunkerModal.openBunker) {
    if (e.code === 'KeyR') bunkerModal.rotateHeld();
    return;
  }

  if (game.paused) return;

  if (
    e.ctrlKey &&
    (e.code === 'KeyW' || e.code === 'KeyS' || e.code === 'ArrowUp' || e.code === 'ArrowDown')
  ) {
    e.preventDefault();
  }

  game.keys.add(e.code);

  if (e.code === 'KeyR' && game.blueprint.active) {
    game.rotateBlueprint(Math.PI / 12);
    return;
  }

  if (e.code === 'KeyB') {
    game.interactRoadSite();
    return;
  }

  if (e.code === 'KeyL') {
    game.toggleLowRange();
    return;
  }

  if (e.code === 'Space' || e.code === 'KeyQ') {
    e.preventDefault();
    game.triggerScanner();
  } else if (e.code === 'KeyF' && nearBunker) {
    openBunker(nearBunker);
  } else if (e.code === 'KeyV') {
    game.toggleBlueprint('road');
    hud.renderDynamicBar();
  } else if (e.code.startsWith('Digit')) {
    const n = Number(e.code.slice(5));
    if (n >= 1 && n <= 5) {
      game.useDynamicShortcut(n - 1);
      hud.renderDynamicBar();
    }
  }
});

window.addEventListener('keyup', (e) => {
  game.keys.delete(e.code);
});

canvas.addEventListener('mousemove', (e) => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  game.mouseWorld.x = (e.clientX - vw / 2) / game.cam.zoom + game.cam.x;
  game.mouseWorld.y = (e.clientY - vh / 2) / game.cam.zoom + game.cam.y;
});

canvas.addEventListener('mousedown', (e) => {
  sound.unlock();
  if (e.button === 0 && game.blueprint.active) {
    game.confirmBlueprint();
    hud.renderDynamicBar();
    return;
  }
  if (e.button === 2) {
    if (game.blueprint.active) {
      game.cancelBlueprint();
      hud.renderDynamicBar();
      return;
    }
    game.mouseRightDown = true;
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 2) game.mouseRightDown = false;
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.1 : 0.1;
    game.cam.targetZoom = Math.max(0.55, Math.min(1.65, game.cam.targetZoom + delta));
  },
  { passive: false }
);

// Header & Modal Buttons
document.getElementById('btn-open-dock')!.onclick = () => {
  sound.unlock();
  if (nearBunker) openBunker(nearBunker);
};
document.getElementById('btn-close-modal')!.onclick = closeModals;
document.getElementById('btn-close-help')!.onclick = closeModals;
document.getElementById('btn-start-play')!.onclick = closeModals;
document.getElementById('btn-close-cargo')!.onclick = closeModals;

document.getElementById('btn-cargo-card')!.onclick = () => {
  sound.unlock();
  if (cargoModal.isOpen) closeModals();
  else openCargo();
};

document.getElementById('btn-help')!.onclick = () => {
  game.paused = true;
  helpModal.classList.remove('hidden');
};

document.getElementById('btn-recover')!.onclick = () => {
  sound.unlock();
  game.recallToHub();
};

const btnAudio = document.getElementById('btn-audio')!;
const iconSoundOn = btnAudio.querySelector('.icon-sound-on')!;
const iconSoundOff = btnAudio.querySelector('.icon-sound-off')!;
btnAudio.onclick = () => {
  sound.unlock();
  sound.setEnabled(!sound.enabled);
  iconSoundOn.classList.toggle('hidden', !sound.enabled);
  iconSoundOff.classList.toggle('hidden', sound.enabled);
  btnAudio.classList.toggle('muted', !sound.enabled);
};

vehicleSelect.onchange = () => {
  sound.unlock();
  const nextId = vehicleSelect.value as VehicleId;
  if (nextId in VEHICLE_SPECS) {
    localStorage.setItem(VEHICLE_STORAGE_KEY, nextId);
    closeModals();
    game.selectVehicle(nextId);
  }
  vehicleSelect.blur();
};

levelSelect.onchange = () => {
  sound.unlock();
  const next = (levelSelect.value === 'proving' ? 'proving' : 'frontier') as LevelId;
  localStorage.setItem(LEVEL_STORAGE_KEY, next);
  closeModals();
  game.loadLevel(next);
  renderer.bakeMinimap(game);
  hud.renderManifest();
  hud.renderDynamicBar();
  hud.showToast({
    text:
      next === 'proving'
        ? 'Loaded PROVING GROUND (Test Track · $9999 · Full Signal).'
        : 'Loaded FRONTIER (Main Logistics Map).',
    tone: 'good',
  });
  levelSelect.blur();
};

// Boot UI & Loop
hud.renderManifest();
hud.renderDynamicBar();
hud.showToast({
  text:
    initialLevel === 'proving'
      ? 'PROVING GROUND ready. Test gears, lockup, mud, skidpad & hillclimb!'
      : 'Welcome, Operator. Press [F] at HUB-01 to load your first contract!',
  tone: 'info',
});

let last = performance.now();
function loop(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  game.update(dt);
  renderer.render(game, dt);
  hud.update();
  sideView.render(dt);
  debugOverlay.update();

  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
