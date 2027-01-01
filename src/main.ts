import * as THREE from 'three';
import './ui/styles.css';
import { type CityChunkManifest, type Vec2 } from './shared/chunkFormat';
import type { NavGraph } from './shared/navGraph';
import { Engine, type QualityPreset } from './core/Engine';
import { loadAssetManifest } from './core/AssetLoader';
import { InputManager } from './core/InputManager';
import { CameraRig } from './core/CameraRig';
import { PhysicsWorld } from './physics/PhysicsWorld';
import { createMaterialLibrary } from './world/ProceduralTextures';
import { ChunkStreamer } from './world/ChunkStreamer';
import { loadHeroLandmarks } from './world/LandmarkLoader';
import { loadOsm2WorldCore, loadOsm2WorldMeta } from './world/Osm2WorldLoader';
import { loadSatelliteGround } from './world/SatelliteGround';
import { AtmosphereSystem } from './world/AtmosphereSystem';
import { LootZoneManager } from './world/LootZoneManager';
import { ApocalypticProps, type BarrelExplosionEvent } from './world/ApocalypticProps';
import { VehicleController } from './entities/VehicleController';
import { WorldVehicleManager } from './entities/WorldVehicleManager';
import { PlayerController } from './entities/PlayerController';
import { ZombieManager } from './entities/ZombieManager';
import { AIDirector } from './ai/AIDirector';
import { CivilianManager } from './entities/CivilianManager';
import { WeaponSystem } from './combat/WeaponSystem';
import { GameLoopState } from './game/GameLoopState';
import { EvacuationManager } from './game/EvacuationManager';
import { AudioEngine } from './audio/AudioEngine';
import { Minimap } from './ui/Minimap';
import { AtlasMap } from './ui/AtlasMap';
import { HudManager } from './ui/HudManager';

function setProgress(pct: number, status: string): void {
  const bar = document.getElementById('loading-progress');
  const text = document.getElementById('loading-status');
  if (bar) bar.style.width = `${pct}%`;
  if (text) text.textContent = status;
}

function buildRouteRibbon(route: Vec2[]): THREE.Mesh | null {
  if (route.length < 2) return null;
  const positions: number[] = [];
  const indices: number[] = [];
  const halfW = 1.15;
  const y = 0.24;

  for (let i = 0; i < route.length; i++) {
    const p = route[i];
    const prev = route[Math.max(0, i - 1)];
    const next = route[Math.min(route.length - 1, i + 1)];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    positions.push(p.x + nx * halfW, y, p.z + nz * halfW);
    positions.push(p.x - nx * halfW, y, p.z - nz * halfW);
    if (i < route.length - 1) {
      const k = i * 2;
      indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  const mat = new THREE.MeshBasicMaterial({
    color: '#c7ff36',
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  return new THREE.Mesh(g, mat);
}

function buildSafeGarageBeacon(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(22.5, 24.5, 48),
    new THREE.MeshBasicMaterial({
      color: '#22c55e',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.14;
  g.add(ring);

  const hubRing = new THREE.Mesh(
    new THREE.RingGeometry(4.2, 5.2, 36),
    new THREE.MeshBasicMaterial({
      color: '#22c55e',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    }),
  );
  hubRing.rotation.x = -Math.PI / 2;
  hubRing.position.y = 0.16;
  g.add(hubRing);

  const pillar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.45, 26, 12, 1, true),
    new THREE.MeshBasicMaterial({
      color: '#22c55e',
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  pillar.position.y = 13;
  g.add(pillar);

  g.position.set(x, 0, z);
  return g;
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  setProgress(18, 'Initializing WebGL2 renderer & Rapier3D physics...');
  const engine = new Engine(canvas);
  const physics = await PhysicsWorld.create();
  const mats = createMaterialLibrary();
  const gameState = new GameLoopState(true);

  setProgress(36, 'Loading Central Tashkent manifest & road graph...');
  const [manifestRes, navRes] = await Promise.all([
    fetch('/assets/chunks/manifest.json'),
    fetch('/assets/city/navgraph.json'),
  ]);
  if (!manifestRes.ok || !navRes.ok) {
    throw new Error('Missing compiled map assets. Run "npm run map:fetch && npm run map:build".');
  }
  const manifest = (await manifestRes.json()) as CityChunkManifest;
  const navGraph = (await navRes.json()) as NavGraph;

  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), mats.ground);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.y = 0;
  groundMesh.receiveShadow = true;
  engine.scene.add(groundMesh);

  engine.scene.add(buildSafeGarageBeacon(manifest.safeGarage.x, manifest.safeGarage.z));

  const atmosphere = new AtmosphereSystem(engine.scene, mats, (bloom) => engine.setBloomStrength(bloom), engine.renderer);
  const streamer = new ChunkStreamer(manifest, engine.scene, mats, physics);
  const sectorCount = await streamer.loadSectorManifest();
  const osm2WorldMeta = sectorCount > 0 ? null : await loadOsm2WorldMeta();
  const satMetaPromise = loadSatelliteGround(engine.scene);
  if (osm2WorldMeta) {
    streamer.setBuildingExcludeBox(osm2WorldMeta);
  }

  setProgress(62, sectorCount > 0
    ? `Streaming ${sectorCount} 3D architectural Tashkent sectors...`
    : 'Streaming Amir Temur Square & surrounding blocks...');
  await streamer.preloadAround(manifest.spawnPoint.x, manifest.spawnPoint.z);

  setProgress(82, sectorCount > 0
    ? 'Loading satellite imagery & hero landmarks...'
    : 'Loading satellite imagery, OSM2World core & hero landmarks...');
  const assetManifest = await loadAssetManifest();
  const osmCorePromise = osm2WorldMeta
    ? loadOsm2WorldCore(osm2WorldMeta, engine.scene).catch((err) => {
        console.warn('OSM2World core failed to load, falling back to procedural buildings.', err);
        streamer.setBuildingExcludeBox(null);
        return null;
      })
    : Promise.resolve(null);
  const [, osmCore] = await Promise.all([
    loadHeroLandmarks(manifest.heroLandmarks, engine.scene, physics, assetManifest.landmarks),
    osmCorePromise,
    satMetaPromise,
  ]);
  const osmNightMats = osmCore?.nightMaterials ?? [];

  const vehicle = new VehicleController(physics, engine.scene, manifest.spawnPoint);
  const player = new PlayerController(physics, engine.scene);
  const lootZones = new LootZoneManager(engine.scene, manifest.lootZones);
  const zombies = new ZombieManager(engine.scene, physics, manifest.safeGarage, manifest.lootZones);
  const civilians = new CivilianManager(engine.scene, physics, manifest.safeGarage);
  const worldVehicles = new WorldVehicleManager(engine.scene, physics, manifest, navGraph);
  const apocalypticProps = new ApocalypticProps(engine.scene, physics, manifest, navGraph);
  const director = new AIDirector();
  const allPois = [...manifest.heroLandmarks, ...manifest.lootZones];
  civilians.setLandmarks(allPois);
  const evac = new EvacuationManager(gameState.data.stats.shiftsCleared + 1);
  await Promise.all([
    vehicle.loadModel(assetManifest.vehicles.player_sedan),
    vehicle.loadDriveByWeapon(assetManifest.weapons.pistol),
    player.loadModel(assetManifest.characters.survivor),
    player.loadWeapons(assetManifest.weapons),
    zombies.loadModels(
      assetManifest.characters.zombie_walker,
      assetManifest.characters.zombie_runner,
      assetManifest.characters.zombie_brute,
    ),
    civilians.loadModels(assetManifest.characters.civilian_male, assetManifest.characters.civilian_female),
    worldVehicles.spawnHeroLandmarkCars(),
  ]);
  // Stream 140 apocalyptic abandoned wrecks & pileups, then flank them with jersey barricades & explosive barrels
  void worldVehicles.spawnAbandonedCityCars(140).then(() => {
    apocalypticProps.populateFromPileups(worldVehicles.getPileupAnchors());
  });
  vehicle.applyUpgrades(gameState.getVehicleModifiers());
  civilians.setMaxPassengers(vehicle.getPassengerCapacity());
  const audio = new AudioEngine();
  const cameraRig = new CameraRig(engine.camera, physics);

  let inCar = true;
  let mapOpen = false;
  let settingsOpen = false;
  let workbenchOpen = false;
  let activeRoute: Vec2[] = [];
  let routeMesh: THREE.Mesh | null = null;
  let streetName = 'Amir Temur Square';
  let streetTimer = 0;
  let lastTimeOfDay = atmosphere.timeOfDay;
  let nightWarned = false;
  let wasInSafeZone = false;
  let hornSonarCooldown = 0;
  let sosBroadcastTimer = 2.0;

  const describeLocation = (x: number, z: number): string => {
    let bestName = '';
    let bestDist = 140;
    for (const poi of allPois) {
      const d = Math.hypot(poi.x - x, poi.z - z);
      if (d < bestDist) {
        bestDist = d;
        bestName = poi.name;
      }
    }
    if (bestName) return `near ${bestName}`;
    return `along ${streamer.getNearestStreetName(x, z)}`;
  };

  const broadcastActiveSos = () => {
    const anchor = inCar ? vehicle.getPosition() : player.getPosition();
    const target = civilians.getActiveDistressTarget(anchor.x, anchor.z);
    if (!target) return;
    civilians.triggerFlare(target.index, 12);
    audio.playRadioBeep();
    hud.showRadio(
      `SOS ${describeLocation(target.x, target.z)} (~${Math.round(target.dist)}m ${target.bearing}) — look for red flare or honk [H]`,
      'info',
    );
  };

  const handleCivilianKilled = (hitPos: THREE.Vector3) => {
    const res = gameState.recordCivilianKill();
    zombies.emitNoise(hitPos.x, hitPos.z, 90);
    audio.playCivilianPenalty();
    hud.flashDamage();
    weapons.spawnBloodBurst(hitPos, 10);
    const msg = res.isOutlaw
      ? `CIVILIAN KILLED (-${res.fine} Scrap, -${res.karmaLost} Karma) · OUTLAW! +50% prices & NO repairs!`
      : `CIVILIAN KILLED (-${res.fine} Scrap, -${res.karmaLost} Karma) · ${res.outlawKills}/3 to Outlaw`;
    hud.showToast(msg, 'danger');
  };

  const weapons = new WeaponSystem(
    engine.scene,
    physics,
    zombies,
    gameState,
    audio,
    (isHeadshot, kind) => {
      const reward = kind === 'brute' ? 18 : kind === 'screamer' ? 15 : kind === 'runner' ? 8 : 5;
      gameState.recordKill(isHeadshot, reward);
      director.notifyKill(kind === 'brute' || kind === 'screamer');
      if (isHeadshot) hud.showToast(`HEADSHOT +${reward} Scrap`, 'accent');
    },
  );
  weapons.setCivilianTarget(civilians, handleCivilianKilled);
  const handleBarrelExplosion = (ev: BarrelExplosionEvent) => {
    audio.playExplosion();
    weapons.spawnExplosionBurst(new THREE.Vector3(ev.x, 0.8, ev.z));
    zombies.emitNoise(ev.x, ev.z, 130);
    const blast = zombies.applyExplosion(ev.x, ev.z, ev.radius);
    if (blast.killed > 0) {
      const scrap = blast.killed * 5 + blast.brutes * 13 + blast.screamers * 10;
      gameState.addLoot({ scrap });
      director.notifyKill(blast.brutes > 0 || blast.screamers > 0);
      hud.showToast(`BOOM! ${blast.killed} blasted (+${scrap} Scrap)`, 'accent');
    } else {
      hud.showToast('FUEL BARREL DETONATED!', 'warn');
    }
    // Splash damage if player/car is right next to blast
    const anchorNow = inCar ? vehicle.getPosition() : player.getPosition();
    const dBlast = Math.hypot(anchorNow.x - ev.x, anchorNow.z - ev.z);
    if (dBlast < 8) {
      const dmg = (1 - dBlast / 8) * 32;
      hud.flashDamage();
      director.notifyDamage(dmg);
      if (inCar) vehicle.applyDamage(dmg);
      else if (player.takeDamage(dmg)) handlePlayerDeath();
    }
    // Explosions can set off nearby armed car alarms!
    const alarmed = worldVehicles.triggerAlarmNear(ev.x, ev.z, 22);
    if (alarmed) {
      audio.playCarAlarmPulse(1);
      zombies.emitNoise(alarmed.x, alarmed.z, 120);
      director.triggerAlarmPanic(alarmed.x, alarmed.z);
      hud.showToast('CAR ALARM TRIGGERED! Horde incoming!', 'danger');
    }
  };
  weapons.setBarrelTarget(apocalypticProps, handleBarrelExplosion);
  player.setActiveWeapon(weapons.getActiveSpec().id);

  let latestDread = 0;
  let latestLatched = 0;
  let latestDirectorLabel: 'CALM' | 'HUNTED' | 'SWARM' | 'PANIC' = 'HUNTED';

  // Seed initial infected & civilians around Central Tashkent (strictly outside Safe Garage)
  zombies.seedAround(manifest.spawnPoint.x, manifest.spawnPoint.z, atmosphere.nightThreatFactor);
  civilians.seedAround(manifest.spawnPoint.x, manifest.spawnPoint.z);

  const updateOverlayState = () => {
    input.setOverlayOpen(mapOpen || settingsOpen || workbenchOpen);
  };

  const setGpsRoute = (route: Vec2[], label: string) => {
    activeRoute = route;
    if (routeMesh) {
      engine.scene.remove(routeMesh);
      routeMesh.geometry.dispose();
      (routeMesh.material as THREE.Material).dispose();
      routeMesh = null;
    }
    routeMesh = buildRouteRibbon(route);
    if (routeMesh) engine.scene.add(routeMesh);
    hud.setRouteLabel(label);
  };

  let isSwappingCar = false;
  const handleInteract = () => {
    if (mapOpen || settingsOpen || workbenchOpen || isSwappingCar) return;
    audio.unlock();
    if (inCar) {
      player.exitVehicle(vehicle.getPosition(), vehicle.getQuaternion());
      inCar = false;
      input.setOnFoot(true);
      audio.playDoorSound();
    } else {
      const pPos = player.getPosition();
      const distActive = pPos.distanceTo(vehicle.getPosition());
      const nearHero = worldVehicles.getNearestDrivable(pPos.x, pPos.z, 4.8);
      const heroDist = nearHero ? Math.hypot(nearHero.pos.x - pPos.x, nearHero.pos.z - pPos.z) : Infinity;

      if (nearHero && heroDist < distActive) {
        isSwappingCar = true;
        const prevSpec = vehicle.getActiveSpec();
        const prevPos = vehicle.getPosition().clone();
        const prevYaw = vehicle.getYaw();
        const vt = vehicle.getTelemetry();
        void (async () => {
          const swapped = await worldVehicles.swapWithPlayerCar(
            nearHero.id,
            prevSpec,
            prevPos,
            prevYaw,
            vt.fuelPct,
            vt.bodyHp,
          );
          if (swapped) {
            await vehicle.switchVehicle(
              swapped.spec,
              swapped.pos,
              swapped.yaw,
              swapped.fuel,
              swapped.hp,
              gameState.getVehicleModifiers(),
            );
            civilians.setMaxPassengers(vehicle.getPassengerCapacity());
            player.enterVehicle();
            inCar = true;
            input.setOnFoot(false);
            audio.playDoorSound();
            const boarded = civilians.boardFollowersIntoCar();
            hud.showToast(
              `Driving ${swapped.spec.label} (${swapped.spec.passengerCapacity} seats · ${Math.round(swapped.fuel)}% fuel)` +
                (boarded > 0 ? ` · ${boarded} boarded!` : ''),
              'accent',
            );
          }
          isSwappingCar = false;
        })();
        return;
      }

      if (distActive < 4.8) {
        player.enterVehicle();
        inCar = true;
        input.setOnFoot(false);
        audio.playDoorSound();
        const boarded = civilians.boardFollowersIntoCar();
        if (boarded > 0) {
          hud.showToast(`${boarded} civilian${boarded > 1 ? 's' : ''} boarded — head to Safe Garage!`, 'safe');
        }
      }
    }
  };

  const handleLoot = () => {
    if (mapOpen || settingsOpen || workbenchOpen) return;
    const anchor = inCar ? vehicle.getPosition() : player.getPosition();
    if (civilians.tryRescue(anchor.x, anchor.z, inCar)) {
      zombies.spawnSurge(anchor.x, anchor.z, 4, 'runner');
      audio.playLootChime();
      audio.playRadioBeep();
      hud.showToast(
        inCar
          ? 'GET OUT OF THERE! Runners alerted — race to Safe Garage!'
          : 'Survivor following! Horde alerted — grab your car [F]!',
        'warn',
      );
      return;
    }
    const crate = lootZones.getNearestAvailable(anchor.x, anchor.z, inCar ? 7.5 : 5.5);
    if (crate) {
      const payload = lootZones.collect(crate);
      gameState.addLoot(payload);
      audio.playLootChime();
      hud.showToast(
        `Looted ${crate.name}: +${payload.scrap ?? 0} Scrap, +Ammo`,
        'accent',
      );
      return;
    }
    const wreck = worldVehicles.getNearestSalvageable(anchor.x, anchor.z, inCar ? 7.5 : 5.5);
    if (wreck) {
      const loot = worldVehicles.salvage(wreck);
      gameState.addLoot(loot);
      audio.playLootChime();
      hud.showToast(
        `Salvaged ${wreck.spec.label}: +${loot.scrap} Scrap${loot.fuelCans > 0 ? ', +1 Fuel Can' : ''}`,
        'accent',
      );
    }
  };

  const handleHeal = () => {
    if (mapOpen || settingsOpen || workbenchOpen) return;
    if (inCar) {
      const vt = vehicle.getTelemetry();
      if (vt.bodyHp >= vt.maxHp) return;
      if (gameState.consumeMedkit()) {
        vehicle.applyDamage(-Math.round(vt.maxHp * 0.35));
        audio.playBankChime();
        hud.showToast('Field Patch (+35% Vehicle HP)', 'safe');
      } else {
        hud.showToast('No Medkits left', 'warn');
      }
      return;
    }
    if (player.getTelemetry().hp >= player.getTelemetry().maxHp) return;
    if (gameState.consumeMedkit()) {
      player.heal(55);
      audio.playBankChime();
      hud.showToast('Used Medkit (+55 HP)', 'safe');
    } else {
      hud.showToast('No Medkits left', 'warn');
    }
  };

  const handleRefuel = () => {
    if (mapOpen || settingsOpen || workbenchOpen) return;
    if (vehicle.getTelemetry().fuelPct >= 99) return;
    if (gameState.consumeFuelCan()) {
      vehicle.addFuel(45);
      audio.playLootChime();
      hud.showToast('Refueled (+45% petrol)', 'safe');
    } else {
      hud.showToast('No Petrol Cans left', 'warn');
    }
  };

  const toggleMap = () => {
    if (settingsOpen) {
      settingsOpen = false;
      hud.setSettingsOpen(false);
    }
    if (workbenchOpen) {
      workbenchOpen = false;
      hud.setWorkbenchOpen(false);
    }
    mapOpen = !mapOpen;
    const p = inCar ? vehicle.getPosition() : player.getPosition();
    atlas.setOpen(mapOpen, { x: p.x, z: p.z }, activeRoute);
    updateOverlayState();
  };

  const toggleSettings = () => {
    if (mapOpen) {
      mapOpen = false;
      atlas.setOpen(false, { x: 0, z: 0 }, activeRoute);
      updateOverlayState();
      return;
    }
    if (workbenchOpen) {
      workbenchOpen = false;
      hud.setWorkbenchOpen(false);
      updateOverlayState();
      return;
    }
    settingsOpen = !settingsOpen;
    hud.setSettingsOpen(settingsOpen);
    updateOverlayState();
  };

  const toggleWorkbench = () => {
    if (!gameState.inSafeZone && !workbenchOpen) {
      hud.showToast('Return to Safe Garage (green beacon) to upgrade', 'warn');
      return;
    }
    if (mapOpen) {
      mapOpen = false;
      atlas.setOpen(false, { x: 0, z: 0 }, activeRoute);
    }
    if (settingsOpen) {
      settingsOpen = false;
      hud.setSettingsOpen(false);
    }
    workbenchOpen = !workbenchOpen;
    hud.setWorkbenchOpen(workbenchOpen, gameState);
    updateOverlayState();
  };

  const applyQuality = (q: QualityPreset) => {
    engine.setQuality(q);
    if (q === 'low') {
      atmosphere.setShadowMapSize(0);
      streamer.setLODRadius(1, 2);
      zombies.setMaxZombies(90);
      zombies.setRiggedBudget(10);
    } else if (q === 'medium') {
      atmosphere.setShadowMapSize(1024);
      streamer.setLODRadius(1, 2);
      zombies.setMaxZombies(145);
      zombies.setRiggedBudget(16);
    } else {
      atmosphere.setShadowMapSize(2048);
      streamer.setLODRadius(1, 3);
      zombies.setMaxZombies(168);
      zombies.setRiggedBudget(20);
    }
  };

  const handlePlayerDeath = () => {
    const { lostScrap } = gameState.onPlayerDeath();
    const lostPax = civilians.clearRescuedOnWreck();
    const karmaLoss = lostPax > 0 ? gameState.recordPassengerLoss(lostPax) : 0;
    player.resetHealth();
    player.enterVehicle();
    zombies.clearLatched(true);
    director.reset();
    inCar = true;
    input.setOnFoot(false);
    vehicle.teleportToSpawn();
    vehicle.repairAndRefuelFull();
    audio.playPlayerHurt();
    hud.flashDamage();
    const paxNote = lostPax > 0 ? ` · Lost ${lostPax} passenger${lostPax > 1 ? 's' : ''} (-${karmaLoss} Karma)` : '';
    hud.showToast(`KNOCKED OUT · Lost ${lostScrap} scrap${paxNote}. Respawned at Safe Garage.`, 'danger');
  };

  const input = new InputManager(canvas, {
    onInteract: handleInteract,
    onCameraToggle: () => {
      if (inCar) cameraRig.cycleDriveMode();
    },
    onLightsToggle: () => vehicle.toggleLights(),
    onMapToggle: toggleMap,
    onTimeCycle: () => atmosphere.cyclePreset(),
    onSettingsToggle: toggleSettings,
    onWorkbenchToggle: toggleWorkbench,
    onLoot: handleLoot,
    onHeal: handleHeal,
    onRefuel: handleRefuel,
    onResetOrReload: () => {
      if (inCar) {
        vehicle.resetToRoad();
        zombies.clearLatched(true);
      } else {
        weapons.startReload();
      }
    },
    onWeaponSlot: (slot) => {
      if (!weapons.selectSlot(slot)) {
        hud.showToast('Unlock this weapon at the Safe Garage Workbench [B]', 'warn');
      } else {
        player.setActiveWeapon(weapons.getActiveSpec().id);
      }
    },
  });

  const minimap = new Minimap(manifest);
  const atlas = new AtlasMap(manifest, navGraph, setGpsRoute, () => {
    mapOpen = false;
    atlas.setOpen(false, { x: 0, z: 0 }, activeRoute);
    updateOverlayState();
  });

  const hud = new HudManager(hudRoot, minimap, {
    onCameraToggle: () => {
      if (inCar) cameraRig.cycleDriveMode();
    },
    onMapToggle: toggleMap,
    onLightsToggle: () => vehicle.toggleLights(),
    onTimeCycle: () => atmosphere.cyclePreset(),
    onSettingsToggle: toggleSettings,
    onWorkbenchToggle: toggleWorkbench,
    onMuteToggle: () => {
      audio.unlock();
      audio.setMuted(!audio.muted);
    },
    onQualityChange: applyQuality,
    onTimeSlider: (hour) => {
      atmosphere.timeOfDay = hour;
      atmosphere.autoCycle = false;
    },
    onVolumeChange: (v) => {
      audio.unlock();
      audio.setVolume(v);
    },
    onResetCar: () => {
      vehicle.resetToRoad();
      zombies.clearLatched(true);
    },
    onResetSave: () => {
      gameState.resetSave();
      evac.reset();
      sosBroadcastTimer = 1.5;
      vehicle.applyUpgrades(gameState.getVehicleModifiers());
      vehicle.repairAndRefuelFull();
      weapons.mag = { pistol: 12, shotgun: 6, rifle: 30 };
      weapons.selectSlot(2);
      hud.showToast('Save data reset', 'warn');
    },
    onInteract: handleInteract,
    onWeaponSlot: (slot) => {
      if (!weapons.selectSlot(slot)) {
        hud.showToast('Unlock at Safe Garage [B]', 'warn');
      } else {
        player.setActiveWeapon(weapons.getActiveSpec().id);
      }
    },
    onBuyUpgrade: (key) => {
      if (gameState.buyUpgrade(key)) {
        vehicle.applyUpgrades(gameState.getVehicleModifiers());
        if (!gameState.isOutlaw()) vehicle.repairAndRefuelFull();
        audio.playBankChime();
        hud.showToast(`Upgraded ${key.toUpperCase()} to LVL ${gameState.data.upgrades[key]}!`, 'safe');
      }
    },
    onUnlockWeapon: (id) => {
      if (gameState.unlockWeapon(id)) {
        weapons.selectSlot(id === 'shotgun' ? 3 : 4);
        player.setActiveWeapon(weapons.getActiveSpec().id);
        audio.playBankChime();
        hud.showToast(`Unlocked ${id.toUpperCase()}!`, 'accent');
      }
    },
    onCraft: (id) => {
      if (gameState.craftItem(id)) {
        audio.playLootChime();
        hud.showToast(`Crafted ${id.replace('_', ' ')}`, 'safe');
      }
    },
    onTouch: (ctrl, active) => {
      audio.unlock();
      input.setTouchControl(ctrl, active);
    },
  });

  hudRoot.appendChild(atlas.overlay);
  hud.setActiveQuality(engine.getQuality());
  applyQuality(engine.getQuality());

  const unlockOnce = () => {
    audio.unlock();
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce);
  window.addEventListener('keydown', unlockOnce);

  let latestInput = input.sample();

  engine.setCallbacks(
    (dt) => {
      latestInput = input.sample();
      const lightsShouldBeOn = atmosphere.timeOfDay >= 17.5 || atmosphere.timeOfDay < 6.5;
      vehicle.fixedUpdate(dt, latestInput, inCar, lightsShouldBeOn ? Math.max(atmosphere.nightThreatFactor, 0.5) : atmosphere.nightThreatFactor);
      player.fixedUpdate(dt, latestInput, cameraRig.yaw);
      physics.step(dt);

      const anchor = inCar ? vehicle.getPosition() : player.getPosition();
      const mods = gameState.getVehicleModifiers();
      const carTel = vehicle.getTelemetry();
      const zRes = zombies.update({
        dt,
        playerPos: anchor,
        carPos: vehicle.getPosition(),
        carVel: vehicle.getVelocityVec(),
        carQuat: vehicle.getQuaternion(),
        lateralSlip: carTel.lateralSlip,
        inCar,
        nightFactor: atmosphere.nightThreatFactor,
        ramDamageMult: vehicle.getRamDamageMult(),
        impactDamageReduction: mods.impactDamageReduction,
        onPlayerAttack: (dmg) => {
          if (gameState.inSafeZone) return;
          audio.playPlayerHurt();
          hud.flashDamage();
          director.notifyDamage(dmg);
          if (player.takeDamage(dmg)) {
            handlePlayerDeath();
          }
        },
        onRamEvent: (ev) => {
          audio.playCarRam(ev.bruteHit);
          weapons.spawnBloodBurst(ev.hitPoint, ev.killed ? 12 : 6);
          vehicle.applyDamage(ev.hoodDamage);
          vehicle.applyHordeDrag(ev.bruteHit ? 0.34 : 0.14);
          if (ev.killed) {
            const reward = ev.kind === 'brute' ? 18 : ev.kind === 'screamer' ? 15 : ev.kind === 'runner' ? 8 : 5;
            gameState.recordKill(false, reward);
            director.notifyKill(ev.kind === 'brute' || ev.kind === 'screamer');
            hud.showToast(`ROADKILL +${reward} Scrap`, 'accent');
          }
          if (vehicle.getTelemetry().bodyHp <= 0) {
            handlePlayerDeath();
          }
        },
        onScreamerShriek: (sx, sz) => {
          audio.playScreamerShriek();
          director.triggerScreamerRally(sx, sz);
          hud.showToast('SCREAMER SHRIEK! Horde rallying!', 'danger');
        },
        onZombieLatched: (count) => {
          audio.playLatchThud();
          vehicle.applyHordeDrag(0.18);
          hud.showToast(`${count} LATCHED ON! Swerve [A/D/Space] or shoot!`, 'danger');
        },
        onLatchShakeOff: (count) => {
          hud.showToast(`SHOOK OFF ${count} ZOMBIE${count > 1 ? 'S' : ''}!`, 'safe');
        },
        onLatchedDamage: (dmg) => {
          vehicle.applyDamage(dmg);
          vehicle.applyHordeDrag(0.1 * dt);
          director.notifyDamage(dmg * 1.6);
          if (vehicle.getTelemetry().bodyHp <= 0) handlePlayerDeath();
        },
      });
      latestLatched = zRes.latchedCount;

      // Update AI Director (L4D pacing FSM -> target pop ratio, dread, pincer waves)
      const ptNow = player.getTelemetry();
      const dirRes = director.update({
        dt,
        nearbyZombies: zRes.nearbyCount,
        latchedCount: zRes.latchedCount,
        playerHpPct: ptNow.hp / Math.max(1, ptNow.maxHp),
        carHpPct: carTel.bodyHp / Math.max(1, carTel.maxHp),
        nightFactor: atmosphere.nightThreatFactor,
        inSafeZone: gameState.inSafeZone,
        speedKmh: carTel.speedKmh,
      });
      zombies.setDynamicPopRatio(dirRes.snapshot.targetPopRatio);
      latestDread = dirRes.snapshot.dread;
      latestDirectorLabel = dirRes.snapshot.label;
      if (dirRes.spawnPincerWave) {
        const cv = vehicle.getVelocityVec();
        zombies.spawnPincerWave(anchor.x, anchor.z, cv.x, cv.z, dirRes.waveCount, atmosphere.nightThreatFactor);
      }

      // Check car-ramming fuel barrels & chain detonations
      apocalypticProps.update(dt, vehicle.getPosition(), carTel.speedKmh, handleBarrelExplosion);

      civilians.update({
        dt,
        playerPos: anchor,
        carPos: vehicle.getPosition(),
        carVel: vehicle.getVelocityVec(),
        inCar,
        zombies,
        onKilledByPlayer: handleCivilianKilled,
        onUnderAttack: (pos) => {
          audio.playRadioBeep();
          hud.showRadio(`UNDER ATTACK ${describeLocation(pos.x, pos.z)}! Red flare fired!`, 'warn');
        },
        onOverrun: (pos) => {
          audio.playRadioBeep();
          hud.showRadio(`SIGNAL LOST ${describeLocation(pos.x, pos.z)} — survivor overrun!`, 'danger');
        },
      });

      if (latestInput.fire) {
        const muzzlePos = new THREE.Vector3();
        const hasMuzzle = inCar
          ? vehicle.getDriveByMuzzleWorldPos(muzzlePos)
          : player.getWeaponMuzzleWorldPos(muzzlePos);
        const fired = weapons.tryFire(engine.camera, anchor, inCar, hasMuzzle ? muzzlePos : undefined);
        if (fired) {
          if (inCar) vehicle.triggerDriveByKick();
          else player.triggerWeaponKick(weapons.getActiveSpec().id === 'crowbar');
          // Gunshots near armed cars can trigger their alarm!
          const spec = weapons.getActiveSpec();
          if (spec.noiseRadius >= 45) {
            const alarmed = worldVehicles.triggerAlarmNear(anchor.x, anchor.z, 12);
            if (alarmed) {
              audio.playCarAlarmPulse(1);
              zombies.emitNoise(alarmed.x, alarmed.z, 120);
              director.triggerAlarmPanic(alarmed.x, alarmed.z);
              hud.showToast('CAR ALARM TRIGGERED! Horde incoming!', 'danger');
            }
          }
        }
      }
      if (hornSonarCooldown > 0) hornSonarCooldown -= dt;
      if (latestInput.horn && inCar && hornSonarCooldown <= 0) {
        hornSonarCooldown = 3.5;
        zombies.emitNoise(anchor.x, anchor.z, 75);
        const replies = civilians.triggerHornSonar(anchor.x, anchor.z, 115);
        if (replies.length > 0) {
          const r = replies[0];
          audio.playFlarePop();
          audio.playRadioBeep();
          hud.showRadio(
            `SURVIVOR HEARD HORN: ~${Math.round(r.dist)}m ${r.bearing} (${describeLocation(r.x, r.z)}) — flare up!`,
            'safe',
          );
        } else {
          audio.playRadioBeep();
          hud.showRadio('HORN SONAR: No survivors within 115m — zombies alerted!', 'warn');
        }
      }
      weapons.update(dt);
    },
    (dt) => {
      const anchor = inCar ? vehicle.getPosition() : player.getPosition();
      streamer.updateAround(anchor.x, anchor.z);
      streamer.updateShadowRange(anchor.x, anchor.z);
      atmosphere.update(dt, anchor);
      lootZones.update(dt);
      const carPosNow = vehicle.getPosition();
      const carSpeedNow = vehicle.getTelemetry().speedKmh;
      worldVehicles.update(
        dt,
        anchor.x,
        anchor.z,
        inCar ? carPosNow : undefined,
        inCar ? carSpeedNow : 0,
        (ax, az) => {
          audio.playCarAlarmPulse(1);
          zombies.emitNoise(ax, az, 120);
          director.triggerAlarmPanic(ax, az);
          hud.showToast('CAR ALARM TRIGGERED! Horde incoming!', 'danger');
        },
        (ax, az, dist) => {
          zombies.emitNoise(ax, az, 110);
          if (dist < 95) audio.playCarAlarmPulse(Math.max(0.18, 1 - dist / 95));
        },
      );
      audio.updateHeartbeat(dt, latestDread);

      // Detect midnight->dawn rollover to respawn loot crates & track days survived
      if (lastTimeOfDay > 22 && atmosphere.timeOfDay < 6) {
        lootZones.respawnAll();
        gameState.recordDaySurvived();
        hud.showToast('NEW DAY · Supply crates restocked across Tashkent!', 'safe');
      }
      lastTimeOfDay = atmosphere.timeOfDay;

      if (atmosphere.nightThreatFactor > 0.55 && !nightWarned) {
        nightWarned = true;
        hud.showToast('NIGHTFALL · Fast Runners emerging — head for Safe Garage!', 'danger');
      } else if (atmosphere.nightThreatFactor < 0.25) {
        nightWarned = false;
      }

      const nightEi = atmosphere.nightThreatFactor < 0.15 ? 0 : (atmosphere.nightThreatFactor - 0.15) * 0.42;
      if (osmNightMats.length > 0) {
        for (const nm of osmNightMats) nm.emissiveIntensity = nightEi;
      }
      if (streamer.nightMaterials.length > 0) {
        for (const nm of streamer.nightMaterials) {
          const isShop = nm.name.toLowerCase().includes('shopfront');
          nm.emissiveIntensity = isShop ? Math.max(0.08, nightEi * 0.92) : nightEi * 0.78;
        }
      }

      // Evacuation Shift timer & periodic Radio SOS broadcasts
      if (!mapOpen && !settingsOpen && !workbenchOpen) {
        const evTick = evac.update(dt);
        if (evTick.expired) {
          const lostK = gameState.applyLockdownPenalty(evTick.missedCount);
          zombies.spawnSurge(anchor.x, anchor.z, 8, 'runner');
          audio.playLockdownSiren();
          hud.flashDamage();
          hud.showRadio(
            `LOCKDOWN SURGE! Missed ${evTick.missedCount} survivor(s) (-${lostK} Karma) — reach Safe Garage!`,
            'danger',
          );
        }
        const evSnap = evac.getSnapshot();
        if (evSnap.state === 'active') {
          sosBroadcastTimer -= dt;
          if (sosBroadcastTimer <= 0) {
            sosBroadcastTimer = 32;
            broadcastActiveSos();
          }
        }
      }

      // Safe Garage detection (24m radius around green beacon)
      const dSafe = Math.hypot(anchor.x - manifest.safeGarage.x, anchor.z - manifest.safeGarage.z);
      const nowSafe = dSafe < 24;
      if (nowSafe && !wasInSafeZone) {
        const delivered = civilians.deliverRescued();
        if (delivered > 0) {
          const rw = gameState.recordCivilianRescue(delivered);
          const shiftRes = evac.recordDelivery(delivered);
          audio.playRescueChime();
          const redeemNote = rw.redeemedOutlaw ? ' · OUTLAW CLEARED!' : '';
          hud.showToast(
            `RESCUED ${delivered} CIVILIAN${delivered > 1 ? 'S' : ''}! +${rw.scrapReward} Scrap · +${rw.fuelCans} Fuel · +${rw.karmaGain} Karma${redeemNote}`,
            'safe',
          );
          if (shiftRes.shiftCleared) {
            gameState.grantShiftBonus(shiftRes.scrapBonus, shiftRes.karmaBonus);
            hud.showRadio(
              `SHIFT ${shiftRes.clearedShift} CLEARED! +${shiftRes.scrapBonus} Scrap + Ammo! Leave Safe Garage for next shift.`,
              'safe',
            );
          }
        }

        const lockRes = evac.onEnterSafeGarage();
        if (lockRes.clearedLockdown) {
          audio.playBankChime();
          hud.showRadio(
            `LOCKDOWN SURVIVED! Leave Safe Garage to retry Shift ${evac.getSnapshot().shift}.`,
            'safe',
          );
        }

        const res = gameState.enterSafeZone();
        if (!gameState.isOutlaw()) {
          vehicle.repairAndRefuelFull();
          player.resetHealth();
        } else {
          hud.showToast('OUTLAW LOCKOUT: Repairs disabled — rescue a civilian to redeem!', 'warn');
        }
        if (res.bankedScrap > 0 || res.bankedMeds > 0 || res.bankedFuel > 0) {
          audio.playBankChime();
          const repTxt = gameState.isOutlaw() ? ' · Repairs locked' : ' · Vehicle repaired & refueled!';
          hud.showToast(`BANKED +${res.bankedScrap} Scrap${repTxt}`, 'safe');
        }
      } else if (!nowSafe && wasInSafeZone) {
        gameState.leaveSafeZone();
        const nextShift = evac.onLeaveSafeGarage();
        if (nextShift.startedNewShift) {
          civilians.seedAround(anchor.x, anchor.z);
          sosBroadcastTimer = 1.2;
          hud.showToast(`SHIFT ${nextShift.shift} STARTED · Find hidden survivors!`, 'accent');
        }
      }
      wasInSafeZone = nowSafe;

      const vt = vehicle.getTelemetry();
      const pt = player.getTelemetry();

      if (inCar) {
        cameraRig.updateDriving(dt, latestInput, vehicle.getPosition(), vehicle.getQuaternion(), vt.speedKmh);
        vehicle.updateDriveBy(dt, true, latestInput.aim, cameraRig.yaw);
      } else {
        vehicle.updateDriveBy(dt, false, false, cameraRig.yaw);
        player.updateAnimation(dt);
        cameraRig.updateOnFoot(dt, latestInput, player.getPosition());
      }

      audio.updateVehicle(inCar, vt.rpm, vt.lateralSlip, latestInput.horn);

      streetTimer += dt;
      if (streetTimer > 0.35) {
        streetTimer = 0;
        streetName = streamer.getNearestStreetName(anchor.x, anchor.z);
      }

      const headingYaw = inCar ? vehicle.getYaw() + Math.PI : cameraRig.yaw;
      const blips = zombies.getRadarBlips(anchor.x, anchor.z, 195);
      const civBlips = civilians.getRadarBlips(anchor.x, anchor.z, 195);
      const carBlips = worldVehicles.getRadarBlips(anchor.x, anchor.z, 195);
      minimap.render(anchor.x, anchor.z, headingYaw, streamer, activeRoute, blips, lootZones.crates, civBlips, carBlips);

      // Contextual prompt priority: Rescue -> Loot Crate -> Drive Hero Car -> Enter Car -> Salvage Wreck -> Safe Garage Workbench
      const nearCiv = civilians.getNearestRescuable(anchor.x, anchor.z, inCar ? 9.5 : 6.5);
      const nearCrate = lootZones.getNearestAvailable(anchor.x, anchor.z, inCar ? 7.5 : 5.5);
      const nearHero = !inCar ? worldVehicles.getNearestDrivable(anchor.x, anchor.z, 4.8) : null;
      const nearCar = !inCar && player.getPosition().distanceTo(vehicle.getPosition()) < 4.8;
      const nearWreck = worldVehicles.getNearestSalvageable(anchor.x, anchor.z, inCar ? 7.5 : 5.5);
      let promptText = '';
      if (nearCiv !== null) promptText = inCar ? '[E] Pick Up Civilian' : '[E] Rescue Civilian';
      else if (nearCrate) promptText = `[E] Loot ${nearCrate.name}`;
      else if (nearHero) promptText = `[F] Drive ${nearHero.spec.label} (${nearHero.spec.passengerCapacity} seats · ${Math.round(nearHero.fuel)}%)`;
      else if (nearCar) promptText = `[F] Enter ${vehicle.getActiveSpec().label}`;
      else if (nearWreck) promptText = `[E] Salvage ${nearWreck.spec.label}`;
      else if (nowSafe && !workbenchOpen) promptText = '[B] Open Safe Garage Workbench';

      hud.update({
        dt,
        street: streetName,
        clock: atmosphere.getFormattedClock(),
        timeHour: atmosphere.timeOfDay,
        risk: atmosphere.getRiskLabel(),
        inCar,
        aiming: latestInput.aim,
        camLabel: cameraRig.getDriveModeLabel(),
        promptText,
        muted: audio.muted,
        vehicle: vt,
        player: pt,
        gameState,
        evacuation: evac.getSnapshot(),
        activeSlot: weapons.activeSlot,
        ammoLabels: [1, 2, 3, 4].map((s) => weapons.getAmmoLabel(s as 1 | 2 | 3 | 4)),
        hitFeedback: weapons.hitFeedback,
        zombieCount: zombies.getActiveCount(),
        passengerCount: civilians.getRescueCount(),
        maxPassengers: civilians.getMaxPassengers(),
        dread: latestDread,
        latchedCount: latestLatched,
        directorLabel: latestDirectorLabel,
        stats: engine.getStats(),
        loadedChunks: streamer.getLoadedCount(),
        coords: { x: anchor.x, z: anchor.z },
      });
    },
  );

  setProgress(100, 'Ready — survive Central Tashkent!');
  engine.start();
  const overlay = document.getElementById('loading-overlay');
  setTimeout(() => overlay?.classList.add('done'), 200);
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  setProgress(100, `Error: ${err instanceof Error ? err.message : String(err)}`);
});
