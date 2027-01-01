import type { EngineStats, QualityPreset } from '../core/Engine';
import type { VehicleTelemetry } from '../entities/VehicleController';
import type { PlayerTelemetry } from '../entities/PlayerController';
import type { GameLoopState } from '../game/GameLoopState';
import type { EvacuationSnapshot } from '../game/EvacuationManager';
import {
  CRAFT_RECIPES,
  UPGRADE_DEFS,
  WEAPON_UNLOCK_COSTS,
  type CraftId,
  type UpgradeKey,
} from '../game/UpgradeSystem';
import { WEAPON_SPECS, type HitFeedback } from '../combat/WeaponSystem';
import type { Minimap } from './Minimap';

export interface HudCallbacks {
  onCameraToggle: () => void;
  onMapToggle: () => void;
  onLightsToggle: () => void;
  onTimeCycle: () => void;
  onSettingsToggle: () => void;
  onWorkbenchToggle: () => void;
  onMuteToggle: () => void;
  onQualityChange: (q: QualityPreset) => void;
  onTimeSlider: (hour: number) => void;
  onVolumeChange: (v: number) => void;
  onResetCar: () => void;
  onResetSave: () => void;
  onInteract: () => void;
  onWeaponSlot: (slot: 1 | 2 | 3 | 4) => void;
  onBuyUpgrade: (key: UpgradeKey) => void;
  onUnlockWeapon: (id: 'shotgun' | 'rifle') => void;
  onCraft: (id: CraftId) => void;
  onTouch: (control: 'gas' | 'brake' | 'left' | 'right' | 'handbrake' | 'fire', active: boolean) => void;
}

export class HudManager {
  private readonly streetEl: HTMLDivElement;
  private readonly clockEl: HTMLSpanElement;
  private readonly riskEl: HTMLSpanElement;
  private readonly safeEl: HTMLDivElement;
  private readonly outlawEl: HTMLDivElement;
  private readonly speedEl: HTMLDivElement;
  private readonly gearEl: HTMLSpanElement;
  private readonly rpmBar: HTMLDivElement;
  private readonly fuelEl: HTMLSpanElement;
  private readonly nitroBar: HTMLDivElement;
  private readonly hpBar: HTMLDivElement;
  private readonly carHpTextEl: HTMLSpanElement;
  private readonly modeTitleEl: HTMLDivElement;
  private readonly driveCard: HTMLDivElement;
  private readonly footCard: HTMLDivElement;
  private readonly footHpEl: HTMLSpanElement;
  private readonly footHpBar: HTMLDivElement;
  private readonly footStamBar: HTMLDivElement;
  private readonly promptEl: HTMLDivElement;
  private readonly routeBanner: HTMLDivElement;
  private readonly toastStack: HTMLDivElement;
  private readonly evacPill: HTMLDivElement;
  private readonly radioBanner: HTMLDivElement;
  private radioHideTimer = 0;
  private readonly crosshair: HTMLDivElement;
  private readonly hitmarker: HTMLDivElement;
  private readonly damageVignette: HTMLDivElement;
  private readonly dreadVignette: HTMLDivElement;
  private readonly latchWarnEl: HTMLDivElement;
  private readonly weaponBar: HTMLDivElement;
  private readonly suppliesStrip: HTMLDivElement;
  private dreadPulsePhase = 0;
  private readonly garageBtn: HTMLButtonElement;
  private readonly camBtn: HTMLButtonElement;
  private readonly lightsBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly settingsOverlay: HTMLDivElement;
  private readonly workbenchOverlay: HTMLDivElement;
  private readonly workbenchBody: HTMLDivElement;
  private readonly workbenchScrapEl: HTMLSpanElement;
  private readonly statsEl: HTMLDivElement;
  private readonly timeSlider: HTMLInputElement;

  private settingsOpen = false;
  private workbenchOpen = false;
  private damageFlash = 0;

  constructor(
    root: HTMLElement,
    minimap: Minimap,
    private readonly cb: HudCallbacks,
  ) {
    root.innerHTML = '';

    // Damage edge vignette + Dread tunnel-vision vignette
    this.dreadVignette = document.createElement('div');
    this.dreadVignette.className = 'dread-vignette';
    root.appendChild(this.dreadVignette);

    this.damageVignette = document.createElement('div');
    this.damageVignette.className = 'damage-vignette';
    root.appendChild(this.damageVignette);

    this.latchWarnEl = document.createElement('div');
    this.latchWarnEl.className = 'latch-warn hidden';
    this.latchWarnEl.id = 'hud-latch-warn';
    root.appendChild(this.latchWarnEl);

    // Center crosshair & hitmarker
    this.crosshair = document.createElement('div');
    this.crosshair.className = 'crosshair hidden';
    this.crosshair.innerHTML = '<span></span><span></span><span></span><span></span>';
    root.appendChild(this.crosshair);

    this.hitmarker = document.createElement('div');
    this.hitmarker.className = 'hitmarker hidden';
    root.appendChild(this.hitmarker);

    // Top-center Evacuation Shift pill & Radio Dispatch ticker
    const evacCluster = document.createElement('div');
    evacCluster.className = 'evac-cluster';
    evacCluster.innerHTML = `
      <div class="evac-pill normal" id="hud-evac">SHIFT 1 · RESCUED 0/3 · 03:30</div>
      <div class="radio-banner hidden" id="hud-radio"></div>
    `;
    root.appendChild(evacCluster);
    this.evacPill = evacCluster.querySelector('#hud-evac')!;
    this.radioBanner = evacCluster.querySelector('#hud-radio')!;

    // Toast notification stack
    this.toastStack = document.createElement('div');
    this.toastStack.className = 'toast-stack';
    root.appendChild(this.toastStack);

    // Top-left cluster
    const topLeft = document.createElement('div');
    topLeft.className = 'hud-top-left';
    const mapFrame = document.createElement('div');
    mapFrame.className = 'minimap-frame';
    mapFrame.appendChild(minimap.canvas);
    mapFrame.addEventListener('click', () => cb.onMapToggle());
    topLeft.appendChild(mapFrame);

    const locMeta = document.createElement('div');
    locMeta.className = 'loc-meta';
    locMeta.innerHTML = `
      <div class="street-name" id="hud-street">Amir Temur Square</div>
      <div class="clock-row">
        <span class="clock-text" id="hud-clock">14:30</span>
        <span class="risk-pill safe" id="hud-risk">THREAT: LOW</span>
      </div>
      <div class="safe-banner hidden" id="hud-safe">SAFE GARAGE · ZOMBIE-FREE</div>
      <div class="outlaw-banner hidden" id="hud-outlaw">OUTLAW · +50% PRICES · NO REPAIRS</div>
      <div class="route-banner hidden" id="hud-route"></div>
    `;
    topLeft.appendChild(locMeta);
    root.appendChild(topLeft);

    // Top-right cluster
    const topRight = document.createElement('div');
    topRight.className = 'hud-top-right';
    topRight.innerHTML = `
      <div class="quick-bar">
        <button class="icon-btn hidden" id="btn-garage" title="Safe Garage Workbench (B)">GARAGE</button>
        <button class="icon-btn" id="btn-cam" title="Camera (C)">CAM</button>
        <button class="icon-btn" id="btn-lights" title="Lights (L)">LIGHT</button>
        <button class="icon-btn" id="btn-time" title="Cycle Time (T)">TIME</button>
        <button class="icon-btn" id="btn-map" title="Atlas Map (M)">MAP</button>
        <button class="icon-btn" id="btn-mute" title="Mute Audio">SFX</button>
        <button class="icon-btn" id="btn-settings" title="Settings (Esc)">SET</button>
      </div>
      <div class="telemetry-card" id="drive-card">
        <div class="tel-header">
          <span class="mode-tag" id="hud-mode">CHASE</span>
          <span class="gear-pill" id="hud-gear">N</span>
        </div>
        <div class="speed-row">
          <div class="speed-val" id="hud-speed">0</div>
          <div class="speed-unit">km/h</div>
        </div>
        <div class="bar-track"><div class="bar-fill rpm-fill" id="hud-rpm"></div></div>
        <div class="sub-stats">
          <span>FUEL <b id="hud-fuel">92%</b></span>
          <span>HP <b id="hud-car-hp-txt">100</b></span>
        </div>
        <div class="bar-track slim"><div class="bar-fill nitro-fill" id="hud-nitro"></div></div>
        <div class="bar-track slim"><div class="bar-fill hp-fill" id="hud-car-hp"></div></div>
      </div>
      <div class="telemetry-card hidden" id="foot-card">
        <div class="tel-header">
          <span class="mode-tag">ON FOOT</span>
          <span class="gear-pill green">HP <b id="hud-foot-hp">100</b></span>
        </div>
        <div class="bar-track slim"><div class="bar-fill hp-fill" id="hud-foot-hp-bar"></div></div>
        <div class="sub-stats"><span>STAMINA</span><span>RMB AIM · LMB FIRE</span></div>
        <div class="bar-track slim"><div class="bar-fill nitro-fill" id="hud-foot-stam"></div></div>
      </div>
    `;
    root.appendChild(topRight);

    // Supplies + Kills strip (bottom-left above OSM attribution)
    this.suppliesStrip = document.createElement('div');
    this.suppliesStrip.className = 'supplies-strip';
    root.appendChild(this.suppliesStrip);

    // Weapon slots strip (bottom-right)
    this.weaponBar = document.createElement('div');
    this.weaponBar.className = 'weapon-bar';
    for (const spec of WEAPON_SPECS) {
      const btn = document.createElement('button');
      btn.className = 'weapon-slot';
      btn.dataset.slot = String(spec.slot);
      btn.innerHTML = `<span class="w-key">${spec.slot}</span><span class="w-name">${spec.label}</span><span class="w-ammo">∞</span>`;
      btn.addEventListener('click', () => cb.onWeaponSlot(spec.slot));
      this.weaponBar.appendChild(btn);
    }
    root.appendChild(this.weaponBar);

    // Center prompt
    this.promptEl = document.createElement('div');
    this.promptEl.className = 'interact-prompt hidden';
    root.appendChild(this.promptEl);

    // Desktop keybind hint bar
    const hints = document.createElement('div');
    hints.className = 'keybind-strip';
    hints.innerHTML =
      '<span><kbd>WASD</kbd> Move</span>' +
      '<span><kbd>LMB</kbd> Fire</span>' +
      '<span><kbd>1-4</kbd> Guns</span>' +
      '<span><kbd>R</kbd> Reload/Reset</span>' +
      '<span><kbd>E</kbd> Loot/Help</span>' +
      '<span><kbd>H</kbd> Horn</span>' +
      '<span><kbd>Q</kbd> Heal</span>' +
      '<span><kbd>G</kbd> Fuel</span>' +
      '<span><kbd>F</kbd> Car</span>' +
      '<span><kbd>B</kbd> Garage</span>' +
      '<span><kbd>M</kbd> Map</span>';
    root.appendChild(hints);

    // Touch controls overlay
    const touch = document.createElement('div');
    touch.className = 'touch-controls';
    touch.innerHTML = `
      <div class="touch-left">
        <button class="touch-btn" data-t="left">◀</button>
        <button class="touch-btn" data-t="right">▶</button>
      </div>
      <div class="touch-right">
        <button class="touch-btn secondary" id="touch-fire" data-t="fire">FIRE</button>
        <button class="touch-btn secondary" id="touch-exit">F</button>
        <button class="touch-btn" data-t="brake">▼</button>
        <button class="touch-btn primary" data-t="gas">▲</button>
      </div>
    `;
    root.appendChild(touch);
    touch.querySelectorAll('[data-t]').forEach((el) => {
      const ctrl = el.getAttribute('data-t') as 'gas' | 'brake' | 'left' | 'right' | 'fire';
      const set = (v: boolean) => cb.onTouch(ctrl, v);
      el.addEventListener('touchstart', (e) => { e.preventDefault(); set(true); }, { passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); set(false); }, { passive: false });
      el.addEventListener('touchcancel', () => set(false));
    });
    touch.querySelector('#touch-exit')?.addEventListener('click', () => cb.onInteract());

    // Safe Garage Workbench Modal
    this.workbenchOverlay = document.createElement('div');
    this.workbenchOverlay.className = 'modal-overlay hidden';
    this.workbenchOverlay.innerHTML = `
      <div class="workbench-panel">
        <div class="atlas-header">
          <div>
            <div class="eyebrow">AMIR TEMUR SAFE GARAGE</div>
            <h2>Workbench & Upgrades</h2>
          </div>
          <div class="atlas-actions">
            <span class="scrap-badge">SCRAP: <b id="wb-scrap">0</b></span>
            <button class="btn-primary" id="wb-close">Close (B)</button>
          </div>
        </div>
        <div class="workbench-body" id="wb-body"></div>
      </div>
    `;
    root.appendChild(this.workbenchOverlay);

    // Settings modal
    this.settingsOverlay = document.createElement('div');
    this.settingsOverlay.className = 'modal-overlay hidden';
    this.settingsOverlay.innerHTML = `
      <div class="settings-panel">
        <div class="atlas-header">
          <div>
            <div class="eyebrow">SYSTEM & GRAPHICS</div>
            <h2>Settings</h2>
          </div>
          <button class="btn-primary" id="set-close">Resume</button>
        </div>
        <div class="settings-row">
          <label>Graphics Quality</label>
          <div class="seg-group">
            <button data-q="low">Low</button>
            <button data-q="medium" class="active">Medium</button>
            <button data-q="ultra">Ultra</button>
          </div>
        </div>
        <div class="settings-row">
          <label>Time of Day <span id="set-time-val">14:30</span></label>
          <input id="set-time-slider" type="range" min="0" max="24" step="0.1" value="14.5" />
        </div>
        <div class="settings-row">
          <label>Master Audio Volume</label>
          <input id="set-vol-slider" type="range" min="0" max="1" step="0.05" value="0.5" />
        </div>
        <div class="settings-row">
          <label>Vehicle</label>
          <button class="btn-secondary" id="set-reset-car">Respawn on Road (R)</button>
        </div>
        <div class="settings-row">
          <label>Progress</label>
          <button class="btn-secondary danger-btn" id="set-reset-save">Reset Save</button>
        </div>
        <div class="settings-stats" id="set-stats">FPS: 60 · Draw calls: 0 · Chunks: 0</div>
      </div>
    `;
    root.appendChild(this.settingsOverlay);

    this.streetEl = topLeft.querySelector('#hud-street')!;
    this.clockEl = topLeft.querySelector('#hud-clock')!;
    this.riskEl = topLeft.querySelector('#hud-risk')!;
    this.safeEl = topLeft.querySelector('#hud-safe')!;
    this.outlawEl = topLeft.querySelector('#hud-outlaw')!;
    this.routeBanner = topLeft.querySelector('#hud-route')!;
    this.speedEl = topRight.querySelector('#hud-speed')!;
    this.gearEl = topRight.querySelector('#hud-gear')!;
    this.rpmBar = topRight.querySelector('#hud-rpm')!;
    this.fuelEl = topRight.querySelector('#hud-fuel')!;
    this.carHpTextEl = topRight.querySelector('#hud-car-hp-txt')!;
    this.nitroBar = topRight.querySelector('#hud-nitro')!;
    this.hpBar = topRight.querySelector('#hud-car-hp')!;
    this.modeTitleEl = topRight.querySelector('#hud-mode')!;
    this.driveCard = topRight.querySelector('#drive-card')!;
    this.footCard = topRight.querySelector('#foot-card')!;
    this.footHpEl = topRight.querySelector('#hud-foot-hp')!;
    this.footHpBar = topRight.querySelector('#hud-foot-hp-bar')!;
    this.footStamBar = topRight.querySelector('#hud-foot-stam')!;
    this.garageBtn = topRight.querySelector('#btn-garage')!;
    this.camBtn = topRight.querySelector('#btn-cam')!;
    this.lightsBtn = topRight.querySelector('#btn-lights')!;
    this.muteBtn = topRight.querySelector('#btn-mute')!;
    this.workbenchBody = this.workbenchOverlay.querySelector('#wb-body')!;
    this.workbenchScrapEl = this.workbenchOverlay.querySelector('#wb-scrap')!;
    this.statsEl = this.settingsOverlay.querySelector('#set-stats')!;
    this.timeSlider = this.settingsOverlay.querySelector('#set-time-slider')!;

    this.garageBtn.addEventListener('click', () => cb.onWorkbenchToggle());
    this.camBtn.addEventListener('click', () => cb.onCameraToggle());
    this.lightsBtn.addEventListener('click', () => cb.onLightsToggle());
    topRight.querySelector('#btn-time')?.addEventListener('click', () => cb.onTimeCycle());
    topRight.querySelector('#btn-map')?.addEventListener('click', () => cb.onMapToggle());
    this.muteBtn.addEventListener('click', () => cb.onMuteToggle());
    topRight.querySelector('#btn-settings')?.addEventListener('click', () => cb.onSettingsToggle());

    this.workbenchOverlay.querySelector('#wb-close')?.addEventListener('click', () => cb.onWorkbenchToggle());
    this.settingsOverlay.querySelector('#set-close')?.addEventListener('click', () => cb.onSettingsToggle());
    this.settingsOverlay.querySelector('#set-reset-car')?.addEventListener('click', () => {
      cb.onResetCar();
      cb.onSettingsToggle();
    });
    this.settingsOverlay.querySelector('#set-reset-save')?.addEventListener('click', () => {
      cb.onResetSave();
      cb.onSettingsToggle();
    });
    this.settingsOverlay.querySelectorAll('[data-q]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.getAttribute('data-q') as QualityPreset;
        this.settingsOverlay.querySelectorAll('[data-q]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        cb.onQualityChange(q);
      });
    });
    this.timeSlider.addEventListener('input', () => {
      cb.onTimeSlider(parseFloat(this.timeSlider.value));
    });
    const volSlider = this.settingsOverlay.querySelector('#set-vol-slider') as HTMLInputElement;
    volSlider.addEventListener('input', () => {
      cb.onVolumeChange(parseFloat(volSlider.value));
    });
  }

  public showToast(msg: string, tone: 'accent' | 'warn' | 'danger' | 'safe' = 'accent'): void {
    while (this.toastStack.children.length >= 2) {
      this.toastStack.firstElementChild?.remove();
    }
    const el = document.createElement('div');
    el.className = `toast-item ${tone}`;
    el.textContent = msg;
    this.toastStack.appendChild(el);
    setTimeout(() => {
      el.classList.add('fade');
      setTimeout(() => el.remove(), 350);
    }, 2600);
  }

  public showRadio(msg: string, tone: 'info' | 'warn' | 'danger' | 'safe' = 'info'): void {
    this.radioBanner.textContent = `RADIO · ${msg}`;
    this.radioBanner.className = `radio-banner ${tone}`;
    this.radioHideTimer = 6.8;
  }

  public flashDamage(): void {
    this.damageFlash = 0.85;
  }

  public setSettingsOpen(open: boolean): void {
    this.settingsOpen = open;
    this.settingsOverlay.classList.toggle('hidden', !open);
  }

  public setWorkbenchOpen(open: boolean, gameState?: GameLoopState): void {
    this.workbenchOpen = open;
    this.workbenchOverlay.classList.toggle('hidden', !open);
    if (open && gameState) this.renderWorkbench(gameState);
  }

  public renderWorkbench(state: GameLoopState): void {
    const avail = state.getAvailableScrap();
    const isOutlaw = state.isOutlaw();
    this.workbenchScrapEl.textContent = String(avail);
    this.workbenchBody.innerHTML = '';

    if (isOutlaw) {
      const warn = document.createElement('div');
      warn.className = 'wb-outlaw-warn';
      warn.textContent =
        'OUTLAW STATUS ACTIVE (3+ civilian kills) — Prices +50% & Safe Garage repairs locked. Rescue a civilian [E] to redeem!';
      this.workbenchBody.appendChild(warn);
    }

    const makeSection = (title: string) => {
      const h = document.createElement('div');
      h.className = 'wb-section-title';
      h.textContent = title;
      this.workbenchBody.appendChild(h);
      const grid = document.createElement('div');
      grid.className = 'wb-grid';
      this.workbenchBody.appendChild(grid);
      return grid;
    };

    const vehGrid = makeSection(
      isOutlaw ? 'VEHICLE UPGRADES (REPAIRS LOCKED — OUTLAW)' : 'VEHICLE UPGRADES (AUTO-REPAIRED & REFUELED)',
    );
    for (const key of ['bullbar', 'armor', 'engine', 'fuelTank'] as UpgradeKey[]) {
      const def = UPGRADE_DEFS[key];
      const lvl = state.data.upgrades[key];
      const cost = state.getEffectiveUpgradeCost(key);
      const card = document.createElement('div');
      card.className = 'wb-card';
      card.innerHTML = `
        <div class="wb-card-top">
          <b>${def.label}</b>
          <span class="wb-lvl">LVL ${lvl}/${def.maxLevel}</span>
        </div>
        <p>${def.desc}</p>
        <button class="btn-primary wb-buy" ${cost === null || avail < cost ? 'disabled' : ''}>
          ${cost === null ? 'MAXED' : `Upgrade · ${cost} Scrap`}
        </button>
      `;
      card.querySelector('button')?.addEventListener('click', () => {
        this.cb.onBuyUpgrade(key);
        this.renderWorkbench(state);
      });
      vehGrid.appendChild(card);
    }

    const wepGrid = makeSection('WEAPONS');
    for (const id of ['shotgun', 'rifle'] as const) {
      const info = WEAPON_UNLOCK_COSTS[id];
      const owned = state.data.unlockedWeapons[id];
      const cost = state.getEffectiveWeaponCost(id);
      const card = document.createElement('div');
      card.className = 'wb-card';
      card.innerHTML = `
        <div class="wb-card-top"><b>${info.label}</b><span class="wb-lvl">${owned ? 'OWNED' : 'LOCKED'}</span></div>
        <p>${info.desc}</p>
        <button class="btn-primary wb-buy" ${owned || avail < cost ? 'disabled' : ''}>
          ${owned ? 'Unlocked' : `Unlock · ${cost} Scrap`}
        </button>
      `;
      card.querySelector('button')?.addEventListener('click', () => {
        this.cb.onUnlockWeapon(id);
        this.renderWorkbench(state);
      });
      wepGrid.appendChild(card);
    }

    const craftGrid = makeSection('CRAFT SUPPLIES');
    for (const id of ['ammo_pack', 'medkit', 'fuel_can'] as CraftId[]) {
      const r = CRAFT_RECIPES[id];
      const cost = state.getEffectiveCraftCost(id);
      const card = document.createElement('div');
      card.className = 'wb-card';
      card.innerHTML = `
        <div class="wb-card-top"><b>${r.label}</b><span class="wb-lvl">CRAFT</span></div>
        <p>${r.desc}</p>
        <button class="btn-secondary wb-buy" ${avail < cost ? 'disabled' : ''}>Craft · ${cost} Scrap</button>
      `;
      card.querySelector('button')?.addEventListener('click', () => {
        this.cb.onCraft(id);
        this.renderWorkbench(state);
      });
      craftGrid.appendChild(card);
    }
  }

  public setActiveQuality(q: QualityPreset): void {
    this.settingsOverlay.querySelectorAll('[data-q]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-q') === q);
    });
  }

  public setRouteLabel(label: string): void {
    if (!label) {
      this.routeBanner.classList.add('hidden');
      return;
    }
    this.routeBanner.classList.remove('hidden');
    this.routeBanner.textContent = `GPS → ${label}`;
  }

  public update(params: {
    dt: number;
    street: string;
    clock: string;
    timeHour: number;
    risk: 'THREAT: LOW' | 'THREAT: DUSK' | 'THREAT: HIGH';
    inCar: boolean;
    aiming: boolean;
    camLabel: string;
    promptText: string;
    muted: boolean;
    vehicle: VehicleTelemetry;
    player: PlayerTelemetry;
    gameState: GameLoopState;
    evacuation: EvacuationSnapshot;
    activeSlot: 1 | 2 | 3 | 4;
    ammoLabels: string[];
    hitFeedback: HitFeedback;
    zombieCount: number;
    passengerCount: number;
    maxPassengers: number;
    dread?: number;
    latchedCount?: number;
    directorLabel?: 'CALM' | 'HUNTED' | 'SWARM' | 'PANIC';
    stats: EngineStats;
    loadedChunks: { detail: number; skyline: number };
    coords: { x: number; z: number };
  }): void {
    this.streetEl.textContent = params.street;
    this.clockEl.textContent = params.clock;
    const todTag = params.risk === 'THREAT: HIGH' ? 'NIGHT' : params.risk === 'THREAT: DUSK' ? 'DUSK' : 'DAY';
    const dLabel = params.directorLabel ?? 'HUNTED';
    this.riskEl.textContent = `${dLabel} · ${todTag}`;
    this.riskEl.className =
      dLabel === 'PANIC' || params.risk === 'THREAT: HIGH'
        ? 'risk-pill danger'
        : dLabel === 'SWARM' || params.risk === 'THREAT: DUSK'
          ? 'risk-pill warn'
          : 'risk-pill safe';

    this.safeEl.classList.toggle('hidden', !params.gameState.inSafeZone);
    this.outlawEl.classList.toggle('hidden', !params.gameState.isOutlaw());
    this.garageBtn.classList.toggle('hidden', !params.gameState.inSafeZone);

    // Evacuation Shift pill & radio banner decay
    const ev = params.evacuation;
    this.evacPill.className = `evac-pill ${ev.urgency}`;
    if (ev.state === 'lockdown') {
      this.evacPill.textContent = 'LOCKDOWN SURGE · REACH SAFE GARAGE';
    } else if (ev.state === 'cleared') {
      this.evacPill.textContent = `SHIFT ${ev.shift} READY · LEAVE SAFE GARAGE`;
    } else {
      this.evacPill.textContent = `SHIFT ${ev.shift} · RESCUED ${ev.rescued}/${ev.quota} · ${ev.timeFormatted}`;
    }
    if (this.radioHideTimer > 0) {
      this.radioHideTimer -= params.dt;
      if (this.radioHideTimer <= 0) this.radioBanner.classList.add('hidden');
    }

    this.driveCard.classList.toggle('hidden', !params.inCar);
    this.footCard.classList.toggle('hidden', params.inCar);
    this.modeTitleEl.textContent = params.inCar
      ? `${params.vehicle.vehicleLabel.toUpperCase()} · ${params.camLabel.toUpperCase()}`
      : params.camLabel.toUpperCase();
    this.lightsBtn.classList.toggle('active', params.vehicle.lightsOn);
    this.muteBtn.classList.toggle('active', !params.muted);
    this.muteBtn.textContent = params.muted ? 'MUTE' : 'SFX';

    if (params.inCar) {
      this.speedEl.textContent = String(params.vehicle.speedKmh);
      this.gearEl.textContent = params.vehicle.gearLabel;
      this.rpmBar.style.width = `${Math.min((params.vehicle.rpm / 6200) * 100, 100)}%`;
      this.fuelEl.textContent = `${params.vehicle.fuelPct}%`;
      this.carHpTextEl.textContent = `${params.vehicle.bodyHp}/${params.vehicle.maxHp}`;
      this.nitroBar.style.width = `${params.vehicle.nitroPct}%`;
      this.hpBar.style.width = `${Math.min(100, (params.vehicle.bodyHp / params.vehicle.maxHp) * 100)}%`;
    } else {
      this.footHpEl.textContent = String(params.player.hp);
      this.footHpBar.style.width = `${(params.player.hp / params.player.maxHp) * 100}%`;
      this.footStamBar.style.width = `${params.player.staminaPct}%`;
    }

    // Prompt
    if (params.promptText) {
      this.promptEl.textContent = params.promptText;
      this.promptEl.classList.remove('hidden');
    } else {
      this.promptEl.classList.add('hidden');
    }

    // Crosshair & hitmarker
    const showCross = (!params.inCar || params.aiming) && !this.settingsOpen && !this.workbenchOpen;
    this.crosshair.classList.toggle('hidden', !showCross);
    this.crosshair.classList.toggle('ads', params.aiming);

    if (params.hitFeedback.timer > 0) {
      this.hitmarker.className = `hitmarker ${params.hitFeedback.type}`;
    } else {
      this.hitmarker.className = 'hitmarker hidden';
    }

    // Damage vignette decay
    if (this.damageFlash > 0) {
      this.damageFlash = Math.max(0, this.damageFlash - params.dt * 2.2);
      this.damageVignette.style.opacity = String(this.damageFlash);
    }

    // Dread tunnel-vision vignette & hood-latch warning badge
    const dread = params.dread ?? 0;
    this.dreadPulsePhase += params.dt * (2.5 + dread * 5.0);
    const pulse = dread > 0.55 ? 0.85 + Math.sin(this.dreadPulsePhase) * 0.15 : 1.0;
    this.dreadVignette.style.opacity = dread > 0.12 ? (Math.min(0.82, dread * 0.85) * pulse).toFixed(2) : '0';

    const lc = params.latchedCount ?? 0;
    if (lc > 0) {
      this.latchWarnEl.textContent = `${lc} ZOMBIE${lc > 1 ? 'S' : ''} LATCHED — SWERVE OR SHOOT!`;
      this.latchWarnEl.classList.remove('hidden');
    } else {
      this.latchWarnEl.classList.add('hidden');
    }

    // Supplies & combat bar
    const s = params.gameState.data;
    const isOutlaw = params.gameState.isOutlaw();
    this.suppliesStrip.innerHTML =
      `<span class="sup-item">SCRAP <b>${s.carried.scrap}</b></span>` +
      `<span class="sup-item safe">BANK <b>${s.banked.scrap}</b></span>` +
      `<span class="sup-item">MED [Q] <b>${params.gameState.getTotalMedkits()}</b></span>` +
      `<span class="sup-item">FUEL [G] <b>${params.gameState.getTotalFuelCans()}</b></span>` +
      `<span class="sup-item ${isOutlaw ? 'danger' : 'safe'}">KARMA <b>${s.karma}</b></span>` +
      (params.passengerCount > 0 ? `<span class="sup-item cyan">RESCUE <b>${params.passengerCount}/${params.maxPassengers}</b></span>` : '') +
      `<span class="sup-item danger">KILLS <b>${s.stats.kills}</b></span>`;

    const slotEls = this.weaponBar.querySelectorAll('.weapon-slot');
    slotEls.forEach((el, idx) => {
      const spec = WEAPON_SPECS[idx];
      const unlocked = s.unlockedWeapons[spec.id];
      el.classList.toggle('active', params.activeSlot === spec.slot);
      el.classList.toggle('locked', !unlocked);
      const ammoEl = el.querySelector('.w-ammo');
      if (ammoEl) ammoEl.textContent = unlocked ? params.ammoLabels[idx] : 'LOCK';
    });

    if (this.settingsOpen) {
      this.timeSlider.value = params.timeHour.toFixed(1);
      const tv = this.settingsOverlay.querySelector('#set-time-val');
      if (tv) tv.textContent = params.clock;
      this.statsEl.textContent =
        `FPS: ${params.stats.fps} · Draw calls: ${params.stats.drawCalls} · ` +
        `Tris: ${(params.stats.triangles / 1000).toFixed(0)}k · ` +
        `Zombies: ${params.zombieCount} · ` +
        `Chunks: ${params.loadedChunks.detail}D/${params.loadedChunks.skyline}L · ` +
        `Pos: (${params.coords.x.toFixed(0)}, ${params.coords.z.toFixed(0)})`;
    }
  }
}
