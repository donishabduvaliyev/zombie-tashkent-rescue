import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import config from './config/tashkent.json' with { type: 'json' };
import { ORIGIN_LAT, ORIGIN_LON, latLonToEnu } from '../src/shared/chunkFormat';

// Symmetric ~1.15 x 1.11 km core centered exactly on Amir Temur Square (41.3111, 69.2797)
const CORE_BBOX = {
  south: 41.3061,
  north: 41.3161,
  west: 69.2727,
  east: 69.2867,
};

const CACHE_DIR = path.resolve(process.cwd(), 'pipeline/cache');
const RAW_XML = path.join(CACHE_DIR, 'tashkent-core-raw.osm');
const CLEAN_XML = path.join(CACHE_DIR, 'tashkent-core.osm');
const RAW_GLB = path.join(CACHE_DIR, 'tashkent-core-raw.glb');
const OUT_DIR = path.resolve(process.cwd(), 'public/assets/city');
const OUT_GLB = path.join(OUT_DIR, 'tashkent-osm2world-core.glb');
const OUT_META = path.join(OUT_DIR, 'osm2world-meta.json');
const TOOLS_DIR = path.resolve(process.cwd(), 'pipeline/tools/osm2world');
const CONFIG_FILE = path.resolve(process.cwd(), 'pipeline/config/osm2world.properties');

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

async function fetchCoreXml(): Promise<void> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const force = process.argv.includes('--force');
  if (!force && fs.existsSync(RAW_XML) && fs.statSync(RAW_XML).size > 20000) {
    console.log(`[osm2world] using cached ${RAW_XML} (${(fs.statSync(RAW_XML).size / 1024).toFixed(1)} KB)`);
    return;
  }

  const bboxStr = `${CORE_BBOX.south},${CORE_BBOX.west},${CORE_BBOX.north},${CORE_BBOX.east}`;
  // Fetch ONLY architectural geometry (buildings, building:parts, walls, fences, fountains, monuments)
  // so OSM2World blends cleanly with our Poly Haven asphalt roads & ez-tree botanical trees!
  const query = `[out:xml][timeout:75];
(
  way["building"](${bboxStr});
  way["building:part"](${bboxStr});
  relation["building"](${bboxStr});
  relation["building:part"](${bboxStr});
  way["barrier"~"wall|fence|retaining_wall"](${bboxStr});
  way["man_made"~"tower|obelisk|arch"](${bboxStr});
  way["amenity"="fountain"](${bboxStr});
);
(._;>;);
out body;`;

  let lastErr: unknown;
  for (const mirror of MIRRORS) {
    try {
      console.log(`[osm2world] fetching XML from ${mirror}...`);
      const res = await fetch(mirror, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'User-Agent': 'TashkentOutbreakOSM2World/0.1',
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      if (!xml.includes('<osm') || !xml.includes('<way')) {
        throw new Error('Invalid/empty OSM XML response');
      }
      fs.writeFileSync(RAW_XML, xml, 'utf8');
      console.log(`[osm2world] saved ${RAW_XML} (${(xml.length / 1024).toFixed(1)} KB)`);
      return;
    } catch (err) {
      lastErr = err;
      console.warn(`[osm2world] mirror failed (${mirror}):`, err instanceof Error ? err.message : err);
    }
  }
  throw new Error(`All Overpass mirrors failed: ${String(lastErr)}`);
}

function stripHeroLandmarksAndInjectBounds(): void {
  const raw = fs.readFileSync(RAW_XML, 'utf8');

  // Build hero landmark node coordinates map for radius-based building:part suppression
  const suppressedIds = new Set<string>();
  const heroCircles: Array<{ x: number; z: number; r: number }> = [];
  for (const lm of config.heroLandmarks) {
    if (lm.id === 'amir_temur_monument') continue;
    if (Array.isArray(lm.osmIds)) {
      for (const id of lm.osmIds) suppressedIds.add(String(id));
    }
    const p = latLonToEnu(lm.lat, lm.lon);
    heroCircles.push({ x: p.x, z: p.z, r: lm.radius * 0.85 });
  }

  // Parse node lat/lon for quick centroid checks
  const nodeCoords = new Map<string, { x: number; z: number }>();
  const nodeRe = /<node\b[^>]*\bid="(\d+)"[^>]*\blat="([\d.-]+)"[^>]*\blon="([\d.-]+)"/g;
  let nm: RegExpExecArray | null;
  while ((nm = nodeRe.exec(raw)) !== null) {
    nodeCoords.set(nm[1], latLonToEnu(parseFloat(nm[2]), parseFloat(nm[3])));
  }

  // Remove hero landmark ways & overlapping building:parts so Blender hero GLBs stay spotless
  let removed = 0;
  let cleaned = raw.replace(/<way\b[^>]*\bid="(\d+)"[^>]*>[\s\S]*?<\/way>/g, (match, id: string) => {
    if (suppressedIds.has(id)) {
      removed++;
      return '';
    }
    const isPart = match.includes('k="building:part"');
    const ndMatches = [...match.matchAll(/<nd ref="(\d+)"\/>/g)];
    if (ndMatches.length > 0) {
      let sx = 0;
      let sz = 0;
      let c = 0;
      for (const nd of ndMatches) {
        const pt = nodeCoords.get(nd[1]);
        if (pt) {
          sx += pt.x;
          sz += pt.z;
          c++;
        }
      }
      if (c > 0) {
        const cx = sx / c;
        const cz = sz / c;
        for (const hc of heroCircles) {
          if (Math.hypot(cx - hc.x, cz - hc.z) < (isPart ? hc.r * 1.2 : hc.r * 0.85)) {
            removed++;
            return '';
          }
        }
      }
    }
    return match;
  });

  // Also remove hero landmark relations
  cleaned = cleaned.replace(/<relation\b[^>]*\bid="(\d+)"[^>]*>[\s\S]*?<\/relation>/g, (match, id: string) => {
    if (suppressedIds.has(id)) {
      removed++;
      return '';
    }
    return match;
  });

  // Inject exact symmetric <bounds> so OSM2World origin matches Amir Temur Square (41.3111, 69.2797)
  const boundsTag = `  <bounds minlat="${CORE_BBOX.south}" minlon="${CORE_BBOX.west}" maxlat="${CORE_BBOX.north}" maxlon="${CORE_BBOX.east}"/>\n`;
  cleaned = cleaned.replace(/<bounds\b[^>]*\/>\s*/g, '');
  cleaned = cleaned.replace(/(<osm\b[^>]*>)/, `$1\n${boundsTag}`);

  fs.writeFileSync(CLEAN_XML, cleaned, 'utf8');
  console.log(`[osm2world] prepared ${CLEAN_XML} (removed ${removed} hero-overlap ways/relations)`);
}

function writeConfigIfMissing(): void {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  const text = `# OSM2World architectural-only override config for Tashkent Outbreak
# Inherits standard PBR textures when passed alongside standard.properties
createTerrain = false
useBuildingColors = true
useBillboards = false
renderUnderground = false
excludeOsmIds = 31972619,44491343,44351799,83581462
`;
  fs.writeFileSync(CONFIG_FILE, text, 'utf8');
}

function optimizeWithBlender(inputGlb: string, outputGlb: string): void {
  const py = `
import bpy, os
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=${JSON.stringify(inputGlb)})
bpy.ops.export_scene.gltf(
    filepath=${JSON.stringify(outputGlb)},
    export_format='GLB',
    export_yup=True,
    export_texcoords=True,
    export_normals=True,
    export_materials='EXPORT',
    export_draco_mesh_compression_enable=True,
    export_draco_mesh_compression_level=6,
)
print("OPTIMIZED_BYTES", os.path.getsize(${JSON.stringify(outputGlb)}))
`;
  execFileSync('/opt/homebrew/bin/blender', ['--background', '--python-expr', py], {
    stdio: 'inherit',
  });
}

async function main(): Promise<void> {
  await fetchCoreXml();
  if (process.argv.includes('--fetch-only')) {
    return;
  }

  stripHeroLandmarksAndInjectBounds();
  writeConfigIfMissing();

  const jarPath = path.join(TOOLS_DIR, 'OSM2World.jar');
  const stdConfig = path.join(TOOLS_DIR, 'standard.properties');
  if (!fs.existsSync(jarPath)) {
    throw new Error(`Missing OSM2World jar: ${jarPath}`);
  }
  console.log(`[osm2world] running ${jarPath} convert (lod=3)...`);
  fs.mkdirSync(OUT_DIR, { recursive: true });

  execFileSync(
    'java',
    [
      '-Xmx4g',
      '--add-exports', 'java.base/java.lang=ALL-UNNAMED',
      '--add-exports', 'java.desktop/sun.awt=ALL-UNNAMED',
      '--add-exports', 'java.desktop/sun.java2d=ALL-UNNAMED',
      '-jar',
      jarPath,
      'convert',
      '-i',
      CLEAN_XML,
      '-o',
      RAW_GLB,
      '--lod',
      '3',
      '--config',
      stdConfig,
      '--config',
      CONFIG_FILE,
    ],
    { stdio: 'inherit', cwd: TOOLS_DIR },
  );

  if (!fs.existsSync(RAW_GLB)) {
    throw new Error(`OSM2World did not produce ${RAW_GLB}`);
  }
  const rawKb = fs.statSync(RAW_GLB).size / 1024;
  console.log(`[osm2world] raw GLB size: ${rawKb.toFixed(1)} KB`);

  console.log('[osm2world] Draco-compressing with Blender 5.3.0...');
  optimizeWithBlender(RAW_GLB, OUT_GLB);
  const finalBytes = fs.statSync(OUT_GLB).size;
  console.log(`[osm2world] final GLB size: ${(finalBytes / 1024 / 1024).toFixed(2)} MB`);

  // Compute exact ENU bounds matching CORE_BBOX center
  const sw = latLonToEnu(CORE_BBOX.south, CORE_BBOX.west);
  const ne = latLonToEnu(CORE_BBOX.north, CORE_BBOX.east);
  const centerLat = (CORE_BBOX.south + CORE_BBOX.north) * 0.5;
  const centerLon = (CORE_BBOX.west + CORE_BBOX.east) * 0.5;
  const centerOffset = latLonToEnu(centerLat, centerLon);

  const meta = {
    enabled: true,
    url: '/assets/city/tashkent-osm2world-core.glb',
    origin: { lat: ORIGIN_LAT, lon: ORIGIN_LON },
    minX: Math.min(sw.x, ne.x),
    maxX: Math.max(sw.x, ne.x),
    minZ: Math.min(sw.z, ne.z),
    maxZ: Math.max(sw.z, ne.z),
    offsetX: centerOffset.x,
    offsetZ: centerOffset.z,
    bytes: finalBytes,
  };
  fs.writeFileSync(OUT_META, JSON.stringify(meta, null, 2));
  console.log(`[osm2world] wrote ${OUT_META}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
