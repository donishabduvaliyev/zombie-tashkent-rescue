# Real-Photo Facade & Custom 3D Landmark Guide

## Why start at $0 (skip KIRI Pro for now)
Photogrammetry tools (**KIRI Engine Pro**, RealityScan) require 30–150 overlapping photos captured around the same building with consistent lighting. Since you are working from **online photos only**, spending \$80/yr on KIRI Pro will mostly fail on glass towers and incomplete angles.

**Better $0–$20 workflow for this browser game:**
1. **Real straight-on facade photos** mapped onto accurate Blender footprints (`pipeline/photos/`).
2. **Free Tripo AI / Meshy AI / Sketchfab `.glb` models** for key landmarks (`pipeline/custom_landmarks/`).

---

## 1. Replace a city-wide facade style with a real Tashkent photo
Drop a clean, straight-on, well-lit facade photo into `pipeline/photos/styles/` using one of these names (`.jpg`, `.jpeg`, `.png`, or `.webp`):
- `stone.jpg` or `travertine.jpg` → Monumental & modern cream travertine buildings
- `concrete.jpg` or `precast.jpg` → Soviet panel apartment blocks
- `plaster.jpg` → Warm plaster / mahalla / commercial walls
- `brick.jpg` → Brick buildings
- `roof.jpg` → Roof slate & trim

Then run:
```bash
npm run city:build-3d
```
`prepare_photo_facades.py` automatically crops to `512×512`, synthesizes a Sobel normal map + roughness map, and rebuilds all 9 Draco-compressed sectors + `pipeline/blender/tashkent_central_editable.blend`.

---

## 2. Project a real photo onto one exact building
1. Save a straight-on facade photo in `pipeline/photos/buildings/my_building.jpg`.
2. Add an entry to `pipeline/photos/buildings/overrides.json` inside `"buildings": [...]`:
   ```json
   {
     "id": "my_building",
     "osmId": 123456789,
     "lat": 41.3119,
     "lon": 69.2775,
     "photo": "my_building.jpg",
     "tileWidthMeters": 12.0,
     "tileHeightMeters": 16.0,
     "recessWindows": true
   }
   ```
   (Matches `osmId` first, or falls back to the nearest building within `25m` of `lat`/`lon`.)
3. Run `npm run city:build-3d`.

---

## 3. Drop in a Tripo AI / Meshy AI / Sketchfab landmark (`.glb`, `.fbx`, `.obj`)
1. Place the downloaded model inside `pipeline/custom_landmarks/raw/` (e.g. `navoi_theatre.glb`).
2. Open `pipeline/custom_landmarks/registry.json`, find or add the building, and set `"enabled": true`.
3. Preview without modifying files:
   ```bash
   npm run landmarks:import -- -- --dry-run
   ```
4. Import, scale to real height, ground at `y = 0`, decimate, Draco-compress, and register automatically in `public/assets/manifest.json` + `pipeline/config/tashkent.json`:
   ```bash
   npm run landmarks:import
   ```

### Multi-view Tripo AI / Meshy AI prompt
> Create a realistic, game-ready 3D reconstruction of the exact building shown in the reference photographs. Preserve the original silhouette, proportions, floor count, window pattern, balconies, entrances, roof shape, and decorative details. Do not redesign the building or invent fictional elements. Build complete 3D geometry with realistic depth on all sides and roof using the extra reference images. Deliver a clean, textured, watertight model optimized for a real-time 3D game.
