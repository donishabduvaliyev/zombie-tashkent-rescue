import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

export type QualityPreset = 'low' | 'medium' | 'ultra';

export interface EngineStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
}

export class Engine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private quality: QualityPreset = 'medium';
  private bloomStrength = 0;
  private running = false;
  private rafId = 0;
  private lastTime = 0;
  private accumulator = 0;
  private readonly fixedDt = 1 / 60;

  private fpsFrames = 0;
  private fpsAccum = 0;
  private currentFps = 60;

  private onFixedUpdate: (dt: number) => void = () => {};
  private onFrameUpdate: (dt: number) => void = () => {};
  private resizeObserver: ResizeObserver;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#8ba5c0');
    this.scene.fog = new THREE.FogExp2('#8ba5c0', 0.00045);

    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.25, 5500);
    this.camera.position.set(0, 12, 24);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.0,
      0.45,
      0.92,
    );
    this.bloomPass.enabled = false;
    this.composer.addPass(this.bloomPass);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(canvas.parentElement ?? document.body);
    this.handleResize();

    // Default to crisp, efficient 'medium' preset (sharp WebGL2 + clean shadows)
    this.setQuality(window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 900 ? 'low' : 'medium');
  }

  public setCallbacks(fixedUpdate: (dt: number) => void, frameUpdate: (dt: number) => void): void {
    this.onFixedUpdate = fixedUpdate;
    this.onFrameUpdate = frameUpdate;
  }

  public getQuality(): QualityPreset {
    return this.quality;
  }

  public setQuality(q: QualityPreset): void {
    this.quality = q;
    const dpr = window.devicePixelRatio || 1;
    if (q === 'low') {
      this.renderer.setPixelRatio(Math.min(dpr, 1.0));
      this.renderer.shadowMap.enabled = false;
      if (this.bloomPass) this.bloomPass.enabled = false;
    } else if (q === 'medium') {
      this.renderer.setPixelRatio(Math.min(dpr, 1.25));
      this.renderer.shadowMap.enabled = true;
      if (this.bloomPass) {
        this.bloomPass.enabled = true;
        this.bloomPass.strength = 0.2;
      }
    } else {
      this.renderer.setPixelRatio(Math.min(dpr, 2.0));
      this.renderer.shadowMap.enabled = true;
      if (this.bloomPass) {
        this.bloomPass.enabled = true;
        this.bloomPass.strength = 0.32;
      }
    }
    this.handleResize();
  }

  public setBloomStrength(strength: number): void {
    this.bloomStrength = strength;
    if (!this.bloomPass) return;
    if (this.quality === 'low' || strength <= 0.01) {
      this.bloomPass.enabled = false;
      this.bloomPass.strength = 0;
      return;
    }
    this.bloomPass.enabled = true;
    this.bloomPass.strength = this.quality === 'ultra' ? strength : strength * 0.7;
  }

  public getStats(): EngineStats {
    return {
      fps: this.currentFps,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
    };
  }

  public start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(tick);
      const rawDt = (now - this.lastTime) / 1000;
      this.lastTime = now;
      const dt = Math.min(Math.max(rawDt, 0), 0.05);

      this.fpsFrames++;
      this.fpsAccum += rawDt;
      if (this.fpsAccum >= 0.4) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
        this.fpsFrames = 0;
        this.fpsAccum = 0;
      }

      this.accumulator += dt;
      let steps = 0;
      while (this.accumulator >= this.fixedDt && steps < 4) {
        this.onFixedUpdate(this.fixedDt);
        this.accumulator -= this.fixedDt;
        steps++;
      }

      this.onFrameUpdate(dt);

      if (this.composer && this.quality !== 'low' && this.bloomStrength > 0.01) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    this.composer?.dispose();
    this.renderer.dispose();
  }

  private handleResize(): void {
    const parent = this.canvas.parentElement;
    const width = parent ? parent.clientWidth : window.innerWidth;
    const height = parent ? parent.clientHeight : window.innerHeight;
    if (width <= 0 || height <= 0) return;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.composer?.setSize(width, height);
    this.bloomPass?.setSize(width, height);
  }
}
