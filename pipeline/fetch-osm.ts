import fs from 'node:fs';
import path from 'node:path';
import config from './config/tashkent.json' with { type: 'json' };

const CACHE_DIR = path.resolve(process.cwd(), 'pipeline/cache');
const CACHE_FILE = path.join(CACHE_DIR, 'tashkent-central.osm.json');

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

async function fetchFromMirror(url: string, query: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'TashkentOutbreakMapCompiler/0.2 (OSM ODbL)',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    const text = await res.text();
    const parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.elements) || parsed.elements.length === 0) {
      throw new Error('Overpass returned empty elements array');
    }
    return text;
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const force = process.argv.includes('--force');
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  if (!force && fs.existsSync(CACHE_FILE)) {
    const stat = fs.statSync(CACHE_FILE);
    if (stat.size > 10000) {
      console.log(`Using cached OSM data: ${CACHE_FILE} (${(stat.size / 1024 / 1024).toFixed(2)} MB)`);
      return;
    }
  }

  const { south, west, north, east } = config.bbox;
  const bboxStr = `${south},${west},${north},${east}`;
  const query = `[out:json][timeout:75];
(
  way["highway"](${bboxStr});
  way["building"](${bboxStr});
  way["building:part"](${bboxStr});
  relation["building"](${bboxStr});
  way["leisure"~"park|garden|square"](${bboxStr});
  way["landuse"~"grass|recreation_ground|forest|meadow"](${bboxStr});
  way["natural"~"water|wood"](${bboxStr});
  way["place"="square"](${bboxStr});
  way["waterway"~"river|canal"](${bboxStr});
  way["amenity"="fountain"](${bboxStr});
  node["natural"="tree"](${bboxStr});
  node["highway"~"traffic_signals|crossing|street_lamp"](${bboxStr});
);
(._;>;);
out body;`;

  console.log(`Fetching expanded Central Tashkent OSM data for bbox [${bboxStr}]...`);
  let lastError: unknown;
  for (const mirror of MIRRORS) {
    try {
      console.log(`Trying Overpass mirror: ${mirror}`);
      const jsonText = await fetchFromMirror(mirror, query);
      fs.writeFileSync(CACHE_FILE, jsonText, 'utf8');
      const count = JSON.parse(jsonText).elements.length;
      console.log(`Saved ${count} OSM elements -> ${CACHE_FILE} (${(jsonText.length / 1024 / 1024).toFixed(2)} MB)`);
      return;
    } catch (err) {
      lastError = err;
      console.warn(`Mirror failed (${mirror}):`, err instanceof Error ? err.message : err);
    }
  }

  throw new Error(`All Overpass mirrors failed. Last error: ${String(lastError)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
