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

function createWindowedFallbackTextures(): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const size = 256;
  const ac = document.createElement('canvas');
  ac.width = size;
  ac.height = size;
  const actx = ac.getContext('2d')!;
  actx.fillStyle = '#e8e2d4';
  actx.fillRect(0, 0, size, size);

  const ec = document.createElement('canvas');
  ec.width = size;
  ec.height = size;
  const ectx = ec.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, size, size);

  const cols = 4;
  const rows = 4;
  const cw = size / cols;
  const ch = size / rows;
  for (let r = 0; r < rows; r++) {
    actx.fillStyle = '#cfc7b6';
    actx.fillRect(0, r * ch, size, 4);
    for (let c = 0; c < cols; c++) {
      const wx = c * cw + cw * 0.22;
      const wy = r * ch + ch * 0.24;
      const ww = cw * 0.56;
      const wh = ch * 0.52;
      actx.fillStyle = '#b9b09f';
      actx.fillRect(wx - 2, wy - 2, ww + 4, wh + 5);
      actx.fillStyle = '#2d4154';
      actx.fillRect(wx, wy, ww, wh);
      actx.fillStyle = '#d8d0c0';
      actx.fillRect(wx + ww * 0.48, wy, 2, wh);
      if ((c * 7 + r * 13) % 5 === 0) {
        ectx.fillStyle = '#ffd99e';
        ectx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
      }
    }
  }

  const map = new THREE.CanvasTexture(ac);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(0.28, 0.28);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const emissiveMap = new THREE.CanvasTexture(ec);
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.RepeatWrapping;
  emissiveMap.repeat.set(0.28, 0.28);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return { map, emissiveMap };
}

export async function loadOsm2WorldCore(
  meta: Osm2WorldMeta,
  scene: THREE.Scene,
): Promise<{ group: THREE.Group; nightMaterials: THREE.MeshStandardMaterial[] }> {
  const gltf = await loadGltf(meta.url);
  const group = gltf.scene;
  group.name = 'osm2world_architectural_core';
  group.position.set(meta.offsetX, 0, meta.offsetZ);

  const fallbackTex = createWindowedFallbackTextures();
  const nightMaterials: THREE.MeshStandardMaterial[] = [];

  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof THREE.MeshStandardMaterial) {
          const n = (m.name || '').toLowerCase();
          if (n.includes('window') || n.includes('glass')) {
            m.roughness = Math.min(m.roughness, 0.25);
            m.metalness = Math.max(m.metalness, 0.45);
            if (!m.emissive || (m.emissive.r === 0 && m.emissive.g === 0 && m.emissive.b === 0)) {
              m.emissive = new THREE.Color('#ffdca4');
            }
            m.emissiveIntensity = 0;
            if (!nightMaterials.includes(m)) nightMaterials.push(m);
          } else if (n.includes('building_default') || (!m.map && m.color.r > 0.8 && m.color.g > 0.7 && m.color.b < 0.65 && n.includes('building'))) {
            // Upgrade plain unwindowed yellow OSM2World default walls with clean Tashkent window texture
            m.map = fallbackTex.map;
            m.color.set('#f0ebe0');
            m.emissive = new THREE.Color('#ffd99e');
            m.emissiveMap = fallbackTex.emissiveMap;
            m.emissiveIntensity = 0;
            m.roughness = 0.85;
            m.needsUpdate = true;
            if (!nightMaterials.includes(m)) nightMaterials.push(m);
          } else {
            m.roughness = Math.max(m.roughness, 0.65);
          }
        }
      }
    }
  });

  scene.add(group);
  return { group, nightMaterials };
}
