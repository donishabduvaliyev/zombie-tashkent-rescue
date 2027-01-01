import * as THREE from 'three';
import { loadGltf } from '../core/AssetLoader';
import type { HeroLandmarkConfig } from '../shared/chunkFormat';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

function buildAmirTemurMonument(): THREE.Group {
  const g = new THREE.Group();
  const granite = new THREE.MeshStandardMaterial({ color: '#c8bfb2', roughness: 0.8 });
  const darkMarble = new THREE.MeshStandardMaterial({ color: '#58524a', roughness: 0.65 });
  const flower = new THREE.MeshStandardMaterial({ color: '#a84438', roughness: 0.92 });
  const lawn = new THREE.MeshStandardMaterial({ color: '#46703a', roughness: 0.94 });
  const bronze = new THREE.MeshStandardMaterial({ color: '#3b3326', roughness: 0.35, metalness: 0.78 });

  // Outer plaza ring & flowerbeds
  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(20, 21, 0.25, 32), granite);
  plaza.position.y = 0.12;
  plaza.receiveShadow = true;
  g.add(plaza);

  const greenRing = new THREE.Mesh(new THREE.RingGeometry(11.5, 17.5, 32), lawn);
  greenRing.rotation.x = -Math.PI / 2;
  greenRing.position.y = 0.27;
  g.add(greenRing);

  const flowers = new THREE.Mesh(new THREE.RingGeometry(12.2, 13.4, 32), flower);
  flowers.rotation.x = -Math.PI / 2;
  flowers.position.y = 0.29;
  g.add(flowers);

  // Monumental stepped pedestal
  const step1 = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.2, 0.9, 12), granite);
  step1.position.y = 0.6;
  step1.castShadow = true;
  g.add(step1);

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(3.4, 5.2, 6.2), darkMarble);
  plinth.position.y = 3.5;
  plinth.castShadow = true;
  g.add(plinth);

  const cap = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.55, 6.8), granite);
  cap.position.y = 6.25;
  g.add(cap);

  // Equestrian Amir Temur bronze silhouette
  const horseBody = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.35, 3.3), bronze);
  horseBody.position.set(0, 8.2, 0);
  horseBody.castShadow = true;
  g.add(horseBody);

  const horseNeck = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.5, 0.8), bronze);
  horseNeck.position.set(0, 9.2, 1.45);
  horseNeck.rotation.x = 0.45;
  g.add(horseNeck);

  const legGeo = new THREE.CylinderGeometry(0.14, 0.12, 1.75, 6);
  for (const [lx, lz] of [[-0.4, 1.1], [0.4, 1.1], [-0.4, -1.1], [0.4, -1.1]]) {
    const leg = new THREE.Mesh(legGeo, bronze);
    leg.position.set(lx, 7.2, lz);
    g.add(leg);
  }

  const riderTorso = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.45, 0.6), bronze);
  riderTorso.position.set(0, 9.65, -0.1);
  g.add(riderTorso);
  const riderHead = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 8), bronze);
  riderHead.position.set(0, 10.65, -0.05);
  g.add(riderHead);

  // Decorative radial light poles around the monument plaza
  const lampMat = new THREE.MeshStandardMaterial({ color: '#394048', roughness: 0.5, metalness: 0.7 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 4.2, 6), lampMat);
    pole.position.set(Math.cos(a) * 18.5, 2.2, Math.sin(a) * 18.5);
    g.add(pole);
  }

  return g;
}

function buildTemuridsMuseum(): THREE.Group {
  const g = new THREE.Group();
  const travertine = new THREE.MeshStandardMaterial({ color: '#f0ebe0', roughness: 0.72 });
  const turquoise = new THREE.MeshStandardMaterial({
    color: '#1992ad',
    roughness: 0.24,
    metalness: 0.22,
    emissive: new THREE.Color('#0c4f61'),
    emissiveIntensity: 0.14,
  });
  const gold = new THREE.MeshStandardMaterial({ color: '#d8b04d', roughness: 0.28, metalness: 0.85 });
  const glass = new THREE.MeshStandardMaterial({
    color: '#203342',
    emissive: new THREE.Color('#ffda9e'),
    emissiveIntensity: 0.18,
    roughness: 0.2,
  });

  // Real footprint ~73m diameter
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(33, 35, 3.0, 32), travertine);
  podium.position.y = 1.5;
  podium.castShadow = true;
  podium.receiveShadow = true;
  g.add(podium);

  const core = new THREE.Mesh(new THREE.CylinderGeometry(24, 24, 17, 28), glass);
  core.position.y = 11.5;
  g.add(core);

  const colGeo = new THREE.CylinderGeometry(0.95, 1.08, 17.5, 10);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const col = new THREE.Mesh(colGeo, travertine);
    col.position.set(Math.cos(a) * 28.5, 11.8, Math.sin(a) * 28.5);
    col.castShadow = true;
    g.add(col);
  }

  const ring = new THREE.Mesh(new THREE.CylinderGeometry(30.5, 29.5, 3.8, 32), travertine);
  ring.position.y = 21.8;
  ring.castShadow = true;
  g.add(ring);

  const drum = new THREE.Mesh(new THREE.CylinderGeometry(16.5, 17.2, 5.2, 28), travertine);
  drum.position.y = 26.2;
  g.add(drum);

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(16.8, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
    turquoise,
  );
  dome.scale.set(1, 1.15, 1);
  dome.position.y = 28.4;
  dome.castShadow = true;
  g.add(dome);

  const spire = new THREE.Mesh(new THREE.ConeGeometry(0.95, 6.8, 12), gold);
  spire.position.y = 49.5;
  g.add(spire);

  return g;
}

function buildHotelUzbekistan(): THREE.Group {
  const g = new THREE.Group();
  // Real OSM dimensions: ~40m E-W depth × 90m N-S length × 71.5m tall, curved concrete lattice facing WEST toward square
  const concrete = new THREE.MeshStandardMaterial({ color: '#c8c1b4', roughness: 0.78 });
  const lattice = new THREE.MeshStandardMaterial({ color: '#e5ddd0', roughness: 0.68 });
  const glass = new THREE.MeshStandardMaterial({
    color: '#213140',
    emissive: new THREE.Color('#ffd096'),
    emissiveIntensity: 0.14,
    roughness: 0.2,
    metalness: 0.55,
  });

  // Grand entrance podium facing West (-X)
  const podium = new THREE.Mesh(new THREE.BoxGeometry(34, 6.5, 86), concrete);
  podium.position.set(2, 3.25, 0);
  podium.castShadow = true;
  podium.receiveShadow = true;
  g.add(podium);

  // Iconic open-book curved wings spanning N-S (Z axis)
  const centerCore = new THREE.Mesh(new THREE.BoxGeometry(16, 65, 28), lattice);
  centerCore.position.set(4, 39, 0);
  centerCore.castShadow = true;
  g.add(centerCore);

  const northWing = new THREE.Mesh(new THREE.BoxGeometry(14, 63, 34), lattice);
  northWing.position.set(-1.5, 38, -26);
  northWing.rotation.y = -0.32;
  northWing.castShadow = true;
  g.add(northWing);

  const southWing = new THREE.Mesh(new THREE.BoxGeometry(14, 63, 34), lattice);
  southWing.position.set(-1.5, 38, 26);
  southWing.rotation.y = 0.32;
  southWing.castShadow = true;
  g.add(southWing);

  // Recessed dark horizontal window ribbons across iconic lattice facade
  for (let f = 0; f < 16; f++) {
    const fy = 9 + f * 3.8;
    const midBand = new THREE.Mesh(new THREE.BoxGeometry(16.6, 1.9, 27.6), glass);
    midBand.position.set(4, fy, 0);
    g.add(midBand);

    const nBand = new THREE.Mesh(new THREE.BoxGeometry(14.5, 1.9, 33.4), glass);
    nBand.position.set(-1.5, fy, -26);
    nBand.rotation.y = -0.32;
    g.add(nBand);

    const sBand = new THREE.Mesh(new THREE.BoxGeometry(14.5, 1.9, 33.4), glass);
    sBand.position.set(-1.5, fy, 26);
    sBand.rotation.y = 0.32;
    g.add(sBand);
  }

  // Vertical concrete sun-breaker fins across the iconic curved Hotel Uzbekistan lattice
  const finGeo = new THREE.BoxGeometry(0.65, 62, 0.85);
  for (let i = -3; i <= 3; i++) {
    const finC = new THREE.Mesh(finGeo, lattice);
    finC.position.set(-4.3, 38.5, i * 3.8);
    g.add(finC);
  }
  for (let i = -4; i <= 4; i++) {
    const finN = new THREE.Mesh(finGeo, lattice);
    finN.position.set(-8.6, 38, -26 + i * 3.6);
    finN.rotation.y = -0.32;
    const finS = new THREE.Mesh(finGeo, lattice);
    finS.position.set(-8.6, 38, 26 + i * 3.6);
    finS.rotation.y = 0.32;
    g.add(finN, finS);
  }

  // Rooftop mechanical crown
  const crown = new THREE.Mesh(new THREE.BoxGeometry(14, 4.2, 24), concrete);
  crown.position.set(4, 73.5, 0);
  g.add(crown);

  return g;
}

function buildForumPalace(): THREE.Group {
  const g = new THREE.Group();
  // Real OSM dimensions: ~136m × 126m × 40.2m tall grand white travertine palace
  const whiteStone = new THREE.MeshStandardMaterial({ color: '#f4f0e8', roughness: 0.65 });
  const trim = new THREE.MeshStandardMaterial({ color: '#dfd6c4', roughness: 0.72 });
  const glass = new THREE.MeshStandardMaterial({
    color: '#25394a',
    emissive: new THREE.Color('#ffd99e'),
    emissiveIntensity: 0.16,
    roughness: 0.22,
  });
  const turquoise = new THREE.MeshStandardMaterial({ color: '#1b8ea8', roughness: 0.26, metalness: 0.25 });
  const gold = new THREE.MeshStandardMaterial({ color: '#d8b04d', roughness: 0.25, metalness: 0.88 });

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(118, 3.6, 108), trim);
  plinth.position.y = 1.8;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  g.add(plinth);

  const body = new THREE.Mesh(new THREE.BoxGeometry(102, 23, 92), whiteStone);
  body.position.y = 15;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Colonnade perimeter along all four sides
  const colGeo = new THREE.CylinderGeometry(0.9, 1.05, 22, 8);
  for (let i = -5; i <= 5; i++) {
    const cF = new THREE.Mesh(colGeo, whiteStone);
    cF.position.set(i * 9, 14.5, 49);
    const cB = new THREE.Mesh(colGeo, whiteStone);
    cB.position.set(i * 9, 14.5, -49);
    g.add(cF, cB);
  }
  for (let i = -4; i <= 4; i++) {
    const cL = new THREE.Mesh(colGeo, whiteStone);
    cL.position.set(-54, 14.5, i * 9);
    const cR = new THREE.Mesh(colGeo, whiteStone);
    cR.position.set(54, 14.5, i * 9);
    g.add(cL, cR);
  }

  // Grand recessed front glazing
  const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(72, 16, 1.6), glass);
  frontGlass.position.set(0, 14, 46.2);
  g.add(frontGlass);

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(114, 3.2, 104), whiteStone);
  cornice.position.y = 27.6;
  g.add(cornice);

  // Recessed stepped roof terrace cornice ring
  const upperStep = new THREE.Mesh(new THREE.BoxGeometry(84, 2.2, 74), trim);
  upperStep.position.y = 30.1;
  g.add(upperStep);

  // Iconic stepped central dome + golden stork spire
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(18, 20, 6.5, 24), whiteStone);
  drum.position.y = 32;
  g.add(drum);

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(17.5, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
    whiteStone,
  );
  dome.scale.set(1, 0.55, 1);
  dome.position.y = 34.8;
  g.add(dome);

  const innerRing = new THREE.Mesh(new THREE.TorusGeometry(18.2, 0.9, 8, 28), turquoise);
  innerRing.rotation.x = Math.PI / 2;
  innerRing.position.y = 35.1;
  g.add(innerRing);

  const finial = new THREE.Mesh(new THREE.ConeGeometry(1.1, 6.5, 10), gold);
  finial.position.y = 46.8;
  g.add(finial);

  return g;
}

function buildTashkentChimes(): THREE.Group {
  const g = new THREE.Group();
  const stone = new THREE.MeshStandardMaterial({ color: '#ece6da', roughness: 0.72 });
  const clockFace = new THREE.MeshStandardMaterial({
    color: '#fff6de',
    emissive: new THREE.Color('#ffd98c'),
    emissiveIntensity: 0.55,
    roughness: 0.2,
  });
  const turquoise = new THREE.MeshStandardMaterial({ color: '#1b8ea8', roughness: 0.28, metalness: 0.22 });

  const makeTower = (ox: number, oz: number) => {
    const t = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(9.2, 8.5, 9.2), stone);
    base.position.y = 4.25;
    base.castShadow = true;
    t.add(base);

    const shaft = new THREE.Mesh(new THREE.BoxGeometry(6.4, 20, 6.4), stone);
    shaft.position.y = 18.5;
    shaft.castShadow = true;
    t.add(shaft);

    const faceGeo = new THREE.CircleGeometry(1.9, 18);
    const dirs = [
      { pos: [0, 25.0, 3.26], rot: [0, 0, 0] },
      { pos: [0, 25.0, -3.26], rot: [0, Math.PI, 0] },
      { pos: [3.26, 25.0, 0], rot: [0, Math.PI / 2, 0] },
      { pos: [-3.26, 25.0, 0], rot: [0, -Math.PI / 2, 0] },
    ];
    for (const d of dirs) {
      const f = new THREE.Mesh(faceGeo, clockFace);
      f.position.set(d.pos[0], d.pos[1], d.pos[2]);
      f.rotation.set(d.rot[0], d.rot[1], d.rot[2]);
      t.add(f);
    }

    const cap = new THREE.Mesh(new THREE.ConeGeometry(4.2, 7.2, 8), turquoise);
    cap.position.y = 32.0;
    t.add(cap);
    t.position.set(ox, 0, oz);
    return t;
  };

  g.add(makeTower(-8.5, 0));
  g.add(makeTower(8.5, 0));
  return g;
}

function buildNavoiTheatre(): THREE.Group {
  const g = new THREE.Group();
  // Real OSM dimensions: 110m E-W × 70m N-S
  const stone = new THREE.MeshStandardMaterial({ color: '#e6d8c3', roughness: 0.78 });
  const trim = new THREE.MeshStandardMaterial({ color: '#cfc0aa', roughness: 0.75 });
  const archGlow = new THREE.MeshStandardMaterial({
    color: '#2d3138',
    emissive: new THREE.Color('#ffd394'),
    emissiveIntensity: 0.25,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(96, 18, 62), stone);
  body.position.y = 9;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const flyTower = new THREE.Mesh(new THREE.BoxGeometry(36, 14, 28), trim);
  flyTower.position.set(0, 25, -4);
  flyTower.castShadow = true;
  g.add(flyTower);

  // Shchusev signature 3-arch recessed entrance portico facing East/South plaza
  for (let i = -2; i <= 2; i++) {
    const recess = new THREE.Mesh(new THREE.BoxGeometry(8.5, 11.5, 1.4), archGlow);
    recess.position.set(i * 12, 6.5, 31.1);
    g.add(recess);
  }
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(100, 2.4, 66), trim);
  cornice.position.y = 19;
  g.add(cornice);

  return g;
}

function buildNestOne(): THREE.Group {
  const g = new THREE.Group();
  const glass = new THREE.MeshStandardMaterial({
    color: '#2e5170',
    emissive: new THREE.Color('#6db6e6'),
    emissiveIntensity: 0.16,
    roughness: 0.14,
    metalness: 0.72,
  });
  const fin = new THREE.MeshStandardMaterial({ color: '#dbe3eb', roughness: 0.35, metalness: 0.55 });
  const beacon = new THREE.MeshStandardMaterial({
    color: '#ff4242',
    emissive: new THREE.Color('#ff2222'),
    emissiveIntensity: 2.2,
  });

  const podium = new THREE.Mesh(new THREE.BoxGeometry(62, 18, 42), glass);
  podium.position.y = 9;
  podium.castShadow = true;
  g.add(podium);

  const lower = new THREE.Mesh(new THREE.BoxGeometry(38, 130, 26), glass);
  lower.position.y = 83;
  lower.castShadow = true;
  g.add(lower);

  const upper = new THREE.Mesh(new THREE.BoxGeometry(30, 108, 21), glass);
  upper.position.set(2, 198, 0);
  upper.castShadow = true;
  g.add(upper);

  for (let i = -2; i <= 2; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(1.1, 246, 27), fin);
    rib.position.set(i * 7.2, 128, 0);
    g.add(rib);
  }

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 1.3, 24, 8), fin);
  spire.position.set(2, 264, 0);
  g.add(spire);

  const light = new THREE.Mesh(new THREE.SphereGeometry(0.95, 8, 8), beacon);
  light.position.set(2, 276, 0);
  g.add(light);

  return g;
}

function buildHiltonTashkent(): THREE.Group {
  const g = new THREE.Group();
  const glass = new THREE.MeshStandardMaterial({
    color: '#293f52',
    emissive: new THREE.Color('#e8d9be'),
    emissiveIntensity: 0.14,
    roughness: 0.16,
    metalness: 0.68,
  });
  const trim = new THREE.MeshStandardMaterial({ color: '#d4d9df', roughness: 0.4, metalness: 0.5 });

  // Real footprint ~47m × 34m × 90m tall
  const base = new THREE.Mesh(new THREE.BoxGeometry(48, 12, 34), trim);
  base.position.y = 6;
  base.castShadow = true;
  g.add(base);

  const tower = new THREE.Mesh(new THREE.BoxGeometry(42, 78, 28), glass);
  tower.position.y = 51;
  tower.castShadow = true;
  g.add(tower);

  const crown = new THREE.Mesh(new THREE.BoxGeometry(43, 3.2, 29), trim);
  crown.position.y = 91;
  g.add(crown);

  return g;
}

function buildFallbackLandmark(id: string): THREE.Group {
  switch (id) {
    case 'amir_temur_monument':
      return buildAmirTemurMonument();
    case 'temurids_museum':
      return buildTemuridsMuseum();
    case 'hotel_uzbekistan':
      return buildHotelUzbekistan();
    case 'forum_palace':
      return buildForumPalace();
    case 'tashkent_chimes':
      return buildTashkentChimes();
    case 'navoi_theatre':
      return buildNavoiTheatre();
    case 'nest_one':
      return buildNestOne();
    case 'hilton_tashkent':
      return buildHiltonTashkent();
    default: {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(20, 20, 20),
        new THREE.MeshStandardMaterial({ color: '#d8d2c6', roughness: 0.75 }),
      );
      m.position.y = 10;
      const g = new THREE.Group();
      g.add(m);
      return g;
    }
  }
}

export async function loadHeroLandmarks(
  configs: HeroLandmarkConfig[],
  scene: THREE.Scene,
  physics: PhysicsWorld,
  landmarkOverrides: Record<string, string | null> = {},
): Promise<THREE.Group> {
  const root = new THREE.Group();
  root.name = 'hero_landmarks';

  for (const lm of configs) {
    let model: THREE.Group | null = null;
    const url = landmarkOverrides[lm.id] ?? lm.modelUrl;
    if (url) {
      try {
        const gltf = await loadGltf(url);
        model = gltf.scene;
        const NO_SHADOW_LANDMARKS = new Set([
          'nest_one',
          'nbu_complex',
          'tashkent_tv_tower',
          'hilton_tashkent',
          'tashkent_city_mall',
          'congress_hall_tc',
          'finance_center_tc',
          'state_conservatory',
        ]);
        model.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = !NO_SHADOW_LANDMARKS.has(lm.id);
            o.receiveShadow = true;
            o.frustumCulled = true;
          }
        });
      } catch (err) {
        console.warn(`Failed loading landmark ${lm.id} from ${url}, using fallback.`, err);
      }
    }
    if (!model) {
      model = buildFallbackLandmark(lm.id);
    }

    model.position.set(lm.x, 0, lm.z);
    model.rotation.y = lm.yaw;
    model.name = `landmark_${lm.id}`;
    root.add(model);

    // Tight, realistic static colliders matching landmark footprint (0 overlap with adjacent avenues!)
    if (lm.id === 'amir_temur_monument') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 9, 9, 14, lm.yaw);
    } else if (lm.id === 'hotel_uzbekistan') {
      // Shift collider slightly East (+5m) so western Amir Temur ring road stays 100% open
      physics.addStaticBox(`lm_${lm.id}`, lm.x + 5, lm.z, 13, 30, 72, lm.yaw);
    } else if (lm.id === 'forum_palace') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 40, 36, 40, lm.yaw);
    } else if (lm.id === 'tashkent_chimes') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 13, 5, 34, lm.yaw);
    } else if (lm.id === 'navoi_theatre') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 44, 28, 24, lm.yaw);
    } else if (lm.id === 'hilton_tashkent') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 22, 16, 90, lm.yaw);
    } else if (lm.id === 'nest_one') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 30, 22, 266, lm.yaw);
    } else if (lm.id === 'nbu_complex') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 35, 35, 108, lm.yaw);
    } else if (lm.id === 'tashkent_tv_tower') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 24, 24, 120, lm.yaw);
    } else if (lm.id === 'tsul_law_university') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 26, 48, 18, lm.yaw);
    } else if (lm.id === 'poytaxt_business_center') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 38, 26, 26, lm.yaw);
    } else if (lm.id === 'trade_unions_palace') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 30, 13, 24, lm.yaw);
    } else if (lm.id === 'broadway_sayilgoh') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 22, 17, 16, lm.yaw);
    } else if (lm.id === 'tashkent_city_mall') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 48, 62, 34, lm.yaw);
    } else if (lm.id === 'congress_hall_tc') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 40, 48, 22, lm.yaw);
    } else if (lm.id === 'finance_center_tc') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 40, 17, 98, lm.yaw);
    } else if (lm.id === 'state_conservatory') {
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, 24, 24, 26, lm.yaw);
    } else {
      const half = lm.radius * 0.65;
      physics.addStaticBox(`lm_${lm.id}`, lm.x, lm.z, half, half, 40, lm.yaw);
    }
  }

  scene.add(root);
  return root;
}
