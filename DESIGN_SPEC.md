# Tashkent Outbreak — Technical Design Specification

## 1. Goal & Locked Design Decisions
Browser-based 3D **Outbreak GTA-Lite Sandbox** set on a 1:1 real-world map of **Tashkent, Uzbekistan**, combining weighty simcade car driving with on-foot tactical zombie combat and a **Safe-Zone & Supply Run** loop.

| Pillar | Decision |
|---|---|
| **Map & Realism** | Hybrid **OSM + PBR Facades + Satellite Ground Hook + 5 Hero Landmarks** (`$0` runtime tile fees, 60 FPS target) |
| **Playable Footprint (v1)** | ~`3.8 × 3.0 km` Central Tashkent (Amir Temur Square, Hotel Uzbekistan, State Museum of the Temurids, Tashkent Chimes, Alisher Navoi Theatre, Mustaqillik Square, Anhor Canal, Tashkent City / Nest One) on a city-wide `500m × 500m` chunk streamer |
| **Core Loop** | Leave fortified **Safe Garage** → scavenge fuel, ammo, medkits, and scrap at real Tashkent landmarks during day/dusk → survive escalating foggy night zombie hordes → return alive to repair & upgrade |
| **Camera & Controls** | GTA-style 3rd-person default (spring-damped chase cam driving, over-the-shoulder ADS on foot) + Hood & Cockpit toggles; Desktop-first (KB+Mouse, Gamepad) + adaptive mobile touch HUD |
| **Physics & Combat** | Unified **`@dimforge/rapier3d-compat`** WASM physics (4-wheel raycast suspension, fuel, part damage, zombie ramming + on-foot capsule & 4 weapons: melee, pistol, shotgun, AK-style rifle) |
| **Multiplayer** | Single-player v1 with pure frame-stamped `InputSnapshot` & fixed `60Hz` sim boundaries ready for v2 Co-op (Colyseus / WebSockets) |
| **3D Assets** | Manifest-driven Draco `.glb` loader (`public/assets/manifest.json`) with clean procedural PBR fallbacks so every milestone runs on Day 1 without blocking on Blender |
| **Quality Presets** | `low` / `medium` / `ultra` (DPR, shadows, bloom, LOD distance) |

---

## 2. Coordinate System & Binary Chunk Spec (`TDCH` v1)
- **Origin:** Amir Temur Square (`41.3111° N, 69.2797° E`) → `(0, 0, 0)` in right-handed meters (`+X` East, `+Y` Up, `-Z` North).
- **Chunking:** `cx = Math.floor(x / 500)`, `cz = Math.floor(z / 500)`.
- **Encoding:** Little-Endian binary `.bin` files (`TDCH` magic `0x48434454`, version `1`) shared via `src/shared/chunkFormat.ts` between the Node/TS offline compiler (`pipeline/`) and the browser runtime (`src/world/`):
  1. `Header` (32 bytes): magic, version, `cx`, `cz`, road/building/landuse/prop/collider counts.
  2. `Roads`: `RoadClass`, lane count, width, speed limit, optional name, chunk-local float32 `(x, z)` polyline, crosswalk flag.
  3. `Buildings`: OSM ID, base elevation, height (`levels * 3.2m` fallback), `RoofType`, `FacadeStyle` (`soviet_panel | brick | modern_glass | commercial | mahalla`), `isHeroOverride`, CCW footprint vertices.
  4. `Landuse`: `park | plaza | water` polygons.
  5. `Props`: roadside `streetlight | tree | traffic_light | wrecked_car` transforms `(x, z, yaw, kind, scale)`.
  6. `Colliders`: simplified axis-aligned/oriented box bounds for fast Rapier3D static body creation.

---

## 3. Architecture
```text
pipeline/                  Offline OSM Overpass fetcher + chunk & navgraph compiler (Node + TS)
public/assets/chunks/      Streamed <cx>_<cz>.bin chunks + manifest.json
public/assets/city/        navgraph.json (A* road graph) + pois.json
public/assets/manifest.json Optional drop-in .glb asset overrides (cars, rigs, landmarks)
src/shared/                chunkFormat.ts + navGraph.ts (shared compiler/runtime)
src/core/                  Engine.ts, InputManager.ts, CameraRig.ts
src/physics/               PhysicsWorld.ts (Rapier3D WASM wrapper)
src/world/                 ProceduralTextures, RoadBuilder, BuildingBuilder, LandmarkLoader, ChunkStreamer, AtmosphereSystem
src/entities/              VehicleController.ts, PlayerController.ts (v2: ZombieManager.ts)
src/audio/                 AudioEngine.ts (procedural Web Audio synth)
src/ui/                    Minimap.ts, AtlasMap.ts, HudManager.ts, styles.css
```

---

## 4. Six Milestones
1. **M1 — Project Scaffolding & Offline Tashkent Map Compiler:** Vite + TS strict, shared `TDCH` binary format, A* `navGraph`, Overpass OSM fetcher, `500m` chunk compiler, verified spawn point on a real road outside building colliders.
2. **M2 — Hybrid Three.js Renderer & Day/Night Atmosphere:** Procedural PBR facade/road atlases with night window emissives, merged chunk geometry, `InstancedMesh` props, 5 Central Tashkent hero landmarks, `3×3` detail + outer skyline LOD streamer, continuous Day → Dusk → Foggy Night cycle.
3. **M3 — Unified Rapier3D Physics, Car, On-Foot Player, Audio & UI:** 4-wheel raycast simcade car, headlights/brake lights/nitro/drift/fuel, capsule survivor with Enter/Exit (`F`), Chase/Hood/Cockpit & over-the-shoulder cameras, procedural Web Audio, rotating minimap, interactive Tashkent Atlas (`M`) with A* 3D GPS route chevrons, adaptive touch HUD, Settings modal.
4. **M4 — Zombie Horde AI & Tactical Combat (Planned Next):** Pooled Walkers, glowing-eyed Night Runners, Brutes; vision + gunshot/engine noise attraction; vehicle ramming knockback & hood damage; 4 weapons (`Crowbar`, `9mm Pistol`, `Shotgun`, `AK-style Rifle`) with headshot multiplier.
5. **M5 — Safe-Zone & Supply Run Loop + Upgrades (Planned Next):** Fortified Safe Garage (banking/repair/refuel), 8–12 named loot POIs, Carried vs. Banked extraction risk, Bullbar/Armor/Engine/Fuel/Lights/Weapon upgrades, `localStorage` persistence.
6. **M6 — Real Asset Swap-In & City-Wide Expansion (Planned Next):** Custom Blender hero landmarks, local-inspired `.glb` cars (Cobalt/Gentra/Malibu), Mixamo rigs, streaming `.osm.pbf` bake for all 12 districts (~400 chunks).

---

## 5. Performance Budgets
| Metric | Desktop (`Ultra`) | Mobile (`Low`) |
|---|---|---|
| Target FPS | 60 FPS | 30–60 FPS |
| Active Draw Calls | `< 220` | `< 100` |
| Visible Triangles | `< 300k` | `< 120k` |
| Initial Load (`3×3` chunks + core) | `< 6 MB` | `< 6 MB` |
| Active Zombies Nearby (M4) | Up to `80` | Up to `25` |
| GPU VRAM Cap | `< 400 MB` | `< 200 MB` |
