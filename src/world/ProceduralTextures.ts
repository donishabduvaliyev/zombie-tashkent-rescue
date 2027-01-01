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
  medianGrass: THREE.MeshStandardMaterial;
  roadSignPole: THREE.MeshStandardMaterial;
  roadSignFace: THREE.MeshStandardMaterial;
  landuse: Record<LanduseKind, THREE.MeshStandardMaterial>;
  ground: THREE.MeshStandardMaterial;
  lampPole: THREE.MeshStandardMaterial;
  lampBulb: THREE.MeshStandardMaterial;
  lampGlow: THREE.MeshBasicMaterial;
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

function drawLaneArrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  dir: -1 | 1,
  scale = 1,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, dir * scale);
  ctx.fillStyle = 'rgba(236,240,244,0.82)';
  ctx.beginPath();
  // Shaft + arrowhead pointing toward +Y (caller passes dir = -1 for upward / forward travel)
  ctx.moveTo(-4, -36);
  ctx.lineTo(4, -36);
  ctx.lineTo(4, 8);
  ctx.lineTo(15, 8);
  ctx.lineTo(0, 38);
  ctx.lineTo(-15, 8);
  ctx.lineTo(-4, 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRoadMarkings(
  aCtx: CanvasRenderingContext2D,
  rCtx: CanvasRenderingContext2D,
  size: number,
  kind: 'primary_twoway' | 'primary_oneway' | 'secondary' | 'junction',
  asphaltImg: HTMLImageElement | null,
): void {
  const baseHex = kind === 'secondary' ? '#3d424a' : '#343940';
  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, size, size);

  if (asphaltImg) {
    aCtx.drawImage(asphaltImg, 0, 0, size, size);
    // Rich weathered dark asphalt tone pass so crisp yellow/white lane markings pop naturally
    aCtx.fillStyle = kind === 'secondary' ? 'rgba(22,25,30,0.34)' : 'rgba(16,19,24,0.40)';
    aCtx.fillRect(0, 0, size, size);
  } else {
    for (let i = 0; i < 6500; i++) {
      const x = Math.floor(hash2D(i, 7, 3) * size);
      const y = Math.floor(hash2D(i, 11, 3) * size);
      const v = 42 + Math.floor(hash2D(i, 13, 3) * 30);
      aCtx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.34)`;
      aCtx.fillRect(x, y, 2, 2);
    }
  }

  rCtx.fillStyle = 'rgb(218,218,218)';
  rCtx.fillRect(0, 0, size, size);

  if (kind !== 'junction') {
    // Subtle polished tire tracks along wheel paths
    const tracks = kind === 'primary_twoway' || kind === 'primary_oneway'
      ? [0.16, 0.30, 0.70, 0.84]
      : [0.24, 0.36, 0.64, 0.76];
    for (const t of tracks) {
      aCtx.fillStyle = 'rgba(14,17,21,0.22)';
      aCtx.fillRect(size * (t - 0.026), 0, size * 0.052, size);
      rCtx.fillStyle = 'rgba(155,155,155,0.48)';
      rCtx.fillRect(size * (t - 0.026), 0, size * 0.052, size);
    }

    // Crisp outer white shoulder lines
    aCtx.fillStyle = 'rgba(238,241,245,0.88)';
    aCtx.fillRect(10, 0, 6, size);
    aCtx.fillRect(size - 16, 0, 6, size);

    if (kind === 'primary_twoway') {
      // Crisp double-yellow centerline (authentic Tashkent avenues)
      aCtx.fillStyle = 'rgba(234,186,52,0.95)';
      aCtx.fillRect(size * 0.5 - 9, 0, 6, size);
      aCtx.fillRect(size * 0.5 + 3, 0, 6, size);

      // Dashed white lane dividers
      aCtx.fillStyle = 'rgba(238,242,246,0.82)';
      for (let y = 16; y < size; y += 96) {
        aCtx.fillRect(size * 0.25 - 2, y, 4, 48);
        aCtx.fillRect(size * 0.75 - 2, y, 4, 48);
      }

      // Opposing lane arrows (right-hand drive: u<0.5 travels forward toward canvas y=0)
      drawLaneArrow(aCtx, size * 0.14, size * 0.28, -1, 0.85);
      drawLaneArrow(aCtx, size * 0.36, size * 0.74, -1, 0.85);
      drawLaneArrow(aCtx, size * 0.64, size * 0.28, 1, 0.85);
      drawLaneArrow(aCtx, size * 0.86, size * 0.74, 1, 0.85);
    } else if (kind === 'primary_oneway') {
      aCtx.fillStyle = 'rgba(238,242,246,0.86)';
      for (let y = 16; y < size; y += 96) {
        aCtx.fillRect(size * 0.33 - 2, y, 4, 48);
        aCtx.fillRect(size * 0.67 - 2, y, 4, 48);
      }
      drawLaneArrow(aCtx, size * 0.17, size * 0.5, -1, 0.88);
      drawLaneArrow(aCtx, size * 0.5, size * 0.26, -1, 0.88);
      drawLaneArrow(aCtx, size * 0.83, size * 0.5, -1, 0.88);
    } else {
      aCtx.fillStyle = 'rgba(234,238,244,0.58)';
      for (let y = 20; y < size; y += 108) {
        aCtx.fillRect(size * 0.5 - 2, y, 4, 44);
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

/**
 * Seamless 512px Tashkent interlocking grey & muted-red bruschatka herringbone pavers.
 */
function createBruschatkaTexture(textures: THREE.Texture[], repeatX: number, repeatY: number): THREE.CanvasTexture {
  const size = 512;
  const [c, ctx] = makeCanvas(size, size);
  // Dark mortar bed
  ctx.fillStyle = '#4c4945';
  ctx.fillRect(0, 0, size, size);

  const unit = 32; // 16 x 16 grid -> 2:1 bricks repeat cleanly every 4 units
  const n = size / unit;
  const gap = 2;
  const greys = ['#a8a59e', '#9c9993', '#b3afa7', '#8f8d87', '#a19e97'];
  const reds = ['#9e5e53', '#92544a', '#a8675b', '#884e45'];

  const drawBrick = (gx: number, gy: number, horizontal: boolean) => {
    const roll = hash2D(gx, gy, 91);
    // Subtle diagonal Tashkent accent rhythm blending muted terracotta-red & granite grey pavers
    const isRed = ((gx - gy + 32) % 6 === 0 && roll > 0.18) || roll > 0.78;
    const palette = isRed ? reds : greys;
    const baseCol = palette[Math.floor(hash2D(gx, gy, 47) * palette.length)];

    const bw = (horizontal ? 2 : 1) * unit - gap * 2;
    const bh = (horizontal ? 1 : 2) * unit - gap * 2;

    // Wrap across canvas edges for 100% seamless tiling
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const px = gx * unit + gap + ox;
        const py = gy * unit + gap + oy;
        if (px + bw < 0 || py + bh < 0 || px > size || py > size) continue;
        ctx.fillStyle = baseCol;
        ctx.fillRect(px, py, bw, bh);
        // Subtle chamfered top-left highlight & bottom-right shadow
        ctx.fillStyle = 'rgba(255,252,245,0.14)';
        ctx.fillRect(px, py, bw, 2);
        ctx.fillRect(px, py, 2, bh);
        ctx.fillStyle = 'rgba(20,18,16,0.18)';
        ctx.fillRect(px, py + bh - 2, bw, 2);
        ctx.fillRect(px + bw - 2, py, 2, bh);
      }
    }
  };

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const m = (x + y) % 4;
      if (m === 0) drawBrick(x, y, true);
      else if (m === 2) drawBrick(x, y, false);
    }
  }

  // Fine mineral grain
  for (let i = 0; i < 3800; i++) {
    const gx = Math.floor(hash2D(i, 3, 19) * size);
    const gy = Math.floor(hash2D(i, 5, 19) * size);
    ctx.fillStyle = hash2D(i, 9, 19) > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.05)';
    ctx.fillRect(gx, gy, 2, 2);
  }

  const tex = makeTexture(c, true, repeatX, repeatY);
  textures.push(tex);
  return tex;
}

/**
 * Crisp Uzbek blue pedestrian-crossing road sign (5.16.1 style).
 */
function createPedestrianSignTexture(textures: THREE.Texture[]): THREE.CanvasTexture {
  const s = 256;
  const [c, ctx] = makeCanvas(s, s);
  ctx.fillStyle = '#0a5ab5';
  ctx.fillRect(0, 0, s, s);

  // Outer white rounded border
  ctx.strokeStyle = '#f4f7fa';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.roundRect(14, 14, s - 28, s - 28, 20);
  ctx.stroke();

  // Inner white triangle
  ctx.fillStyle = '#f7f9fc';
  ctx.beginPath();
  ctx.moveTo(s * 0.5, 36);
  ctx.lineTo(s - 34, s - 36);
  ctx.lineTo(34, s - 36);
  ctx.closePath();
  ctx.fill();

  // Black zebra stripes inside base of triangle
  ctx.fillStyle = '#181c22';
  const stripePositions = [78, 102, 128, 154, 178];
  for (const x of stripePositions) {
    ctx.fillRect(x - 6, 186, 12, 24);
  }

  // Stylized walking pedestrian icon
  ctx.fillStyle = '#14181f';
  ctx.beginPath();
  ctx.arc(132, 104, 12, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#14181f';
  ctx.lineWidth = 13;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  // Torso
  ctx.moveTo(128, 120);
  ctx.lineTo(122, 154);
  // Forward leg & trailing leg
  ctx.moveTo(122, 152);
  ctx.lineTo(144, 184);
  ctx.moveTo(122, 152);
  ctx.lineTo(104, 184);
  // Arms
  ctx.moveTo(126, 126);
  ctx.lineTo(148, 146);
  ctx.moveTo(126, 126);
  ctx.lineTo(105, 144);
  ctx.stroke();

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

  const bruschatkaDiff = createBruschatkaTexture(textures, 2.5, 2.5);
  const swNor = loadTiledTexture(loader, '/assets/textures/sidewalk_nor.jpg', false, 2.5, 2.5);
  const swRough = loadTiledTexture(loader, '/assets/textures/sidewalk_rough.jpg', false, 2.5, 2.5);
  textures.push(swNor, swRough);

  const sidewalk = new THREE.MeshStandardMaterial({
    map: bruschatkaDiff,
    normalMap: swNor,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: swRough,
    color: '#e6e2dc',
    roughness: 0.9,
    metalness: 0.02,
  });

  const curb = new THREE.MeshStandardMaterial({
    color: '#cbc6bc',
    roughness: 0.82,
    metalness: 0.04,
  });

  const roadFootway = new THREE.MeshStandardMaterial({
    map: bruschatkaDiff,
    normalMap: swNor,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: swRough,
    color: '#dad4cb',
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

  const medianGrassDiff = loadTiledTexture(loader, '/assets/textures/grass_diff.jpg', true, 0.5, 0.5);
  const medianGrassNor = loadTiledTexture(loader, '/assets/textures/grass_nor.jpg', false, 0.5, 0.5);
  const medianGrassRough = loadTiledTexture(loader, '/assets/textures/grass_rough.jpg', false, 0.5, 0.5);
  textures.push(medianGrassDiff, medianGrassNor, medianGrassRough);

  const medianGrass = new THREE.MeshStandardMaterial({
    map: medianGrassDiff,
    normalMap: medianGrassNor,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: medianGrassRough,
    color: '#8ab060',
    roughness: 0.94,
    metalness: 0.0,
  });

  const roadSignPole = new THREE.MeshStandardMaterial({
    color: '#9aa3ab',
    roughness: 0.42,
    metalness: 0.78,
  });

  const pedSignTex = createPedestrianSignTexture(textures);
  const roadSignFace = new THREE.MeshStandardMaterial({
    map: pedSignTex,
    roughness: 0.36,
    metalness: 0.08,
    side: THREE.DoubleSide,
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

  const groundDiff = loadTiledTexture(loader, '/assets/textures/sidewalk_diff.jpg', true, 1400, 1400);
  const groundNor = loadTiledTexture(loader, '/assets/textures/sidewalk_nor.jpg', false, 1400, 1400);
  textures.push(groundDiff, groundNor);

  const ground = new THREE.MeshStandardMaterial({
    map: groundDiff,
    normalMap: groundNor,
    normalScale: new THREE.Vector2(0.35, 0.35),
    color: '#c8c4bc',
    roughness: 0.94,
    metalness: 0.02,
  });

  const skylineWall = facades[FacadeStyle.SovietPanel].wall.clone();
  skylineWall.vertexColors = true;
  skylineWall.color.set('#f4f1ea');
  skylineWall.roughness = 0.72;
  skylineWall.metalness = 0.14;
  skylineWall.normalScale = new THREE.Vector2(0.25, 0.25);
  const skyline = skylineWall;

  const lampPole = new THREE.MeshStandardMaterial({ color: '#394048', roughness: 0.55, metalness: 0.65 });
  const lampBulb = new THREE.MeshStandardMaterial({
    color: '#f7e5c0',
    emissive: new THREE.Color('#ffbe68'),
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });

  // Radial warm amber streetlight ground-glow pool (only visible at dusk/night)
  const [lgC, lgCtx] = makeCanvas(128, 128);
  const grad = lgCtx.createRadialGradient(64, 64, 4, 64, 64, 62);
  grad.addColorStop(0, 'rgba(255, 200, 120, 0.85)');
  grad.addColorStop(0.45, 'rgba(255, 175, 88, 0.35)');
  grad.addColorStop(1, 'rgba(255, 160, 70, 0.0)');
  lgCtx.fillStyle = grad;
  lgCtx.fillRect(0, 0, 128, 128);
  const lgTex = new THREE.CanvasTexture(lgC);
  lgTex.colorSpace = THREE.SRGBColorSpace;
  textures.push(lgTex);
  const lampGlow = new THREE.MeshBasicMaterial({
    map: lgTex,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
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
    lampBulb.emissiveIntensity = nightFactor < 0.16 ? 0.0 : nightFactor * 2.6;
    lampGlow.opacity = nightFactor < 0.16 ? 0.0 : Math.min(0.46, (nightFactor - 0.16) * 0.56);
    lampGlow.visible = lampGlow.opacity > 0.01;
    signalRed.emissiveIntensity = 0.35 + nightFactor * 1.4;
    signalGreen.emissiveIntensity = 0.55 + nightFactor * 1.6;
    roadPrimaryTwoWay.roughness = 0.92 - nightFactor * 0.32;
    roadPrimaryOneWay.roughness = 0.92 - nightFactor * 0.32;
    roadSecondary.roughness = 0.94 - nightFactor * 0.28;
    roadJunction.roughness = 0.92 - nightFactor * 0.3;
    skyline.color.setHex(0xf4f1ea).lerp(new THREE.Color('#2a3446'), nightFactor);
    skyline.emissiveIntensity = nightFactor < 0.15 ? 0.0 : (nightFactor - 0.15) * 0.75;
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
    medianGrass.dispose();
    roadSignPole.dispose();
    roadSignFace.dispose();
    for (const m of Object.values(landuse)) m.dispose();
    ground.dispose();
    lampPole.dispose();
    lampBulb.dispose();
    lampGlow.dispose();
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
    medianGrass,
    roadSignPole,
    roadSignFace,
    landuse,
    ground,
    lampPole,
    lampBulb,
    lampGlow,
    signalPole,
    signalRed,
    signalYellow,
    signalGreen,
    updateNightIntensity,
    dispose,
  };
}
