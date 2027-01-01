import * as THREE from 'three';
import { FacadeStyle, LanduseKind } from '../shared/chunkFormat';

export interface FacadeMaterialSet {
  wall: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
}

export interface MaterialLibrary {
  facades: Record<FacadeStyle, FacadeMaterialSet>;
  skyline: THREE.MeshStandardMaterial;
  roadPrimaryTwoWay: THREE.MeshStandardMaterial;
  roadPrimaryOneWay: THREE.MeshStandardMaterial;
  roadSecondary: THREE.MeshStandardMaterial;
  roadJunction: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  curb: THREE.MeshStandardMaterial;
  roadFootway: THREE.MeshStandardMaterial;
  crosswalk: THREE.MeshStandardMaterial;
  landuse: Record<LanduseKind, THREE.MeshStandardMaterial>;
  ground: THREE.MeshStandardMaterial;
  lampPole: THREE.MeshStandardMaterial;
  lampBulb: THREE.MeshStandardMaterial;
  signalPole: THREE.MeshStandardMaterial;
  signalRed: THREE.MeshStandardMaterial;
  signalYellow: THREE.MeshStandardMaterial;
  signalGreen: THREE.MeshStandardMaterial;
  updateNightIntensity: (nightFactor: number) => void;
  dispose: () => void;
}

function hash2D(x: number, y: number, seed: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function makeTexture(canvas: HTMLCanvasElement, srgb = true, repeatX = 1, repeatY = 1): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function loadImageAsync(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function loadTiledTexture(
  loader: THREE.TextureLoader,
  url: string,
  srgb: boolean,
  repeatX = 1,
  repeatY = 1,
  onLoaded?: (tex: THREE.Texture) => void,
): THREE.Texture {
  const tex = loader.load(
    url,
    (loaded) => {
      loaded.wrapS = THREE.RepeatWrapping;
      loaded.wrapT = THREE.RepeatWrapping;
      loaded.repeat.set(repeatX, repeatY);
      loaded.anisotropy = 8;
      loaded.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      loaded.needsUpdate = true;
      onLoaded?.(loaded);
    },
    undefined,
    () => {
      // Graceful fallback if texture missing
    },
  );
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

interface FacadePalette {
  base: string;
  trim: string;
  cornice: string;
  panelLine: string;
  windowDark: string;
  windowReflect: string;
  windowLitA: string;
  windowLitB: string;
  cols: number;
  rows: number;
  winW: number;
  winH: number;
  roughness: number;
  metalness: number;
  litChance: number;
  seed: number;
  roofColor: string;
  normalUrl?: string;
  photoOverlayUrl?: string;
  pilasters?: boolean;
  balconies?: boolean;
  groundArches?: boolean;
}

function drawFacadeDetails(
  aCtx: CanvasRenderingContext2D,
  eCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  size: number,
  p: FacadePalette,
  photoImg: HTMLImageElement | null,
): void {
  aCtx.fillStyle = p.base;
  aCtx.fillRect(0, 0, size, size);

  if (photoImg) {
    aCtx.save();
    aCtx.globalAlpha = 0.58;
    aCtx.drawImage(photoImg, 0, 0, size, size);
    aCtx.restore();
    // Subtle light wash so building vertex tint keeps colors authentic to Tashkent
    aCtx.save();
    aCtx.globalAlpha = 0.34;
    aCtx.fillStyle = p.base;
    aCtx.fillRect(0, 0, size, size);
    aCtx.restore();
  } else {
    for (let i = 0; i < 2200; i++) {
      const gx = Math.floor(hash2D(i, 1, p.seed) * size);
      const gy = Math.floor(hash2D(i, 2, p.seed) * size);
      const s = 2 + Math.floor(hash2D(i, 3, p.seed) * 6);
      aCtx.fillStyle = hash2D(i, 4, p.seed) > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.045)';
      aCtx.fillRect(gx, gy, s, s);
    }
  }

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);

  const baseR = Math.round(p.roughness * 255);
  rCtx.fillStyle = `rgb(${baseR},${baseR},${baseR})`;
  rCtx.fillRect(0, 0, size, size);

  const cellW = size / p.cols;
  const cellH = size / p.rows;

  // Horizontal cornices / floor belts
  for (let r = 0; r < p.rows; r++) {
    const y = r * cellH;
    aCtx.fillStyle = p.cornice;
    aCtx.fillRect(0, y, size, 6);
    aCtx.fillStyle = 'rgba(0,0,0,0.18)';
    aCtx.fillRect(0, y + 6, size, 3);
  }

  // Vertical pilasters / precast panel seams
  if (p.pilasters) {
    for (let c = 0; c < p.cols; c++) {
      const px = c * cellW;
      aCtx.fillStyle = p.cornice;
      aCtx.fillRect(px - 3, 0, 9, size);
      aCtx.fillStyle = 'rgba(0,0,0,0.16)';
      aCtx.fillRect(px + 6, 0, 2, size);
    }
  } else {
    aCtx.fillStyle = p.panelLine;
    for (let c = 0; c < p.cols; c++) {
      aCtx.fillRect(c * cellW, 0, 2, size);
    }
  }

  // Detailed recessed windows with drop shadows, frames, mullions & sky gradient
  for (let r = 0; r < p.rows; r++) {
    for (let c = 0; c < p.cols; c++) {
      const wx = c * cellW + (cellW - cellW * p.winW) * 0.5;
      const wy = r * cellH + (cellH - cellH * p.winH) * 0.5;
      const ww = cellW * p.winW;
      const wh = cellH * p.winH;

      // Exterior surround & recessed top shadow
      aCtx.fillStyle = p.trim;
      aCtx.fillRect(wx - 4, wy - 4, ww + 8, wh + 9);
      aCtx.fillStyle = 'rgba(0,0,0,0.28)';
      aCtx.fillRect(wx - 1, wy - 1, ww + 2, 5);

      const grad = aCtx.createLinearGradient(wx, wy, wx, wy + wh);
      grad.addColorStop(0, p.windowReflect);
      grad.addColorStop(0.5, p.windowDark);
      grad.addColorStop(1, '#1a232d');
      aCtx.fillStyle = grad;
      aCtx.fillRect(wx, wy, ww, wh);

      // Glossy glass roughness
      rCtx.fillStyle = 'rgb(38,38,38)';
      rCtx.fillRect(wx, wy, ww, wh);

      // Mullions
      aCtx.fillStyle = p.trim;
      aCtx.fillRect(wx + ww * 0.49, wy, 2, wh);
      aCtx.fillRect(wx, wy + wh * 0.36, ww, 2);

      // Projecting sill lip shadow
      aCtx.fillStyle = 'rgba(0,0,0,0.2)';
      aCtx.fillRect(wx - 5, wy + wh + 4, ww + 10, 3);

      // Soviet apartment balconies
      if (p.balconies && r < p.rows - 1 && (c + r) % 2 === 0) {
        aCtx.fillStyle = 'rgba(232,228,220,0.88)';
        aCtx.fillRect(wx - 6, wy + wh * 0.62, ww + 12, wh * 0.44);
        aCtx.fillStyle = 'rgba(42,48,56,0.6)';
        aCtx.fillRect(wx - 6, wy + wh * 0.62, ww + 12, 3);
        aCtx.fillStyle = 'rgba(0,0,0,0.25)';
        aCtx.fillRect(wx - 5, wy + wh * 1.04, ww + 10, 4);
      }

      if (p.groundArches && r === p.rows - 1) {
        aCtx.fillStyle = '#252f3a';
        aCtx.fillRect(wx - 3, wy + 2, ww + 6, wh + 8);
        aCtx.fillStyle = p.cornice;
        aCtx.fillRect(wx - 5, wy - 3, ww + 10, 6);
      }

      const litRoll = hash2D(c, r, p.seed + 31);
      if (litRoll < p.litChance) {
        const col = litRoll < p.litChance * 0.68 ? p.windowLitA : p.windowLitB;
        eCtx.fillStyle = col;
        eCtx.globalAlpha = 0.52 + hash2D(c + 5, r, p.seed) * 0.38;
        eCtx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        eCtx.globalAlpha = 1.0;
      }
    }
  }

  // Base contact weathering
  const dirty = aCtx.createLinearGradient(0, size * 0.86, 0, size);
  dirty.addColorStop(0, 'rgba(0,0,0,0)');
  dirty.addColorStop(1, 'rgba(0,0,0,0.22)');
  aCtx.fillStyle = dirty;
  aCtx.fillRect(0, size * 0.86, size, size * 0.14);
}

function createFacadeMaterialSet(
  p: FacadePalette,
  loader: THREE.TextureLoader,
  textures: THREE.Texture[],
): FacadeMaterialSet {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [emissiveC, eCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);

  drawFacadeDetails(aCtx, eCtx, rCtx, size, p, null);

  const map = makeTexture(albedoC, true);
  const emissiveMap = makeTexture(emissiveC, true);
  const roughnessMap = makeTexture(roughC, false);
  textures.push(map, emissiveMap, roughnessMap);

  const wall = new THREE.MeshStandardMaterial({
    map,
    vertexColors: true,
    emissive: new THREE.Color('#ffdcb0'),
    emissiveMap,
    emissiveIntensity: 0.0,
    roughnessMap,
    roughness: 1.0,
    metalness: p.metalness,
  });

  if (p.normalUrl) {
    const norTex = loadTiledTexture(loader, p.normalUrl, false, 1, 1);
    wall.normalMap = norTex;
    wall.normalScale = new THREE.Vector2(0.55, 0.55);
    textures.push(norTex);
  }

  if (p.photoOverlayUrl) {
    void loadImageAsync(p.photoOverlayUrl).then((img) => {
      if (!img) return;
      drawFacadeDetails(aCtx, eCtx, rCtx, size, p, img);
      map.needsUpdate = true;
    });
  }

  const roof = new THREE.MeshStandardMaterial({
    color: p.roofColor,
    roughness: 0.92,
    metalness: 0.04,
  });

  return { wall, roof };
}

function drawRoadMarkings(
  aCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  size: number,
  kind: 'primary_twoway' | 'primary_oneway' | 'secondary' | 'junction',
  asphaltImg: HTMLImageElement | null,
): void {
  const baseHex = kind === 'secondary' ? '#494e56' : '#3f444c';
  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, size, size);

  if (asphaltImg) {
    aCtx.drawImage(asphaltImg, 0, 0, size, size);
    // Subtle dark tone pass so real asphalt reads cleanly against crisp lane lines
    aCtx.fillStyle = 'rgba(20,23,28,0.22)';
    aCtx.fillRect(0, 0, size, size);
  } else {
    for (let i = 0; i < 6500; i++) {
      const x = Math.floor(hash2D(i, 7, 3) * size);
      const y = Math.floor(hash2D(i, 11, 3) * size);
      const v = 52 + Math.floor(hash2D(i, 13, 3) * 34);
      aCtx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.32)`;
      aCtx.fillRect(x, y, 2, 2);
    }
  }

  rCtx.fillStyle = 'rgb(212,212,212)';
  rCtx.fillRect(0, 0, size, size);

  if (kind !== 'junction') {
    const tracks = kind === 'primary_twoway' || kind === 'primary_oneway' ? [0.22, 0.36, 0.64, 0.78] : [0.28, 0.72];
    for (const t of tracks) {
      aCtx.fillStyle = 'rgba(18,21,26,0.26)';
      aCtx.fillRect(size * (t - 0.032), 0, size * 0.064, size);
      rCtx.fillStyle = 'rgba(145,145,145,0.45)';
      rCtx.fillRect(size * (t - 0.032), 0, size * 0.064, size);
    }

    // Crisp outer white shoulder lines
    aCtx.fillStyle = 'rgba(236,239,243,0.85)';
    aCtx.fillRect(10, 0, 6, size);
    aCtx.fillRect(size - 16, 0, 6, size);

    if (kind === 'primary_twoway') {
      aCtx.fillStyle = 'rgba(244,240,224,0.9)';
      aCtx.fillRect(size * 0.5 - 8, 0, 5, size);
      aCtx.fillRect(size * 0.5 + 3, 0, 5, size);
      aCtx.fillStyle = 'rgba(236,240,244,0.78)';
      for (let y = 0; y < size; y += 96) {
        aCtx.fillRect(size * 0.25 - 2, y, 4, 44);
        aCtx.fillRect(size * 0.75 - 2, y, 4, 44);
      }
    } else if (kind === 'primary_oneway') {
      aCtx.fillStyle = 'rgba(236,240,244,0.85)';
      for (let y = 0; y < size; y += 96) {
        aCtx.fillRect(size * 0.33 - 2, y, 4, 44);
        aCtx.fillRect(size * 0.67 - 2, y, 4, 44);
      }
    } else {
      aCtx.fillStyle = 'rgba(232,236,242,0.52)';
      for (let y = 0; y < size; y += 110) {
        aCtx.fillRect(size * 0.5 - 2, y, 4, 42);
      }
    }
  }
}

function createRoadMaterial(
  kind: 'primary_twoway' | 'primary_oneway' | 'secondary' | 'junction',
  loader: THREE.TextureLoader,
  asphaltImgPromise: Promise<HTMLImageElement | null>,
  textures: THREE.Texture[],
  polyFactor: number,
): THREE.MeshStandardMaterial {
  const size = 512;
  const [albedoC, aCtx] = makeCanvas(size, size);
  const [roughC, rCtx] = makeCanvas(size, size);

  drawRoadMarkings(aCtx, rCtx, size, kind, null);
  const map = makeTexture(albedoC, true);
  const roughnessMap = makeTexture(roughC, false);
  const normalMap = loadTiledTexture(loader, '/assets/textures/asphalt_nor.jpg', false, 1, 1);
  textures.push(map, roughnessMap, normalMap);

  void asphaltImgPromise.then((img) => {
    if (!img) return;
    drawRoadMarkings(aCtx, rCtx, size, kind, img);
    map.needsUpdate = true;
  });

  return new THREE.MeshStandardMaterial({
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap,
    roughness: kind === 'secondary' ? 0.94 : 0.92,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: polyFactor,
    polygonOffsetUnits: polyFactor,
  });
}

function createCrosswalkTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.clearRect(0, 0, 512, 256);
  ctx.fillStyle = 'rgba(242,244,246,0.92)';
  const stripes = 8;
  const slot = 512 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillRect(i * slot + slot * 0.16, 20, slot * 0.56, 216);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  textures.push(tex);
  return tex;
}

export function createMaterialLibrary(): MaterialLibrary {
  const loader = new THREE.TextureLoader();
  const textures: THREE.Texture[] = [];
  const asphaltImgPromise = loadImageAsync('/assets/textures/asphalt_diff.jpg');

  const facades: Record<FacadeStyle, FacadeMaterialSet> = {
    [FacadeStyle.SovietPanel]: createFacadeMaterialSet(
      {
        base: '#e6e1d7',
        trim: '#b8b1a4',
        cornice: '#cfc8ba',
        panelLine: '#aaa396',
        windowDark: '#2c3d4d',
        windowReflect: '#617a91',
        windowLitA: '#ffd296',
        windowLitB: '#ffebc7',
        cols: 4,
        rows: 4,
        winW: 0.48,
        winH: 0.46,
        roughness: 0.88,
        metalness: 0.04,
        litChance: 0.2,
        seed: 1,
        roofColor: '#6d6b66',
        balconies: true,
        normalUrl: '/assets/textures/plaster_nor.jpg',
        photoOverlayUrl: '/assets/textures/plaster_diff.jpg',
      },
      loader,
      textures,
    ),
    [FacadeStyle.Brick]: createFacadeMaterialSet(
      {
        base: '#d8c5b4',
        trim: '#eee7db',
        cornice: '#e0d6c7',
        panelLine: '#a48f7b',
        windowDark: '#2a3745',
        windowReflect: '#566f87',
        windowLitA: '#ffca82',
        windowLitB: '#ffe2b8',
        cols: 4,
        rows: 4,
        winW: 0.42,
        winH: 0.48,
        roughness: 0.9,
        metalness: 0.02,
        litChance: 0.17,
        seed: 2,
        roofColor: '#63564c',
        normalUrl: '/assets/textures/brick_nor.jpg',
        photoOverlayUrl: '/assets/textures/brick_diff.jpg',
      },
      loader,
      textures,
    ),
    [FacadeStyle.ModernGlass]: createFacadeMaterialSet(
      {
        base: '#546b80',
        trim: '#8ea2b5',
        cornice: '#708496',
        panelLine: '#384a5b',
        windowDark: '#2a4d6b',
        windowReflect: '#7fb0d4',
        windowLitA: '#d4ecff',
        windowLitB: '#ffdfb0',
        cols: 6,
        rows: 5,
        winW: 0.82,
        winH: 0.72,
        roughness: 0.2,
        metalness: 0.58,
        litChance: 0.26,
        seed: 3,
        roofColor: '#3d4a57',
      },
      loader,
      textures,
    ),
    [FacadeStyle.Commercial]: createFacadeMaterialSet(
      {
        base: '#e8e3da',
        trim: '#9aa2aa',
        cornice: '#d6d1c8',
        panelLine: '#bcb7ae',
        windowDark: '#2a3f50',
        windowReflect: '#6a8ca8',
        windowLitA: '#ffe5bd',
        windowLitB: '#c9ebff',
        cols: 3,
        rows: 3,
        winW: 0.72,
        winH: 0.58,
        roughness: 0.68,
        metalness: 0.12,
        litChance: 0.28,
        seed: 4,
        roofColor: '#63686e',
        groundArches: true,
        normalUrl: '/assets/textures/stone_nor.jpg',
      },
      loader,
      textures,
    ),
    [FacadeStyle.Mahalla]: createFacadeMaterialSet(
      {
        base: '#e3d5be',
        trim: '#b8a286',
        cornice: '#cbb698',
        panelLine: '#baa489',
        windowDark: '#2c3238',
        windowReflect: '#4f5c69',
        windowLitA: '#ffcb80',
        windowLitB: '#ffdfa8',
        cols: 3,
        rows: 2,
        winW: 0.34,
        winH: 0.4,
        roughness: 0.94,
        metalness: 0.02,
        litChance: 0.15,
        seed: 5,
        roofColor: '#786759',
        normalUrl: '/assets/textures/plaster_nor.jpg',
        photoOverlayUrl: '/assets/textures/plaster_diff.jpg',
      },
      loader,
      textures,
    ),
    [FacadeStyle.Monumental]: createFacadeMaterialSet(
      {
        base: '#f0ebe0',
        trim: '#d0c6b4',
        cornice: '#e4dccb',
        panelLine: '#c4baaa',
        windowDark: '#2a3c4a',
        windowReflect: '#69849b',
        windowLitA: '#ffe0a8',
        windowLitB: '#fff0d1',
        cols: 4,
        rows: 4,
        winW: 0.44,
        winH: 0.52,
        roughness: 0.76,
        metalness: 0.04,
        litChance: 0.22,
        seed: 6,
        roofColor: '#736f66',
        pilasters: true,
        groundArches: true,
        normalUrl: '/assets/textures/stone_nor.jpg',
        photoOverlayUrl: '/assets/textures/stone_diff.jpg',
      },
      loader,
      textures,
    ),
  };

  const roadPrimaryTwoWay = createRoadMaterial('primary_twoway', loader, asphaltImgPromise, textures, -1.5);
  const roadPrimaryOneWay = createRoadMaterial('primary_oneway', loader, asphaltImgPromise, textures, -1.5);
  const roadSecondary = createRoadMaterial('secondary', loader, asphaltImgPromise, textures, -0.75);
  const roadJunction = createRoadMaterial('junction', loader, asphaltImgPromise, textures, -0.25);

  const swDiff = loadTiledTexture(loader, '/assets/textures/sidewalk_diff.jpg', true, 2.5, 2.5);
  const swNor = loadTiledTexture(loader, '/assets/textures/sidewalk_nor.jpg', false, 2.5, 2.5);
  const swRough = loadTiledTexture(loader, '/assets/textures/sidewalk_rough.jpg', false, 2.5, 2.5);
  textures.push(swDiff, swNor, swRough);

  const sidewalk = new THREE.MeshStandardMaterial({
    map: swDiff,
    normalMap: swNor,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: swRough,
    color: '#d8d4cc',
    roughness: 0.9,
    metalness: 0.02,
  });

  const curb = new THREE.MeshStandardMaterial({
    color: '#cbc6bc',
    roughness: 0.82,
    metalness: 0.04,
  });

  const roadFootway = new THREE.MeshStandardMaterial({
    map: swDiff,
    normalMap: swNor,
    normalScale: new THREE.Vector2(0.45, 0.45),
    color: '#cec9bf',
    roughness: 0.9,
    metalness: 0.02,
  });

  const crossTex = createCrosswalkTexture(textures);
  const crosswalk = new THREE.MeshStandardMaterial({
    map: crossTex,
    transparent: true,
    alphaTest: 0.25,
    roughness: 0.85,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const grassDiff = loadTiledTexture(loader, '/assets/textures/grass_diff.jpg', true, 0.08, 0.08);
  const grassNor = loadTiledTexture(loader, '/assets/textures/grass_nor.jpg', false, 0.08, 0.08);
  const grassRough = loadTiledTexture(loader, '/assets/textures/grass_rough.jpg', false, 0.08, 0.08);
  textures.push(grassDiff, grassNor, grassRough);

  const plazaDiff = loadTiledTexture(loader, '/assets/textures/sidewalk_diff.jpg', true, 0.52, 0.52);
  const plazaNor = loadTiledTexture(loader, '/assets/textures/sidewalk_nor.jpg', false, 0.52, 0.52);
  textures.push(plazaDiff, plazaNor);

  const landuse: Record<LanduseKind, THREE.MeshStandardMaterial> = {
    [LanduseKind.Park]: new THREE.MeshStandardMaterial({
      map: grassDiff,
      normalMap: grassNor,
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughnessMap: grassRough,
      color: '#a8be92',
      roughness: 0.96,
      metalness: 0.0,
    }),
    [LanduseKind.Plaza]: new THREE.MeshStandardMaterial({
      map: plazaDiff,
      normalMap: plazaNor,
      normalScale: new THREE.Vector2(0.45, 0.45),
      color: '#dfd8cc',
      roughness: 0.88,
      metalness: 0.03,
    }),
    [LanduseKind.Water]: new THREE.MeshStandardMaterial({
      color: '#256787',
      roughness: 0.14,
      metalness: 0.42,
    }),
  };

  const groundDiff = loadTiledTexture(loader, '/assets/textures/sidewalk_diff.jpg', true, 220, 220);
  const groundNor = loadTiledTexture(loader, '/assets/textures/sidewalk_nor.jpg', false, 220, 220);
  textures.push(groundDiff, groundNor);

  const ground = new THREE.MeshStandardMaterial({
    map: groundDiff,
    normalMap: groundNor,
    normalScale: new THREE.Vector2(0.35, 0.35),
    color: '#c8c4bc',
    roughness: 0.94,
    metalness: 0.02,
  });

  const skyline = new THREE.MeshStandardMaterial({
    color: '#9aa3ad',
    roughness: 0.88,
    metalness: 0.05,
  });

  const lampPole = new THREE.MeshStandardMaterial({ color: '#394048', roughness: 0.55, metalness: 0.65 });
  const lampBulb = new THREE.MeshStandardMaterial({
    color: '#f7e5c0',
    emissive: new THREE.Color('#ffbe68'),
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });

  const signalPole = new THREE.MeshStandardMaterial({ color: '#2d333b', roughness: 0.5, metalness: 0.7 });
  const signalRed = new THREE.MeshStandardMaterial({
    color: '#c92a2a',
    emissive: new THREE.Color('#ff3b3b'),
    emissiveIntensity: 0.45,
  });
  const signalYellow = new THREE.MeshStandardMaterial({ color: '#a87d24', roughness: 0.4 });
  const signalGreen = new THREE.MeshStandardMaterial({
    color: '#2b8a3e',
    emissive: new THREE.Color('#34d399'),
    emissiveIntensity: 0.8,
  });

  const updateNightIntensity = (nightFactor: number) => {
    const winGlow = nightFactor < 0.15 ? 0.0 : (nightFactor - 0.15) * 0.95;
    for (const style of Object.values(facades)) {
      style.wall.emissiveIntensity = winGlow;
    }
    lampBulb.emissiveIntensity = nightFactor < 0.18 ? 0.0 : nightFactor * 2.8;
    signalRed.emissiveIntensity = 0.35 + nightFactor * 1.4;
    signalGreen.emissiveIntensity = 0.55 + nightFactor * 1.6;
    roadPrimaryTwoWay.roughness = 0.92 - nightFactor * 0.32;
    roadPrimaryOneWay.roughness = 0.92 - nightFactor * 0.32;
    roadSecondary.roughness = 0.94 - nightFactor * 0.28;
    roadJunction.roughness = 0.92 - nightFactor * 0.3;
    skyline.color.setHex(0x9aa3ad).lerp(new THREE.Color('#202838'), nightFactor);
  };

  const dispose = () => {
    for (const t of textures) t.dispose();
    for (const s of Object.values(facades)) {
      s.wall.dispose();
      s.roof.dispose();
    }
    skyline.dispose();
    roadPrimaryTwoWay.dispose();
    roadPrimaryOneWay.dispose();
    roadSecondary.dispose();
    roadJunction.dispose();
    sidewalk.dispose();
    curb.dispose();
    roadFootway.dispose();
    crosswalk.dispose();
    for (const m of Object.values(landuse)) m.dispose();
    ground.dispose();
    lampPole.dispose();
    lampBulb.dispose();
    signalPole.dispose();
    signalRed.dispose();
    signalYellow.dispose();
    signalGreen.dispose();
  };

  return {
    facades,
    skyline,
    roadPrimaryTwoWay,
    roadPrimaryOneWay,
    roadSecondary,
    roadJunction,
    sidewalk,
    curb,
    roadFootway,
    crosswalk,
    landuse,
    ground,
    lampPole,
    lampBulb,
    signalPole,
    signalRed,
    signalYellow,
    signalGreen,
    updateNightIntensity,
    dispose,
  };
}
