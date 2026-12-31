import * as THREE from 'three';
import { loadGltf } from '../core/AssetLoader';

export interface Osm2WorldMeta {
  enabled: boolean;
  url: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  offsetX: number;
  offsetZ: number;
  bytes?: number;
}

export async function loadOsm2WorldMeta(): Promise<Osm2WorldMeta | null> {
  try {
    const res = await fetch('/assets/city/osm2world-meta.json');
    if (!res.ok) return null;
    const meta = (await res.json()) as Osm2WorldMeta;
    return meta.enabled ? meta : null;
  } catch {
    return null;
  }
}

interface FacadeStyleDef {
  wallHex: string;
  trimHex: string;
  panelHex: string;
  winTop: string;
  winBot: string;
  balcony: boolean;
  pilaster: boolean;
  brick: boolean;
}

const TASHKENT_STYLES: FacadeStyleDef[] = [
  {
    // Tashkent Travertine Civic (light cream limestone + deep blue-slate reflective glass)
    wallHex: '#e4ded2',
    trimHex: '#cfc7b8',
    panelHex: '#c5bca9',
    winTop: '#3e5e78',
    winBot: '#1f3346',
    balcony: false,
    pilaster: true,
    brick: false,
  },
  {
    // Soviet Precast Panel (warm light grey + loggia balcony recesses)
    wallHex: '#d4d6d8',
    trimHex: '#b8bcc0',
    panelHex: '#a7adb3',
    winTop: '#385166',
    winBot: '#1d2b38',
    balcony: true,
    pilaster: false,
    brick: false,
  },
  {
    // Warm Tashkent Sandstone Plaster
    wallHex: '#dfd3bf',
    trimHex: '#c7b8a0',
    panelHex: '#bba98f',
    winTop: '#39556c',
    winBot: '#213140',
    balcony: true,
    pilaster: true,
    brick: false,
  },
  {
    // Muted Terracotta Brick
    wallHex: '#c6a38f',
    trimHex: '#e2dbd0',
    panelHex: '#a98471',
    winTop: '#364d61',
    winBot: '#1e2c39',
    balcony: false,
    pilaster: false,
    brick: true,
  },
];

function buildTashkentFacadeSet(
  style: FacadeStyleDef,
  normalMap: THREE.Texture | null,
  seed: number,
): THREE.MeshStandardMaterial {
  const size = 512;
  const ac = document.createElement('canvas');
  ac.width = size;
  ac.height = size;
  const ctx = ac.getContext('2d')!;

  const ec = document.createElement('canvas');
  ec.width = size;
  ec.height = size;
  const ectx = ec.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, size, size);

  const rc = document.createElement('canvas');
  rc.width = size;
  rc.height = size;
  const rctx = rc.getContext('2d')!;
  rctx.fillStyle = '#d4d4d4'; // matte masonry roughness ~0.83
  rctx.fillRect(0, 0, size, size);

  // Base wall color
  ctx.fillStyle = style.wallHex;
  ctx.fillRect(0, 0, size, size);

  // Subtle masonry / plaster noise
  for (let i = 0; i < 1800; i++) {
    const px = ((i * 73 + seed * 31) % size);
    const py = ((i * 137 + seed * 59) % size);
    const w = 3 + (i % 7);
    const h = 2 + (i % 5);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.04)';
    ctx.fillRect(px, py, w, h);
  }

  // Optional subtle brick coursing
  if (style.brick) {
    ctx.strokeStyle = 'rgba(70,40,30,0.16)';
    ctx.lineWidth = 1;
    for (let y = 0; y < size; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
  }

  const cols = 4;
  const rows = 4;
  const cw = size / cols;
  const ch = size / rows;

  for (let r = 0; r < rows; r++) {
    const y0 = r * ch;
    // Floor belt cornice & shadow line
    ctx.fillStyle = style.trimHex;
    ctx.fillRect(0, y0, size, 8);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(0, y0 + 8, size, 4);

    for (let c = 0; c < cols; c++) {
      const x0 = c * cw;
      if (style.pilaster) {
        ctx.fillStyle = style.trimHex;
        ctx.fillRect(x0, y0, 8, ch);
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(x0 + 8, y0, 3, ch);
      } else {
        // Precast concrete panel joint seam
        ctx.fillStyle = style.panelHex;
        ctx.fillRect(x0, y0, 2, ch);
      }

      const wx = x0 + cw * 0.2;
      const wy = y0 + ch * 0.22;
      const ww = cw * 0.6;
      const wh = ch * 0.52;

      // Recessed window reveal shadow + frame + sill
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      ctx.fillStyle = style.trimHex;
      ctx.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      ctx.fillStyle = '#e8e4dc';
      ctx.fillRect(wx - 6, wy + wh + 2, ww + 12, 6);

      // Multi-pane reflective glass gradient
      const grad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
      grad.addColorStop(0, style.winTop);
      grad.addColorStop(0.55, style.winBot);
      grad.addColorStop(1, '#182633');
      ctx.fillStyle = grad;
      ctx.fillRect(wx, wy, ww, wh);

      // Diagonal sky reflection sheen
      ctx.fillStyle = 'rgba(210, 232, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(wx + 4, wy + wh);
      ctx.lineTo(wx + ww * 0.48, wy);
      ctx.lineTo(wx + ww * 0.68, wy);
      ctx.lineTo(wx + ww * 0.24, wy + wh);
      ctx.closePath();
      ctx.fill();

      // Mullions
      ctx.fillStyle = '#d8d4cc';
      ctx.fillRect(wx + ww * 0.49, wy, 3, wh);
      ctx.fillRect(wx, wy + wh * 0.36, ww, 2);

      // Smooth glossy glass roughness
      rctx.fillStyle = '#2e2e2e';
      rctx.fillRect(wx, wy, ww, wh);

      // Occasional balcony rail / shadowed loggia ledge
      if (style.balcony && (c + r + seed) % 2 === 0) {
        ctx.fillStyle = 'rgba(0,0,0,0.24)';
        ctx.fillRect(wx - 8, wy + wh - 10, ww + 16, 22);
        ctx.fillStyle = style.trimHex;
        ctx.fillRect(wx - 8, wy + wh + 4, ww + 16, 10);
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(wx - 8, wy + wh + 14, ww + 16, 4);
      }

      // Small muted AC unit on some windows
      if ((c * 5 + r * 3 + seed) % 7 === 0) {
        ctx.fillStyle = '#d8d8d6';
        ctx.fillRect(wx + ww + 2, wy + wh - 12, 11, 14);
        ctx.fillStyle = '#40454d';
        ctx.beginPath();
        ctx.arc(wx + ww + 7, wy + wh - 5, 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Warm night interior window emissive
      if ((c * 7 + r * 11 + seed * 3) % 5 === 0) {
        ectx.fillStyle = (c + r) % 2 === 0 ? '#ffd89a' : '#ffbf70';
        ectx.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
      }
    }
  }

  const map = new THREE.CanvasTexture(ac);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(0.18, 0.18);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const emissiveMap = new THREE.CanvasTexture(ec);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(0.18, 0.18);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;

  const roughnessMap = new THREE.CanvasTexture(rc);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(0.18, 0.18);

  return new THREE.MeshStandardMaterial({
    map,
    emissive: new THREE.Color('#ffd594'),
    emissiveMap,
    emissiveIntensity: 0,
    roughnessMap,
    roughness: 1.0,
    metalness: 0.08,
    normalMap: normalMap ?? undefined,
    normalScale: new THREE.Vector2(0.45, 0.45),
  });
}

function buildGlassWindowMaterial(): THREE.MeshStandardMaterial {
  const size = 256;
  const ac = document.createElement('canvas');
  ac.width = size;
  ac.height = size;
  const ctx = ac.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, '#4d7394');
  grad.addColorStop(0.5, '#2b4760');
  grad.addColorStop(1, '#1a2d3f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#cbd3dc';
  ctx.lineWidth = 6;
  for (let i = 0; i <= 2; i++) {
    const p = i * (size / 2);
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const map = new THREE.CanvasTexture(ac);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  return new THREE.MeshStandardMaterial({
    map,
    color: '#c8d9e8',
    roughness: 0.18,
    metalness: 0.65,
    emissive: new THREE.Color('#ffdca4'),
    emissiveIntensity: 0,
  });
}

function loadSafeNormal(loader: THREE.TextureLoader, url: string): THREE.Texture | null {
  const tex = loader.load(
    url,
    (t) => {
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(0.35, 0.35);
      t.needsUpdate = true;
    },
    undefined,
    () => {},
  );
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const PLASTER_TINTS = ['#e6e0d3', '#d9d4c7', '#d6d9dc', '#dfd3be', '#d2c9ba'];

export async function loadOsm2WorldCore(
  meta: Osm2WorldMeta,
  scene: THREE.Scene,
): Promise<{ group: THREE.Group; nightMaterials: THREE.MeshStandardMaterial[] }> {
  const gltf = await loadGltf(meta.url);
  const group = gltf.scene;
  group.name = 'osm2world_architectural_core';
  group.position.set(meta.offsetX, 0, meta.offsetZ);

  const texLoader = new THREE.TextureLoader();
  const stoneNormal = loadSafeNormal(texLoader, '/assets/textures/stone_nor.jpg');
  const plasterNormal = loadSafeNormal(texLoader, '/assets/textures/plaster_nor.jpg');
  const brickNormal = loadSafeNormal(texLoader, '/assets/textures/brick_nor.jpg');

  const facadeMats = TASHKENT_STYLES.map((st, idx) =>
    buildTashkentFacadeSet(st, st.brick ? brickNormal : idx === 0 ? stoneNormal : plasterNormal, idx + 1),
  );
  const glassMat = buildGlassWindowMaterial();
  const nightMaterials: THREE.MeshStandardMaterial[] = [...facadeMats, glassMat];

  const bbox = new THREE.Box3();
  const bboxSize = new THREE.Vector3();
  const center = new THREE.Vector3();

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    bbox.setFromObject(obj);
    bbox.getSize(bboxSize);
    bbox.getCenter(center);
    const hash = Math.abs(Math.floor(center.x * 13.7 + center.z * 29.3));
    const isTallWall = bboxSize.y >= 4.2 && Math.max(bboxSize.x, bboxSize.z) >= 4.0;

    const replaceMat = (m: THREE.Material): THREE.Material => {
      if (!(m instanceof THREE.MeshStandardMaterial)) return m;
      const n = (m.name || '').toLowerCase();

      // Replace flat black OSM2World windows with reflective multi-pane glass
      if (n.includes('window') || n.includes('glass')) {
        return glassMat;
      }
      // Replace ugly yellow/black-dot TextureAtlas with rich Tashkent PBR facade sets
      if (n.includes('textureatlas') || n.includes('building_default')) {
        return facadeMats[hash % facadeMats.length];
      }
      // Replace windowless tall Plaster002 slabs with real Tashkent architectural facades
      if (n.includes('plaster')) {
        if (isTallWall) return facadeMats[hash % facadeMats.length];
        const cloned = m.clone();
        cloned.color.set(PLASTER_TINTS[hash % PLASTER_TINTS.length]);
        cloned.roughness = 0.86;
        cloned.metalness = 0.04;
        if (plasterNormal) {
          cloned.normalMap = plasterNormal;
          cloned.normalScale.set(0.5, 0.5);
        }
        return cloned;
      }
      // Desaturate cartoon red/green roofing tiles to authentic Tashkent terracotta/copper/slate
      if (n.includes('roofingtiles')) {
        const cloned = m.clone();
        if (cloned.color.g > cloned.color.r && cloned.color.g > 0.4) {
          cloned.color.set('#4b6b61'); // oxidized Tashkent dome copper-teal
        } else if (hash % 3 === 0) {
          cloned.color.set('#525962'); // architectural slate
        } else {
          cloned.color.set('#8a5242'); // weathered terracotta
        }
        cloned.roughness = 0.88;
        cloned.metalness = 0.06;
        return cloned;
      }
      // Upgrade tall windowless Concrete034/STONE slabs into real precast panel/travertine facades
      if (n.includes('concrete') || n.includes('stone')) {
        if (isTallWall) return facadeMats[hash % 2];
        const cloned = m.clone();
        if (stoneNormal) {
          cloned.normalMap = stoneNormal;
          cloned.normalScale.set(0.45, 0.45);
        }
        cloned.roughness = 0.86;
        cloned.color.multiplyScalar(1.18);
        return cloned;
      }
      // Upgrade tall windowless BRICK slabs into real Tashkent terracotta brick windowed facades
      if (n.includes('brick')) {
        if (isTallWall) return facadeMats[3];
        const cloned = m.clone();
        if (brickNormal) {
          cloned.normalMap = brickNormal;
          cloned.normalScale.set(0.55, 0.55);
        }
        cloned.roughness = 0.88;
        return cloned;
      }
      m.roughness = Math.max(m.roughness, 0.68);
      return m;
    };

    obj.material = Array.isArray(obj.material)
      ? obj.material.map(replaceMat)
      : replaceMat(obj.material);
  });

  scene.add(group);
  return { group, nightMaterials };
}