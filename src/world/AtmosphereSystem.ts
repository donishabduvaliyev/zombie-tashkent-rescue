import * as THREE from 'three';
import type { MaterialLibrary } from './ProceduralTextures';

export class AtmosphereSystem {
  public timeOfDay = 14.5; // Starts in crisp clear Tashkent afternoon daylight
  public autoCycle = true;
  public cycleSpeedHoursPerSec = 0.02; // Calm ~20 min full cycle
  public nightThreatFactor = 0;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly skyMesh: THREE.Mesh;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly fog: THREE.FogExp2;
  private readonly ashPoints: THREE.Points;
  private readonly ashPositions: Float32Array;
  private readonly ashSpeeds: Float32Array;
  private readonly ashCount = 220;

  private readonly dayTop = new THREE.Color('#3b6ea5');
  private readonly dayHoriz = new THREE.Color('#c8d9e8');
  private readonly duskTop = new THREE.Color('#2d335c');
  private readonly duskHoriz = new THREE.Color('#e08a58');
  private readonly nightTop = new THREE.Color('#090d1a');
  private readonly nightHoriz = new THREE.Color('#182235');

  private readonly tmpTop = new THREE.Color();
  private readonly tmpHoriz = new THREE.Color();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly mats: MaterialLibrary,
    private readonly onBloomChange?: (strength: number) => void,
    renderer?: THREE.WebGLRenderer,
  ) {
    this.fog = new THREE.FogExp2('#9aaab8', 0.0012);
    this.scene.fog = this.fog;

    if (renderer) {
      this.installSkyIBL(renderer);
    }

    this.hemiLight = new THREE.HemisphereLight('#b5d0f0', '#3d3933', 0.9);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff2d6', 2.4);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 360;
    const d = 110;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Physical gradient sky dome
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: this.duskTop.clone() },
        horizonColor: { value: this.duskHoriz.clone() },
        sunDir: { value: new THREE.Vector3(0, 0.25, -1) },
        sunGlow: { value: new THREE.Color('#ffb97a') },
        nightMix: { value: 0.2 },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        uniform vec3 sunGlow;
        uniform float nightMix;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, 0.0, 1.0);
          vec3 col = mix(horizonColor, topColor, pow(h, 0.55));
          float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
          col += sunGlow * pow(s, 36.0) * (1.0 - nightMix * 0.7);
          col += sunGlow * pow(s, 4.0) * 0.14 * (1.0 - nightMix * 0.85);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(1800, 24, 16), this.skyMat);
    this.scene.add(this.skyMesh);

    // Lightweight drifting ash & warm ember particles (1 draw call, wraps around player)
    this.ashPositions = new Float32Array(this.ashCount * 3);
    this.ashSpeeds = new Float32Array(this.ashCount);
    const ashColors = new Float32Array(this.ashCount * 3);
    const cAsh = new THREE.Color('#6b7280');
    const cEmber = new THREE.Color('#ff8c32');
    for (let i = 0; i < this.ashCount; i++) {
      this.ashPositions[i * 3] = (Math.random() - 0.5) * 90;
      this.ashPositions[i * 3 + 1] = Math.random() * 22;
      this.ashPositions[i * 3 + 2] = (Math.random() - 0.5) * 90;
      this.ashSpeeds[i] = 0.5 + Math.random() * 1.1;
      const isEmber = i % 5 === 0;
      const c = isEmber ? cEmber : cAsh;
      ashColors[i * 3] = c.r;
      ashColors[i * 3 + 1] = c.g;
      ashColors[i * 3 + 2] = c.b;
    }
    const ashGeo = new THREE.BufferGeometry();
    ashGeo.setAttribute('position', new THREE.BufferAttribute(this.ashPositions, 3));
    ashGeo.setAttribute('color', new THREE.BufferAttribute(ashColors, 3));
    const ashMat = new THREE.PointsMaterial({
      size: 0.24,
      vertexColors: true,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    this.ashPoints = new THREE.Points(ashGeo, ashMat);
    this.ashPoints.frustumCulled = false;
    this.scene.add(this.ashPoints);

    this.update(0, new THREE.Vector3());
  }

  private installSkyIBL(renderer: THREE.WebGLRenderer): void {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    const domeGeo = new THREE.SphereGeometry(50, 24, 16);
    const domeMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        zenith: { value: new THREE.Color('#3a78c2') },
        horizon: { value: new THREE.Color('#dbe7f2') },
        ground: { value: new THREE.Color('#b8aa95') },
        sunDir: { value: new THREE.Vector3(-0.65, 0.52, -0.55).normalize() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 zenith;
        uniform vec3 horizon;
        uniform vec3 ground;
        uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 col = d.y >= 0.0
            ? mix(horizon, zenith, pow(clamp(d.y, 0.0, 1.0), 0.55))
            : mix(horizon * 0.85, ground, clamp(-d.y * 2.4, 0.0, 1.0));
          float sun = max(dot(d, sunDir), 0.0);
          col += vec3(1.0, 0.92, 0.78) * pow(sun, 42.0) * 1.6;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    envScene.add(new THREE.Mesh(domeGeo, domeMat));
    const rt = pmrem.fromScene(envScene, 0.04);
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.56;
    domeGeo.dispose();
    domeMat.dispose();
    pmrem.dispose();
  }

  public setShadowMapSize(size: number): void {
    if (size <= 0) {
      this.sunLight.castShadow = false;
      return;
    }
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(size, size);
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
  }

  public cyclePreset(): void {
    if (this.timeOfDay >= 9.0 && this.timeOfDay < 17.0) this.timeOfDay = 18.1; // Dusk
    else if (this.timeOfDay >= 17.0 && this.timeOfDay < 20.5) this.timeOfDay = 22.5; // Night
    else this.timeOfDay = 14.5; // Crisp Afternoon Day
  }

  public getFormattedClock(): string {
    const h = Math.floor(this.timeOfDay) % 24;
    const m = Math.floor((this.timeOfDay - Math.floor(this.timeOfDay)) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  public getRiskLabel(): 'THREAT: LOW' | 'THREAT: DUSK' | 'THREAT: HIGH' {
    if (this.nightThreatFactor < 0.25) return 'THREAT: LOW';
    if (this.nightThreatFactor < 0.65) return 'THREAT: DUSK';
    return 'THREAT: HIGH';
  }

  public update(dt: number, anchorPos: THREE.Vector3): void {
    if (this.autoCycle) {
      this.timeOfDay = (this.timeOfDay + dt * this.cycleSpeedHoursPerSec) % 24;
    }

    // Sun angle: 6:00 sunrise, 12:00 zenith, 18:00 sunset
    const sunAngle = ((this.timeOfDay - 6) / 24) * Math.PI * 2;
    const elev = Math.sin(sunAngle); // -1 midnight, +1 noon
    const sunDir = new THREE.Vector3(Math.cos(sunAngle) * 0.8, Math.max(elev, -0.35), -0.45).normalize();

    // Blend factors
    const duskFactor = THREE.MathUtils.clamp(1.0 - Math.abs(elev - 0.08) / 0.28, 0, 1);
    const nightFactor = THREE.MathUtils.smoothstep(-elev, -0.05, 0.25);
    this.nightThreatFactor = nightFactor;

    this.tmpTop.copy(this.dayTop).lerp(this.duskTop, duskFactor).lerp(this.nightTop, nightFactor);
    this.tmpHoriz.copy(this.dayHoriz).lerp(this.duskHoriz, duskFactor).lerp(this.nightHoriz, nightFactor);

    this.skyMat.uniforms.topColor.value.copy(this.tmpTop);
    this.skyMat.uniforms.horizonColor.value.copy(this.tmpHoriz);
    this.skyMat.uniforms.sunDir.value.copy(elev >= -0.02 ? sunDir : sunDir.clone().negate());
    this.skyMat.uniforms.nightMix.value = nightFactor;

    this.scene.background = this.tmpHoriz;
    this.fog.color.copy(this.tmpHoriz);
    // Gentle daytime haze so Tashkent TV Tower (375m), NBU & Nest One read clearly on the skyline
    this.fog.density = THREE.MathUtils.lerp(0.00038, 0.0022, nightFactor) + duskFactor * 0.00025;

    if (elev > 0.0) {
      this.sunLight.color.set('#fff1d2').lerp(new THREE.Color('#ff9d5c'), duskFactor);
      this.sunLight.intensity = THREE.MathUtils.lerp(0.65, 2.5, Math.min(elev * 2.5, 1));
      this.sunLight.position.set(
        anchorPos.x + sunDir.x * 160,
        anchorPos.y + Math.max(sunDir.y, 0.18) * 160,
        anchorPos.z + sunDir.z * 160,
      );
    } else {
      // Cool moonlight from opposite arc
      this.sunLight.color.set('#7fa4d8');
      this.sunLight.intensity = 0.42;
      this.sunLight.position.set(anchorPos.x - 80, anchorPos.y + 120, anchorPos.z + 70);
    }
    this.sunLight.target.position.copy(anchorPos);
    this.skyMesh.position.copy(anchorPos);

    // Drift ash/ember box seamlessly with player
    this.ashPoints.position.set(anchorPos.x, 0, anchorPos.z);
    if (dt > 0) {
      const attr = this.ashPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < this.ashCount; i++) {
        const k = i * 3;
        const spd = this.ashSpeeds[i];
        this.ashPositions[k] += (1.1 + spd * 0.5) * dt;
        this.ashPositions[k + 1] -= spd * 0.55 * dt;
        this.ashPositions[k + 2] += 0.45 * dt;
        if (this.ashPositions[k] > 45) this.ashPositions[k] -= 90;
        if (this.ashPositions[k + 2] > 45) this.ashPositions[k + 2] -= 90;
        if (this.ashPositions[k + 1] < 0.2) this.ashPositions[k + 1] = 22;
      }
      attr.needsUpdate = true;
    }

    this.hemiLight.intensity = THREE.MathUtils.lerp(1.42, 0.32, nightFactor);
    this.hemiLight.color.set('#cce0f8').lerp(new THREE.Color('#2a3e63'), nightFactor);
    this.hemiLight.groundColor.set('#93897a').lerp(new THREE.Color('#13161c'), nightFactor);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.56, 0.20, nightFactor);

    this.mats.updateNightIntensity(nightFactor);
    // Disable bloom completely in daylight; keep crisp restrained glow at dusk/night so windows never wash out
    this.onBloomChange?.(nightFactor < 0.2 ? 0 : THREE.MathUtils.lerp(0.04, 0.14, nightFactor));
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    this.skyMat.dispose();
    this.ashPoints.geometry.dispose();
    (this.ashPoints.material as THREE.Material).dispose();
    this.scene.remove(this.skyMesh, this.sunLight, this.sunLight.target, this.hemiLight, this.ashPoints);
  }
}
