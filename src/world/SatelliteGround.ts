import * as THREE from 'three';

export interface SatelliteMeta {
  enabled: boolean;
  url: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  widthMeters: number;
  heightMeters: number;
  centerX: number;
  centerZ: number;
  attribution?: string;
}

export async function loadSatelliteGround(scene: THREE.Scene): Promise<SatelliteMeta | null> {
  try {
    const res = await fetch('/assets/city/satellite-meta.json');
    if (!res.ok) return null;
    const meta = (await res.json()) as SatelliteMeta;
    if (!meta.enabled || !meta.url) return null;

    const tex = await new THREE.TextureLoader().loadAsync(meta.url);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;

    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: '#e8e4dc',
      transparent: true,
      opacity: 0.34,
      roughness: 0.94,
      metalness: 0.0,
      depthWrite: false,
    });
    const geom = new THREE.PlaneGeometry(meta.widthMeters, meta.heightMeters);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = 'tashkent_satellite_ground';
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(meta.centerX, 0.008, meta.centerZ);
    mesh.receiveShadow = true;
    scene.add(mesh);

    console.log(
      `[satellite] loaded ${meta.widthMeters.toFixed(0)}x${meta.heightMeters.toFixed(0)}m imagery (${meta.attribution ?? 'Esri'})`,
    );
    return meta;
  } catch (err) {
    console.warn('Satellite ground failed to load, keeping procedural ground.', err);
    return null;
  }
}