/**
 * The city map: a 2D canvas with a camera in kilometres. Draws Warsaw's districts (tinted by the
 * faction that holds the most people there), the Vistula and its bridges, places, settlements,
 * travelling groups, fog of war and the survivor. Purely a view of `Game`.
 */
import type { Game } from './world';
import type { Place } from './warsaw';
import { tracesAt } from '../engine';
import { CityTiles } from './tiles';

export interface Hit { kind: 'settlement' | 'place' | 'group'; id: string; x: number; y: number }

const icons = new Map<string, HTMLImageElement>();
export function icon(id: string): HTMLImageElement {
  let im = icons.get(id);
  if (!im) { im = new Image(); im.src = `assets/icons/${id}.png`; icons.set(id, im); }
  return im;
}
const tinted = new Map<string, HTMLCanvasElement>();
function tint(id: string, color: string): HTMLCanvasElement | undefined {
  const k = `${id}:${color}`;
  const hit = tinted.get(k);
  if (hit) return hit;
  const im = icon(id);
  if (!im.complete || !im.naturalWidth) return undefined;
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const g = c.getContext('2d')!;
  g.drawImage(im, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
  tinted.set(k, c);
  return c;
}

const PLACE_ICON: Record<string, string> = {
  flats: 'act_scavenge', shop: 'canned_food', pharmacy: 'medkit', garage: 'scrap_metal', police: 'ammo_pistol', military: 'ammo_rifle',
  factory: 'gunpowder', school: 'map_scrap', church: 'matches', park: 'herbs', hospital: 'antibiotics', station: 'act_travel',
};

export class MapView {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  cx = 0; cy = 0; scale = 60; // px per km
  hover?: Hit;
  private mouse: [number, number] = [-1, -1];
  private fog = document.createElement('canvas');
  private drag?: { x: number; y: number; cx: number; cy: number; moved: boolean };
  onClick?: (x: number, y: number, hit?: Hit) => void;
  follow = true;
  /** the detailed street map (null until loaded; the simple district map is the fallback) */
  tiles?: CityTiles;

  constructor(canvas: HTMLCanvasElement, private game: Game) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d')!;
    this.cx = game.player.x; this.cy = game.player.y;
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const [wx, wy] = this.toWorld(e.offsetX, e.offsetY);
      const f = Math.exp(-e.deltaY * 0.0015);
      this.scale = Math.max(14, Math.min(1400, this.scale * f));
      const [nx, ny] = this.toWorld(e.offsetX, e.offsetY);
      this.cx += wx - nx; this.cy += wy - ny;
      this.follow = false;
    }, { passive: false });
    // mouse and touch share one path: drag pans, two fingers pinch-zoom, a tap is a click
    const pts = new Map<number, [number, number]>();
    let pinch: { d: number; scale: number } | undefined;
    canvas.addEventListener('pointerdown', (e) => {
      pts.set(e.pointerId, [e.offsetX, e.offsetY]);
      canvas.setPointerCapture(e.pointerId);
      if (pts.size === 1) this.drag = { x: e.clientX, y: e.clientY, cx: this.cx, cy: this.cy, moved: false };
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), scale: this.scale }; if (this.drag) this.drag.moved = true; }
    });
    canvas.addEventListener('pointermove', (e) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, [e.offsetX, e.offsetY]);
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const [wx, wy] = this.toWorld(...mid);
        this.scale = Math.max(14, Math.min(1400, pinch.scale * Math.hypot(a[0] - b[0], a[1] - b[1]) / Math.max(1, pinch.d)));
        const [nx, ny] = this.toWorld(...mid);
        this.cx += wx - nx; this.cy += wy - ny; this.follow = false;
        return;
      }
      if (this.drag) {
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        if (Math.hypot(dx, dy) > (e.pointerType === 'touch' ? 10 : 4)) { this.drag.moved = true; this.follow = false; }
        if (this.drag.moved) { this.cx = this.drag.cx - dx / this.scale; this.cy = this.drag.cy - dy / this.scale; }
      }
      this.mouse = [e.offsetX, e.offsetY];
      this.hover = this.hitTest(e.offsetX, e.offsetY);
      canvas.style.cursor = this.hover ? 'pointer' : 'crosshair';
    });
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = undefined;
      if (pts.size > 0) { const [p0] = [...pts.values()]; this.drag = { x: p0[0], y: p0[1], cx: this.cx, cy: this.cy, moved: true }; return; }
      const d = this.drag; this.drag = undefined;
      if (d && !d.moved && e.type === 'pointerup') { const [x, y] = this.toWorld(e.offsetX, e.offsetY); this.onClick?.(x, y, this.hitTest(e.offsetX, e.offsetY, e.pointerType === 'touch' ? 2 : 1)); }
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
  }

  toWorld(sx: number, sy: number): [number, number] { return [this.cx + (sx - this.canvas.clientWidth / 2) / this.scale, this.cy + (sy - this.canvas.clientHeight / 2) / this.scale]; }
  toScreen(x: number, y: number): [number, number] { return [(x - this.cx) * this.scale + this.canvas.clientWidth / 2, (y - this.cy) * this.scale + this.canvas.clientHeight / 2]; }

  centerOnPlayer() { this.follow = true; }

  /** what's under a screen point; `slack` widens the targets for fingers */
  hitTest(sx: number, sy: number, slack = 1): Hit | undefined {
    const G = this.game;
    const near = (x: number, y: number, r: number) => { const [px, py] = this.toScreen(x, y); return Math.hypot(px - sx, py - sy) < r * slack; };
    for (const s of G.sim.state.settlements) { const n = G.sim.graph.nodes.get(s.node)!; if (G.isExplored(n.x, n.y) && near(n.x, n.y, 16)) return { kind: 'settlement', id: s.id, x: n.x, y: n.y }; }
    for (const g of G.sim.state.groups) { const [x, y] = G.groupXY(g); if (this.groupVisible(x, y) && near(x, y, 10)) return { kind: 'group', id: g.id, x, y }; }
    if (this.scale > 30) for (const p of G.places) if (G.isExplored(p.x, p.y) && near(p.x, p.y, 10)) return { kind: 'place', id: p.id, x: p.x, y: p.y };
    return undefined;
  }

  private groupVisible(x: number, y: number) {
    const p = this.game.player;
    return Math.hypot(x - p.x, y - p.y) < (p.inv.radio ? 5 : 2.2);
  }

  /** which faction holds the most people in each district */
  private control() {
    const G = this.game;
    const by: Record<string, Record<string, number>> = {};
    for (const s of G.sim.state.settlements) {
      const d = G.sim.graph.nodes.get(s.node)?.region;
      if (!d) continue;
      (by[d] ??= {})[s.faction] = (by[d][s.faction] ?? 0) + s.population;
    }
    const out: Record<string, string> = {};
    for (const [d, m] of Object.entries(by)) out[d] = Object.entries(m).sort((a, b) => b[1] - a[1])[0][0];
    return out;
  }

  draw() {
    const G = this.game, g = this.g, c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.follow) { this.cx += (G.player.x - this.cx) * 0.15; this.cy += (G.player.y - this.cy) * 0.15; }
    const S = (x: number, y: number) => this.toScreen(x, y);
    const path = (ring: [number, number][]) => { g.beginPath(); ring.forEach(([x, y], i) => { const [sx, sy] = S(x, y); if (i) g.lineTo(sx, sy); else g.moveTo(sx, sy); }); g.closePath(); };

    // ground
    g.fillStyle = '#100f0c'; g.fillRect(0, 0, W, H);
    // a faint km grid, like an old military map
    g.strokeStyle = 'rgba(200,180,140,0.05)'; g.lineWidth = 1;
    const [x0, y0] = this.toWorld(0, 0), [x1, y1] = this.toWorld(W, H);
    for (let x = Math.floor(x0); x <= x1; x++) { const [sx] = S(x, 0); g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx, H); g.stroke(); }
    for (let y = Math.floor(y0); y <= y1; y++) { const [, sy] = S(0, y); g.beginPath(); g.moveTo(0, sy); g.lineTo(W, sy); g.stroke(); }

    // city and districts
    path(G.geo.city); g.fillStyle = '#25221b'; g.fill();
    // the real city from OpenStreetMap: parks, water, then (below) streets and buildings
    const view = { x0, y0, x1, y1 };
    const toS = (x: number, y: number) => this.toScreen(x, y);
    const detailed = !!this.tiles?.draw(g, dpr, this.scale, toS, view, 'areas');
    const ctrl = this.control();
    for (const d of G.geo.districts) {
      path(d.ring);
      const f = ctrl[d.id] ? G.sim.faction(ctrl[d.id]) : undefined;
      if (f) { g.fillStyle = f.color + (detailed ? '1c' : '26'); g.fill(); }
      g.strokeStyle = 'rgba(210,190,150,0.25)'; g.lineWidth = 1.2; g.setLineDash([5, 4]); g.stroke(); g.setLineDash([]);
    }
    if (detailed) this.tiles!.draw(g, dpr, this.scale, toS, view, 'lines');
    path(G.geo.city); g.strokeStyle = 'rgba(210,190,150,0.5)'; g.lineWidth = 2; g.stroke();

    // the Vistula, the simple way (only until the real map has loaded)
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (!detailed) {
      g.beginPath(); G.geo.river.forEach(([x, y], i) => { const [sx, sy] = S(x, y); if (i) g.lineTo(sx, sy); else g.moveTo(sx, sy); });
      g.strokeStyle = '#1c2a2e'; g.lineWidth = Math.max(4, 0.42 * this.scale); g.stroke();
      g.strokeStyle = '#2d4248'; g.lineWidth = Math.max(2, 0.3 * this.scale); g.stroke();
    }
    // bridges (the real map draws them itself)
    if (!detailed) for (const b of G.world.bridges) {
      const n = G.sim.graph.nodes.get(b.id)!;
      const [sx, sy] = S(n.x, n.y);
      g.save(); g.translate(sx, sy); g.rotate(-0.6);
      g.fillStyle = '#8a7a5a'; g.fillRect(-Math.max(10, 0.55 * this.scale) / 2, -3, Math.max(10, 0.55 * this.scale), 6);
      g.restore();
    }

    // district names
    if (this.scale > 22) {
      g.font = `${Math.min(16, 8 + this.scale / 12)}px "Special Elite", monospace`; g.textAlign = 'center';
      for (const d of G.geo.districts) { const [sx, sy] = S(d.cx, d.cy); g.fillStyle = `rgba(220,200,160,${detailed && this.scale > 300 ? 0.12 : 0.28})`; g.fillText(d.name.toUpperCase(), sx, sy); }
    }

    // places
    if (this.scale > 30) for (const p of G.places) {
      if (!G.isExplored(p.x, p.y)) continue;
      this.drawPlace(p);
    }

    // settlements
    for (const s of G.sim.state.settlements) {
      const n = G.sim.graph.nodes.get(s.node)!;
      if (!G.isExplored(n.x, n.y) && !G.player.inv.map_scrap) continue;
      const f = G.sim.faction(s.faction)!;
      const [sx, sy] = S(n.x, n.y);
      const r = 12 + Math.min(8, s.population / 20);
      g.beginPath(); g.arc(sx, sy, r, 0, Math.PI * 2);
      g.fillStyle = '#14120e'; g.fill();
      g.lineWidth = 2.5; g.strokeStyle = f.color; g.stroke();
      const em = tint(f.emblem ?? 'emb_shield', f.color);
      if (em) g.drawImage(em, sx - r * 0.75, sy - r * 0.75, r * 1.5, r * 1.5);
      if (this.scale > 26 || this.hover?.id === s.id) {
        g.font = '12px "Special Elite", monospace'; g.textAlign = 'center';
        g.fillStyle = 'rgba(0,0,0,0.6)'; g.fillText(s.name, sx + 1, sy + r + 14);
        g.fillStyle = '#e8dcc0'; g.fillText(s.name, sx, sy + r + 13);
      }
    }

    // signs of what happened: smoke, graves, banners (only where you've been)
    if (this.scale > 26) for (const n of G.sim.graph.nodes.values()) {
      if (!G.isExplored(n.x, n.y)) continue;
      const tr = tracesAt(G.sim, n.id);
      if (!tr.length) continue;
      const [sx, sy] = S(n.x, n.y);
      g.font = '14px sans-serif'; g.textAlign = 'center';
      tr.slice(0, 3).forEach((t, i) => g.fillText(({ smoke: '🔥', bodies: '☠', graves: '✝', barricades: '🛡', abandoned: '🕸', banners: '⚑', festive: '🎉', wreckage: '⚙' } as Record<string, string>)[t.kind] ?? '•', sx - 22 + i * 16, sy - 24));
    }

    // up close, places come alive: individual people on their daily rounds
    let npcHover: { name: string; activity: string; x: number; y: number } | undefined;
    if (this.scale > 160) for (const [node, area] of G.locals) {
      const c0 = G.sim.graph.nodes.get(node)!;
      const zoom = Math.max(1, Math.min(2.2, this.scale / 600));
      const M = (x: number, y: number) => S(c0.x + x / 1000, c0.y + y / 1000);
      // the place itself: a trampled yard, huts, the fire, watch posts
      const [cx, cy] = M(0, 0);
      g.beginPath(); g.arc(cx, cy, (area.radius / 1000) * this.scale * 1.08, 0, Math.PI * 2);
      g.fillStyle = 'rgba(70,60,44,0.55)'; g.fill(); g.strokeStyle = 'rgba(150,130,90,0.5)'; g.setLineDash([4, 3]); g.stroke(); g.setLineDash([]);
      const hut = 5 * zoom;
      for (const [hx, hy] of area.spots.homes) { const [sx, sy] = M(hx, hy); g.fillStyle = '#4a3e2e'; g.fillRect(sx - hut, sy - hut * 0.8, hut * 2, hut * 1.6); g.strokeStyle = '#1a1510'; g.strokeRect(sx - hut, sy - hut * 0.8, hut * 2, hut * 1.6); }
      for (const [px, py] of area.spots.posts) { const [sx, sy] = M(px, py); g.fillStyle = '#5a5040'; g.fillRect(sx - 3 * zoom, sy - 3 * zoom, 6 * zoom, 6 * zoom); }
      for (const [tx, ty] of area.spots.stalls) { const [sx, sy] = M(tx, ty); g.fillStyle = '#7a5a2a'; g.fillRect(sx - 4 * zoom, sy - 2 * zoom, 8 * zoom, 4 * zoom); }
      const flick = 0.7 + Math.sin(performance.now() / 120) * 0.15;
      g.beginPath(); g.arc(cx, cy, 4 * zoom, 0, Math.PI * 2); g.fillStyle = `rgba(255,${Math.round(140 * flick)},40,0.9)`; g.fill();
      const grd = g.createRadialGradient(cx, cy, 0, cx, cy, 30 * zoom); grd.addColorStop(0, 'rgba(255,150,50,0.25)'); grd.addColorStop(1, 'rgba(255,150,50,0)');
      g.fillStyle = grd; g.fillRect(cx - 30 * zoom, cy - 30 * zoom, 60 * zoom, 60 * zoom);
      for (const n of area.npcs) {
        const [sx, sy] = S(c0.x + n.x / 1000, c0.y + n.y / 1000);
        const f = G.sim.faction(n.faction);
        const r = (n.role === 'leader' ? 4.5 : n.role === 'notable' ? 3.8 : n.role === 'child' ? 2.2 : 3) * zoom;
        g.beginPath(); g.arc(sx, sy, r, 0, Math.PI * 2);
        g.fillStyle = n.role === 'raider' ? '#ff4030' : n.activity === 'sleeping' ? '#555' : f?.color ?? '#ccc'; g.fill();
        g.lineWidth = n.role === 'leader' || n.role === 'notable' ? 1.5 : 0.8; g.strokeStyle = n.role === 'leader' ? '#ffe080' : '#000'; g.stroke();
        if (Math.hypot(sx - this.mouse[0], sy - this.mouse[1]) < 4 + r) npcHover = { name: n.title ? `${n.name}, ${n.title.toLowerCase()}` : n.name, activity: n.activity, x: sx, y: sy };
      }
    }

    // groups on the move
    for (const gr of G.sim.state.groups) {
      const [x, y] = G.groupXY(gr);
      if (!this.groupVisible(x, y)) continue;
      const f = G.sim.faction(gr.faction)!;
      const [sx, sy] = S(x, y);
      g.save(); g.translate(sx, sy);
      g.fillStyle = f.color; g.strokeStyle = '#000'; g.lineWidth = 1.5;
      if (gr.kind === 'raid') { g.beginPath(); g.moveTo(0, -8); g.lineTo(7, 6); g.lineTo(-7, 6); g.closePath(); g.fill(); g.stroke(); }
      else { g.fillRect(-6, -4, 12, 8); g.strokeRect(-6, -4, 12, 8); }
      g.restore();
    }

    // fog of war: dark everywhere except where you've been
    const fog = this.fog;
    if (fog.width !== c.width || fog.height !== c.height) { fog.width = c.width; fog.height = c.height; }
    const fg = fog.getContext('2d')!;
    fg.setTransform(dpr, 0, 0, dpr, 0, 0);
    fg.globalCompositeOperation = 'source-over';
    fg.clearRect(0, 0, W, H);
    fg.fillStyle = 'rgba(8,7,6,0.62)'; fg.fillRect(0, 0, W, H);
    fg.globalCompositeOperation = 'destination-out';
    const rr = 0.42 * this.scale;
    for (const k of G.player.explored) {
      const [gx, gy] = k.split(',').map(Number);
      const [sx, sy] = S(gx * 0.5, gy * 0.5);
      if (sx < -rr || sy < -rr || sx > W + rr || sy > H + rr) continue;
      const grd = fg.createRadialGradient(sx, sy, 0, sx, sy, rr);
      grd.addColorStop(0, 'rgba(0,0,0,1)'); grd.addColorStop(0.7, 'rgba(0,0,0,0.9)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      fg.fillStyle = grd; fg.fillRect(sx - rr, sy - rr, rr * 2, rr * 2);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(fog, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);

    // route and the survivor
    const p = G.player;
    if (p.route.length) {
      g.beginPath(); const [px, py] = S(p.x, p.y); g.moveTo(px, py);
      for (const [x, y] of p.route) { const [sx, sy] = S(x, y); g.lineTo(sx, sy); }
      g.strokeStyle = '#e8c060'; g.lineWidth = 2; g.setLineDash([6, 6]); g.stroke(); g.setLineDash([]);
      const [ex, ey] = S(...p.route[p.route.length - 1]);
      g.beginPath(); g.arc(ex, ey, 5, 0, Math.PI * 2); g.strokeStyle = '#e8c060'; g.stroke();
    }
    const [px, py] = S(p.x, p.y);
    const t = performance.now() / 600;
    g.beginPath(); g.arc(px, py, 10 + Math.sin(t) * 3, 0, Math.PI * 2); g.strokeStyle = 'rgba(232,192,96,0.5)'; g.lineWidth = 2; g.stroke();
    const mk = icon('../ui/map_marker_player');
    if (mk.complete && mk.naturalWidth) g.drawImage(mk, px - 14, py - 24, 28, 28);
    else { g.beginPath(); g.arc(px, py, 6, 0, Math.PI * 2); g.fillStyle = '#e8c060'; g.fill(); }

    if (npcHover) {
      g.font = '13px "Barlow Condensed", sans-serif'; g.textAlign = 'left';
      const text = `${npcHover.name}: ${npcHover.activity}`;
      const w = g.measureText(text).width + 12;
      g.fillStyle = 'rgba(10,9,7,0.9)'; g.fillRect(npcHover.x + 8, npcHover.y - 24, w, 20);
      g.fillStyle = '#e6dcc4'; g.fillText(text, npcHover.x + 14, npcHover.y - 10);
    }

    // night tint
    if (G.clock().night) { g.fillStyle = 'rgba(10,20,50,0.28)'; g.fillRect(0, 0, W, H); }

    // scale bar + attribution
    g.font = '11px monospace'; g.textAlign = 'left'; g.fillStyle = 'rgba(220,200,160,0.6)';
    g.fillRect(16, H - 26, this.scale, 2); g.fillText('1 km', 16, H - 32);
    g.textAlign = 'right'; g.fillStyle = 'rgba(220,200,160,0.4)';
    g.fillText('Map data © OpenStreetMap contributors (ODbL)', W - 10, H - 10);
  }

  private drawPlace(p: Place) {
    const g = this.g;
    const [sx, sy] = this.toScreen(p.x, p.y);
    const size = p.landmark ? 22 : 16;
    g.globalAlpha = 0.35 + p.loot * 0.65;
    g.beginPath(); g.arc(sx, sy, size * 0.62, 0, Math.PI * 2);
    g.fillStyle = p.danger > 0.6 ? 'rgba(120,30,20,0.85)' : 'rgba(30,26,20,0.85)'; g.fill();
    g.strokeStyle = p.landmark ? '#d8c080' : 'rgba(200,180,140,0.5)'; g.lineWidth = 1; g.stroke();
    const im = icon(PLACE_ICON[p.type] ?? 'act_scavenge');
    if (im.complete && im.naturalWidth) g.drawImage(im, sx - size / 2, sy - size / 2, size, size);
    g.globalAlpha = 1;
    if (p.landmark && this.scale > 45 && !this.game.sim.state.settlements.some((s) => s.node === p.id)) {
      g.font = '11px "Special Elite", monospace'; g.textAlign = 'center'; g.fillStyle = '#cbb890';
      g.fillText(p.name, sx, sy - size * 0.75);
    }
  }
}
