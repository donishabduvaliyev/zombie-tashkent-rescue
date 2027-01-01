import fs from 'node:fs';
import path from 'node:path';

const DRACO_SRC = path.resolve(process.cwd(), 'node_modules/three/examples/jsm/libs/draco/gltf');
const DRACO_DST = path.resolve(process.cwd(), 'public/draco');
const TEX_DIR = path.resolve(process.cwd(), 'public/assets/textures');
const MODEL_DIR = path.resolve(process.cwd(), 'public/assets/models');
const ZOMBIE_DIR = path.resolve(process.cwd(), 'public/assets/models/zombies');
const CACHE_QUATERNIUS_DIR = path.resolve(process.cwd(), 'pipeline/cache/models/quaternius');

const USER_AGENT = 'TashkentOutbreak/1.0 (https://github.com/tashkent-outbreak)';
const FORCE = process.argv.includes('--force');

interface PolyHavenSpec {
  id: string;
  prefix: string;
}

const POLY_HAVEN_TEXTURES: PolyHavenSpec[] = [
  { id: 'asphalt_02', prefix: 'asphalt' },
  { id: 'concrete_pavers', prefix: 'sidewalk' },
  { id: 'grass_ground', prefix: 'grass' },
  { id: 'large_sandstone_blocks', prefix: 'stone' },
  { id: 'brick_4', prefix: 'brick' },
  { id: 'clay_plaster', prefix: 'plaster' },
  { id: 'concrete_block_wall', prefix: 'concrete' },
  { id: 'roof_slates_02', prefix: 'roof' },
];

const ZOMBIE_BASE_URL = 'https://raw.githubusercontent.com/dashhuang/wok-ing-dead/main/public/assets/zombies';

const MODEL_DOWNLOADS: Array<{ url: string; dir: string; filename: string; minBytes?: number }> = [
  {
    url: 'https://raw.githubusercontent.com/mrdoob/three.js/master/examples/models/gltf/ferrari.glb',
    dir: MODEL_DIR,
    filename: 'player_car.glb',
  },
  {
    url: 'https://raw.githubusercontent.com/mrdoob/three.js/master/examples/models/gltf/Soldier.glb',
    dir: MODEL_DIR,
    filename: 'survivor.glb',
  },
  { url: `${ZOMBIE_BASE_URL}/cop.glb`, dir: ZOMBIE_DIR, filename: 'cop.glb' },
  { url: `${ZOMBIE_BASE_URL}/girl.glb`, dir: ZOMBIE_DIR, filename: 'girl.glb' },
  { url: `${ZOMBIE_BASE_URL}/soldier.glb`, dir: ZOMBIE_DIR, filename: 'soldier.glb' },
  { url: `${ZOMBIE_BASE_URL}/clip_idle.glb`, dir: ZOMBIE_DIR, filename: 'clip_idle.glb', minBytes: 4096 },
  { url: `${ZOMBIE_BASE_URL}/clip_walk.glb`, dir: ZOMBIE_DIR, filename: 'clip_walk.glb', minBytes: 4096 },
  { url: `${ZOMBIE_BASE_URL}/clip_run.glb`, dir: ZOMBIE_DIR, filename: 'clip_run.glb', minBytes: 4096 },
  { url: `${ZOMBIE_BASE_URL}/clip_attack.glb`, dir: ZOMBIE_DIR, filename: 'clip_attack.glb', minBytes: 4096 },
  { url: `${ZOMBIE_BASE_URL}/clip_death_back.glb`, dir: ZOMBIE_DIR, filename: 'clip_death_back.glb', minBytes: 4096 },
  {
    url: 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/cyberpunk_pack/Character.glb',
    dir: CACHE_QUATERNIUS_DIR,
    filename: 'anim_donor.glb',
  },
  {
    url: 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/modular_men/Casual.glb',
    dir: CACHE_QUATERNIUS_DIR,
    filename: 'casual_male.glb',
  },
  {
    url: 'https://raw.githubusercontent.com/trebeljahr/quaternius-showcase/main/public/glb/modular_women/Casual.glb',
    dir: CACHE_QUATERNIUS_DIR,
    filename: 'casual_female.glb',
  },
];

function copyDracoDecoders(): void {
  fs.mkdirSync(DRACO_DST, { recursive: true });
  const files = ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'];
  for (const f of files) {
    const src = path.join(DRACO_SRC, f);
    const dst = path.join(DRACO_DST, f);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing Three.js Draco decoder file: ${src}`);
    }
    fs.copyFileSync(src, dst);
    console.log(`[draco] copied ${f} (${(fs.statSync(dst).size / 1024).toFixed(1)} KB)`);
  }
}

async function downloadFile(url: string, destPath: string): Promise<number> {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return buf.byteLength;
}

function pickUrl(
  node: Record<string, Record<string, Record<string, { url?: string }>>> | undefined,
  keys: string[],
): { url: string; ext: string } | null {
  if (!node) return null;
  for (const k of keys) {
    const res1k = node[k]?.['1k'];
    if (!res1k) continue;
    if (res1k.jpg?.url) return { url: res1k.jpg.url, ext: 'jpg' };
    if (res1k.png?.url) return { url: res1k.png.url, ext: 'png' };
  }
  return null;
}

async function fetchPolyHavenTexture(spec: PolyHavenSpec): Promise<void> {
  const expectedFiles = [
    path.join(TEX_DIR, `${spec.prefix}_diff.jpg`),
    path.join(TEX_DIR, `${spec.prefix}_nor.jpg`),
    path.join(TEX_DIR, `${spec.prefix}_rough.jpg`),
  ];
  if (!FORCE && expectedFiles.every((f) => fs.existsSync(f) && fs.statSync(f).size > 4096)) {
    console.log(`[tex] cached ${spec.prefix} (${spec.id})`);
    return;
  }

  const metaRes = await fetch(`https://api.polyhaven.com/files/${spec.id}`, {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!metaRes.ok) {
    throw new Error(`Poly Haven metadata HTTP ${metaRes.status} for ${spec.id}`);
  }
  const json = (await metaRes.json()) as Record<
    string,
    Record<string, Record<string, { url?: string }>>
  >;

  const mapDefs: Array<{ suffix: string; keys: string[] }> = [
    { suffix: 'diff', keys: ['Diffuse', 'diffuse', 'albedo', 'col'] },
    { suffix: 'nor', keys: ['nor_gl', 'Normal', 'normal'] },
    { suffix: 'rough', keys: ['Rough', 'roughness', 'rough'] },
  ];

  for (const m of mapDefs) {
    const picked = pickUrl(json, m.keys);
    if (!picked) {
      console.warn(`[tex] missing ${m.suffix} map for ${spec.id} (keys: ${Object.keys(json).join(', ')})`);
      continue;
    }
    const out = path.join(TEX_DIR, `${spec.prefix}_${m.suffix}.${picked.ext}`);
    const bytes = await downloadFile(picked.url, out);
    console.log(`[tex] downloaded ${spec.prefix}_${m.suffix}.${picked.ext} (${(bytes / 1024).toFixed(1)} KB)`);
  }
}

async function fetchModels(): Promise<void> {
  for (const m of MODEL_DOWNLOADS) {
    fs.mkdirSync(m.dir, { recursive: true });
    const out = path.join(m.dir, m.filename);
    const minBytes = m.minBytes ?? 10000;
    if (!FORCE && fs.existsSync(out) && fs.statSync(out).size > minBytes) {
      console.log(`[model] cached ${m.filename} (${(fs.statSync(out).size / 1024).toFixed(1)} KB)`);
      continue;
    }
    const bytes = await downloadFile(m.url, out);
    console.log(`[model] downloaded ${m.filename} (${(bytes / 1024).toFixed(1)} KB)`);
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(TEX_DIR, { recursive: true });
  copyDracoDecoders();
  for (const spec of POLY_HAVEN_TEXTURES) {
    await fetchPolyHavenTexture(spec);
  }
  await fetchModels();
  console.log('=== Asset fetch complete ===');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
