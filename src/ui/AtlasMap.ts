import type { CityChunkManifest, Vec2 } from '../shared/chunkFormat';
import { findNearestNode, findShortestPath, type NavGraph } from '../shared/navGraph';

export class AtlasMap {
  public readonly overlay: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly statusEl: HTMLDivElement;

  private isOpen = false;
  private viewX = -450;
  private viewZ = 0;
  private zoom = 0.24; // pixels per meter
  private dragging = false;
  private dragMoved = false;
  private lastX = 0;
  private lastY = 0;

  private playerPos: Vec2 = { x: 0, z: 0 };
  private currentRoute: Vec2[] = [];

  constructor(
    private readonly manifest: CityChunkManifest,
    private readonly navGraph: NavGraph,
    private readonly onRouteChange: (route: Vec2[], label: string) => void,
    private readonly onClose: () => void,
  ) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'modal-overlay atlas-overlay hidden';

    const panel = document.createElement('div');
    panel.className = 'atlas-panel';

    const header = document.createElement('div');
    header.className = 'atlas-header';
    header.innerHTML = `
      <div>
        <div class="eyebrow">TASHKENT ATLAS · A* ROAD GPS</div>
        <h2>Central Tashkent Sector</h2>
      </div>
      <div class="atlas-actions">
        <button class="btn-secondary" data-action="clear">Clear Route</button>
        <button class="btn-primary" data-action="close">Close (M)</button>
      </div>
    `;
    panel.appendChild(header);

    const body = document.createElement('div');
    body.className = 'atlas-body';

    // Sidebar POI list
    const sidebar = document.createElement('div');
    sidebar.className = 'atlas-sidebar';

    const addGroup = (title: string, items: Array<{ name: string; x: number; z: number; badge: string; color: string }>) => {
      const h = document.createElement('div');
      h.className = 'poi-group-title';
      h.textContent = title;
      sidebar.appendChild(h);
      for (const item of items) {
        const btn = document.createElement('button');
        btn.className = 'poi-item';
        btn.innerHTML = `<span class="poi-dot" style="background:${item.color}"></span><span class="poi-name">${item.name}</span><span class="poi-badge">${item.badge}</span>`;
        btn.addEventListener('click', () => {
          this.setRouteTo(item.x, item.z, item.name);
          this.viewX = item.x;
          this.viewZ = item.z;
          this.draw();
        });
        sidebar.appendChild(btn);
      }
    };

    addGroup('SAFE ZONE', [
      {
        name: manifest.safeGarage.name,
        x: manifest.safeGarage.x,
        z: manifest.safeGarage.z,
        badge: 'HUB',
        color: '#22c55e',
      },
    ]);
    addGroup(
      'HERO LANDMARKS',
      manifest.heroLandmarks.map((l) => ({
        name: l.name,
        x: l.x,
        z: l.z,
        badge: '3D',
        color: '#38bdf8',
      })),
    );
    addGroup(
      'LOOT ZONES (M5)',
      manifest.lootZones.map((lz) => ({
        name: lz.name,
        x: lz.x,
        z: lz.z,
        badge: 'LOOT',
        color: '#f59e0b',
      })),
    );

    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'atlas-canvas-wrap';
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'atlas-canvas';
    this.ctx = this.canvas.getContext('2d')!;
    canvasWrap.appendChild(this.canvas);

    this.statusEl = document.createElement('div');
    this.statusEl.className = 'atlas-hint';
    this.statusEl.textContent = 'Drag to pan · Scroll to zoom · Click anywhere on roads to set GPS route';
    canvasWrap.appendChild(this.statusEl);

    body.appendChild(sidebar);
    body.appendChild(canvasWrap);
    panel.appendChild(body);
    this.overlay.appendChild(panel);

    header.querySelector('[data-action="close"]')?.addEventListener('click', () => this.onClose());
    header.querySelector('[data-action="clear"]')?.addEventListener('click', () => {
      this.currentRoute = [];
      this.onRouteChange([], '');
      this.statusEl.textContent = 'GPS route cleared.';
      this.draw();
    });

    this.canvas.addEventListener('mousedown', (e) => {
      this.dragging = true;
      this.dragMoved = false;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.dragging || !this.isOpen) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this.dragMoved = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.viewX -= dx / this.zoom;
      this.viewZ -= dy / this.zoom;
      this.draw();
    });
    window.addEventListener('mouseup', (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (!this.dragMoved && this.isOpen && e.target === this.canvas) {
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const wx = this.viewX + (sx - rect.width * 0.5) / this.zoom;
        const wz = this.viewZ + (sy - rect.height * 0.5) / this.zoom;
        this.setRouteTo(wx, wz, 'Custom Pin');
        this.draw();
      }
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 0.85 : 1.18;
        this.zoom = Math.max(0.08, Math.min(1.6, this.zoom * factor));
        this.draw();
      },
      { passive: false },
    );
  }

  public setRouteTo(tx: number, tz: number, label: string): void {
    const startId = findNearestNode(this.navGraph, this.playerPos.x, this.playerPos.z);
    const goalId = findNearestNode(this.navGraph, tx, tz);
    const route = findShortestPath(this.navGraph, startId, goalId);
    this.currentRoute = route;
    if (route.length > 1) {
      let dist = 0;
      for (let i = 1; i < route.length; i++) {
        dist += Math.hypot(route[i].x - route[i - 1].x, route[i].z - route[i - 1].z);
      }
      this.statusEl.textContent = `GPS set: ${label} · ${(dist / 1000).toFixed(2)} km (${route.length} waypoints)`;
    } else {
      this.statusEl.textContent = `No connected road route found to ${label}.`;
    }
    this.onRouteChange(route, label);
  }

  public setOpen(open: boolean, playerPos: Vec2, route: Vec2[]): void {
    this.isOpen = open;
    this.playerPos = playerPos;
    this.currentRoute = route;
    this.overlay.classList.toggle('hidden', !open);
    if (open) {
      this.viewX = playerPos.x;
      this.viewZ = playerPos.z;
      this.resizeCanvas();
      this.draw();
    }
  }

  private resizeCanvas(): void {
    const wrap = this.canvas.parentElement;
    if (!wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = wrap.clientWidth || 720;
    const h = wrap.clientHeight || 520;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private draw(): void {
    const ctx = this.ctx;
    const w = this.canvas.clientWidth || 720;
    const h = this.canvas.clientHeight || 520;
    const toScreen = (wx: number, wz: number): [number, number] => [
      w * 0.5 + (wx - this.viewX) * this.zoom,
      h * 0.5 + (wz - this.viewZ) * this.zoom,
    ];

    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, w, h);

    // Subtle 500m chunk grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    const startCx = Math.floor((this.viewX - w / (2 * this.zoom)) / 500);
    const endCx = Math.ceil((this.viewX + w / (2 * this.zoom)) / 500);
    const startCz = Math.floor((this.viewZ - h / (2 * this.zoom)) / 500);
    const endCz = Math.ceil((this.viewZ + h / (2 * this.zoom)) / 500);
    for (let cx = startCx; cx <= endCx; cx++) {
      const [sx] = toScreen(cx * 500, 0);
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
      ctx.stroke();
    }
    for (let cz = startCz; cz <= endCz; cz++) {
      const [, sy] = toScreen(0, cz * 500);
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
      ctx.stroke();
    }

    // Draw entire compiled road network
    const { nodes, adj } = this.navGraph;
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = Math.max(0.8, this.zoom * 4.5);
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const [ax, ay] = toScreen(a.x, a.z);
      if (ax < -50 || ax > w + 50 || ay < -50 || ay > h + 50) continue;
      const edges = adj[i];
      for (let j = 0; j < edges.length; j++) {
        const e = edges[j];
        if (e.to < i && e.roadClass > 2) continue;
        const b = nodes[e.to];
        const [bx, by] = toScreen(b.x, b.z);
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
    }
    ctx.stroke();

    // Primary roads thicker
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
    ctx.lineWidth = Math.max(1.5, this.zoom * 9.5);
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const edges = adj[i];
      for (let j = 0; j < edges.length; j++) {
        const e = edges[j];
        if (e.roadClass > 1) continue;
        const b = nodes[e.to];
        const [ax, ay] = toScreen(a.x, a.z);
        const [bx, by] = toScreen(b.x, b.z);
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
    }
    ctx.stroke();

    // GPS Route
    if (this.currentRoute.length > 1) {
      ctx.beginPath();
      const [rx0, ry0] = toScreen(this.currentRoute[0].x, this.currentRoute[0].z);
      ctx.moveTo(rx0, ry0);
      for (let i = 1; i < this.currentRoute.length; i++) {
        const [rx, ry] = toScreen(this.currentRoute[i].x, this.currentRoute[i].z);
        ctx.lineTo(rx, ry);
      }
      ctx.strokeStyle = '#c7ff36';
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    // Screen-space label collision avoidance + strict canvas bounds + dark pill background
    const shortNames: Record<string, string> = {
      'Tashkent State University of Law': 'TSUL Law Univ',
      'Federation of Trade Unions Palace': 'Trade Unions Palace',
      'Palace of International Forums': 'Forum Palace',
      'State Museum of Timurid History': 'Temurids Museum',
      'Poytaxt & Ministry of Justice': 'Poytaxt BC',
      'Sayilgoh (Broadway) Arcade': 'Broadway Arcade',
      'National Bank of Uzbekistan (NBU)': 'NBU Tower',
      'Amir Temur Monument & Square': 'Amir Temur Sq',
    };
    const placedLabels: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const drawLabel = (rawText: string, px: number, py: number, color: string) => {
      const text = shortNames[rawText] ?? rawText;
      const tw = ctx.measureText(text).width;
      const th = 14;
      const padX = 4;
      const bw = tw + padX * 2;
      const candidates: Array<[number, number]> = [
        [9, 4],
        [9, -12],
        [9, 20],
        [-bw - 9, 4],
        [-bw - 9, -12],
        [-bw - 9, 20],
        [-bw * 0.5, -14],
        [-bw * 0.5, 22],
      ];
      for (const [ox, oy] of candidates) {
        const x1 = px + ox;
        const y2 = py + oy + 3;
        const y1 = y2 - th;
        const x2 = x1 + bw;
        if (x1 < 8 || x2 > w - 8 || y1 < 10 || y2 > h - 34) continue;
        const collides = placedLabels.some(
          (r) => !(x2 + 3 < r.x1 || x1 - 3 > r.x2 || y2 + 2 < r.y1 || y1 - 2 > r.y2),
        );
        if (!collides) {
          placedLabels.push({ x1, y1, x2, y2 });
          ctx.fillStyle = 'rgba(11, 14, 20, 0.84)';
          ctx.fillRect(x1, y1, bw, th);
          ctx.fillStyle = color;
          ctx.fillText(text, x1 + padX, py + oy);
          return;
        }
      }
    };

    ctx.font = 'bold 11px sans-serif';
    // Hero landmarks first (higher label priority)
    for (const lm of this.manifest.heroLandmarks) {
      const [x, y] = toScreen(lm.x, lm.z);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
      if (x >= 0 && x <= w && y >= 0 && y <= h) {
        drawLabel(lm.name, x, y, '#e0f2fe');
      }
    }

    // Loot zones (dots always visible; labels only when zoomed in >= 0.30 to avoid clutter)
    for (const lz of this.manifest.lootZones) {
      const [x, y] = toScreen(lz.x, lz.z);
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      if (this.zoom >= 0.3 && x >= 0 && x <= w && y >= 0 && y <= h) {
        drawLabel(lz.name, x, y, 'rgba(248,250,252,0.88)');
      }
    }

    // Safe Garage
    const [gx, gy] = toScreen(this.manifest.safeGarage.x, this.manifest.safeGarage.z);
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(gx, gy, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#052e16';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Player marker
    const [px, py] = toScreen(this.playerPos.x, this.playerPos.z);
    ctx.fillStyle = '#c7ff36';
    ctx.beginPath();
    ctx.arc(px, py, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
